import { loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { extractShotGridInvocations } from './invocation.ts'
import { evaluateToolCall } from './policy.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
import type { GuardState, PiExtensionAPI, PiExtensionContext } from './types.ts'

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
  PiUIContext,
  PreviewDiffEntry,
  PreviewEnvelope,
  PreviewExecutionResult,
  ShotGridEffect,
  ShotGridFlags,
  ShotGridInvocation,
} from './types.ts'

const STATUS_KEY = 'shotgrid-guard'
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
    on: () => ({ message: 'ShotGrid guard: READ-ONLY enabled.', level: 'info', next: true }),
    off: () => ({
      message: 'ShotGrid guard: WRITE-APPROVAL enabled (writes require diff confirmation).',
      level: 'warning',
      next: false,
    }),
    '': () => ({
      message: `ShotGrid guard is currently ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}.`,
      level: 'info',
    }),
    status: () => ({
      message: `ShotGrid guard is currently ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}.`,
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

export default function shotgridGuardExtension(pi: PiExtensionAPI): void {
  const state: GuardState = {
    readOnly: true,
    projectId: undefined,
  }

  pi.on('session_start', (_event, ctx) => updateStatus(ctx, state))

  pi.on('before_agent_start', (event) => {
    const modeRule = state.readOnly
      ? 'READ-ONLY (writes blocked; use -n --diff --json to preview)'
      : 'WRITE-APPROVAL (every write/delete requires live user confirmation after diff preview)'
    const projectRule = state.projectId
      ? `-p ${state.projectId}`
      : 'none (specify -p <id> when scoping queries)'

    return {
      systemPrompt: [
        event.systemPrompt,
        '',
        'ShotGrid Guard Policy:',
        `- Mode: ${modeRule}`,
        `- Default project context: ${projectRule}`,
        '- Always pass --json to shotgrid commands.',
        '- Never retry exit code 7 (WRITE_OUTCOME_UNKNOWN); run the read-only recovery command instead.',
      ].join('\n'),
    }
  })

  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'bash') return undefined
    const command = event.input.command
    if (typeof command !== 'string' || command.length === 0) return undefined

    const initialCalls = extractShotGridInvocations(command)
    const contract =
      initialCalls.length > 0
        ? await loadCliContract(initialCalls[0].executable, initialCalls[0].prefixArgs, ctx.cwd)
        : undefined
    // Re-parse only when a dynamic contract with real option specs was loaded.
    const parsedCalls =
      contract?.source === 'dynamic' ? extractShotGridInvocations(command, contract) : initialCalls

    const decision = evaluateToolCall(command, state, contract, parsedCalls)
    if (decision.action === 'allow') return undefined
    if (decision.action === 'block') return { block: true, reason: decision.reason }

    if (!ctx.hasUI) return GuardErrors.nonInteractiveBlocked(decision.reason).toBlockResult()

    const previews: string[] = []
    for (const inv of decision.invocations) {
      const result = await runPreview(inv, ctx.cwd, contract)
      previews.push(formatPreviewSummary(inv, result))
    }

    const confirmed = await ctx.ui.confirm(
      'ShotGrid Write Approval',
      `${previews.join('\n\n')}\n\nExecute this command?`,
    )
    return confirmed ? undefined : GuardErrors.userRejected().toBlockResult()
  })

  pi.registerCommand('sg-ro', {
    description: 'Toggle ShotGrid guard read-only mode: /sg-ro [on|off|status]',
    handler: (args, ctx) => handleReadOnlyCommand(args, ctx, state),
  })

  pi.registerCommand('sg-project', {
    description: 'Set or clear default ShotGrid project id: /sg-project <id|clear>',
    handler: (args, ctx) => handleProjectCommand(args, ctx, state),
  })

  pi.registerCommand('sg-status', {
    description: 'Show ShotGrid guard mode and project context',
    handler: (_args, ctx) => {
      ctx.ui.notify(
        `ShotGrid guard: ${state.readOnly ? 'READ-ONLY' : 'WRITE-APPROVAL'}, project: ${state.projectId ?? 'none'}.`,
        'info',
      )
    },
  })
}
