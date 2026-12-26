import { executeSlashCliCommand } from './commands.ts'
import {
  resolveConfig,
  type ShotGridExtensionConfig,
  type ShotGridExtensionConfigOverrides,
} from './config.ts'
import { loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { extractShotGridInvocations } from './invocation.ts'
import { evaluateToolCall } from './policy.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
import { createShotGridTool } from './tool.ts'
import type { GuardState, PiExtensionAPI, PiExtensionContext } from './types.ts'

export {
  buildSlashCliArgs,
  executeSlashCliCommand,
} from './commands.ts'
export {
  DEFAULT_CONFIG,
  type GuardCliConfig,
  type GuardPolicyConfig,
  resolveConfig,
  type ShotGridExtensionConfig,
  type ShotGridExtensionConfigOverrides,
  type ShotGridSlashCommandSpec,
} from './config.ts'
export {
  formatCellValue,
  type PresentationFormat,
  presentCliOutput,
  renderRecordCard,
  renderRecordsTable,
  renderRelationGraph,
} from './present.ts'
export { createShotGridTool } from './tool.ts'
export type {
  CliContract,
  GuardDecision,
  GuardErrorCode,
  GuardState,
  PiBeforeAgentStartEvent,
  PiExtensionAPI,
  PiExtensionContext,
  PiToolCallEvent,
  PiToolCallResult,
  PiToolDefinition,
  PiToolResult,
  PiUIContext,
  PreviewDiffEntry,
  PreviewEnvelope,
  PreviewExecutionResult,
  ShotGridEffect,
  ShotGridFlags,
  ShotGridInvocation,
} from './types.ts'

const STATUS_KEY = 'shotgrid'
const CLEAR_TOKENS = new Set(['clear', 'none'])
const POSITIVE_INT_RE = /^[1-9]\d*$/

function renderStatusText(state: GuardState): string {
  const mode = state.readOnly ? 'RO' : 'RW'
  return state.projectId ? `SG:${mode} p:${state.projectId}` : `SG:${mode}`
}

function updateStatus(ctx: PiExtensionContext, state: GuardState): void {
  if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, renderStatusText(state))
}

function handleReadOnlyCommand(args: string, ctx: PiExtensionContext, state: GuardState): void {
  const sub = args.trim().toLowerCase()
  const actions: Record<
    string,
    () => { message: string; level: 'info' | 'warning'; next?: boolean }
  > = {
    on: () => ({ message: 'ShotGrid mode: READ-ONLY enabled.', level: 'info', next: true }),
    off: () => ({
      message: 'ShotGrid mode: WRITE-APPROVAL enabled (writes require diff confirmation).',
      level: 'warning',
      next: false,
    }),
    '': () => ({
      message: `ShotGrid mode is currently ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}.`,
      level: 'info',
    }),
    status: () => ({
      message: `ShotGrid mode is currently ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}.`,
      level: 'info',
    }),
  }

  const action = Object.hasOwn(actions, sub) ? actions[sub] : undefined
  if (!action) {
    ctx.ui.notify('Usage: /sg-ro [on|off|status]', 'warning')
    return
  }

  const result = action()
  if (result.next !== undefined) state.readOnly = result.next
  ctx.ui.notify(result.message, result.level)
  updateStatus(ctx, state)
}

function handleProjectCommand(args: string, ctx: PiExtensionContext, state: GuardState): void {
  const value = args.trim().toLowerCase()
  if (!value) {
    ctx.ui.notify(
      state.projectId
        ? `Default ShotGrid project: ${state.projectId}`
        : 'No default ShotGrid project set.',
      'info',
    )
    return
  }
  if (CLEAR_TOKENS.has(value)) {
    state.projectId = undefined
    ctx.ui.notify('Cleared default ShotGrid project.', 'info')
    updateStatus(ctx, state)
    return
  }
  if (!POSITIVE_INT_RE.test(value)) {
    ctx.ui.notify('Usage: /sg-project <positive-integer-id|clear>', 'warning')
    return
  }
  state.projectId = Number(value)
  ctx.ui.notify(`Default ShotGrid project set to ${state.projectId}.`, 'info')
  updateStatus(ctx, state)
}

export default function shotgridExtension(
  pi: PiExtensionAPI,
  configOverrides: ShotGridExtensionConfigOverrides = {},
): void {
  let config: ShotGridExtensionConfig = resolveConfig(configOverrides)
  const state: GuardState = {
    readOnly: config.policy.defaultReadOnly,
    projectId: config.policy.defaultProjectId,
  }

  const refreshConfigFromCwd = (cwd: string) => {
    const resolved = resolveConfig(configOverrides, { cwd })
    const initializedProject = state.projectId === config.policy.defaultProjectId
    config = resolved
    if (initializedProject && state.projectId === undefined) {
      state.projectId = config.policy.defaultProjectId
    }
  }

  // Register first-class structured `shotgrid` tool when supported by host.
  if (typeof pi.registerTool === 'function') {
    pi.registerTool(createShotGridTool(() => config, state))
  }

  pi.on('session_start', (_event, ctx) => {
    refreshConfigFromCwd(ctx.cwd)
    state.readOnly = config.policy.defaultReadOnly
    state.projectId = config.policy.defaultProjectId
    updateStatus(ctx, state)
  })

  pi.on('before_agent_start', (event) => {
    const modeRule = state.readOnly
      ? 'READ-ONLY (writes blocked; use -n --diff --json to preview)'
      : 'WRITE-APPROVAL (every write/delete requires live user confirmation after diff preview)'
    const projectRule = state.projectId
      ? `-p ${state.projectId}`
      : 'none (specify -p <id> when scoping queries)'
    const commandList = config.slashCommands.map((cmd) => `/${cmd.name}`).join(', ')

    return {
      systemPrompt: [
        event.systemPrompt,
        '',
        'ShotGrid CLI Plugin:',
        `- CLI executable: ${config.cli.executable}`,
        `- Mode: ${modeRule}`,
        `- Default project context: ${projectRule}`,
        `- Slash commands for the user: ${commandList}`,
        '- Prefer the structured `shotgrid` tool over `bash` for all ShotGrid operations (avoids shell quoting bugs and applies project/approval policy automatically).',
        '- Records render as Markdown tables by default; pass `format: "graph"` when explaining relationships between ShotGrid entities (emits a Mermaid flowchart).',
        '- Prefer `entities` and `explain` before constructing filters or writes.',
        '- Never retry exit code 7 (WRITE_OUTCOME_UNKNOWN); run the read-only recovery command instead.',
      ].join('\n'),
    }
  })

  // Keep bash interception active so direct shell invocations follow the same policy.
  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'bash') return undefined
    const command = event.input.command
    if (typeof command !== 'string' || command.length === 0) return undefined

    const initialCalls = extractShotGridInvocations(command, undefined, config.policy)
    const contract =
      initialCalls.length > 0
        ? await loadCliContract(
            initialCalls[0].executable,
            initialCalls[0].prefixArgs,
            ctx.cwd,
            undefined,
            {
              discoveryTimeoutMs: config.cli.discoveryTimeoutMs,
              inspectConcurrency: config.cli.inspectConcurrency,
            },
          )
        : undefined
    const parsedCalls =
      contract?.source === 'dynamic'
        ? extractShotGridInvocations(command, contract, config.policy)
        : initialCalls

    const decision = evaluateToolCall(command, state, contract, parsedCalls, config.policy)
    if (decision.action === 'allow') return undefined
    if (decision.action === 'block') return { block: true, reason: decision.reason }

    if (!ctx.hasUI) return GuardErrors.nonInteractiveBlocked(decision.reason).toBlockResult()

    const previews: string[] = []
    for (const inv of decision.invocations) {
      const result = await runPreview(
        inv,
        ctx.cwd,
        contract,
        config.policy,
        config.cli.commandTimeoutMs,
      )
      previews.push(formatPreviewSummary(inv, result))
    }

    const confirmed = await ctx.ui.confirm(
      'ShotGrid Write Approval',
      `${previews.join('\n\n')}\n\nExecute this command?`,
    )
    return confirmed ? undefined : GuardErrors.userRejected().toBlockResult()
  })

  // Register context & mode commands.
  pi.registerCommand('sg-ro', {
    description: 'Toggle ShotGrid read-only mode: /sg-ro [on|off|status]',
    handler: (args, ctx) => handleReadOnlyCommand(args, ctx, state),
  })
  pi.registerCommand('sg-project', {
    description: 'Set or clear default ShotGrid project id: /sg-project <id|clear>',
    handler: (args, ctx) => handleProjectCommand(args, ctx, state),
  })
  pi.registerCommand('sg-status', {
    description: 'Show ShotGrid CLI executable, mode, and project context',
    handler: (_args, ctx) => {
      ctx.ui.notify(
        `ShotGrid CLI: ${config.cli.executable}, mode: ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}, project: ${state.projectId ?? 'none'}.`,
        'info',
      )
    },
  })

  // Register full declarative ShotGrid CLI slash commands (read + approval-gated write).
  for (const spec of config.slashCommands) {
    pi.registerCommand(spec.name, {
      description: spec.description,
      handler: (args, ctx) => executeSlashCliCommand(spec, args, ctx, state, config),
    })
  }
}
