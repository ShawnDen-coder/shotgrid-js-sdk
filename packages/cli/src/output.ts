import { styleText } from 'node:util'
import type { CliError } from './errors.js'
import type { ColorMode, CommandContext, DiffChange, OutputFormat, Recovery } from './types.js'

export type { ColorMode, DiffChange, OutputFormat }

export function installStdoutPipeGuard() {
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(0)
    throw error
  })
}

export function shouldUseColor(
  stream: Pick<NodeJS.WriteStream, 'isTTY'>,
  colorMode: ColorMode = 'auto',
  json = false,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (json || colorMode === 'never') return false
  if (colorMode === 'always') return true
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false
  if (env.TERM === 'dumb') return false
  return Boolean(stream.isTTY)
}

function paint(enabled: boolean, format: Parameters<typeof styleText>[0], text: string): string {
  return enabled ? styleText(format, text) : text
}

// Escape ASCII C0/DEL/C1 control characters from untrusted remote ShotGrid text
// so record values can never inject terminal escape sequences.
export function sanitizeInline(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      out += `\\x${code.toString(16).padStart(2, '0')}`
    } else out += ch
  }
  return out
}

function isEntityRef(value: unknown): value is { type: string; id: number; name?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).type === 'string' &&
    typeof (value as Record<string, unknown>).id === 'number'
  )
}

export function formatLink(link: { type: string; id: number; name?: unknown }): string {
  const base = `${sanitizeInline(link.type)}/${link.id}`
  return typeof link.name === 'string' && link.name.trim()
    ? `${base} (${sanitizeInline(link.name)})`
    : base
}

export function formatCell(value: unknown, emptyPlaceholder = '-'): string {
  if (value === null || value === undefined) return emptyPlaceholder
  if (typeof value === 'string') return sanitizeInline(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (isEntityRef(value)) return formatLink(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return emptyPlaceholder
    if (value.every(isEntityRef)) return value.map(formatLink).join(', ')
    return sanitizeInline(
      value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', '),
    )
  }
  return sanitizeInline(JSON.stringify(value))
}

function resolveColumns(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
): string[] {
  return columns && columns.length > 0
    ? [...columns]
    : Array.from(new Set(rows.flatMap((row) => Object.keys(row))))
}

function maxLength(values: Iterable<number>, initial = 0): number {
  let max = initial
  for (const value of values) {
    if (value > max) max = value
  }
  return max
}

function getOwnCell(row: Record<string, unknown>, col: string): unknown {
  return Object.hasOwn(row, col) ? row[col] : undefined
}

export function renderTable(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
  options: { noHeaders?: boolean; color?: boolean; footer?: string } = {},
): string {
  if (rows.length === 0) return options.noHeaders ? '' : 'No matching records.'
  const cols = resolveColumns(rows, columns)
  const headers = cols.map((col) => sanitizeInline(col.toUpperCase()))
  const matrix = rows.map((row) => cols.map((col) => formatCell(getOwnCell(row, col), '-')))
  const widths = cols.map((_, idx) =>
    maxLength(
      matrix.map((line) => line[idx].length),
      options.noHeaders ? 0 : headers[idx].length,
    ),
  )
  const formatRow = (cells: readonly string[], header = false) => {
    const joined = cells
      .map((cell, idx) => (idx === cells.length - 1 ? cell : cell.padEnd(widths[idx])))
      .join('  ')
    return header ? paint(Boolean(options.color), 'bold', joined) : joined
  }
  const lines: string[] = []
  if (!options.noHeaders) lines.push(formatRow(headers, true))
  for (const line of matrix) lines.push(formatRow(line))
  if (options.footer && !options.noHeaders) {
    lines.push(paint(Boolean(options.color), 'dim', options.footer))
  }
  return lines.join('\n')
}

export function renderTsv(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
  options: { noHeaders?: boolean } = {},
): string {
  if (rows.length === 0) return ''
  const cols = resolveColumns(rows, columns)
  const lines: string[] = []
  if (!options.noHeaders) lines.push(cols.map((col) => sanitizeInline(col)).join('\t'))
  for (const row of rows) {
    lines.push(cols.map((col) => formatCell(getOwnCell(row, col), '')).join('\t'))
  }
  return lines.join('\n')
}

export function renderNames(rows: readonly Record<string, unknown>[]): string {
  return rows
    .map((row) => {
      if (typeof row.type === 'string' && typeof row.id === 'number')
        return `${sanitizeInline(row.type)}/${row.id}`
      if (typeof row.name === 'string') return sanitizeInline(row.name)
      if (typeof row.id === 'number') return String(row.id)
      return sanitizeInline(JSON.stringify(row))
    })
    .join('\n')
}

export function renderCard(
  record: Record<string, unknown>,
  options: { title?: string; color?: boolean } = {},
): string {
  const entries = Object.entries(record)
  const lines: string[] = []
  if (options.title) {
    lines.push(paint(Boolean(options.color), 'bold', sanitizeInline(options.title)))
  }
  if (entries.length === 0) return lines.join('\n') || '(empty)'
  const width = maxLength(entries.map(([key]) => sanitizeInline(key).length)) + 1
  for (const [key, value] of entries) {
    const label = `${sanitizeInline(key)}:`.padEnd(width)
    lines.push(`${paint(Boolean(options.color), 'cyan', label)}  ${formatCell(value, '-')}`)
  }
  return lines.join('\n')
}

export function formatCollection(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[],
  context: Pick<CommandContext, 'outputFormat' | 'noHeaders' | 'quiet' | 'colorStdout'>,
  options: { footer?: string; nameMapper?: (row: Record<string, unknown>) => string } = {},
): string {
  if (context.outputFormat === 'name' || context.quiet) {
    if (options.nameMapper) return rows.map(options.nameMapper).join('\n')
    return renderNames(rows)
  }
  if (context.outputFormat === 'tsv') {
    return renderTsv(rows, columns, { noHeaders: context.noHeaders })
  }
  if (context.outputFormat === 'card') {
    return (
      rows
        .map((row) =>
          renderCard(row, {
            title:
              typeof row.type === 'string' && typeof row.id === 'number'
                ? `${row.type}/${row.id}`
                : undefined,
            color: context.colorStdout,
          }),
        )
        .join('\n\n') || (context.noHeaders ? '' : 'No matching records.')
    )
  }
  return renderTable(rows, columns, {
    noHeaders: context.noHeaders,
    color: context.colorStdout,
    footer: options.footer,
  })
}

export function formatSingleRecord(
  record: Record<string, unknown>,
  context: Pick<CommandContext, 'outputFormat' | 'noHeaders' | 'quiet' | 'colorStdout'>,
  options: {
    ref: string
    defaultText?: string
    cardRecord?: Record<string, unknown>
    cardTitle?: string
    columns?: readonly string[]
  },
): string {
  if (context.quiet || context.outputFormat === 'name') return options.ref
  if (context.outputFormat === 'tsv')
    return renderTsv([record], options.columns, { noHeaders: context.noHeaders })
  if (context.outputFormat === 'table')
    return renderTable([record], options.columns, {
      noHeaders: context.noHeaders,
      color: context.colorStdout,
    })
  if (context.outputFormat === 'card' || options.defaultText === undefined) {
    return renderCard(options.cardRecord ?? record, {
      title: options.cardTitle,
      color: context.colorStdout,
    })
  }
  return options.defaultText
}

export function renderDiff(
  target: { type: string; id?: number },
  changes: readonly DiffChange[],
  options: { hasObserved: boolean; color?: boolean } = { hasObserved: false },
): string {
  const color = Boolean(options.color)
  const header = target.id ? `${target.type}/${target.id}` : target.type
  const lines = [
    paint(color, 'bold', `${options.hasObserved ? 'Diff' : 'Dry-run plan'} for ${header}:`),
  ]
  const width =
    maxLength(
      changes.map((c) => sanitizeInline(c.field).length),
      4,
    ) + 1
  for (const change of changes) {
    const label = `  ${sanitizeInline(change.field)}:`.padEnd(width + 2)
    const after = formatCell(change.proposed, 'null')
    if (!options.hasObserved) {
      const tag = change.operation === 'set' ? '=' : change.operation
      lines.push(`${label}  [${tag}] ${after}`)
      continue
    }
    const before = formatCell(change.observed, 'null')
    if (change.operation === 'add') {
      lines.push(`${label}  ${before}  ${paint(color, 'green', `+ add [${after}]`)}`)
    } else if (change.operation === 'remove') {
      lines.push(`${label}  ${before}  ${paint(color, 'red', `- remove [${after}]`)}`)
    } else {
      lines.push(`${label}  ${paint(color, 'red', before)} -> ${paint(color, 'green', after)}`)
    }
  }
  return lines.join('\n')
}

export function formatHumanError(
  failure: CliError,
  recovery: Recovery | undefined,
  color: boolean,
): string {
  const prefix = paint(color, 'red', `Error [${failure.code}]`)
  const location = failure.path ? ` (${sanitizeInline(failure.path)})` : ''
  const lines = [`${prefix}${location}: ${sanitizeInline(failure.message)}`]
  const cmdHint = recovery
    ? `shotgrid ${recovery.command.filter((part) => part !== '--json').join(' ')}`
    : undefined
  if (failure.hint && cmdHint && !failure.hint.includes('shotgrid ')) {
    lines.push(paint(color, 'dim', `Hint: ${sanitizeInline(failure.hint)} (${cmdHint})`))
  } else if (failure.hint) {
    lines.push(paint(color, 'dim', `Hint: ${sanitizeInline(failure.hint)}`))
  } else if (cmdHint) {
    lines.push(paint(color, 'dim', `Hint: Run '${sanitizeInline(cmdHint)}' for details.`))
  }
  return lines.join('\n')
}
