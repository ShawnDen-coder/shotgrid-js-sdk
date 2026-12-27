import { z } from 'zod'
import { entityPattern, fieldPattern } from './input.js'

export const entityName = z.string().regex(entityPattern)
export const fieldPath = z.string().regex(fieldPattern)
export const positiveId = z.int().positive()
export const entityLink = z.strictObject({ type: entityName, id: positiveId })
const value = z.union([z.string(), z.number(), z.boolean(), z.null(), entityLink])
const single = z.enum([
  'is',
  'is_not',
  'less_than',
  'greater_than',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'type_is',
  'type_is_not',
  'name_contains',
  'name_not_contains',
  'name_is',
  'name_starts_with',
  'name_ends_with',
])
const membership = z.enum(['in', 'not_in'])
const range = z.enum(['between', 'not_between'])
const relative = z.enum(['in_last', 'not_in_last', 'in_next', 'not_in_next'])
const unit = z.enum(['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR'])
const calendar = z.enum([
  'in_calendar_day',
  'in_calendar_week',
  'in_calendar_month',
  'in_calendar_year',
])
const condition = z.union([
  z.tuple([fieldPath, single, value]),
  z.tuple([fieldPath, membership, z.array(value).min(1)]),
  z.tuple([fieldPath, membership, value], value),
  z.tuple([fieldPath, range, value, value]),
  z.tuple([fieldPath, range, z.tuple([value, value])]),
  z.tuple([fieldPath, relative, z.int().nonnegative(), unit]),
  z.tuple([fieldPath, relative, z.tuple([z.int().nonnegative(), unit])]),
  z.tuple([fieldPath, calendar, z.int()]),
])
const group = z.strictObject({
  filter_operator: z.enum(['all', 'any']),
  get filters(): z.ZodArray<z.ZodUnion<[typeof condition, typeof group]>> {
    return z.array(z.union([condition, group]))
  },
})

export const filtersSchema = z.union([group.shape.filters, group])

export const sortOrderItem = z.strictObject({
  field_name: fieldPath,
  direction: z.enum(['asc', 'desc']),
})

export const uniqueFields = z
  .array(fieldPath)
  .refine((fields) => new Set(fields).size === fields.length, 'Duplicate fields.')

export const findInput = z
  .strictObject({
    entity: entityName.describe('ShotGrid entity API name, including custom entities.'),
    fields: uniqueFields.default([]),
    filters: filtersSchema.default([]),
    order: z.array(sortOrderItem).min(1).max(10).optional(),
    retiredOnly: z.boolean().optional(),
    limit: z.int().min(1).max(500).default(25),
    page: positiveId.default(1),
  })
  .refine(({ page, limit }) => Number.isSafeInteger((page - 1) * limit), {
    path: ['page'],
    message: 'Page offset exceeds safe integer range.',
  })

export const validationResult = z.strictObject({
  valid: z.literal(true),
  input: z.record(z.string(), z.unknown()),
  unchecked: z.array(z.string()),
})
