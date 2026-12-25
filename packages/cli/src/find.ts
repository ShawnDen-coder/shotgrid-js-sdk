import { z } from 'zod'

const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)
const field = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/)
const id = z.int().positive()
const link = z.strictObject({ type: name, id })
const value = z.union([z.string(), z.number(), z.boolean(), z.null(), link])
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
  z.tuple([field, single, value]),
  z.tuple([field, membership, z.array(value).min(1)]),
  z.tuple([field, membership, value], value),
  z.tuple([field, range, value, value]),
  z.tuple([field, range, z.tuple([value, value])]),
  z.tuple([field, relative, z.int().nonnegative(), unit]),
  z.tuple([field, relative, z.tuple([z.int().nonnegative(), unit])]),
  z.tuple([field, calendar, z.int()]),
])
const group = z.strictObject({
  filter_operator: z.enum(['all', 'any']),
  get filters(): z.ZodArray<z.ZodUnion<[typeof condition, typeof group]>> {
    return z.array(z.union([condition, group]))
  },
})

export const findInput = z
  .strictObject({
    entity: name.describe('ShotGrid entity API name, including custom entities.'),
    fields: z
      .array(field)
      .refine((fields) => new Set(fields).size === fields.length, 'Duplicate fields.')
      .default([]),
    filters: z.union([group.shape.filters, group]).default([]),
    limit: z.int().min(1).max(500).default(25),
    page: id.default(1),
  })
  .refine(({ page, limit }) => Number.isSafeInteger((page - 1) * limit), {
    path: ['page'],
    message: 'Page offset exceeds safe integer range.',
  })

export const validationResult = z.strictObject({
  valid: z.literal(true),
  input: findInput,
  unchecked: z.array(z.string()),
})
