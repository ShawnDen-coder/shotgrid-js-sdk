import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearContractCache,
  execCliCommand,
  FALLBACK_CONTRACT,
  loadCliContract,
} from '../extensions/contract.ts'
import shotgridGuardExtension from '../extensions/index.ts'
import { extractShotGridInvocations } from '../extensions/invocation.ts'
import { buildPreviewArgs, formatPreviewSummary } from '../extensions/preview.ts'
import type {
  CliContract,
  PiExtensionAPI,
  PiExtensionContext,
  PiToolCallEvent,
  PiToolCallResult,
  PiToolDefinition,
} from '../extensions/types.ts'

const cliEntry = resolve(import.meta.dirname, '../../cli/dist/main.js')

let realContract: CliContract

beforeAll(async () => {
  expect(existsSync(cliEntry), `Expected built CLI at ${cliEntry}`).toBe(true)
  realContract = await loadCliContract(process.execPath, [cliEntry], process.cwd())
})

afterEach(() => {
  clearContractCache()
})

describe('shotgrid-cli contract gate', () => {
  it('loads dynamic contract and keeps FALLBACK_CONTRACT in sync with real CLI', () => {
    expect(realContract.source).toBe('dynamic')

    // Every non-auth top-level command effect must match FALLBACK_CONTRACT.
    const mismatches: string[] = []
    for (const [cmd, effect] of realContract.effects) {
      if (cmd.includes(' ') || cmd === 'auth') continue
      const fallback = FALLBACK_CONTRACT.effects.get(cmd)
      if (fallback !== effect) {
        mismatches.push(`${cmd}: real=${effect} fallback=${String(fallback)}`)
      }
    }
    expect(mismatches).toEqual([])

    // dryRun and diff capability sets must stay exact.
    expect([...FALLBACK_CONTRACT.dryRunVerbs].sort()).toEqual([...realContract.dryRunVerbs].sort())
    expect([...FALLBACK_CONTRACT.diffVerbs].sort()).toEqual([...realContract.diffVerbs].sort())

    // Every value-taking CLI option discovered via inspect must exist in FALLBACK_CONTRACT.
    const missingOptions = [...realContract.optionsWithValue]
      .filter((flag) => !FALLBACK_CONTRACT.optionsWithValue.has(flag))
      .sort()
    expect(missingOptions).toEqual([])
  })

  it('parses real offline dry-run output for create, update, delete and revive', async () => {
    const cases = [
      {
        cmd: `node ${cliEntry} create Shot --set code=010 -y`,
        expected: ['Action: create', 'Target: Shot', 'code [set]: (unset) -> "010"'],
      },
      {
        cmd: `node ${cliEntry} update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 --clear due_date -y`,
        expected: [
          'Action: update',
          'Target: Task/123',
          'sg_status_list [set]: (unset) -> "ip"',
          'task_assignees [add]: (unset) -> [{"type":"HumanUser","id":456}]',
          'due_date [clear]: (unset) -> null',
        ],
      },
      {
        cmd: `node ${cliEntry} delete Task/99 -y`,
        expected: ['DESTRUCTIVE: delete Task/99', 'Action: delete', 'Target: Task/99'],
      },
      {
        cmd: `node ${cliEntry} revive Task/99 -y`,
        expected: ['WRITE: revive Task/99', 'Action: revive', 'Target: Task/99'],
      },
    ]

    for (const tc of cases) {
      const [inv] = extractShotGridInvocations(tc.cmd, realContract)
      expect(inv, `Failed to parse: ${tc.cmd}`).toBeDefined()
      const previewArgs = buildPreviewArgs(inv, realContract)
      expect(previewArgs).not.toBeNull()

      // Strip --diff to run offline without requiring live ShotGrid credentials.
      const offlineArgs = (previewArgs ?? []).filter((a) => a !== '--diff')
      const res = await execCliCommand(process.execPath, offlineArgs, process.cwd(), 10_000)
      expect(res.ok, `Preview failed for ${tc.cmd}: ${res.stderr}`).toBe(true)

      const summary = formatPreviewSummary(inv, res)
      expect(summary).not.toContain('Preview exit')
      for (const fragment of tc.expected) {
        expect(summary).toContain(fragment)
      }
    }
  })

  it('formats real CLI JSON error envelope from stderr cleanly', async () => {
    const cmd = `node ${cliEntry} create Shot --set id=1 -y`
    const [inv] = extractShotGridInvocations(cmd, realContract)
    const previewArgs = buildPreviewArgs(inv, realContract)
    expect(previewArgs).not.toBeNull()

    const res = await execCliCommand(process.execPath, previewArgs ?? [], process.cwd(), 10_000)
    expect(res.ok).toBe(false)

    const summary = formatPreviewSummary(inv, res)
    expect(summary).toContain('Preview failed [INVALID_FIELD_VALUE]:')
    expect(summary).not.toContain('Preview exit')
  })

  it('extracts JSON error envelope even when stderr starts with a Node warning', () => {
    const [inv] = extractShotGridInvocations(
      `node ${cliEntry} create Shot --set id=1 -y`,
      realContract,
    )
    const summary = formatPreviewSummary(inv, {
      ok: false,
      exitCode: 2,
      stdout: '',
      stderr: [
        "(node:1) Warning: The 'NO_COLOR' env is ignored.",
        '{"ok":false,"error":{"code":"INVALID_FIELD_VALUE","message":"Field id cannot be modified."}}',
      ].join('\n'),
    })
    expect(summary).toContain('Preview failed [INVALID_FIELD_VALUE]: Field id cannot be modified.')
    expect(summary).not.toContain('Preview exit')
  })

  it('runs full tool_call -> contract -> preview -> confirm pipeline against real CLI', async () => {
    let onToolCall:
      | ((event: PiToolCallEvent, ctx: PiExtensionContext) => Promise<PiToolCallResult>)
      | undefined
    const commands = new Map<string, (args: string, ctx: PiExtensionContext) => unknown>()
    const confirmMock = vi.fn(async (_title: string, _message: string) => false)

    const api: PiExtensionAPI = {
      on(event, handler) {
        if (event === 'tool_call') onToolCall = handler as typeof onToolCall
      },
      registerCommand(name, options) {
        commands.set(name, options.handler)
      },
    }

    const ctx: PiExtensionContext = {
      hasUI: true,
      cwd: process.cwd(),
      ui: {
        confirm: confirmMock,
        notify: vi.fn(),
        setStatus: vi.fn(),
      },
    }

    shotgridGuardExtension(api, {
      cli: { executable: process.execPath, prefixArgs: [cliEntry] },
    })

    // RO mode allows offline validate and dry-run, blocks real writes.
    expect(
      await onToolCall?.(
        {
          toolName: 'bash',
          input: { command: `node ${cliEntry} find Task --validate --json` },
        },
        ctx,
      ),
    ).toBeUndefined()

    const roBlocked = await onToolCall?.(
      {
        toolName: 'bash',
        input: { command: `node ${cliEntry} create Shot --set code=010 -y` },
      },
      ctx,
    )
    expect(roBlocked?.block).toBe(true)
    expect(roBlocked?.reason).toContain('[READ_ONLY_BLOCKED]')

    // Switch to RW approval mode: create triggers real offline preview and rejects when user denies.
    commands.get('sg-ro')?.('off', ctx)
    const denied = await onToolCall?.(
      {
        toolName: 'bash',
        input: { command: `node ${cliEntry} create Shot --set code=010 -y` },
      },
      ctx,
    )
    expect(denied?.block).toBe(true)
    expect(denied?.reason).toContain('[USER_REJECTED]')
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(confirmMock.mock.calls[0][1]).toContain('Action: create')
    expect(confirmMock.mock.calls[0][1]).toContain('code [set]: (unset) -> "010"')

    // Approving delete allows execution.
    confirmMock.mockResolvedValueOnce(true)
    const approved = await onToolCall?.(
      {
        toolName: 'bash',
        input: { command: `node ${cliEntry} delete Task/99 -y` },
      },
      ctx,
    )
    expect(approved).toBeUndefined()
    expect(confirmMock).toHaveBeenCalledTimes(2)
    expect(confirmMock.mock.calls[1][1]).toContain('Action: delete')
    expect(confirmMock.mock.calls[1][1]).toContain('Target: Task/99')
  })

  it('executes configured /sg-find shortcut command directly against real CLI', async () => {
    const commands = new Map<string, (args: string, ctx: PiExtensionContext) => unknown>()
    const notifyMock = vi.fn()
    const api: PiExtensionAPI = {
      on() {},
      registerCommand(name, options) {
        commands.set(name, options.handler)
      },
    }
    const ctx: PiExtensionContext = {
      hasUI: true,
      cwd: process.cwd(),
      ui: {
        confirm: vi.fn(async () => false),
        notify: notifyMock,
        setStatus: vi.fn(),
      },
    }

    shotgridGuardExtension(api, {
      cli: { executable: process.execPath, prefixArgs: [cliEntry] },
    })
    await commands.get('sg-find')?.('Task --validate --json', ctx)
    expect(notifyMock).toHaveBeenCalledWith(expect.stringContaining('| valid | true |'), 'info')
  })

  it('executes structured shotgrid tool and mutating /sg-create slash command against real CLI', async () => {
    let tool: PiToolDefinition | undefined
    const commands = new Map<string, (args: string, ctx: PiExtensionContext) => unknown>()
    const confirmMock = vi.fn(async (_title: string, _message: string) => false)
    const notifyMock = vi.fn()
    const api: PiExtensionAPI = {
      on() {},
      registerCommand(name, options) {
        commands.set(name, options.handler)
      },
      registerTool(def) {
        tool = def
      },
    }
    const ctx: PiExtensionContext = {
      hasUI: true,
      cwd: process.cwd(),
      ui: {
        confirm: confirmMock,
        notify: notifyMock,
        setStatus: vi.fn(),
      },
    }

    shotgridGuardExtension(api, {
      cli: { executable: process.execPath, prefixArgs: [cliEntry] },
    })
    expect(tool).toBeDefined()
    if (!tool) return

    // Structured JSON input via temp file bypasses shell quoting cleanly.
    const findRes = await tool.execute(
      'call-1',
      {
        command: 'find',
        input: { entity: 'Task', filters: [['sg_status_list', 'is', 'ip']], limit: 5 },
        args: ['--validate'],
      },
      undefined,
      undefined,
      ctx,
    )
    expect(findRes.details?.ok).toBe(true)
    expect(findRes.details?.data).toMatchObject({ valid: true })
    expect(findRes.content[0].text).toContain('| valid | true |')

    // Structured write is blocked in RO mode.
    const blocked = await tool.execute(
      'call-2',
      { command: 'create', target: 'Shot', args: ['--set', 'code=010'] },
      undefined,
      undefined,
      ctx,
    )
    expect(blocked.details?.code).toBe('READ_ONLY_BLOCKED')

    // Mutating /sg-create slash command is also blocked in RO mode.
    await commands.get('sg-create')?.('Shot --set code=010', ctx)
    expect(notifyMock).toHaveBeenCalledWith(
      expect.stringContaining('[READ_ONLY_BLOCKED]'),
      'warning',
    )

    // In RW mode, both tool and /sg-create run real offline preview before asking confirm.
    commands.get('sg-ro')?.('off', ctx)
    const denied = await tool.execute(
      'call-3',
      { command: 'create', target: 'Shot', args: ['--set', 'code=010'] },
      undefined,
      undefined,
      ctx,
    )
    expect(denied.details?.code).toBe('USER_REJECTED')
    expect(confirmMock.mock.calls[0][1]).toContain('Action: create')
    expect(confirmMock.mock.calls[0][1]).toContain('code [set]: (unset) -> "010"')

    await commands.get('sg-create')?.('Shot --set code=020', ctx)
    expect(confirmMock.mock.calls[1][1]).toContain('code [set]: (unset) -> "020"')
  })

  it('keeps bundled skills/shotgrid-cli/SKILL.md in sync with repo root skill', () => {
    const rootSkill = resolve(import.meta.dirname, '../../../skills/shotgrid-cli/SKILL.md')
    const bundledSkill = resolve(import.meta.dirname, '../skills/shotgrid-cli/SKILL.md')
    expect(readFileSync(bundledSkill, 'utf8')).toBe(readFileSync(rootSkill, 'utf8'))
  })
})
