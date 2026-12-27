import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { z } from 'zod'
import { withReadClient } from '../client.js'
import { CliErrors } from '../errors.js'
import { entityName, positiveId } from '../find.js'
import { entityPattern, parseEntityName } from '../input.js'
import { formatCollection, formatSingleRecord, sanitizeInline } from '../output.js'
import type { CommandContext, FieldOperation } from '../types.js'

export const entitiesInput = z.strictObject({
  project: positiveId.optional(),
  search: z.string().min(1).optional(),
  custom: z.boolean().optional(),
  limit: z.int().min(1).max(200).default(50),
  offset: z.int().nonnegative().default(0),
})

export const entitySummarySchema = z.strictObject({
  name: z.string(),
  label: z.string(),
  visible: z.boolean().nullable(),
  custom: z.boolean(),
})

export const entitiesOutput = z.array(entitySummarySchema)

export async function runEntities(input: z.infer<typeof entitiesInput>, context: CommandContext) {
  const raw = await withReadClient(context, ({ client }) =>
    client.schema.entityRead(input.project, { signal: context.signal }),
  )
  const search = input.search?.toLowerCase()
  const all = Object.entries(raw ?? {})
    .map(([name, info]) => ({
      name,
      label: typeof info?.name?.value === 'string' ? info.name.value : name,
      visible: typeof info?.visible?.value === 'boolean' ? info.visible.value : null,
      custom: /^Custom(?:NonProject)?Entity\d+$/i.test(name),
    }))
    .filter((row) => !input.custom || row.custom)
    .filter(
      (row) =>
        !search ||
        row.name.toLowerCase().includes(search) ||
        row.label.toLowerCase().includes(search),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))

  const data = all.slice(input.offset, input.offset + input.limit)
  const nextOffset = input.offset + input.limit < all.length ? input.offset + input.limit : null
  const footer =
    nextOffset !== null && (context.stdoutIsTTY ?? process.stdout.isTTY)
      ? `Showing ${data.length} of ${all.length} entities. Pass --offset ${nextOffset} for more.`
      : undefined

  return {
    data,
    meta: { count: data.length, nextOffset },
    text: formatCollection(data, ['name', 'label', 'visible', 'custom'], context, { footer }),
  }
}

export const explainInput = z.strictObject({
  target: z.string().min(1).describe('Entity API name or Entity.field (e.g. Task or Task.step).'),
  project: positiveId.optional(),
  search: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  editable: z.boolean().optional(),
  required: z.boolean().optional(),
  limit: z.int().min(1).max(200).default(50),
  offset: z.int().nonnegative().default(0),
})

const fieldOperation = z.enum(['set', 'add', 'remove', 'clear'])

export const fieldSummarySchema = z.strictObject({
  name: z.string(),
  label: z.string(),
  type: z.string(),
  editable: z.boolean().nullable(),
  required: z.boolean().nullable(),
})

export const fieldDetailSchema = z.strictObject({
  entity: entityName,
  name: z.string(),
  label: z.string(),
  type: z.string(),
  visible: z.boolean().nullable(),
  readable: z.boolean().nullable(),
  editable: z.boolean().nullable(),
  required: z.boolean().nullable(),
  cardinality: z.enum(['one', 'many']),
  constraints: z.strictObject({
    validTypes: z.array(z.string()).optional(),
    validValues: z.array(z.string()).optional(),
  }),
  operations: z.array(fieldOperation),
})

export const explainEntityOutput = z.strictObject({
  entity: entityName,
  fields: z.array(fieldSummarySchema),
})

export const explainOutput = z.union([fieldDetailSchema, explainEntityOutput])

function boolOrNull(prop?: { value?: unknown }): boolean | null {
  return typeof prop?.value === 'boolean' ? prop.value : null
}

function allowedOperations(
  type: string,
  editable: boolean | null,
  required: boolean | null,
): FieldOperation[] {
  if (editable === false || type === 'summary' || type === 'pivot_column') return []
  if (type === 'multi_entity') return ['set', 'add', 'remove', 'clear']
  if (required === true) return ['set']
  return ['set', 'clear']
}

export function normalizeFieldDetail(entity: string, name: string, info: FieldSchemaInfo) {
  const type = typeof info.data_type?.value === 'string' ? info.data_type.value : 'unknown'
  const label = typeof info.name?.value === 'string' ? info.name.value : name
  const visible = boolOrNull(info.visible)
  const readable = boolOrNull(info.readable)
  const editable = boolOrNull(info.editable)
  const required = boolOrNull(info.mandatory)
  const cardinality: 'one' | 'many' = ['multi_entity', 'tag_list', 'addressing'].includes(type)
    ? 'many'
    : 'one'
  const validTypes = Array.isArray(info.properties?.valid_types?.value)
    ? info.properties.valid_types.value.filter((v): v is string => typeof v === 'string')
    : undefined
  const validValues = Array.isArray(info.properties?.valid_values?.value)
    ? info.properties.valid_values.value.filter((v): v is string => typeof v === 'string')
    : undefined
  return {
    entity,
    name,
    label,
    type,
    visible,
    readable,
    editable,
    required,
    cardinality,
    constraints: {
      ...(validTypes !== undefined ? { validTypes } : {}),
      ...(validValues !== undefined ? { validValues } : {}),
    },
    operations: allowedOperations(type, editable, required),
  }
}

export function parseExplainTarget(target: string): { entity: string; field?: string } {
  const parts = target.split('.')
  if (parts.length > 2 || !parts[0])
    throw CliErrors.invalidInput(
      'Expected <Entity> or <Entity>.<field> (e.g. Task or Task.task_assignees).',
      'target',
    )
  const entity = parseEntityName(parts[0], 'target')
  if (parts.length === 1) return { entity }
  if (!entityPattern.test(parts[1]))
    throw CliErrors.invalidInput(
      'Expected a valid field API name after dot (e.g. Task.step).',
      'target',
    )
  return { entity, field: parts[1] }
}

async function explainSingleField(
  entity: string,
  field: string,
  input: z.infer<typeof explainInput>,
  context: CommandContext,
) {
  if (input.search || input.type || input.editable !== undefined || input.required !== undefined)
    throw CliErrors.invalidInput(
      'List filter flags (--search, --type, --editable, --required) apply only when explaining an entity, not a single field.',
      'target',
    )
  if (input.offset !== 0 || input.limit !== 50)
    throw CliErrors.invalidInput(
      'Pagination flags (--limit, --offset) apply only when explaining an entity, not a single field.',
      'target',
    )
  const result = await withReadClient(
    context,
    ({ client }) =>
      client.dynamic.fieldRead(entity, field, input.project, { signal: context.signal }),
    entity,
  )
  const info = result && Object.hasOwn(result, field) ? result[field] : undefined
  if (!info) {
    throw CliErrors.notFound(`Field '${field}' was not found on ${entity}.`, 'target', {
      hint: `List fields on ${entity} with: shotgrid explain ${entity}`,
      recovery: { action: 'inspect_schema', command: ['explain', entity, '--json'] },
    })
  }
  const detail = normalizeFieldDetail(entity, field, info)
  const cardRecord: Record<string, unknown> = {
    Entity: detail.entity,
    Field: `${detail.name} (${detail.label})`,
    Type: `${detail.type} (${detail.cardinality})`,
    Editable: detail.editable,
    Required: detail.required,
    Visible: detail.visible,
    ...(detail.constraints.validTypes ? { 'Valid Types': detail.constraints.validTypes } : {}),
    ...(detail.constraints.validValues ? { 'Valid Values': detail.constraints.validValues } : {}),
    Operations: detail.operations,
  }
  return {
    data: detail,
    text: formatSingleRecord(detail, context, {
      ref: `${entity}.${field}`,
      cardRecord,
      columns: ['entity', 'name', 'type', 'editable', 'required', 'label'],
    }),
  }
}

export async function runExplain(input: z.infer<typeof explainInput>, context: CommandContext) {
  const { entity, field } = parseExplainTarget(input.target)
  if (field) return await explainSingleField(entity, field, input, context)

  const fieldsMap = await withReadClient(
    context,
    ({ getEntityFields }) => getEntityFields(entity, input.project),
    entity,
  )
  const search = input.search?.toLowerCase()
  const all = Object.entries(fieldsMap ?? {})
    .map(([name, info]) => {
      const detail = normalizeFieldDetail(entity, name, info)
      return {
        name: detail.name,
        label: detail.label,
        type: detail.type,
        editable: detail.editable,
        required: detail.required,
      }
    })
    .filter((item) => !input.type || item.type === input.type)
    .filter((item) => input.editable === undefined || item.editable === input.editable)
    .filter((item) => input.required === undefined || item.required === input.required)
    .filter(
      (item) =>
        !search ||
        item.name.toLowerCase().includes(search) ||
        item.label.toLowerCase().includes(search),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))

  const fields = all.slice(input.offset, input.offset + input.limit)
  const nextOffset = input.offset + input.limit < all.length ? input.offset + input.limit : null
  const footer =
    nextOffset !== null && (context.stdoutIsTTY ?? process.stdout.isTTY)
      ? `Showing ${fields.length} of ${all.length} fields on ${entity}. Pass --offset ${nextOffset} for more.`
      : undefined

  return {
    data: { entity, fields },
    meta: { count: fields.length, nextOffset },
    text: formatCollection(fields, ['name', 'type', 'required', 'editable', 'label'], context, {
      footer,
      nameMapper: (row) => `${sanitizeInline(entity)}.${sanitizeInline(String(row.name))}`,
    }),
  }
}
