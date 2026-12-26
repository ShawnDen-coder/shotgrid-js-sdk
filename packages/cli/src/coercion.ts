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

export function coerceScalarOrLink(raw: string, path: string, schema?: FieldSchemaInfo): unknown {
  const kind = schema?.data_type?.value
  const validTypes = schema?.properties?.valid_types?.value
  const validValues = schema?.properties?.valid_values?.value
  if (!kind) {
    // Offline fallback when site schema was not queried: preserve strings (e.g. "010")
    // and only lift unambiguous Type/ID entity references.
    const linkMatch = linkLiteralPattern.exec(raw.trim())
    if (linkMatch && /^[A-Z]/.test(linkMatch[1])) {
      return { type: linkMatch[1], id: parsePositiveInt(linkMatch[2], path) }
    }
    return raw
  }
  switch (kind) {
    case 'number':
    case 'duration':
    case 'percent':
      if (!/^[+-]?\d+$/.test(raw.trim()) || !Number.isSafeInteger(Number(raw.trim())))
        throw CliErrors.invalidField(
          `Field '${path}' (${kind}) expects an integer, got '${raw}'.`,
          path,
        )
      return Number(raw.trim())
    case 'float':
    case 'currency': {
      const num = Number(raw.trim())
      if (!raw.trim() || !Number.isFinite(num))
        throw CliErrors.invalidField(
          `Field '${path}' (${kind}) expects a number, got '${raw}'.`,
          path,
        )
      return num
    }
    case 'checkbox': {
      const lower = raw.trim().toLowerCase()
      if (['true', '1', 'yes'].includes(lower)) return true
      if (['false', '0', 'no'].includes(lower)) return false
      throw CliErrors.invalidField(
        `Field '${path}' (checkbox) expects true or false, got '${raw}'.`,
        path,
      )
    }
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.trim()))
        throw CliErrors.invalidField(
          `Field '${path}' (date) expects YYYY-MM-DD, got '${raw}'.`,
          path,
        )
      return raw.trim()
    case 'entity':
      return parseEntityLink(raw, path, validTypes)
    case 'multi_entity':
      return parseEntityLinkList(raw, path, validTypes)
    case 'status_list':
    case 'list':
      if (Array.isArray(validValues) && validValues.length > 0 && !validValues.includes(raw)) {
        throw CliErrors.invalidField(`Field '${path}' (${kind}) does not accept '${raw}'.`, path, {
          hint: `Allowed values: ${validValues.join(', ')}`,
        })
      }
      return raw
    case 'tag_list':
      if (raw.trim().startsWith('[')) return decodeJsonText(raw.trim(), path)
      return parseCsvValues(raw, path)
    case 'serializable':
    case 'url':
      if (raw.trim().startsWith('{') || raw.trim().startsWith('['))
        return decodeJsonText(raw.trim(), path)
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
  if (schema) return coerceScalarOrLink(raw, path, schema)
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
    if (info.data_type?.value === 'multi_entity') {
      if (requireExplicitMultiMode && !modes?.[field]) {
        throw CliErrors.invalidField(
          `Field '${field}' is multi_entity; specify multiEntityUpdateModes.${field} ('add', 'remove', or 'set') explicitly so existing links are not overwritten unintentionally.`,
          `multiEntityUpdateModes.${field}`,
        )
      }
      const validTypes = info.properties?.valid_types?.value
      if (Array.isArray(value) && Array.isArray(validTypes) && validTypes.length > 0) {
        for (const item of value) {
          const link = item as { type?: string }
          if (link?.type && !validTypes.includes(link.type)) {
            throw CliErrors.invalidField(
              `Field '${field}' only links to ${validTypes.join(', ')}, got ${link.type}.`,
              field,
            )
          }
        }
      }
    } else if (modes?.[field]) {
      throw CliErrors.invalidField(
        `Field '${field}' is '${info.data_type?.value}', not 'multi_entity'; remove multiEntityUpdateModes.${field}.`,
        `multiEntityUpdateModes.${field}`,
      )
    }
  }
}
