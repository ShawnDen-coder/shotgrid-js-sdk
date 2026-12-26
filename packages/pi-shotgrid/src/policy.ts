import { FALLBACK_CONTRACT } from './contract.ts'
import { type GuardError, GuardErrors } from './errors.ts'
import { ENV_ASSIGNMENT_RE, extractShotGridInvocations } from './invocation.ts'
import { tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, GuardDecision, GuardState, ShotGridInvocation } from './types.ts'

const PWSH_ENV_ASSIGNMENT_RE = /^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i
const DYNAMIC_SHELL_RE = /\b(?:eval|iex|invoke-expression)\b/i
const NESTED_SHELL_RE = /\b(?:bash|sh|zsh|dash|pwsh|powershell|cmd)(?:\.exe)?\b/i
const NESTED_SHELL_FLAG_RE = /(?:^|\s)(?:-c|\/c|-command|-encodedcommand|-enc)\b/i
const SHOTGRID_MENTION_RE =
  /\bshotgrid(?:\.exe|\.cmd)?\b|packages[\\/]+cli[\\/]+dist[\\/]+main\.js/i

function toBlockDecision(err: GuardError): GuardDecision {
  return { action: 'block', code: err.code, reason: err.toBlockResult().reason, hint: err.hint }
}

function isReadOnlyTruthy(rawValue: string): boolean {
  const value = unquote(rawValue.trim()).toLowerCase()
  return value === '1' || value === 'true'
}

function isProtectedEffect(effect: ShotGridInvocation['effect']): boolean {
  // Fail-closed: unknown commands require read-only blocking or live confirmation.
  return effect === 'write' || effect === 'destructive' || effect === 'unknown'
}

export function hasOpaqueShotGridWrapper(command: string): boolean {
  if (!SHOTGRID_MENTION_RE.test(command)) return false
  return (
    DYNAMIC_SHELL_RE.test(command) ||
    (NESTED_SHELL_RE.test(command) && NESTED_SHELL_FLAG_RE.test(command))
  )
}

export function detectReadOnlyDisableEnv(command: string): boolean {
  for (const tokens of tokenizeShellCommand(command)) {
    const pwshMatch = PWSH_ENV_ASSIGNMENT_RE.exec(tokens.join(' ').trim())
    if (pwshMatch?.[1].toUpperCase() === 'SHOTGRID_READ_ONLY' && !isReadOnlyTruthy(pwshMatch[2])) {
      return true
    }
    for (const token of tokens) {
      const match = ENV_ASSIGNMENT_RE.exec(token)
      if (!match) break
      if (match[1].toUpperCase() === 'SHOTGRID_READ_ONLY' && !isReadOnlyTruthy(match[2])) {
        return true
      }
    }
  }
  return false
}

function isPreviewOnly(inv: ShotGridInvocation): boolean {
  return (inv.flags.validate || inv.flags.dryRun) && !inv.flags.yes
}

/**
 * Evaluates a bash command string against the current guard state and CLI contract.
 */
export function evaluateToolCall(
  command: string,
  state: GuardState,
  contract: CliContract = FALLBACK_CONTRACT,
): GuardDecision {
  if (hasOpaqueShotGridWrapper(command)) return toBlockDecision(GuardErrors.opaqueShellWrapper())
  if (state.readOnly && detectReadOnlyDisableEnv(command)) {
    return toBlockDecision(GuardErrors.readOnlyOverride())
  }

  const protectedCalls = extractShotGridInvocations(command, contract).filter(
    (inv) => isProtectedEffect(inv.effect) && !isPreviewOnly(inv),
  )
  if (protectedCalls.length === 0) return { action: 'allow' }

  if (state.readOnly) {
    const first = protectedCalls[0]
    const label = first.target ? `${first.verb} ${first.target}` : first.verb
    const previewHint = contract.diffVerbs.has(first.verb) ? '-n --diff --json' : '-n --json'
    return toBlockDecision(GuardErrors.readOnlyBlocked(label, previewHint))
  }

  const summary = protectedCalls
    .map((inv) => (inv.target ? `${inv.verb} ${inv.target}` : inv.verb))
    .join(', ')
  return {
    action: 'confirm',
    invocations: protectedCalls,
    reason: `Approval required for ShotGrid command(s): ${summary}`,
  }
}
