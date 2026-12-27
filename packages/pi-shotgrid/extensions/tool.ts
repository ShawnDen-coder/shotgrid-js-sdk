import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ShotGridExtensionConfig } from './config.ts'
import { execCliCommand, FALLBACK_CONTRACT, loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { parseShotGridInvocation } from './invocation.ts'
import { authorizeDirectCall } from './policy.ts'
import { type PresentationFormat, presentCliOutput } from './present.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
import { hasFlag, insertFlagsBeforeTerminator, stripControlChars } from './shell.ts'
import type { GuardState, PiExtensionContext, PiToolDefinition, PiToolResult } from './types.ts'

const PROJECT_SCOPED_VERBS = new Set(['entities', 'explain', 'find', 'summarize'])

function asStringArray(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null
  return value
}

function buildToolCliArgs(
  params: Record<string, unknown>,
  state: GuardState,
  config: ShotGridExtensionConfig,
  onTempDir: (dir: string) => void,
):
  | { ok: true; cliArgs: string[]; verb: string; hasInputFile: boolean }
  | { ok: false; message: string } {
  const command = typeof params.command === 'string' ? params.command.trim() : ''
  const target = typeof params.target === 'string' ? params.target.trim() : ''
  const extraArgs = asStringArray(params.args)
  if (!extraArgs) {
    return { ok: false, message: 'Parameter "args" must be an array of strings.' }
  }
  const dryRun = params.dryRun === true
  const diff = params.diff === true

  const commandParts = command ? command.split(/\s+/) : []
  const verb = commandParts.join(' ')
  if (!verb) {
    return { ok: false, message: 'Missing required "command" parameter.' }
  }

  const cliArgs = [...commandParts]
  if (target) cliArgs.push(target)
  cliArgs.push(...extraArgs)

  let hasInputFile = false
  if (params.input && typeof params.input === 'object' && !Array.isArray(params.input)) {
    const encoded = JSON.stringify(params.input)
    const tempDir = mkdtempSync(join(tmpdir(), 'pi-shotgrid-'))
    onTempDir(tempDir)
    const inputPath = join(tempDir, 'input.json')
    writeFileSync(inputPath, encoded, 'utf8')
    insertFlagsBeforeTerminator(cliArgs, ['-f', inputPath])
    hasInputFile = true
  }

  const flagOpts = {
    optionsWithValue: FALLBACK_CONTRACT.optionsWithValue,
    shortValueFlags: new Set(config.policy.shortValueFlags),
  }
  const injectedFlags: string[] = []
  if (
    PROJECT_SCOPED_VERBS.has(verb) &&
    config.cli.autoApplyProject &&
    state.projectId !== undefined &&
    !hasInputFile &&
    !hasFlag(cliArgs, ['-p', '--project'], flagOpts)
  ) {
    injectedFlags.push('-p', String(state.projectId))
  }

  if (verb === 'find' && !hasInputFile && !hasFlag(cliArgs, ['--limit'], flagOpts)) {
    injectedFlags.push('--limit', String(config.cli.defaultFindLimit))
  }

  if (dryRun && !hasFlag(cliArgs, ['-n', '--dry-run'], flagOpts)) injectedFlags.push('-n')
  if (diff && !hasFlag(cliArgs, ['--diff'], flagOpts)) injectedFlags.push('--diff')
  if (!hasFlag(cliArgs, ['--json', '-o', '--output'], flagOpts)) injectedFlags.push('--json')
  insertFlagsBeforeTerminator(cliArgs, injectedFlags)

  return { ok: true, cliArgs, verb, hasInputFile }
}

function toTextResult(text: string, details: Record<string, unknown>): PiToolResult {
  return {
    content: [{ type: 'text', text: stripControlChars(text) }],
    details,
  }
}

/**
 * Registers the first-class structured `shotgrid` tool so the LLM can query,
 * inspect schemas, summarize, preview diffs, and perform approved CRUD without
 * wrestling with shell quoting or PowerShell escaping.
 */
export function createShotGridTool(
  getConfig: () => ShotGridExtensionConfig,
  state: GuardState,
): PiToolDefinition {
  return {
    name: 'shotgrid',
    label: 'ShotGrid CLI',
    description:
      'Execute ShotGrid CLI operations with structured arguments (entities, explain, get, find, summarize, create, update, delete, revive, commands, inspect, auth status). Automatically returns JSON, applies default project context, blocks writes in read-only mode, and runs diff preview + user confirmation before mutations.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['command'],
      properties: {
        command: {
          type: 'string',
          description:
            'ShotGrid CLI command (e.g. "entities", "explain", "get", "find", "summarize", "create", "update", "delete", "revive", "commands", "inspect", "auth status").',
        },
        target: {
          type: 'string',
          description: 'Optional target argument (e.g. "Task", "Task/123", "Task.sg_status_list").',
        },
        args: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional CLI flags such as ["-w", "sg_status_list=ip", "--fields", "content"].',
        },
        input: {
          type: 'object',
          description:
            'Optional structured JSON request object passed via a temporary UTF-8 file (-f), avoiding shell quoting issues.',
        },
        dryRun: {
          type: 'boolean',
          description: 'Run mutation preview without writing (-n/--dry-run).',
        },
        diff: {
          type: 'boolean',
          description: 'Request online field-level diff during dry-run (--diff).',
        },
        format: {
          type: 'string',
          enum: ['auto', 'table', 'graph', 'json'],
          description:
            'Output presentation: "auto"/"table" renders Markdown tables, "graph" adds a Mermaid relationship flowchart, "json" returns raw JSON.',
        },
      },
    },
    async execute(_toolCallId, params, signal, _onUpdate, ctx: PiExtensionContext) {
      const config = getConfig()
      let tempDir: string | undefined

      try {
        const built = buildToolCliArgs(params, state, config, (dir) => {
          tempDir = dir
        })
        if (!built.ok) {
          return toTextResult(built.message, { ok: false, exitCode: 2 })
        }
        const { cliArgs, verb } = built

        const contract = await loadCliContract(
          config.cli.executable,
          config.cli.prefixArgs,
          ctx.cwd,
          undefined,
          {
            discoveryTimeoutMs: config.cli.discoveryTimeoutMs,
            inspectConcurrency: config.cli.inspectConcurrency,
            signal,
          },
        )
        if (signal?.aborted) {
          return toTextResult('ShotGrid operation cancelled.', {
            ok: false,
            cancelled: true,
            exitCode: 130,
          })
        }

        const inv = parseShotGridInvocation(
          [config.cli.executable, ...config.cli.prefixArgs, ...cliArgs],
          contract,
          config.policy,
          { trustedExecutable: true, prefixLength: config.cli.prefixArgs.length },
        )
        if (!inv) {
          return toTextResult(`Unable to parse shotgrid invocation for command "${verb}".`, {
            ok: false,
            exitCode: 2,
          })
        }

        const auth = authorizeDirectCall(inv, state, ctx.hasUI, contract, config.policy)
        let approvedWrite = false
        if (auth.action === 'block') {
          return toTextResult(auth.error.toBlockResult().reason, {
            ok: false,
            blocked: true,
            code: auth.error.code,
            exitCode: 4,
          })
        }
        if (auth.action === 'askConfirm') {
          const preview = await runPreview(
            inv,
            ctx.cwd,
            contract,
            config.policy,
            config.cli.commandTimeoutMs,
            signal,
          )
          if (signal?.aborted) {
            return toTextResult('ShotGrid operation cancelled.', {
              ok: false,
              cancelled: true,
              exitCode: 130,
            })
          }
          const confirmed = await ctx.ui.confirm(
            'ShotGrid Write Approval',
            `${formatPreviewSummary(inv, preview)}\n\nExecute this command?`,
          )
          if (!confirmed) {
            const err = GuardErrors.userRejected()
            return toTextResult(err.toBlockResult().reason, {
              ok: false,
              blocked: true,
              code: err.code,
              exitCode: 4,
            })
          }
          approvedWrite = true
        }

        const finalArgs = [...config.cli.prefixArgs, ...cliArgs]
        if (
          approvedWrite &&
          !hasFlag(finalArgs, ['-y', '--yes'], {
            optionsWithValue: contract.optionsWithValue,
            shortValueFlags: new Set(config.policy.shortValueFlags),
          })
        ) {
          insertFlagsBeforeTerminator(finalArgs, ['-y'])
        }

        const result = await execCliCommand(
          config.cli.executable,
          finalArgs,
          ctx.cwd,
          config.cli.commandTimeoutMs,
          { readOnly: !approvedWrite, signal },
        )
        const rawText = (
          result.ok ? result.stdout : result.stderr || result.stdout || result.error || ''
        ).trim()
        const rawFormat = params.format
        const format: PresentationFormat =
          rawFormat === 'table' ||
          rawFormat === 'graph' ||
          rawFormat === 'json' ||
          rawFormat === 'auto'
            ? rawFormat
            : config.cli.defaultFormat
        const presented = result.ok
          ? presentCliOutput(rawText, {
              format,
              maxChars: config.cli.maxOutputChars,
            })
          : { text: rawText || `(exit ${result.exitCode})`, data: undefined }
        return toTextResult(presented.text || `(exit ${result.exitCode})`, {
          ok: result.ok,
          exitCode: result.exitCode,
          command: inv.verb,
          target: inv.target,
          contractSource: contract.source,
          approvedWrite,
          format,
          data: presented.data,
        })
      } finally {
        if (tempDir) {
          try {
            rmSync(tempDir, { recursive: true, force: true })
          } catch {
            // Best-effort cleanup; never mask the real tool result on Windows EBUSY/EPERM.
          }
        }
      }
    },
  }
}
