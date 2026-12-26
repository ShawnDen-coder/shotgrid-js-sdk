import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ShotGridExtensionConfig } from './config.ts'
import { execCliCommand, loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { parseShotGridInvocation } from './invocation.ts'
import { type PresentationFormat, presentCliOutput } from './present.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
import { stripControlChars } from './shell.ts'
import type { GuardState, PiExtensionContext, PiToolDefinition, PiToolResult } from './types.ts'

const PROJECT_SCOPED_VERBS = new Set(['entities', 'explain', 'find', 'summarize'])

function hasFlag(args: string[], names: string[]): boolean {
  return args.some((token) => names.some((name) => token === name || token.startsWith(`${name}=`)))
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function buildToolCliArgs(
  params: Record<string, unknown>,
  state: GuardState,
  config: ShotGridExtensionConfig,
): { cliArgs: string[]; verb: string; tempDir?: string } {
  const command = typeof params.command === 'string' ? params.command.trim() : ''
  const target = typeof params.target === 'string' ? params.target.trim() : ''
  const extraArgs = asStringArray(params.args)
  const dryRun = params.dryRun === true
  const diff = params.diff === true

  const commandParts = command ? command.split(/\s+/) : []
  const cliArgs = [...commandParts]
  if (target) cliArgs.push(target)
  cliArgs.push(...extraArgs)

  let tempDir: string | undefined
  if (params.input && typeof params.input === 'object' && !Array.isArray(params.input)) {
    tempDir = mkdtempSync(join(tmpdir(), 'pi-shotgrid-'))
    const inputPath = join(tempDir, 'input.json')
    writeFileSync(inputPath, JSON.stringify(params.input), 'utf8')
    cliArgs.push('-f', inputPath)
  }

  const verb = commandParts.join(' ')
  if (
    PROJECT_SCOPED_VERBS.has(verb) &&
    config.cli.autoApplyProject &&
    state.projectId !== undefined &&
    !tempDir &&
    !hasFlag(cliArgs, ['-p', '--project'])
  ) {
    cliArgs.push('-p', String(state.projectId))
  }

  if (verb === 'find' && !tempDir && !hasFlag(cliArgs, ['--limit'])) {
    cliArgs.push('--limit', String(config.cli.defaultFindLimit))
  }

  if (dryRun && !hasFlag(cliArgs, ['-n', '--dry-run'])) cliArgs.push('-n')
  if (diff && !hasFlag(cliArgs, ['--diff'])) cliArgs.push('--diff')
  if (!hasFlag(cliArgs, ['--json', '-o', '--output'])) cliArgs.push('--json')

  return { cliArgs, verb, tempDir }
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
    async execute(_toolCallId, params, _signal, _onUpdate, ctx: PiExtensionContext) {
      const config = getConfig()
      const { cliArgs, verb, tempDir } = buildToolCliArgs(params, state, config)

      try {
        if (!verb) {
          return toTextResult('Missing required "command" parameter.', { ok: false, exitCode: 2 })
        }

        const contract = await loadCliContract(
          config.cli.executable,
          config.cli.prefixArgs,
          ctx.cwd,
          undefined,
          {
            discoveryTimeoutMs: config.cli.discoveryTimeoutMs,
            inspectConcurrency: config.cli.inspectConcurrency,
          },
        )

        const inv = parseShotGridInvocation(
          [config.cli.executable, ...config.cli.prefixArgs, ...cliArgs],
          contract,
          config.policy,
        )
        if (!inv) {
          return toTextResult(`Unable to parse shotgrid invocation for command "${verb}".`, {
            ok: false,
            exitCode: 2,
          })
        }

        const extraProtected = new Set(config.policy.extraProtectedVerbs)
        const isProtected =
          inv.effect === 'write' ||
          inv.effect === 'destructive' ||
          inv.effect === 'unknown' ||
          extraProtected.has(inv.verb)
        const isPreview = (inv.flags.validate || inv.flags.dryRun) && !inv.flags.yes

        let approvedWrite = false
        if (isProtected && !isPreview) {
          if (state.readOnly) {
            const label = inv.target ? `${inv.verb} ${inv.target}` : inv.verb
            const hint = contract.diffVerbs.has(inv.verb) ? '-n --diff --json' : '-n --json'
            const err = GuardErrors.readOnlyBlocked(label, hint)
            return toTextResult(err.toBlockResult().reason, {
              ok: false,
              blocked: true,
              code: err.code,
              exitCode: 4,
            })
          }

          if (!ctx.hasUI) {
            const err = GuardErrors.nonInteractiveBlocked(
              `Approval required for ShotGrid command "${inv.verb}".`,
            )
            return toTextResult(err.toBlockResult().reason, {
              ok: false,
              blocked: true,
              code: err.code,
              exitCode: 4,
            })
          }

          const preview = await runPreview(
            inv,
            ctx.cwd,
            contract,
            config.policy,
            config.cli.commandTimeoutMs,
          )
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
        if (approvedWrite && !hasFlag(finalArgs, ['-y', '--yes'])) {
          finalArgs.push('-y')
        }

        const result = await execCliCommand(
          config.cli.executable,
          finalArgs,
          ctx.cwd,
          config.cli.commandTimeoutMs,
          { readOnly: !approvedWrite },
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
              maxChars: Math.max(config.cli.maxOutputChars, 4_000),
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
          rmSync(tempDir, { recursive: true, force: true })
        }
      }
    },
  }
}
