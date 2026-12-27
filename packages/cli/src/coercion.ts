import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { CliErrors } from './errors.js'
import {
  decodeJsonText,
  linkLiteralPattern,
  parseCsvValues,
  parseEntityLink,
  parseEntityLinkList,
  parsePositiveInt,
} from './input.js'

const DECIMAL_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

export function coerceScalarOrLink(
  raw: string,
  path: string,
  schema?: FieldSchemaInfo,
  options: { forFilter?: boolean } = {},
): unknown {
  const trimmed = raw.trim()
  const kind = schema?.data_type?.value
  const validTypes = schema?.properties?.valid_types?.value
  const validValues = schema?.properties?.valid_values?.value
  if (!kind) {
    // Offline fallback when site schema was not queried: preserve strings (e.g. "010")
    // and only lift unambiguous Type/ID entity references.
    const linkMatch = linkLiteralPattern.exec(trimmed)
    if (linkMatch && /^[A-Z]/.test(linkMatch[1])) {
      return { type: linkMatch[1], id: parsePositiveInt(linkMatch[2], path) }
    }
    return raw
  }
  switch (kind) {
    case 'number':
    case 'duration':
    case 'percent':
      if (!/^[+-]?\d+$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed)))
        throw CliErrors.invalidField(
          `Field '${path}' (${kind}) expects an integer, got '${raw}'.`,
          path,
        )
      return Number(trimmed)
    case 'float':
    case 'currency': {
      const num = Number(trimmed)
      if (!DECIMAL_NUMBER_RE.test(trimmed) || !Number.isFinite(num))
        throw CliErrors.invalidField(
          `Field '${path}' (${kind}) expects a number, got '${raw}'.`,
          path,
        )
      return num
    }
    case 'checkbox': {
      const lower = trimmed.toLowerCase()
      if (['true', '1', 'yes'].includes(lower)) return true
      if (['false', '0', 'no'].includes(lower)) return false
      throw CliErrors.invalidField(
        `Field '${path}' (checkbox) expects true or false, got '${raw}'.`,
        path,
      )
    }
    case 'date':
      if (!isValidIsoDate(trimmed))
        throw CliErrors.invalidField(
          `Field '${path}' (date) expects YYYY-MM-DD, got '${raw}'.`,
          path,
        )
      return trimmed
    case 'entity':
      return parseEntityLink(raw, path, validTypes)
    case 'multi_entity':
      return options.forFilter
        ? parseEntityLink(raw, path, validTypes)
        : parseEntityLinkList(raw, path, validTypes)
    case 'status_list':
    case 'list':
      if (Array.isArray(validValues) && validValues.length > 0 && !validValues.includes(raw)) {
        throw CliErrors.invalidField(`Field '${path}' (${kind}) does not accept '${raw}'.`, path, {
          hint: `Allowed values: ${validValues.join(', ')}`,
        })
      }
      return raw
    case 'tag_list':
      if (options.forFilter) return raw
      if (trimmed.startsWith('[')) {
        const parsed = decodeJsonText(trimmed, path)
        if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
          throw CliErrors.invalidField(
            `Field '${path}' (tag_list) expects a JSON array of strings.`,
            path,
          )
        }
        return parsed
      }
      return parseCsvValues(raw, path)
    case 'serializable':
    case 'url':
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) return decodeJsonText(trimmed, path)
      return raw
    default:
      return raw
  }
}

export function coerceComparableOperand(
  raw: string,
  path: string,
  schema?: FieldSchemaInfo,
): unknown {
  if (schema) return coerceScalarOrLink(raw, path, schema, { forFilter: true })
  const trimmed = raw.trim()
  if (/^[+-]?\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed))) return Number(trimmed)
  if (/^[+-]?\d+\.\d+$/.test(trimmed) && Number.isFinite(Number(trimmed))) return Number(trimmed)
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  const linkMatch = linkLiteralPattern.exec(trimmed)
  if (linkMatch && /^[A-Z]/.test(linkMatch[1]))
    return { type: linkMatch[1], id: parsePositiveInt(linkMatch[2], path) }
  return trimmed
}

export function validateMutationAgainstSchema(
  data: Record<string, unknown>,
  modes: Record<string, 'set' | 'add' | 'remove'> | undefined,
  schemas: Record<string, FieldSchemaInfo>,
  requireExplicitMultiMode: boolean,
) {
  for (const [field, value] of Object.entries(data)) {
    if (!Object.hasOwn(schemas, field)) {
      throw CliErrors.invalidField(`Unknown field '${field}' on target entity.`, field)
    }
    const info = schemas[field]
    if (info.editable?.value === false) {
      throw CliErrors.invalidField(`Field '${field}' is read-only in ShotGrid schema.`, field)
    }
    const dataType = info.data_type?.value
    if (value === null && info.mandatory?.value === true) {
      throw CliErrors.invalidField(`Field '${field}' is required and cannot be null.`, field)
    }
    if (dataType === 'entity' && value !== null) {
      const validTypes = info.properties?.valid_types?.value
      const linkType =
        typeof value === 'object' && 'type' in value && typeof value.type === 'string'
          ? value.type
          : undefined
      if (!linkType) {
        throw CliErrors.invalidField(
          `Field '${field}' expects an entity reference object with a valid 'type'.`,
          field,
        )
      }
      if (Array.isArray(validTypes) && validTypes.length > 0 && !validTypes.includes(linkType)) {
        throw CliErrors.invalidField(
          `Field '${field}' only links to ${validTypes.join(', ')}, got ${linkType}.`,
          field,
        )
      }
    }
    if ((dataType === 'status_list' || dataType === 'list') && typeof value === 'string') {
      const validValues = info.properties?.valid_values?.value
      if (Array.isArray(validValues) && validValues.length > 0 && !validValues.includes(value)) {
        throw CliErrors.invalidField(
          `Field '${field}' (${dataType}) does not accept '${value}'.`,
          field,
          { hint: `Allowed values: ${validValues.join(', ')}` },
        )
      }
    }
    if (dataType === 'multi_entity') {
      if (requireExplicitMultiMode && !(modes && Object.hasOwn(modes, field))) {
        throw CliErrors.invalidField(
          `Field '${field}' is multi_entity; specify multiEntityUpdateModes.${field} ('add', 'remove', or 'set') explicitly so existing links are not overwritten unintentionally.`,
          `multiEntityUpdateModes.${field}`,
        )
      }
      const validTypes = info.properties?.valid_types?.value
      if (Array.isArray(value) && Array.isArray(validTypes) && validTypes.length > 0) {
        for (const item of value) {
          const linkType =
            typeof item === 'object' &&
            item !== null &&
            'type' in item &&
            typeof item.type === 'string'
              ? item.type
              : undefined
          if (!linkType) {
            throw CliErrors.invalidField(
              `Field '${field}' expects entity reference objects with a valid 'type'.`,
              field,
            )
          }
          if (!validTypes.includes(linkType)) {
            throw CliErrors.invalidField(
              `Field '${field}' only links to ${validTypes.join(', ')}, got ${linkType}.`,
              field,
            )
          }
        }
      }
    } else if (modes && Object.hasOwn(modes, field)) {
      throw CliErrors.invalidField(
        `Field '${field}' is '${info.data_type?.value}', not 'multi_entity'; remove multiEntityUpdateModes.${field}.`,
        `multiEntityUpdateModes.${field}`,
      )
    }
  }
}
