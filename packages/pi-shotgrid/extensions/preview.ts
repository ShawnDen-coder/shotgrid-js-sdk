import { DEFAULT_CONFIG, type GuardPolicyConfig } from './config.ts'
import { execCliCommand, FALLBACK_CONTRACT } from './contract.ts'
import { isKnownBoolCluster } from './invocation.ts'
import { insertFlagsBeforeTerminator, stripControlChars, stripInlineControlChars } from './shell.ts'
import type {
  CliContract,
  PreviewEnvelope,
  PreviewExecutionResult,
  ShotGridInvocation,
} from './types.ts'

const SHELL_EXPANSION_RE = /\$\(|`|\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[^}]*\})/

/**
 * Builds an argv array to preview a mutating ShotGrid command safely using
 * `-n --diff --json` (for diff-capable verbs) or `-n --json`.
 * Returns null if the command reads stdin, contains shell substitutions/expansions
 * (when parsed from a shell string), or the contract lacks dry-run support.
 */
export function buildPreviewArgs(
  inv: ShotGridInvocation,
  contract: CliContract = FALLBACK_CONTRACT,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
): string[] | null {
  if (
    inv.flags.inputUsesStdin ||
    (inv.fromShell && SHELL_EXPANSION_RE.test(inv.rawSegment)) ||
    !contract.dryRunVerbs.has(inv.verb)
  ) {
    return null
  }

  const strippedFlags = new Set(policy.previewStripFlags)
  const strippedClusterChars = new Set(
    policy.previewStripFlags
      .filter((flag) => flag.startsWith('-') && !flag.startsWith('--') && flag.length === 2)
      .map((flag) => flag[1]),
  )
  // Always strip -q as well so JSON preview envelopes are never silenced.
  strippedClusterChars.add('q')
  const out: string[] = [...inv.prefixArgs]
  let stopFlags = false

  for (let i = 0; i < inv.rawArgs.length; i += 1) {
    const arg = inv.rawArgs[i]

    if (stopFlags) {
      out.push(arg)
      continue
    }
    if (arg === '--') {
      stopFlags = true
      out.push(arg)
      continue
    }
    if (strippedFlags.has(arg)) continue
    if (arg === '-o' || arg === '--output') {
      i += 1
      continue
    }
    if (
      arg.startsWith('-o=') ||
      arg.startsWith('--output=') ||
      (arg.startsWith('-o') && !arg.startsWith('--') && arg.length > 2)
    ) {
      continue
    }

    if (isKnownBoolCluster(arg, policy.knownBoolClusterChars)) {
      const stripped = [...arg.slice(1)].filter((ch) => !strippedClusterChars.has(ch)).join('')
      if (stripped.length > 0) out.push(`-${stripped}`)
      continue
    }

    out.push(arg)
    // Preserve option values verbatim so e.g. `--set -y` does not strip the value token.
    if (contract.optionsWithValue.has(arg) && i + 1 < inv.rawArgs.length) {
      out.push(inv.rawArgs[i + 1])
      i += 1
    }
  }

  const previewFlags = contract.diffVerbs.has(inv.verb)
    ? ['-n', '--diff', '--json']
    : ['-n', '--json']
  insertFlagsBeforeTerminator(out, previewFlags)
  return out
}

export async function runPreview(
  inv: ShotGridInvocation,
  cwd: string,
  contract: CliContract = FALLBACK_CONTRACT,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
  timeoutMs = DEFAULT_CONFIG.cli.commandTimeoutMs,
  signal?: AbortSignal,
  trustedCli?: { executable: string; prefixArgs: string[] },
): Promise<PreviewExecutionResult | null> {
  const targetInv = trustedCli
    ? { ...inv, executable: trustedCli.executable, prefixArgs: trustedCli.prefixArgs }
    : inv
  const args = buildPreviewArgs(targetInv, contract, policy)
  if (!args) return null
  return execCliCommand(targetInv.executable, args, cwd, timeoutMs, { signal })
}

function formatDiffValue(value: unknown): string {
  if (value === undefined) return '(unset)'
  const text = JSON.stringify(value, (_key, v) =>
    typeof v === 'string' ? stripControlChars(v) : v,
  )
  return text.length <= 120 ? text : `${text.slice(0, 117)}...`
}

function formatSuccessEnvelope(
  header: string,
  data: NonNullable<PreviewEnvelope['data']>,
): string | null {
  if (!data.dryRun) return null

  const lines = [header]
  if (data.action) lines.push(`Action: ${data.action}`)
  if (data.target?.type) {
    const targetRef =
      data.target.id !== undefined ? `${data.target.type}/${data.target.id}` : data.target.type
    lines.push(`Target: ${targetRef}`)
  }

  if (Array.isArray(data.changes) && data.changes.length > 0) {
    lines.push('Planned changes:')
    for (const entry of data.changes) {
      lines.push(
        `  - ${stripInlineControlChars(entry.field)} [${stripInlineControlChars(entry.operation)}]: ${formatDiffValue(entry.observed)} -> ${formatDiffValue(entry.proposed)}`,
      )
    }
  }

  return stripControlChars(lines.join('\n'))
}

function parseEnvelope(raw: string): PreviewEnvelope | null {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as PreviewEnvelope
    } catch {
      // Fall through to line-by-line scan below in case warnings precede JSON.
    }
  }
  const lines = trimmed.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim()
    if (!line.startsWith('{')) continue
    try {
      return JSON.parse(line) as PreviewEnvelope
    } catch {
      // Continue scanning earlier lines.
    }
  }
  return null
}

/**
 * Formats a ShotGrid dry-run JSON output (or failure) into a concise,
 * ANSI-safe preview block for the user confirmation dialog.
 */
export function formatPreviewSummary(
  inv: ShotGridInvocation,
  result: PreviewExecutionResult | null,
): string {
  const header = `${inv.effect.toUpperCase()}: ${inv.verb}${inv.target ? ` ${inv.target}` : ''}`
  const toctouNote = inv.flags.hasInputFile
    ? '\nNote: -f/--input file is re-read when the command executes; ensure it is not modified.'
    : ''

  if (!result) {
    return `${header}\n(Preview skipped: command reads from stdin, uses dynamic substitutions, or lacks dry-run support.)\nCommand: ${stripInlineControlChars(inv.rawSegment)}${toctouNote}`
  }

  const envelope = result.ok
    ? parseEnvelope(result.stdout)
    : (parseEnvelope(result.stderr) ?? parseEnvelope(result.stdout))
  if (envelope?.ok === false && envelope.error) {
    const lines = [
      header,
      `Preview failed [${stripInlineControlChars(envelope.error.code ?? 'ERROR')}]: ${stripInlineControlChars(envelope.error.message ?? 'Unknown error')}`,
    ]
    if (envelope.error.hint) lines.push(`Hint: ${stripInlineControlChars(envelope.error.hint)}`)
    return `${lines.join('\n')}${toctouNote}`
  }

  const formattedSuccess =
    envelope?.ok === true && envelope.data ? formatSuccessEnvelope(header, envelope.data) : null
  if (formattedSuccess) return `${formattedSuccess}${toctouNote}`

  const fallback = stripControlChars((result.stderr || result.stdout || result.error || '').trim())
  const clipped = fallback.length > 600 ? `${fallback.slice(0, 597)}...` : fallback
  return `${header}\nPreview exit ${result.exitCode}: ${clipped || '(no output)'}${toctouNote}`
}
