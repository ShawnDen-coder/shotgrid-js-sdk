import { CliErrors } from './errors.js'
import type { Effect, ExecutionMode, PolicyDecision } from './types.js'

export function truthyEnv(value: string | undefined): boolean {
  if (!value) return false
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

/**
 * Pure policy function isomorphic to verification/lean/Model/Cli.lean `plan`
 * and verification/tla/Cli.tla `Plan` across all 192 combinations.
 */
export function planPolicy(
  effect: Effect,
  mode: ExecutionMode,
  readOnly: boolean,
  confirmed: boolean,
  interactive: boolean,
  cancelled: boolean,
): PolicyDecision {
  if (cancelled) return 'reject'
  switch (mode) {
    case 'validate':
      return 'localOnly'
    case 'dryRun':
      return effect === 'read' ? 'reject' : 'localOnly'
    case 'diff':
      return effect === 'write' ? 'fetch' : 'reject'
    case 'execute':
      if (effect === 'read') return 'fetch'
      if (readOnly) return 'reject'
      if (confirmed) return 'send'
      if (interactive) return 'prompt'
      return 'reject'
  }
}

export function resolveExecutionMode(flags: {
  validate?: boolean
  dryRun?: boolean
  diff?: boolean
}): ExecutionMode {
  if (flags.validate && flags.dryRun)
    throw CliErrors.invalidInput('Do not combine --validate with --dry-run (-n).', 'dryRun')
  if (flags.diff && !flags.dryRun)
    throw CliErrors.invalidInput('Pass --dry-run (-n) together with --diff.', 'diff')
  if (flags.validate) return 'validate'
  if (flags.dryRun && flags.diff) return 'diff'
  if (flags.dryRun) return 'dryRun'
  return 'execute'
}

export async function authorizeExecution(options: {
  effect: Effect
  mode: ExecutionMode
  supportsDiff?: boolean
  readOnly: boolean
  confirmed: boolean
  interactive: boolean
  signal: AbortSignal
  targetLabel: string
  prompt?: (question: string, secret?: boolean) => Promise<string>
}): Promise<'localOnly' | 'fetch' | 'send'> {
  const {
    effect,
    mode,
    supportsDiff = false,
    readOnly,
    confirmed,
    interactive,
    signal,
    targetLabel,
    prompt,
  } = options

  if (mode === 'diff' && !supportsDiff) {
    throw CliErrors.invalidInput(
      '--diff is only available for operations on an existing target record (update, revive). Use --dry-run (-n) instead.',
      'diff',
    )
  }

  const decision = planPolicy(
    effect,
    mode,
    readOnly,
    confirmed,
    Boolean(interactive && prompt),
    signal.aborted,
  )

  if (decision === 'reject') {
    signal.throwIfAborted()
    if (mode === 'dryRun' && effect === 'read')
      throw CliErrors.invalidInput('--dry-run (-n) is only supported on write commands.', 'dryRun')
    if (mode === 'diff')
      throw CliErrors.invalidInput('--diff is not supported for this command.', 'diff')
    if (readOnly) throw CliErrors.readOnly()
    throw CliErrors.confirmationRequired(targetLabel, effect === 'destructive')
  }

  if (decision === 'prompt') {
    if (!prompt) throw CliErrors.confirmationRequired(targetLabel, effect === 'destructive')
    const verb = effect === 'destructive' ? 'Retire' : 'Apply changes to'
    const answer = (await prompt(`${verb} ${targetLabel}? [y/N]: `)).trim().toLowerCase()
    if (answer !== 'y' && answer !== 'yes') {
      throw CliErrors.cancelled('Operation cancelled.', { outcome: 'not_attempted' })
    }
    signal.throwIfAborted()
    return 'send'
  }

  return decision
}
