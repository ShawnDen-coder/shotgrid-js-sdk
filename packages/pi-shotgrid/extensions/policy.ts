import { DEFAULT_CONFIG, type GuardPolicyConfig } from './config.ts'
import { FALLBACK_CONTRACT } from './contract.ts'
import { type GuardError, GuardErrors } from './errors.ts'
import { ENV_ASSIGNMENT_RE, extractShotGridInvocations } from './invocation.ts'
import { tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, GuardDecision, GuardState, ShotGridInvocation } from './types.ts'

const PWSH_ENV_ASSIGNMENT_RE = /^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i
const SHOTGRID_MENTION_RE =
  /\bshotgrid(?:\.exe|\.cmd)?\b|packages[\\/]+cli[\\/]+dist[\\/]+main\.js/i

function toBlockDecision(err: GuardError): GuardDecision {
  return { action: 'block', code: err.code, reason: err.toBlockResult().reason, hint: err.hint }
}

function isReadOnlyTruthy(rawValue: string): boolean {
  const value = unquote(rawValue.trim()).toLowerCase()
  return value === '1' || value === 'true'
}

export function isProtectedCall(
  inv: ShotGridInvocation,
  extraProtected: ReadonlySet<string>,
): boolean {
  // Fail-closed: unknown or extra configured verbs require read-only blocking or confirmation.
  return (
    inv.effect === 'write' ||
    inv.effect === 'destructive' ||
    inv.effect === 'unknown' ||
    extraProtected.has(inv.verb)
  )
}

export function isPreviewOnly(inv: ShotGridInvocation): boolean {
  return (inv.flags.validate || inv.flags.dryRun) && !inv.flags.yes
}

export type DirectCallDecision =
  | { action: 'executeRead' }
  | { action: 'askConfirm'; label: string }
  | { action: 'block'; error: GuardError }

/**
 * Shared single-call authorization kernel mirrored 1:1 in
 * `verification/lean/Model/PiShotgrid.lean` and `verification/tla/PiShotgrid.tla`.
 * Used by both the structured `shotgrid` tool and mutating slash commands.
 */
export function authorizeDirectCall(
  inv: ShotGridInvocation,
  state: GuardState,
  hasUI: boolean,
  contract: CliContract,
  policy: GuardPolicyConfig,
): DirectCallDecision {
  const extraProtected = new Set(policy.extraProtectedVerbs)
  if (!isProtectedCall(inv, extraProtected) || isPreviewOnly(inv)) {
    return { action: 'executeRead' }
  }
  const label = inv.target ? `${inv.verb} ${inv.target}` : inv.verb
  if (state.readOnly) {
    const hint = contract.diffVerbs.has(inv.verb) ? '-n --diff --json' : '-n --json'
    return { action: 'block', error: GuardErrors.readOnlyBlocked(label, hint) }
  }
  if (!hasUI) {
    return {
      action: 'block',
      error: GuardErrors.nonInteractiveBlocked(
        `Approval required for ShotGrid command "${label}".`,
      ),
    }
  }
  return { action: 'askConfirm', label }
}

function commandBasename(token: string): string {
  const normalized = unquote(token).replaceAll('\\', '/').toLowerCase()
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function skipLeadingEnv(tokens: string[]): string[] {
  let i = 0
  while (i < tokens.length) {
    if (tokens[i] === 'env' && i + 1 < tokens.length) {
      i += 1
      continue
    }
    if (!ENV_ASSIGNMENT_RE.test(tokens[i])) break
    i += 1
  }
  return tokens.slice(i)
}

function isOpaqueWrapperSegment(tokens: string[], policy: GuardPolicyConfig): boolean {
  const cmdTokens = skipLeadingEnv(tokens)
  if (cmdTokens.length < 2) return false

  const head = commandBasename(cmdTokens[0])
  const rest = cmdTokens.slice(1)
  if (!rest.some((token) => SHOTGRID_MENTION_RE.test(token))) return false

  if (policy.alwaysOpaqueCommands.includes(head)) return true

  const wrapperFlags = Object.hasOwn(policy.shellFlagWrappers, head)
    ? policy.shellFlagWrappers[head]
    : undefined
  if (!wrapperFlags) return false
  const flagSet = new Set(wrapperFlags.map((flag) => flag.toLowerCase()))
  return rest.some((token) => flagSet.has(token.toLowerCase()))
}

/**
 * Checks each tokenized statement segment for dynamic/nested shell wrappers
 * referencing ShotGrid. Inspecting per-segment avoids false positives on
 * harmless messages like `echo "eval shotgrid"` or `git commit -m "..."`.
 */
export function hasOpaqueShotGridWrapper(
  command: string,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
): boolean {
  return tokenizeShellCommand(command).some((tokens) => isOpaqueWrapperSegment(tokens, policy))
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

/**
 * Evaluates a bash command string against the current guard state,
 * dynamic CLI contract, and configurable policy.
 */
export function evaluateToolCall(
  command: string,
  state: GuardState,
  contract: CliContract = FALLBACK_CONTRACT,
  preParsed?: ShotGridInvocation[],
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
): GuardDecision {
  if (hasOpaqueShotGridWrapper(command, policy)) {
    return toBlockDecision(GuardErrors.opaqueShellWrapper())
  }
  if (state.readOnly && detectReadOnlyDisableEnv(command)) {
    return toBlockDecision(GuardErrors.readOnlyOverride())
  }

  const extraProtected = new Set(policy.extraProtectedVerbs)
  const calls = preParsed ?? extractShotGridInvocations(command, contract, policy)
  const protectedCalls = calls.filter(
    (inv) => isProtectedCall(inv, extraProtected) && !isPreviewOnly(inv),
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
