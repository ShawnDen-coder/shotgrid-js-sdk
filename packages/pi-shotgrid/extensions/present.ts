import { clipOutput, stripControlChars, stripInlineControlChars } from './shell.ts'

export type PresentationFormat = 'auto' | 'table' | 'graph' | 'json'

interface EntityRef {
  type: string
  id: number
  name?: string
}

interface CliEnvelope {
  ok?: boolean
  data?: unknown
  meta?: {
    count?: number
    hasMore?: boolean | null
    nextOffset?: number | null
  }
}

const DEFAULT_CELL_MAX = 48

function asEntityRef(value: unknown): EntityRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.type !== 'string' || typeof rec.id !== 'number' || !Number.isInteger(rec.id)) {
    return null
  }
  const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : undefined
  return { type: rec.type, id: rec.id, name }
}

function formatEntityRef(ref: EntityRef): string {
  const base = `${ref.type}/${ref.id}`
  return ref.name ? `${base} (${stripControlChars(ref.name)})` : base
}

function escapeMarkdownCell(text: string): string {
  return stripControlChars(text).replaceAll('\r', '').replaceAll('\n', ' ').replaceAll('|', '\\|')
}

function clipText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  let end = Math.max(0, maxLen - 3)
  // Avoid cutting right after an odd number of escaping backslashes (e.g. leaving `\|` broken as `\...`).
  let backslashes = 0
  for (let i = end - 1; i >= 0 && text[i] === '\\'; i -= 1) backslashes += 1
  if (backslashes % 2 === 1 && end > 0) end -= 1
  return `${text.slice(0, end)}...`
}

export function formatCellValue(value: unknown, maxLen = DEFAULT_CELL_MAX): string {
  if (value === null || value === undefined) return '-'
  if (typeof value === 'string') return clipText(escapeMarkdownCell(value), maxLen)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)

  const ref = asEntityRef(value)
  if (ref) return clipText(escapeMarkdownCell(formatEntityRef(ref)), maxLen)

  if (Array.isArray(value)) {
    if (value.length === 0) return '-'
    const rendered = value.map((item) => {
      const itemRef = asEntityRef(item)
      if (itemRef) return formatEntityRef(itemRef)
      return typeof item === 'string' ? stripControlChars(item) : JSON.stringify(item)
    })
    return clipText(escapeMarkdownCell(rendered.join(', ')), maxLen)
  }

  return clipText(escapeMarkdownCell(JSON.stringify(value)), maxLen)
}

function collectColumns(rows: Array<Record<string, unknown>>): string[] {
  const seen = new Set<string>()
  const preferred = ['id', 'type', 'name', 'code', 'content', 'sg_status_list']
  for (const col of preferred) {
    if (rows.some((row) => Object.hasOwn(row, col))) seen.add(col)
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) seen.add(key)
  }
  return [...seen]
}

export function renderRecordsTable(
  rows: Array<Record<string, unknown>>,
  meta?: CliEnvelope['meta'],
): string {
  if (rows.length === 0) return '_No matching records._'

  const columns = collectColumns(rows)
  const header = `| ${columns.map((c) => escapeMarkdownCell(c)).join(' | ')} |`
  const divider = `| ${columns.map(() => '---').join(' | ')} |`
  const body = rows.map(
    (row) => `| ${columns.map((col) => formatCellValue(row[col])).join(' | ')} |`,
  )

  const lines = [header, divider, ...body]
  if (meta?.hasMore === true || meta?.hasMore === null) {
    lines.push('')
    lines.push(
      `_Showing ${rows.length} record(s); additional records may exist (increase \`--limit\` or use \`summarize\`)._`,
    )
  }
  return lines.join('\n')
}

export function renderRecordCard(record: Record<string, unknown>): string {
  const entries = Object.entries(record)
  if (entries.length === 0) return '_Empty record._'
  const lines = [
    '| field | value |',
    '| --- | --- |',
    ...entries.map(
      ([key, value]) => `| ${escapeMarkdownCell(key)} | ${formatCellValue(value, 120)} |`,
    ),
  ]
  return lines.join('\n')
}

function mermaidId(ref: EntityRef): string {
  const safeType = ref.type.replace(/[^A-Za-z0-9_]/g, '_')
  const safeId = ref.id < 0 ? `neg${Math.abs(ref.id)}` : String(ref.id)
  return `${safeType}_${safeId}`
}

function mermaidLabel(ref: EntityRef): string {
  const text = ref.name ? `${ref.type}/${ref.id} (${ref.name})` : `${ref.type}/${ref.id}`
  return stripControlChars(text).replaceAll('"', "'").replaceAll('\r', '').replaceAll('\n', ' ')
}

function collectRecords(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    )
  }
  if (data && typeof data === 'object') return [data as Record<string, unknown>]
  return []
}

/**
 * Generates a fenced Mermaid `flowchart LR` diagram capturing entity link
 * relationships across ShotGrid records. Returns `null` when no links exist.
 */
export function renderRelationGraph(data: unknown): string | null {
  const records = collectRecords(data)
  const nodes = new Map<string, string>()
  const edges = new Set<string>()

  const registerNode = (ref: EntityRef): string => {
    const id = mermaidId(ref)
    if (!nodes.has(id)) nodes.set(id, `${id}["${mermaidLabel(ref)}"]`)
    return id
  }

  for (const record of records) {
    const sourceRef = asEntityRef(record)
    if (!sourceRef) continue
    const sourceId = registerNode(sourceRef)

    for (const [field, value] of Object.entries(record)) {
      if (field === 'id' || field === 'type') continue
      const targets = Array.isArray(value)
        ? value.map(asEntityRef).filter((r): r is EntityRef => r !== null)
        : (() => {
            const single = asEntityRef(value)
            return single ? [single] : []
          })()

      for (const targetRef of targets) {
        const targetId = registerNode(targetRef)
        const edgeLabel = stripInlineControlChars(field).replaceAll('"', "'").replaceAll('|', '/')
        edges.add(`${sourceId} -->|"${edgeLabel}"| ${targetId}`)
      }
    }
  }

  if (edges.size === 0) return null

  return [
    '```mermaid',
    'flowchart LR',
    ...[...nodes.values()].map((n) => `  ${n}`),
    ...[...edges].map((e) => `  ${e}`),
    '```',
  ].join('\n')
}

function parseEnvelope(raw: string): CliEnvelope | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    return JSON.parse(trimmed) as CliEnvelope
  } catch {
    return null
  }
}

function isRecordArray(value: unknown): value is Array<Record<string, unknown>> {
  return (
    Array.isArray(value) &&
    value.every((item) => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
  )
}

/**
 * Formats ShotGrid CLI JSON stdout into human-readable Markdown tables and
 * optional Mermaid relationship flowcharts while returning parsed JSON data.
 */
export function presentCliOutput(
  rawStdout: string,
  options: { format?: PresentationFormat; maxChars?: number } = {},
): { text: string; data?: unknown } {
  const format = options.format ?? 'auto'
  const maxChars = options.maxChars ?? 4_000
  const envelope = parseEnvelope(rawStdout)

  if (envelope?.ok !== true || format === 'json') {
    return { text: clipOutput(rawStdout, maxChars), data: envelope?.data }
  }

  const data = envelope.data
  let tableText: string | null = null

  if (isRecordArray(data)) {
    tableText = renderRecordsTable(data, envelope.meta)
  } else if (data && typeof data === 'object' && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>
    if (Array.isArray(rec.groups) && isRecordArray(rec.groups)) {
      tableText = renderRecordsTable(rec.groups)
    } else if (isRecordArray(rec.fields)) {
      tableText = renderRecordsTable(rec.fields)
    } else if (!rec.inputSchema) {
      tableText = renderRecordCard(rec)
    }
  }

  if (format === 'graph') {
    const graph = renderRelationGraph(data)
    if (graph && tableText) {
      const remaining = maxChars - graph.length - 2
      if (remaining > 80) {
        return { text: `${clipOutput(tableText, remaining)}\n\n${graph}`, data }
      }
      return { text: graph, data }
    }
    if (graph) return { text: graph, data }
    if (tableText !== null) return { text: clipOutput(tableText, maxChars), data }
  }

  if (tableText !== null) {
    return { text: clipOutput(tableText, maxChars), data }
  }

  return { text: clipOutput(rawStdout, maxChars), data }
}
