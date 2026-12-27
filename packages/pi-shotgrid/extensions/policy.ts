import { DEFAULT_CONFIG, type GuardPolicyConfig } from './config.ts'
import { FALLBACK_CONTRACT } from './contract.ts'
import { type GuardError, GuardErrors } from './errors.ts'
import {
  ENV_ASSIGNMENT_RE,
  extractShotGridInvocations,
  normalizeBasename,
  stripLeadingPrefixes,
} from './invocation.ts'
import { collectCommandTexts, tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, GuardDecision, GuardState, ShotGridInvocation } from './types.ts'

const PWSH_ENV_ASSIGNMENT_RE = /^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i
const SHOTGRID_MENTION_RE =
  /\bshotgrid(?:\.exe|\.cmd)?\b|packages[\\/]+cli[\\/]+dist[\\/]+main\.js/i

function toBlockDecision(err: GuardError): GuardDecision {
  return { action: 'block', code: err.code, reason: err.toBlockResult().reason }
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
  return normalizeBasename(token).toLowerCase()
}

function matchesWrapperFlag(token: string, configuredFlags: readonly string[]): boolean {
  const lower = token.toLowerCase()
  const eq = lower.indexOf('=')
  const name = eq >= 0 ? lower.slice(0, eq) : lower
  for (const rawFlag of configuredFlags) {
    const flag = rawFlag.toLowerCase()
    if (name === flag) return true
    if (flag.startsWith('-') && !flag.startsWith('--') && flag.length === 2) {
      const letter = flag[1]
      // Combined POSIX short flags like `-lc` / `-ec` or attached value like `-e"..."` / `-c"..."`.
      if (lower.startsWith(flag) && lower.length > 2) return true
      if (/^-[a-z]+$/.test(lower) && lower.endsWith(letter)) return true
    } else if (
      flag.startsWith('/') &&
      flag.length === 2 &&
      lower.startsWith(flag) &&
      lower.length > 2
    ) {
      // Attached Windows cmd flag like `/c"shotgrid ..."`.
      return true
    }
  }
  return false
}

function getShellWrapperFlags(head: string, policy: GuardPolicyConfig): string[] | undefined {
  for (const [key, flags] of Object.entries(policy.shellFlagWrappers)) {
    if (key.toLowerCase() === head) return flags
  }
  return undefined
}

function isOpaqueWrapperSegment(tokens: string[], policy: GuardPolicyConfig): boolean {
  const { tokens: cmdTokens, splitStringArgs } = stripLeadingPrefixes(tokens)
  if (splitStringArgs.some((arg) => SHOTGRID_MENTION_RE.test(arg))) return true
  if (cmdTokens.length < 2) return false

  const rawHead = commandBasename(cmdTokens[0])
  const head = process.platform === 'win32' ? rawHead : rawHead.replaceAll('\\', '')
  const rest = cmdTokens.slice(1)
  if (!rest.some((token) => SHOTGRID_MENTION_RE.test(token))) return false

  if (policy.alwaysOpaqueCommands.some((cmd) => cmd.toLowerCase() === head)) return true

  const wrapperFlags = getShellWrapperFlags(head, policy)
  if (!wrapperFlags) return false
  return rest.some((token) => matchesWrapperFlag(token, wrapperFlags))
}

function isPipedInterpreterSegment(tokens: string[], policy: GuardPolicyConfig): boolean {
  const { tokens: cmdTokens } = stripLeadingPrefixes(tokens)
  if (cmdTokens.length === 0) return false
  const rawHead = commandBasename(cmdTokens[0])
  const head = process.platform === 'win32' ? rawHead : rawHead.replaceAll('\\', '')
  const wrapperFlags = getShellWrapperFlags(head, policy)
  if (!wrapperFlags) return false
  const rest = cmdTokens.slice(1)
  if (rest.length === 0) return true
  // Detect piped stdin flags such as `bash -s`, `sh -e`, `pwsh -NoProfile -`, `node -`.
  if (rest.includes('-') || rest.includes('-s')) return true
  return (
    rest.every((token) => token.startsWith('-')) &&
    !rest.some((t) => matchesWrapperFlag(t, wrapperFlags))
  )
}

/**
 * Checks each tokenized statement segment (including command substitutions) for
 * dynamic/nested shell wrappers or piped interpreters referencing ShotGrid.
 * Inspecting per-segment avoids false positives on harmless messages like
 * `echo "eval shotgrid"` or `git commit -m "..."`.
 */
export function hasOpaqueShotGridWrapper(
  command: string,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
): boolean {
  for (const text of collectCommandTexts(command)) {
    const segments = tokenizeShellCommand(text)
    if (segments.some((tokens) => isOpaqueWrapperSegment(tokens, policy))) return true

    // Detect piping ShotGrid text into a shell/interpreter (e.g. `echo "shotgrid delete ..." | bash`).
    const mentionsShotGrid = SHOTGRID_MENTION_RE.test(text)
    if (mentionsShotGrid && segments.length >= 2) {
      for (let i = 1; i < segments.length; i += 1) {
        if (isPipedInterpreterSegment(segments[i], policy)) return true
      }
    }
  }
  return false
}

export function detectReadOnlyDisableEnv(command: string): boolean {
  for (const text of collectCommandTexts(command)) {
    for (const tokens of tokenizeShellCommand(text)) {
      const pwshMatch = PWSH_ENV_ASSIGNMENT_RE.exec(tokens.join(' ').trim())
      if (
        pwshMatch?.[1].toUpperCase() === 'SHOTGRID_READ_ONLY' &&
        !isReadOnlyTruthy(pwshMatch[2])
      ) {
        return true
      }

      const {
        tokens: cmdTokens,
        envOverrides,
        unsetVars,
        clearedEnvironment,
      } = stripLeadingPrefixes(tokens)
      if (clearedEnvironment) return true
      if (unsetVars.some((name) => name.toUpperCase() === 'SHOTGRID_READ_ONLY')) {
        return true
      }
      for (const [key, value] of Object.entries(envOverrides)) {
        if (key.toUpperCase() === 'SHOTGRID_READ_ONLY' && !isReadOnlyTruthy(value)) {
          return true
        }
      }

      if (
        cmdTokens[0] === 'unset' &&
        cmdTokens.slice(1).some((name) => name.toUpperCase() === 'SHOTGRID_READ_ONLY')
      ) {
        return true
      }

      if (cmdTokens[0] === 'export') {
        for (const token of cmdTokens.slice(1)) {
          const match = ENV_ASSIGNMENT_RE.exec(token)
          if (
            match &&
            match[1].toUpperCase() === 'SHOTGRID_READ_ONLY' &&
            !isReadOnlyTruthy(match[2])
          ) {
            return true
          }
        }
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
