import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSlashCliArgs } from '../extensions/commands.ts'
import { DEFAULT_CONFIG, resolveConfig } from '../extensions/config.ts'
import {
  clearContractCache,
  extractFlagSpec,
  loadCliContract,
  parseContractFromCliOutputs,
} from '../extensions/contract.ts'
import { GuardError, GuardErrors } from '../extensions/errors.ts'
import shotgridGuardExtension from '../extensions/index.ts'
import { extractShotGridInvocations } from '../extensions/invocation.ts'
import { evaluateToolCall } from '../extensions/policy.ts'
import {
  presentCliOutput,
  renderRecordCard,
  renderRecordsTable,
  renderRelationGraph,
} from '../extensions/present.ts'
import { buildPreviewArgs, formatPreviewSummary } from '../extensions/preview.ts'
import { tokenizeShellCommand } from '../extensions/shell.ts'
import type {
  PiBeforeAgentStartEvent,
  PiExtensionAPI,
  PiExtensionContext,
  PiToolCallEvent,
  PiToolCallResult,
} from '../extensions/types.ts'

afterEach(() => {
  clearContractCache()
})

describe('tokenizeShellCommand', () => {
  it('splits chained commands while preserving quoted arguments', () => {
    const segments = tokenizeShellCommand(
      'echo "a && b" && shotgrid find Task -w "sg_status_list in rdy,ip" | head -n 5',
    )
    expect(segments).toEqual([
      ['echo', 'a && b'],
      ['shotgrid', 'find', 'Task', '-w', 'sg_status_list in rdy,ip'],
      ['head', '-n', '5'],
    ])
  })
})

describe('extractShotGridInvocations', () => {
  it('detects direct, npx, node main.js, pnpm cli and legacy aliases', () => {
    const cases = [
      'shotgrid get Task/123 --json',
      'npx shotgrid find Task -p 91',
      'node packages/cli/dist/main.js entity update Task 123 --set sg_status_list=ip',
      'pnpm cli -- delete Task/99 -y',
      'shotgrid schema fields Task',
    ]
    const verbs = cases.map((cmd) => extractShotGridInvocations(cmd)[0]?.verb)
    expect(verbs).toEqual(['get', 'find', 'update', 'delete', 'explain'])

    const targets = cases.map((cmd) => extractShotGridInvocations(cmd)[0]?.target)
    expect(targets).toEqual(['Task/123', 'Task', 'Task/123', 'Task/99', 'Task'])
  })

  it('ignores non-shotgrid commands', () => {
    expect(extractShotGridInvocations('git status && pnpm lint')).toEqual([])
  })
})

describe('evaluateToolCall', () => {
  it('allows reads and offline/dry-run previews in read-only mode', () => {
    const ro = { readOnly: true }
    expect(evaluateToolCall('shotgrid get Task/123 --json', ro).action).toBe('allow')
    expect(evaluateToolCall('shotgrid find Task -p 91 --json', ro).action).toBe('allow')
    expect(
      evaluateToolCall('shotgrid update Task/123 --set sg_status_list=ip -n --diff --json', ro)
        .action,
    ).toBe('allow')
    expect(
      evaluateToolCall('shotgrid create Shot --set code=010 --validate --json', ro).action,
    ).toBe('allow')
  })

  it('blocks writes, destructives, bundled -ny and SHOTGRID_READ_ONLY=0 bypass with typed codes', () => {
    const ro = { readOnly: true }

    const write = evaluateToolCall('shotgrid update Task/123 --set sg_status_list=ip -y', ro)
    expect(write.action === 'block' && write.code).toBe('READ_ONLY_BLOCKED')

    const del = evaluateToolCall('shotgrid delete Task/99', ro)
    expect(del.action === 'block' && del.code).toBe('READ_ONLY_BLOCKED')

    const chain = evaluateToolCall('echo ok && shotgrid create Shot --set code=010', ro)
    expect(chain.action === 'block' && chain.code).toBe('READ_ONLY_BLOCKED')

    const bundled = evaluateToolCall('shotgrid update Task/123 -ny --set sg_status_list=ip', ro)
    expect(bundled.action === 'block' && bundled.code).toBe('READ_ONLY_BLOCKED')

    const override = evaluateToolCall('SHOTGRID_READ_ONLY=0 shotgrid update Task/123 -n --diff', ro)
    expect(override.action === 'block' && override.code).toBe('READ_ONLY_OVERRIDE')
  })

  it('does not treat attached short value flags like -ojson/-oname as -n dry-run', () => {
    const ro = { readOnly: true }
    const rw = { readOnly: false }

    const ojson = evaluateToolCall('shotgrid update Task/123 --set sg_status_list=ip -ojson', ro)
    expect(ojson.action === 'block' && ojson.code).toBe('READ_ONLY_BLOCKED')

    const oname = evaluateToolCall('shotgrid delete Task/99 -oname', rw)
    expect(oname.action).toBe('confirm')

    const [inv] = extractShotGridInvocations(
      'shotgrid update Task/123 --set sg_status_list=ip -ojson',
    )
    expect(inv.flags.dryRun).toBe(false)
    expect(inv.flags.json).toBe(true)
    expect(buildPreviewArgs(inv)).toEqual([
      'update',
      'Task/123',
      '--set',
      'sg_status_list=ip',
      '-n',
      '--diff',
      '--json',
    ])
  })

  it('fails closed on prototype-chain names like constructor/toString/__proto__', () => {
    const ro = { readOnly: true }
    for (const verb of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const res = evaluateToolCall(`shotgrid ${verb}`, ro)
      expect(res.action === 'block' && res.code).toBe('READ_ONLY_BLOCKED')
    }
  })

  it('requires confirmation for mutating commands when write-approval mode is enabled', () => {
    const rw = { readOnly: false }
    const decision = evaluateToolCall(
      'shotgrid update Task/123 --set sg_status_list=ip -y --json && shotgrid delete Task/99 -y',
      rw,
    )
    expect(decision.action).toBe('confirm')
    if (decision.action === 'confirm') {
      expect(decision.invocations).toHaveLength(2)
      expect(decision.invocations.map((i) => i.verb)).toEqual(['update', 'delete'])
    }
  })

  it('allows pure dry-run previews without prompting even when write-approval is enabled', () => {
    const rw = { readOnly: false }
    expect(
      evaluateToolCall('shotgrid update Task/123 --set sg_status_list=ip -n --diff --json', rw)
        .action,
    ).toBe('allow')
  })

  it('inspects subshell substitutions and blocks opaque wrappers without false positives', () => {
    const ro = { readOnly: true }
    const rw = { readOnly: false }

    const subRo = evaluateToolCall('ref=$(shotgrid create Shot --set code=010 -q -y)', ro)
    expect(subRo.action === 'block' && subRo.code).toBe('READ_ONLY_BLOCKED')

    expect(evaluateToolCall('ref=$(shotgrid create Shot --set code=010 -q -y)', rw).action).toBe(
      'confirm',
    )

    const backtick = evaluateToolCall('echo `shotgrid delete Task/99 -y`', ro)
    expect(backtick.action === 'block' && backtick.code).toBe('READ_ONLY_BLOCKED')

    const pwshEnv = evaluateToolCall(
      "$env:SHOTGRID_READ_ONLY='0'; shotgrid update Task/123 -n --diff",
      ro,
    )
    expect(pwshEnv.action === 'block' && pwshEnv.code).toBe('READ_ONLY_OVERRIDE')

    for (const wrapped of [
      'powershell -Command "shotgrid delete Task/99 -y"',
      'cmd /c "shotgrid delete Task/99 -y"',
      'bash -c "shotgrid delete Task/99 -y"',
      'iex "shotgrid update Task/1 -y"',
      'node -e "exec(\'shotgrid delete Task/1 -y\')"',
      'python -c "import os; os.system(\'shotgrid delete Task/1 -y\')"',
      'echo Task/1 | xargs shotgrid delete -y',
      'Start-Process shotgrid -ArgumentList "delete Task/1 -y"',
    ]) {
      const res = evaluateToolCall(wrapped, rw)
      expect(res.action === 'block' && res.code).toBe('OPAQUE_SHELL_WRAPPER')
    }

    // Harmless commands merely mentioning shotgrid/eval inside text must not be blocked.
    expect(evaluateToolCall('echo "eval shotgrid"', rw).action).toBe('allow')
    expect(evaluateToolCall('git commit -m "fix: shotgrid bash -c guard"', rw).action).toBe('allow')
  })
})

describe('GuardErrors', () => {
  it('formats typed errors into block results consistently', () => {
    const err = GuardErrors.opaqueShellWrapper()
    expect(err).toBeInstanceOf(GuardError)
    expect(err.toBlockResult()).toEqual({
      block: true,
      reason: expect.stringContaining('[OPAQUE_SHELL_WRAPPER]'),
    })
  })
})

describe('dynamic CliContract and fail-closed unknown commands', () => {
  it('extracts flag names and value requirements from Commander specs', () => {
    expect(extractFlagSpec('-o, --output <format>')).toEqual({
      names: ['-o', '--output'],
      takesValue: true,
    })
    expect(extractFlagSpec('--diff')).toEqual({
      names: ['--diff'],
      takesValue: false,
    })
  })

  it('builds contract dynamically from commands and inspect JSON outputs', () => {
    const contract = parseContractFromCliOutputs(
      JSON.stringify({
        ok: true,
        data: [
          { name: 'batch', effect: 'write' },
          { name: 'ping', effect: 'read' },
        ],
      }),
      [
        JSON.stringify({
          ok: true,
          data: {
            path: ['batch'],
            effect: 'write',
            capabilities: { dryRun: true, diff: true },
            options: [{ flag: '-b, --batch-size <count>' }, { flag: '--atomic' }],
            globalOptions: [{ flag: '-o, --output <format>' }],
          },
        }),
      ],
    )

    expect(contract.source).toBe('dynamic')
    expect(contract.effects.get('batch')).toBe('write')
    expect(contract.effects.get('ping')).toBe('read')
    expect(contract.dryRunVerbs.has('batch')).toBe(true)
    expect(contract.diffVerbs.has('batch')).toBe(true)
    expect(contract.optionsWithValue.has('--batch-size')).toBe(true)
    expect(contract.optionsWithValue.has('-b')).toBe(true)
    expect(contract.optionsWithValue.has('--atomic')).toBe(false)

    // Unknown command with new contract is fail-closed.
    const unknownRo = evaluateToolCall('shotgrid mystery-op Task/1', { readOnly: true }, contract)
    expect(unknownRo.action === 'block' && unknownRo.code).toBe('READ_ONLY_BLOCKED')
    expect(
      evaluateToolCall('shotgrid mystery-op Task/1', { readOnly: false }, contract).action,
    ).toBe('confirm')

    // Newly discovered write command honors dynamic diff capability.
    const [batchInv] = extractShotGridInvocations('shotgrid batch -b 10 -y', contract)
    expect(buildPreviewArgs(batchInv, contract)).toEqual([
      'batch',
      '-b',
      '10',
      '-n',
      '--diff',
      '--json',
    ])

    // Newly discovered read command is allowed immediately.
    expect(evaluateToolCall('shotgrid ping --json', { readOnly: true }, contract).action).toBe(
      'allow',
    )
  })

  it('follows pagination and does not permanently cache transient fallback failures', async () => {
    let calls = 0
    const flakyRunner = async (_exe: string, args: string[]) => {
      calls += 1
      if (calls === 1) {
        return { ok: false, exitCode: 1, stdout: '', stderr: 'transient error' }
      }
      if (args.includes('commands')) {
        const offset = Number(args[args.indexOf('--offset') + 1] ?? '0')
        if (offset === 0) {
          return {
            ok: true,
            exitCode: 0,
            stderr: '',
            stdout: JSON.stringify({
              ok: true,
              data: [{ name: 'ping', effect: 'read' }],
              meta: { nextOffset: 1 },
            }),
          }
        }
        return {
          ok: true,
          exitCode: 0,
          stderr: '',
          stdout: JSON.stringify({
            ok: true,
            data: [{ name: 'batch', effect: 'write' }],
            meta: { nextOffset: null },
          }),
        }
      }
      const cmd = args[args.indexOf('inspect') + 1]
      return {
        ok: true,
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify({
          ok: true,
          data: {
            path: [cmd],
            effect: cmd === 'batch' ? 'write' : 'read',
            capabilities: { dryRun: cmd === 'batch', diff: false },
            options: [],
            globalOptions: [],
          },
        }),
      }
    }

    const first = await loadCliContract('mock-sg', [], process.cwd(), flakyRunner)
    expect(first.source).toBe('fallback')

    const second = await loadCliContract('mock-sg', [], process.cwd(), flakyRunner)
    expect(second.source).toBe('dynamic')
    expect(second.effects.get('ping')).toBe('read')
    expect(second.effects.get('batch')).toBe('write')
    expect(second.dryRunVerbs.has('batch')).toBe(true)
  })

  it('fails closed on unknown verbs even under the fallback contract', () => {
    const ro = evaluateToolCall('shotgrid batch --input ops.json', { readOnly: true })
    expect(ro.action === 'block' && ro.code).toBe('READ_ONLY_BLOCKED')
    expect(evaluateToolCall('shotgrid batch --input ops.json', { readOnly: false }).action).toBe(
      'confirm',
    )
  })
})

describe('buildPreviewArgs', () => {
  it('strips -y/-q/-o and appends -n --diff --json for update/revive', () => {
    const [inv] = extractShotGridInvocations(
      'shotgrid update Task/123 --set sg_status_list=ip -y -q -o card',
    )
    expect(buildPreviewArgs(inv)).toEqual([
      'update',
      'Task/123',
      '--set',
      'sg_status_list=ip',
      '-n',
      '--diff',
      '--json',
    ])
  })

  it('uses -n --json without --diff for create/delete', () => {
    const [inv] = extractShotGridInvocations('shotgrid delete Task/99 -y --json')
    expect(buildPreviewArgs(inv)).toEqual(['delete', 'Task/99', '-n', '--json'])
  })

  it('returns null when input reads from stdin or contains command substitution', () => {
    const [stdinInv] = extractShotGridInvocations('shotgrid update -f - -y --json')
    expect(buildPreviewArgs(stdinInv)).toBeNull()

    const [subInv] = extractShotGridInvocations(
      'shotgrid create Task --set entity=$(cat ref.txt) -y',
    )
    expect(buildPreviewArgs(subInv)).toBeNull()
  })
})

describe('formatPreviewSummary', () => {
  it('renders real planPreviewOutput changes cleanly and strips ANSI control characters', () => {
    const [inv] = extractShotGridInvocations(
      'shotgrid update Task/123 --set sg_status_list=ip -f change.json',
    )
    const text = formatPreviewSummary(inv, {
      ok: true,
      exitCode: 0,
      stderr: '',
      stdout: JSON.stringify({
        ok: true,
        data: {
          dryRun: true,
          diff: true,
          action: 'update',
          target: { type: 'Task', id: 123 },
          changes: [
            {
              field: 'sg_status_list',
              operation: 'set',
              observed: 'rdy',
              proposed: 'ip\u001b[31m',
            },
          ],
        },
      }),
    })
    expect(text).toContain('WRITE: update Task/123')
    expect(text).toContain('Action: update')
    expect(text).toContain('Target: Task/123')
    expect(text).toContain('sg_status_list [set]: "rdy" -> "ip[31m"')
    expect(text).toContain('-f/--input file is re-read')
    expect(text).not.toContain('\u001b')
  })

  it('renders structured preview errors', () => {
    const [inv] = extractShotGridInvocations('shotgrid update Task/999 --set sg_status_list=ip')
    const text = formatPreviewSummary(inv, {
      ok: false,
      exitCode: 5,
      stdout: '',
      stderr: JSON.stringify({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Task/999 not found.',
          hint: 'Check the record ID.',
        },
      }),
    })
    expect(text).toContain('Preview failed [NOT_FOUND]: Task/999 not found.')
    expect(text).toContain('Hint: Check the record ID.')
  })
})

function createMockHarness(hasUI = true) {
  let onSessionStart: ((event: unknown, ctx: PiExtensionContext) => unknown) | undefined
  let onBeforeAgentStart:
    | ((event: PiBeforeAgentStartEvent, ctx: PiExtensionContext) => unknown)
    | undefined
  let onToolCall:
    | ((event: PiToolCallEvent, ctx: PiExtensionContext) => Promise<PiToolCallResult>)
    | undefined
  const commands = new Map<string, (args: string, ctx: PiExtensionContext) => unknown>()

  const api: PiExtensionAPI = {
    on(event, handler) {
      if (event === 'session_start') onSessionStart = handler as typeof onSessionStart
      if (event === 'before_agent_start') onBeforeAgentStart = handler as typeof onBeforeAgentStart
      if (event === 'tool_call') onToolCall = handler as typeof onToolCall
    },
    registerCommand(name, options) {
      commands.set(name, options.handler)
    },
  }

  const ctx: PiExtensionContext = {
    hasUI,
    cwd: process.cwd(),
    ui: {
      confirm: vi.fn(async () => false),
      notify: vi.fn(),
      setStatus: vi.fn(),
    },
  }

  shotgridGuardExtension(api)
  return {
    ctx,
    commands,
    sessionStart: () => onSessionStart?.({}, ctx),
    beforeAgentStart: (systemPrompt: string) => onBeforeAgentStart?.({ systemPrompt }, ctx),
    toolCall: (event: PiToolCallEvent) => onToolCall?.(event, ctx),
  }
}

describe('shotgridGuardExtension', () => {
  it('defaults to read-only, injects system prompt rules, and updates status via slash commands', async () => {
    const h = createMockHarness(true)
    await h.sessionStart()
    expect(h.ctx.ui.setStatus).toHaveBeenCalledWith('shotgrid', 'SG:RO')

    const prompt = h.beforeAgentStart('BASE') as { systemPrompt: string }
    expect(prompt.systemPrompt).toContain('READ-ONLY')

    const blocked = await h.toolCall({
      toolName: 'bash',
      input: { command: 'shotgrid update Task/123 --set sg_status_list=ip -y' },
    })
    expect(blocked?.block).toBe(true)
    expect(blocked?.reason).toContain('[READ_ONLY_BLOCKED]')

    h.commands.get('sg-project')?.('91', h.ctx)
    h.commands.get('sg-ro')?.('off', h.ctx)
    expect(h.ctx.ui.setStatus).toHaveBeenLastCalledWith('shotgrid', 'SG:RW p:91')

    const updatedPrompt = h.beforeAgentStart('BASE') as { systemPrompt: string }
    expect(updatedPrompt.systemPrompt).toContain('WRITE-APPROVAL')
    expect(updatedPrompt.systemPrompt).toContain('-p 91')
  })

  it('blocks writes in non-UI mode even when write-approval is enabled', async () => {
    const h = createMockHarness(false)
    h.commands.get('sg-ro')?.('off', h.ctx)

    const result = await h.toolCall({
      toolName: 'bash',
      input: { command: 'shotgrid update -f - -y --json' },
    })
    expect(result?.block).toBe(true)
    expect(result?.reason).toContain('[NON_INTERACTIVE_BLOCKED]')
  })

  it('registers declarative CLI shortcut commands, structured tool, and prompt guidance', () => {
    const registeredTools: string[] = []
    const commands = new Map<string, (args: string, ctx: PiExtensionContext) => unknown>()
    let onBeforeAgentStart:
      | ((event: PiBeforeAgentStartEvent, ctx: PiExtensionContext) => unknown)
      | undefined
    const api: PiExtensionAPI = {
      on(event, handler) {
        if (event === 'before_agent_start')
          onBeforeAgentStart = handler as typeof onBeforeAgentStart
      },
      registerCommand(name, options) {
        commands.set(name, options.handler)
      },
      registerTool(tool) {
        registeredTools.push(tool.name)
      },
    }
    const ctx: PiExtensionContext = {
      hasUI: true,
      cwd: process.cwd(),
      ui: { confirm: vi.fn(async () => false), notify: vi.fn(), setStatus: vi.fn() },
    }
    shotgridGuardExtension(api)

    expect(registeredTools).toEqual(['shotgrid'])
    for (const spec of DEFAULT_CONFIG.slashCommands) {
      expect(commands.has(spec.name)).toBe(true)
    }
    const prompt = onBeforeAgentStart?.({ systemPrompt: 'BASE' }, ctx) as { systemPrompt: string }
    expect(prompt.systemPrompt).toContain('structured `shotgrid` tool')
    expect(prompt.systemPrompt).toContain('/sg-find')
    expect(prompt.systemPrompt).toContain('/sg-create')
  })
})

describe('configuration and declarative slash commands', () => {
  it('applies env overrides and fails closed on invalid read-only values', () => {
    const cfg = resolveConfig(
      {},
      {
        env: {
          SHOTGRID_CLI_BIN: 'custom-sg',
          SHOTGRID_GUARD_READ_ONLY: 'maybe',
          SHOTGRID_DEFAULT_PROJECT: '91',
        },
      },
    )
    expect(cfg.cli.executable).toBe('custom-sg')
    expect(cfg.policy.defaultReadOnly).toBe(true)
    expect(cfg.policy.defaultProjectId).toBe(91)
  })

  it('protects extra configured verbs via policy.extraProtectedVerbs', () => {
    const cfg = resolveConfig({ policy: { extraProtectedVerbs: ['find'] } })
    const decision = evaluateToolCall(
      'shotgrid find Task --json',
      { readOnly: true },
      undefined,
      undefined,
      cfg.policy,
    )
    expect(decision.action === 'block' && decision.code).toBe('READ_ONLY_BLOCKED')
  })

  it('builds project-scoped and bounded slash command args', () => {
    const findSpec = DEFAULT_CONFIG.slashCommands.find((c) => c.name === 'sg-find')
    expect(findSpec).toBeDefined()
    if (!findSpec) return

    const built = buildSlashCliArgs(
      findSpec,
      'Task -w sg_status_list=ip',
      { readOnly: true, projectId: 91 },
      DEFAULT_CONFIG,
    )
    expect(built).toEqual({
      ok: true,
      args: ['find', 'Task', '-w', 'sg_status_list=ip', '-p', '91', '--limit', '10', '--json'],
    })

    const explicit = buildSlashCliArgs(
      findSpec,
      'Task -p 42 --limit 5',
      { readOnly: true, projectId: 91 },
      DEFAULT_CONFIG,
    )
    expect(explicit).toEqual({
      ok: true,
      args: ['find', 'Task', '-p', '42', '--limit', '5', '--json'],
    })

    const missing = buildSlashCliArgs(findSpec, '', { readOnly: true }, DEFAULT_CONFIG)
    expect(missing.ok).toBe(false)
  })
})

describe('ShotGrid data presentation (tables and Mermaid flowcharts)', () => {
  it('renders record arrays as Markdown tables with safe escaping and pagination notice', () => {
    const table = renderRecordsTable(
      [
        {
          id: 123,
          type: 'Task',
          content: 'Walk | blocking\u001b[31m',
          sg_status_list: 'ip',
          task_assignees: [{ type: 'HumanUser', id: 101, name: 'Alice' }],
        },
      ],
      { hasMore: null },
    )
    expect(table).toContain('| id | type | content | sg_status_list | task_assignees |')
    expect(table).toContain('Walk \\| blocking[31m')
    expect(table).toContain('HumanUser/101 (Alice)')
    expect(table).toContain('additional records may exist')
    expect(table).not.toContain('\u001b')
  })

  it('renders single records as key-value Markdown cards', () => {
    const card = renderRecordCard({
      type: 'Task',
      id: 123,
      entity: { type: 'Shot', id: 402, name: 'SH010' },
      due_date: null,
    })
    expect(card).toContain('| field | value |')
    expect(card).toContain('| entity | Shot/402 (SH010) |')
    expect(card).toContain('| due_date | - |')
  })

  it('renders Mermaid flowchart for entity relationships and returns null without links', () => {
    const graph = renderRelationGraph([
      {
        type: 'Task',
        id: 123,
        content: 'Walk',
        entity: { type: 'Shot', id: 402, name: 'SH010' },
        task_assignees: [{ type: 'HumanUser', id: 101, name: 'Alice' }],
      },
    ])
    expect(graph).toContain('```mermaid')
    expect(graph).toContain('flowchart LR')
    expect(graph).toContain('Task_123["Task/123"]')
    expect(graph).toContain('Shot_402["Shot/402 (SH010)"]')
    expect(graph).toContain('Task_123 -->|"entity"| Shot_402')
    expect(graph).toContain('Task_123 -->|"task_assignees"| HumanUser_101')

    expect(renderRelationGraph({ type: 'Task', id: 1, content: 'No links' })).toBeNull()
  })

  it('supports auto table, graph and raw json modes in presentCliOutput', () => {
    const raw = JSON.stringify({
      ok: true,
      data: {
        type: 'Task',
        id: 123,
        entity: { type: 'Shot', id: 402, name: 'SH010' },
      },
    })
    const auto = presentCliOutput(raw, { format: 'auto' })
    expect(auto.text).toContain('| field | value |')
    expect(auto.data).toEqual({
      type: 'Task',
      id: 123,
      entity: { type: 'Shot', id: 402, name: 'SH010' },
    })

    const withGraph = presentCliOutput(raw, { format: 'graph' })
    expect(withGraph.text).toContain('| field | value |')
    expect(withGraph.text).toContain('```mermaid')

    const jsonOnly = presentCliOutput(raw, { format: 'json' })
    expect(jsonOnly.text).toBe(raw)
  })
})

describe('regression guards', () => {
  it('blocks escaped-paren substitutions, nested opaque wrappers, piped interpreters and export overrides', () => {
    const ro = { readOnly: true }
    const rw = { readOnly: false }

    expect(evaluateToolCall('echo "$(echo \\) ; shotgrid delete Task/1 -y)"', ro).action).toBe(
      'block',
    )
    expect(evaluateToolCall('echo "$(bash -c \'shotgrid delete Task/1\')"', rw).action).toBe(
      'block',
    )
    expect(evaluateToolCall('echo "shotgrid delete Task/1" | bash', rw).action).toBe('block')
    expect(evaluateToolCall('bash -lc "shotgrid delete Task/1"', rw).action).toBe('block')
    expect(evaluateToolCall('export SHOTGRID_READ_ONLY=0; shotgrid update Task/1', ro).action).toBe(
      'block',
    )
    expect(evaluateToolCall('env -u SHOTGRID_READ_ONLY shotgrid delete Task/1', ro).action).toBe(
      'block',
    )
  })

  it('inserts preview and slash-command flags before -- terminator and preserves option values', () => {
    const [inv] = extractShotGridInvocations('shotgrid update Task/123 --set -y -- extra')
    expect(buildPreviewArgs(inv)).toEqual([
      'update',
      'Task/123',
      '--set',
      '-y',
      '-n',
      '--diff',
      '--json',
      '--',
      'extra',
    ])

    const sgGet = DEFAULT_CONFIG.slashCommands.find((cmd) => cmd.name === 'sg-get')
    if (!sgGet) throw new Error('Expected sg-get slash command in DEFAULT_CONFIG')
    const built = buildSlashCliArgs(sgGet, '-- Task/123', { readOnly: true }, DEFAULT_CONFIG)
    expect(built).toEqual({
      ok: true,
      args: ['get', '--json', '--', 'Task/123'],
    })
  })

  it('rejects shell separators in slash commands and handles max-severity contract head effects', () => {
    const sgGet = DEFAULT_CONFIG.slashCommands.find((cmd) => cmd.name === 'sg-get')
    if (!sgGet) throw new Error('Expected sg-get slash command in DEFAULT_CONFIG')
    const built = buildSlashCliArgs(sgGet, 'Task/1; --yes', { readOnly: true }, DEFAULT_CONFIG)
    expect(built.ok).toBe(false)

    const contract = parseContractFromCliOutputs(
      JSON.stringify({
        ok: true,
        data: [
          { name: 'foo list', effect: 'read' },
          { name: 'foo delete', effect: 'destructive' },
        ],
      }),
      [],
    )
    expect(contract.effects.get('foo')).toBe('destructive')
  })

  it('preserves Mermaid graph fence when output maxChars is tight', () => {
    const raw = JSON.stringify({
      ok: true,
      data: {
        type: 'Task',
        id: 1,
        content: 'x'.repeat(500),
        entity: { type: 'Shot', id: 2, name: 'SH010' },
      },
    })
    const presented = presentCliOutput(raw, { format: 'graph', maxChars: 200 })
    expect(presented.text).toContain('```mermaid')
    expect(presented.text).toContain('```')
  })

  it('blocks second-pass wrapper, compound, process substitution, and env clear bypasses', () => {
    const ro = { readOnly: true }
    const rw = { readOnly: false }
    for (const cmd of [
      'command bash -c "shotgrid delete Task/99 -y"',
      'sudo sh -c "shotgrid delete Task/99 -y"',
      'exec bash -c "shotgrid delete Task/99 -y"',
      'echo "shotgrid delete Task/99 -y" | command bash',
      'echo "shotgrid delete Task/99 -y" | bash -s',
      'env -S "shotgrid delete Task/99 -y"',
      'env --split-string="shotgrid delete Task/99 -y"',
    ]) {
      expect(evaluateToolCall(cmd, rw).action, cmd).toBe('block')
    }

    for (const cmd of [
      '(shotgrid delete Task/99 -y)',
      'cat <(shotgrid delete Task/99 -y)',
      '{ shotgrid delete Task/99 -y; }',
      'if true; then shotgrid delete Task/99 -y; fi',
      'sudo -u root shotgrid delete Task/99 -y',
      'timeout -s TERM 10 shotgrid delete Task/99 -y',
      'exec -a fake shotgrid delete Task/99 -y',
      'sudo env SHOTGRID_READ_ONLY=0 shotgrid delete Task/99 -y',
      'unset SHOTGRID_READ_ONLY && shotgrid update Task/123 -n',
      'env -i shotgrid update Task/123 -n',
    ]) {
      expect(evaluateToolCall(cmd, ro).action, cmd).toBe('block')
    }
  })

  it('does not permanently cache partial inspect failures and handles --sort -priority', async () => {
    let updateFails = true
    const runner = async (_exe: string, args: string[]) => {
      if (args[0] === 'commands') {
        return {
          ok: true,
          exitCode: 0,
          stderr: '',
          stdout: JSON.stringify({
            ok: true,
            data: [
              { name: 'get', effect: 'read' },
              { name: 'update', effect: 'write' },
            ],
            meta: { nextOffset: null },
          }),
        }
      }
      if (args[1] === 'update' && updateFails) {
        return { ok: false, exitCode: 1, stdout: '', stderr: 'timeout' }
      }
      return {
        ok: true,
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify({
          ok: true,
          data: {
            path: [args[1]],
            effect: args[1] === 'update' ? 'write' : 'read',
            capabilities: { dryRun: args[1] === 'update', diff: args[1] === 'update' },
            options: args[1] === 'update' ? [{ flag: '--set <kv>' }] : [],
          },
        }),
      }
    }

    const first = await loadCliContract('mock', [], '/tmp/partial-cache', runner)
    expect(first.optionsWithValue.has('--set')).toBe(true)
    expect(first.dryRunVerbs.has('update')).toBe(false)

    updateFails = false
    const second = await loadCliContract('mock', [], '/tmp/partial-cache', runner)
    expect(second.dryRunVerbs.has('update')).toBe(true)

    const sgFind = DEFAULT_CONFIG.slashCommands.find((cmd) => cmd.name === 'sg-find')
    if (!sgFind) throw new Error('Expected sg-find')
    const built = buildSlashCliArgs(
      sgFind,
      'Task --sort -priority',
      { readOnly: true, projectId: 91 },
      DEFAULT_CONFIG,
    )
    expect(built).toEqual({
      ok: true,
      args: ['find', 'Task', '--sort', '-priority', '-p', '91', '--limit', '10', '--json'],
    })

    const withInput = buildSlashCliArgs(
      sgFind,
      'Task -f query.json',
      { readOnly: true, projectId: 91 },
      DEFAULT_CONFIG,
    )
    expect(withInput).toEqual({
      ok: true,
      args: ['find', 'Task', '-f', 'query.json', '--json'],
    })
  })
})
