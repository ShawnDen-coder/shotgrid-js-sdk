import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FALLBACK_CONTRACT } from './contract.ts'
import { stripControlChars } from './shell.ts'
import type {
  CliContract,
  PreviewEnvelope,
  PreviewExecutionResult,
  ShotGridInvocation,
} from './types.ts'

const execFileAsync = promisify(execFile)
const SUBSTITUTION_RE = /\$\(|`/
const STRIPPED_PREVIEW_FLAGS = new Set([
  '-y',
  '--yes',
  '-q',
  '--quiet',
  '-n',
  '--dry-run',
  '--diff',
  '--json',
  '--validate',
])

/**
 * Builds an argv array to preview a mutating ShotGrid command safely using
 * `-n --diff --json` (for update/revive) or `-n --json` (for create/delete).
 * Returns null if the command reads stdin or contains dynamic substitutions.
 */
export function buildPreviewArgs(
  inv: ShotGridInvocation,
  contract: CliContract = FALLBACK_CONTRACT,
): string[] | null {
  if (
    inv.flags.inputUsesStdin ||
    SUBSTITUTION_RE.test(inv.rawSegment) ||
    !contract.dryRunVerbs.has(inv.verb)
  ) {
    return null
  }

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
    if (STRIPPED_PREVIEW_FLAGS.has(arg)) continue
    if (arg === '-o' || arg === '--output') {
      i += 1
      continue
    }
    if (arg.startsWith('-o=') || arg.startsWith('--output=')) continue

    if (arg.startsWith('-') && !arg.startsWith('--') && arg.length > 2 && !/^-[0-9]+$/.test(arg)) {
      const stripped = arg.slice(1).replaceAll('y', '').replaceAll('n', '').replaceAll('q', '')
      if (stripped.length > 0) out.push(`-${stripped}`)
      continue
    }

    out.push(arg)
  }

  out.push('-n')
  if (contract.diffVerbs.has(inv.verb)) out.push('--diff')
  out.push('--json')
  return out
}

export async function runPreview(
  inv: ShotGridInvocation,
  cwd: string,
  contract: CliContract = FALLBACK_CONTRACT,
): Promise<PreviewExecutionResult | null> {
  const args = buildPreviewArgs(inv, contract)
  if (!args) return null

  try {
    const { stdout, stderr } = await execFileAsync(inv.executable, args, {
      cwd,
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, SHOTGRID_READ_ONLY: '1', NO_COLOR: '1' },
    })
    return { ok: true, exitCode: 0, stdout, stderr }
  } catch (err) {
    const error = err as {
      code?: number | string
      stdout?: string
      stderr?: string
      message?: string
    }
    return {
      ok: false,
      exitCode: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
      error: error.message,
    }
  }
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
  const lines = [header]
  if (data.target?.type && data.target?.id !== undefined) {
    lines.push(`Target: ${data.target.type}/${data.target.id}`)
  }

  if (Array.isArray(data.diff) && data.diff.length > 0) {
    lines.push('Planned changes:')
    for (const entry of data.diff) {
      const modeTag = entry.mode ? ` [${entry.mode}]` : ''
      lines.push(
        `  - ${entry.field ?? 'field'}${modeTag}: ${formatDiffValue(entry.observed)} -> ${formatDiffValue(entry.proposed)}`,
      )
    }
    return stripControlChars(lines.join('\n'))
  }

  if (data.data && Object.keys(data.data).length > 0) {
    lines.push('Planned fields:')
    for (const [key, value] of Object.entries(data.data)) {
      lines.push(`  - ${key}: ${formatDiffValue(value)}`)
    }
    return stripControlChars(lines.join('\n'))
  }

  if (data.plan) {
    lines.push(`Plan: ${formatDiffValue(data.plan)}`)
    return stripControlChars(lines.join('\n'))
  }

  return null
}

function parseEnvelope(raw: string): PreviewEnvelope | null {
  if (!raw.trim().startsWith('{')) return null
  try {
    return JSON.parse(raw) as PreviewEnvelope
  } catch {
    return null
  }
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
  if (!result) {
    return `${header}\n(Preview skipped: command reads from stdin or cannot be safely replayed.)\nCommand: ${stripControlChars(inv.rawSegment)}`
  }

  const envelope = parseEnvelope(result.ok ? result.stdout : result.stderr || result.stdout)
  if (envelope?.ok === false && envelope.error) {
    const lines = [
      header,
      `Preview failed [${envelope.error.code ?? 'ERROR'}]: ${stripControlChars(envelope.error.message ?? 'Unknown error')}`,
    ]
    if (envelope.error.hint) lines.push(`Hint: ${stripControlChars(envelope.error.hint)}`)
    return lines.join('\n')
  }

  const formattedSuccess =
    envelope?.ok === true && envelope.data ? formatSuccessEnvelope(header, envelope.data) : null
  if (formattedSuccess) return formattedSuccess

  const fallback = stripControlChars((result.error ?? result.stderr ?? result.stdout).trim())
  const clipped = fallback.length > 600 ? `${fallback.slice(0, 597)}...` : fallback
  return `${header}\nPreview exit ${result.exitCode}: ${clipped || '(no output)'}`
}
