import { FALLBACK_CONTRACT } from './contract.ts'
import { type GuardError, GuardErrors } from './errors.ts'
import { ENV_ASSIGNMENT_RE, extractShotGridInvocations } from './invocation.ts'
import { tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, GuardDecision, GuardState, ShotGridInvocation } from './types.ts'

const PWSH_ENV_ASSIGNMENT_RE = /^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i
const SHOTGRID_MENTION_RE =
  /\bshotgrid(?:\.exe|\.cmd)?\b|packages[\\/]+cli[\\/]+dist[\\/]+main\.js/i

const ALWAYS_OPAQUE_COMMANDS = new Set([
  'eval',
  'iex',
  'invoke-expression',
  'xargs',
  'start-process',
  'invoke-command',
  'icm',
])

const SHELL_FLAG_WRAPPERS = new Map<string, Set<string>>([
  ['bash', new Set(['-c'])],
  ['sh', new Set(['-c'])],
  ['zsh', new Set(['-c'])],
  ['dash', new Set(['-c'])],
  ['cmd', new Set(['/c'])],
  ['cmd.exe', new Set(['/c'])],
  ['pwsh', new Set(['-c', '-command', '-encodedcommand', '-enc'])],
  ['pwsh.exe', new Set(['-c', '-command', '-encodedcommand', '-enc'])],
  ['powershell', new Set(['-c', '-command', '-encodedcommand', '-enc'])],
  ['powershell.exe', new Set(['-c', '-command', '-encodedcommand', '-enc'])],
  ['node', new Set(['-e', '--eval', '-p', '--print'])],
  ['node.exe', new Set(['-e', '--eval', '-p', '--print'])],
  ['python', new Set(['-c'])],
  ['python3', new Set(['-c'])],
  ['python.exe', new Set(['-c'])],
  ['perl', new Set(['-e'])],
  ['ruby', new Set(['-e'])],
])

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

function isOpaqueWrapperSegment(tokens: string[]): boolean {
  const cmdTokens = skipLeadingEnv(tokens)
  if (cmdTokens.length < 2) return false

  const head = commandBasename(cmdTokens[0])
  const rest = cmdTokens.slice(1)
  if (!rest.some((token) => SHOTGRID_MENTION_RE.test(token))) return false

  if (ALWAYS_OPAQUE_COMMANDS.has(head)) return true

  const flags = SHELL_FLAG_WRAPPERS.get(head)
  if (!flags) return false
  return rest.some((token) => flags.has(token.toLowerCase()))
}

/**
 * Checks each tokenized statement segment for dynamic/nested shell wrappers
 * referencing ShotGrid. Inspecting per-segment avoids false positives on
 * harmless messages like `echo "eval shotgrid"` or `git commit -m "..."`.
 */
export function hasOpaqueShotGridWrapper(command: string): boolean {
  return tokenizeShellCommand(command).some(isOpaqueWrapperSegment)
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
  preParsed?: ShotGridInvocation[],
): GuardDecision {
  if (hasOpaqueShotGridWrapper(command)) return toBlockDecision(GuardErrors.opaqueShellWrapper())
  if (state.readOnly && detectReadOnlyDisableEnv(command)) {
    return toBlockDecision(GuardErrors.readOnlyOverride())
  }

  const calls = preParsed ?? extractShotGridInvocations(command, contract)
  const protectedCalls = calls.filter((inv) => isProtectedEffect(inv.effect) && !isPreviewOnly(inv))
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
