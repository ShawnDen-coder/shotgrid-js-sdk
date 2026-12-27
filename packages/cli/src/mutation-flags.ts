import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { coerceScalarOrLink } from './coercion.js'
import { CliErrors } from './errors.js'
import { entityPattern, parseCsvValues, parseEntityLinkList } from './input.js'
import type { DiffChange } from './types.js'

export interface CompiledMutations {
  data: Record<string, unknown>
  multiEntityUpdateModes?: Record<string, 'set' | 'add' | 'remove'>
}

function splitAssignment(entry: string, flagName: string): [string, string] {
  const idx = entry.indexOf('=')
  if (idx <= 0)
    throw CliErrors.invalidInput(
      `Expected <field>=<value> for --${flagName}, got '${entry}'.`,
      flagName,
    )
  const field = entry.slice(0, idx).trim()
  if (!entityPattern.test(field))
    throw CliErrors.invalidInput(`Invalid field API name '${field}' in --${flagName}.`, field)
  return [field, entry.slice(idx + 1)]
}

export function compileMutationFlags(
  flags: {
    set?: readonly string[]
    add?: readonly string[]
    remove?: readonly string[]
    clear?: readonly string[]
  },
  schemas?: Record<string, FieldSchemaInfo>,
  allowMultiModes = true,
): CompiledMutations {
  const seen = new Set<string>()
  const data: Record<string, unknown> = {}
  const modes: Record<string, 'set' | 'add' | 'remove'> = {}

  const claim = (field: string) => {
    if (field === 'id' || field === 'type')
      throw CliErrors.invalidField(`Field '${field}' cannot be modified.`, field)
    if (seen.has(field))
      throw CliErrors.invalidInput(
        `Conflicting or duplicate mutation on field '${field}'. Specify at most one operation per field.`,
        field,
      )
    if (schemas && !Object.hasOwn(schemas, field)) {
      throw CliErrors.invalidField(`Unknown field '${field}' on target entity.`, field)
    }
    const info = schemas?.[field]
    if (info?.editable?.value === false) {
      throw CliErrors.invalidField(`Field '${field}' is read-only in ShotGrid schema.`, field)
    }
    seen.add(field)
    return info
  }

  for (const item of flags.set ?? []) {
    const [field, raw] = splitAssignment(item, 'set')
    const info = claim(field)
    if (info?.data_type?.value === 'multi_entity') {
      data[field] = parseEntityLinkList(raw, field, info.properties?.valid_types?.value)
      if (allowMultiModes) modes[field] = 'set'
    } else {
      data[field] = coerceScalarOrLink(raw, field, info)
    }
  }

  for (const mode of ['add', 'remove'] as const) {
    const list = flags[mode] ?? []
    if (list.length > 0 && !allowMultiModes)
      throw CliErrors.invalidInput(`--${mode} is only supported on update.`, mode)
    for (const item of list) {
      const [field, raw] = splitAssignment(item, mode)
      const info = claim(field)
      if (info && info.data_type?.value !== 'multi_entity') {
        throw CliErrors.invalidField(
          `Field '${field}' is '${info.data_type?.value}', not 'multi_entity'; use --set instead of --${mode}.`,
          field,
        )
      }
      const links = parseEntityLinkList(raw, field, info?.properties?.valid_types?.value)
      if (!links.length)
        throw CliErrors.invalidInput(`Expected at least one Type/ID reference in --${mode}.`, field)
      data[field] = links
      modes[field] = mode
    }
  }

  for (const fieldRaw of parseCsvValues(flags.clear, 'clear')) {
    if (!entityPattern.test(fieldRaw))
      throw CliErrors.invalidInput(`Invalid field API name '${fieldRaw}' in --clear.`, 'clear')
    const info = claim(fieldRaw)
    if (info?.mandatory?.value === true) {
      throw CliErrors.invalidField(
        `Field '${fieldRaw}' is required and cannot be cleared.`,
        fieldRaw,
      )
    }
    if (info?.data_type?.value === 'multi_entity') {
      data[fieldRaw] = []
      if (allowMultiModes) modes[fieldRaw] = 'set'
    } else {
      data[fieldRaw] = null
    }
  }

  if (seen.size === 0) {
    throw CliErrors.invalidInput(
      'Specify at least one field change (--set, --add, --remove, --clear) or pass -f/--input.',
      'data',
    )
  }

  return Object.keys(modes).length > 0 ? { data, multiEntityUpdateModes: modes } : { data }
}

export function inferProjectIdFromMutation(
  data?: Record<string, unknown>,
  setFlags?: readonly string[],
): number | undefined {
  const proj = data?.project
  if (
    typeof proj === 'object' &&
    proj !== null &&
    (proj as Record<string, unknown>).type === 'Project' &&
    typeof (proj as Record<string, unknown>).id === 'number' &&
    Number.isSafeInteger((proj as { id: number }).id) &&
    (proj as { id: number }).id > 0
  ) {
    return (proj as { id: number }).id
  }
  for (const item of setFlags ?? []) {
    const match = /^project=(?:Project[/:])?([1-9]\d*)$/.exec(item.trim())
    if (match && Number.isSafeInteger(Number(match[1]))) return Number(match[1])
  }
  return undefined
}

export function buildDiffChanges(
  data: Record<string, unknown>,
  modes?: Record<string, 'set' | 'add' | 'remove'>,
  observedRecord?: Record<string, unknown>,
): DiffChange[] {
  return Object.entries(data).map(([field, proposed]) => {
    const mode = modes?.[field]
    const operation: DiffChange['operation'] =
      mode === 'add' || mode === 'remove' ? mode : proposed === null ? 'clear' : 'set'
    return observedRecord
      ? { field, operation, observed: observedRecord[field] ?? null, proposed }
      : { field, operation, proposed }
  })
}
