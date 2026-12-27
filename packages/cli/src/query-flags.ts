import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { coerceComparableOperand, coerceScalarOrLink } from './coercion.js'
import { CliError, CliErrors } from './errors.js'
import { parseCsvValues, parseFieldPath, parseNonNegativeInt, parseSignedInt } from './input.js'

const units = new Set(['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR'])

export function parseWhereClause(
  clause: string,
  index: number,
  resolveSchema?: (field: string) => FieldSchemaInfo | undefined,
): unknown[] {
  const path = `where.${index}`
  const trimmed = clause.trim()
  if (!trimmed) throw CliErrors.invalidInput('Filter expression must not be empty.', path)

  const keywordMatch =
    /^([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*)\s+(is_not|is|not_in|in|not_between|between|not_in_last|in_last|not_in_next|in_next|in_calendar_day|in_calendar_week|in_calendar_month|in_calendar_year|type_is_not|type_is|name_not_contains|name_contains|name_starts_with|name_ends_with|name_is)\s+(.+)$/.exec(
      trimmed,
    )
  if (keywordMatch) {
    const [, field, op, restRaw] = keywordMatch
    const rest = restRaw.trim()
    const schema = resolveSchema?.(field)
    const isTextSchema = schema?.data_type?.value === 'text'
    if (op === 'is' || op === 'is_not') {
      if (rest === 'null' && !isTextSchema) return [field, op, null]
      return [field, op, coerceComparableOperand(rest, field, schema)]
    }
    if (op === 'in' || op === 'not_in') {
      const unwrapped = rest.startsWith('[') && rest.endsWith(']') ? rest.slice(1, -1).trim() : rest
      const items = parseCsvValues(unwrapped, path).map((item) =>
        item === 'null' && !isTextSchema ? null : coerceComparableOperand(item, field, schema),
      )
      if (!items.length)
        throw CliErrors.invalidInput(`Operator '${op}' requires at least one item.`, path)
      return [field, op, items]
    }
    if (op === 'between' || op === 'not_between') {
      const parts = rest.includes('..') ? rest.split('..') : rest.split(',')
      if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim())
        throw CliErrors.invalidInput(`Expected '${field} ${op} <min>..<max>'.`, path)
      return [
        field,
        op,
        coerceComparableOperand(parts[0].trim(), field, schema),
        coerceComparableOperand(parts[1].trim(), field, schema),
      ]
    }
    if (['in_last', 'not_in_last', 'in_next', 'not_in_next'].includes(op)) {
      const parts = rest.split(/\s+/)
      if (parts.length !== 2 || !units.has(parts[1].toUpperCase()))
        throw CliErrors.invalidInput(
          `Expected '${field} ${op} <count> <HOUR|DAY|WEEK|MONTH|YEAR>'.`,
          path,
        )
      return [field, op, parseNonNegativeInt(parts[0], path), parts[1].toUpperCase()]
    }
    if (op.startsWith('in_calendar_')) {
      return [field, op, parseSignedInt(rest, path)]
    }
    return [field, op, rest]
  }

  const symbolMatch =
    /^([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*)\s*(!=|!~|\^=|\$=|=|~|>|<)\s*(.*)$/.exec(
      trimmed,
    )
  if (!symbolMatch) {
    throw CliErrors.invalidInput(
      `Invalid filter '${trimmed}'. Examples: sg_status_list=ip, step=Step/12, "duration > 480", "sg_status_list in rdy,ip".`,
      path,
    )
  }
  const [, field, symbol, rhs] = symbolMatch
  const schema = resolveSchema?.(field)
  const isTextSchema = schema?.data_type?.value === 'text'
  switch (symbol) {
    case '=':
      if (rhs.trim() === 'null' && !isTextSchema) return [field, 'is', null]
      return [field, 'is', coerceScalarOrLink(rhs, field, schema, { forFilter: true })]
    case '!=':
      if (rhs.trim() === 'null' && !isTextSchema) return [field, 'is_not', null]
      return [field, 'is_not', coerceScalarOrLink(rhs, field, schema, { forFilter: true })]
    case '~':
      return [field, 'contains', rhs]
    case '!~':
      return [field, 'not_contains', rhs]
    case '^=':
      return [field, 'starts_with', rhs]
    case '$=':
      return [field, 'ends_with', rhs]
    case '>':
      return [field, 'greater_than', coerceComparableOperand(rhs, field, schema)]
    case '<':
      return [field, 'less_than', coerceComparableOperand(rhs, field, schema)]
  }
  throw CliErrors.invalidInput(`Unsupported operator in '${trimmed}'.`, path)
}

export function parseSortFields(
  raw: string | readonly string[] | undefined,
): { field_name: string; direction: 'asc' | 'desc' }[] {
  const entries = parseCsvValues(raw, 'sort')
  return entries.map((entry) => {
    const desc = entry.startsWith('-')
    const clean = desc || entry.startsWith('+') ? entry.slice(1) : entry
    return {
      field_name: parseFieldPath(clean, 'sort'),
      direction: desc ? 'desc' : 'asc',
    }
  })
}

export function buildFilterList(
  projectId: number | undefined,
  whereList: readonly string[],
  resolveSchema?: (field: string) => FieldSchemaInfo | undefined,
): unknown[] {
  const filters: unknown[] = []
  if (projectId !== undefined) {
    filters.push(['project', 'is', { type: 'Project', id: projectId }])
  }
  for (const [idx, clause] of whereList.entries()) {
    filters.push(parseWhereClause(clause, idx, resolveSchema))
  }
  return filters
}

export async function createFilterSchemaResolver(
  entity: string,
  projectId: number | undefined,
  whereList: readonly string[],
  getEntityFields: (name: string, proj?: number) => Promise<Record<string, FieldSchemaInfo>>,
): Promise<(path: string) => FieldSchemaInfo | undefined> {
  const rootSchema = await getEntityFields(entity, projectId)
  const linkedEntities = new Set<string>()
  for (const clause of whereList) {
    const match = /^([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*)/.exec(clause.trim())
    const segments = match?.[1]?.split('.') ?? []
    // ShotGrid cross-entity dot syntax: <field>.<TargetEntity>.<target_field>
    if (segments.length >= 3 && /^[A-Z]/.test(segments[segments.length - 2])) {
      linkedEntities.add(segments[segments.length - 2])
    }
  }
  const linkedSchemas = new Map<string, Record<string, FieldSchemaInfo>>()
  const entries = await Promise.all(
    [...linkedEntities].map(async (targetEntity) => {
      try {
        const loaded = await getEntityFields(targetEntity, projectId)
        return [targetEntity, loaded] as const
      } catch (error) {
        if (
          error instanceof CliError &&
          (error.code === 'NOT_FOUND' || error.code === 'INVALID_FIELD_VALUE')
        ) {
          return undefined
        }
        throw error
      }
    }),
  )
  for (const entry of entries) {
    if (entry) linkedSchemas.set(entry[0], entry[1])
  }
  return (path: string): FieldSchemaInfo | undefined => {
    const parts = path.split('.')
    if (parts.length === 1) {
      return Object.hasOwn(rootSchema, parts[0]) ? rootSchema[parts[0]] : undefined
    }
    if (parts.length >= 3) {
      const targetEntity = parts[parts.length - 2]
      const targetField = parts[parts.length - 1]
      const schema = linkedSchemas.get(targetEntity)
      return schema && Object.hasOwn(schema, targetField) ? schema[targetField] : undefined
    }
    return undefined
  }
}
