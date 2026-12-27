import type { DynamicFilters, SummaryGroup, SummaryType } from 'shotgrid-js-sdk'
import { z } from 'zod'
import { withReadClient } from '../client.js'
import { CliErrors } from '../errors.js'
import {
  entityName,
  fieldPath,
  filtersSchema,
  type findInput,
  positiveId,
  uniqueFields,
  validationResult,
} from '../find.js'
import {
  asStringArray,
  parseCsvValues,
  parseEntityName,
  parseFieldPath,
  parsePositiveInt,
  parseTarget,
  resolveRequestSource,
} from '../input.js'
import { formatCollection, formatSingleRecord } from '../output.js'
import { buildFilterList, createFilterSchemaResolver, parseSortFields } from '../query-flags.js'
import type { CommandContext } from '../types.js'

const offlineValidText = 'Valid local input. Site schema, permissions and records were not checked.'

export const recordOutputSchema = z
  .object({
    type: z.string(),
    id: positiveId,
  })
  .loose()

export const getInput = z.strictObject({
  entity: entityName,
  id: positiveId,
  fields: uniqueFields.default([]),
  retiredOnly: z.boolean().optional(),
})

export const getCommandOutput = z.union([recordOutputSchema, validationResult])

export async function prepareGetRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(rawValues, ['target', 'id', 'fields', 'retired'], {
    allowDryRun: false,
    timeoutMs,
    signal,
  })
  if (source.fromJson) return { mode: source.mode as 'validate' | 'execute', raw: source.raw }

  const { target, id, fields, retired } = source.inline
  const parsedTarget = parseTarget(
    typeof target === 'string' ? target : undefined,
    typeof id === 'string' || typeof id === 'number' ? id : undefined,
    true,
  )
  const fieldList = parseCsvValues(fields as string | string[] | undefined, 'fields')
  return {
    mode: source.mode as 'validate' | 'execute',
    raw: {
      entity: parsedTarget.entity,
      id: parsedTarget.id,
      ...(fieldList.length > 0 ? { fields: fieldList } : {}),
      ...(retired ? { retiredOnly: true } : {}),
    },
  }
}

export async function runGet(
  prepared: { mode: 'validate' | 'execute'; input: z.infer<typeof getInput> },
  context: CommandContext,
) {
  const { mode, input } = prepared
  if (mode === 'validate') {
    return {
      data: { valid: true as const, input, unchecked: ['siteSchema', 'permissions', 'records'] },
      meta: { mode: 'validate', writeAttempted: false },
      text: offlineValidText,
    }
  }

  const queryFields = input.fields.length > 0 ? input.fields : ['*']
  const record = await withReadClient(
    context,
    ({ client }) =>
      client.dynamic.findOne(input.entity, [['id', 'is', input.id]], queryFields, {
        retired_only: input.retiredOnly,
        signal: context.signal,
      }),
    input.entity,
  )

  if (!record) {
    throw CliErrors.notFound(`${input.entity}/${input.id} was not found or is not visible.`, 'id', {
      hint: `Search visible ${input.entity} records with: shotgrid find ${input.entity}`,
      recovery: { action: 'inspect_command', command: ['find', input.entity, '--json'] },
    })
  }

  const { type, id, ...restFields } = record
  return {
    data: record,
    text: formatSingleRecord(record, context, {
      ref: `${type}/${id}`,
      cardRecord: { Target: `${type}/${id}`, ...restFields },
    }),
  }
}

export const findCommandOutput = z.union([z.array(recordOutputSchema), validationResult])

export async function prepareFindRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(
    rawValues,
    ['entity', 'project', 'where', 'fields', 'sort', 'retired', 'limit', 'page'],
    { allowDryRun: false, timeoutMs, signal },
  )
  if (source.fromJson) {
    return {
      mode: source.mode as 'validate' | 'execute',
      fromJson: true,
      whereList: [] as string[],
      projectId: undefined as number | undefined,
      raw: source.raw,
    }
  }

  const { entity, project, where, fields, sort, retired, limit, page } = source.inline
  const entityStr = typeof entity === 'string' ? parseEntityName(entity, 'entity') : entity
  const projectId =
    project !== undefined ? parsePositiveInt(project as string | number, 'project') : undefined
  const whereList = asStringArray(where) ?? []
  const fieldList =
    fields !== undefined ? parseCsvValues(fields as string | string[], 'fields') : undefined
  const sortList = sort !== undefined ? parseSortFields(sort as string | string[]) : undefined

  return {
    mode: source.mode as 'validate' | 'execute',
    fromJson: false,
    whereList,
    projectId,
    raw: {
      ...(entityStr !== undefined ? { entity: entityStr } : {}),
      ...(fieldList !== undefined ? { fields: fieldList } : {}),
      ...(sortList && sortList.length > 0 ? { order: sortList } : {}),
      ...(retired ? { retiredOnly: true } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(page !== undefined ? { page } : {}),
    } as Record<string, unknown>,
  }
}

function attachFilters(
  raw: unknown,
  fromJson: boolean,
  projectId: number | undefined,
  whereList: readonly string[],
  resolveSchema?: Parameters<typeof buildFilterList>[2],
) {
  if (fromJson || (projectId === undefined && whereList.length === 0)) return raw
  return {
    ...(raw as Record<string, unknown>),
    filters: buildFilterList(projectId, whereList, resolveSchema),
  }
}

export async function runFind(
  prepared: Awaited<ReturnType<typeof prepareFindRequest>>,
  parseFind: (val: unknown) => z.infer<typeof findInput>,
  context: CommandContext,
) {
  const { mode, fromJson, whereList, projectId, raw } = prepared
  const preliminary = parseFind(attachFilters(raw, fromJson, projectId, whereList))

  if (mode === 'validate') {
    const unchecked =
      !fromJson && whereList.length > 0
        ? ['siteSchema', 'fieldTypes', 'permissions', 'records']
        : ['siteSchema', 'permissions', 'records']
    return {
      data: { valid: true as const, input: preliminary, unchecked },
      meta: { mode: 'validate', writeAttempted: false },
      text: offlineValidText,
    }
  }

  return await withReadClient(
    context,
    async ({ client, getEntityFields }) => {
      const resolver =
        !fromJson && whereList.length > 0
          ? await createFilterSchemaResolver(
              preliminary.entity,
              projectId,
              whereList,
              getEntityFields,
            )
          : undefined
      const query = resolver
        ? parseFind(attachFilters(raw, fromJson, projectId, whereList, resolver))
        : preliminary

      const records = await client.dynamic.find(
        query.entity,
        query.filters as DynamicFilters,
        query.fields.length > 0 ? query.fields : ['id'],
        {
          limit: query.limit,
          page: query.page,
          order: query.order,
          retired_only: query.retiredOnly,
          signal: context.signal,
        },
      )

      const hasMore = records.length < query.limit ? false : null
      const columns = ['id', ...query.fields.filter((f) => f !== 'id' && f !== 'type')]
      const footer =
        hasMore === null && (context.stdoutIsTTY ?? process.stdout.isTTY)
          ? `Returned ${records.length} records (page ${query.page}, limit ${query.limit}). Pass --page ${query.page + 1} to check for more.`
          : undefined

      return {
        data: records,
        meta: { count: records.length, hasMore },
        text: formatCollection(records, columns, context, { footer }),
      }
    },
    preliminary.entity,
  )
}

const summaryTypeEnum = z.enum([
  'record_count',
  'count',
  'sum',
  'maximum',
  'minimum',
  'average',
  'earliest',
  'latest',
  'percentage',
  'status_percentage',
  'status_percentage_as_float',
  'status_list',
  'checked',
  'unchecked',
])

const groupingTypeEnum = z.enum([
  'exact',
  'tens',
  'hundreds',
  'thousands',
  'tensofthousands',
  'hundredsofthousands',
  'millions',
  'day',
  'week',
  'month',
  'quarter',
  'year',
  'clustered_date',
  'oneday',
  'fivedays',
  'entitytype',
])

export const summarizeInput = z.strictObject({
  entity: entityName,
  filters: filtersSchema.default([]),
  summaryFields: z
    .array(z.strictObject({ field: fieldPath, type: summaryTypeEnum }))
    .min(1)
    .max(10)
    .refine(
      (items) => new Set(items.map((item) => item.field)).size === items.length,
      'At most one summary aggregation per field is supported by ShotGrid.',
    ),
  grouping: z
    .array(
      z.strictObject({
        field: fieldPath,
        type: groupingTypeEnum.default('exact'),
        direction: z.enum(['asc', 'desc']).default('asc'),
      }),
    )
    .max(3)
    .optional(),
})

export const summarizeDataOutput = z.strictObject({
  summaries: z.record(z.string(), z.unknown()),
  groups: z.array(z.record(z.string(), z.unknown())),
})

export const summarizeCommandOutput = z.union([summarizeDataOutput, validationResult])

const aggAliases: Record<string, SummaryType> = {
  avg: 'average',
  min: 'minimum',
  max: 'maximum',
}

function parseAggSpecs(raw: string | readonly string[] | undefined) {
  const entries = parseCsvValues(raw, 'agg')
  if (!entries.length)
    throw CliErrors.invalidInput(
      'Specify at least one aggregation with --agg <field:type> (e.g. --agg id:count).',
      'agg',
    )
  return entries.map((entry) => {
    if (entry === 'count' || entry === 'record_count') return { field: 'id', type: entry }
    const parts = entry.split(':')
    if (parts.length !== 2 || !parts[0] || !parts[1])
      throw CliErrors.invalidInput(
        `Expected <field>:<type> for --agg (e.g. id:count, duration:sum), got '${entry}'.`,
        'agg',
      )
    return {
      field: parseFieldPath(parts[0], 'agg'),
      type: Object.hasOwn(aggAliases, parts[1]) ? aggAliases[parts[1]] : parts[1],
    }
  })
}

function parseGroupSpecs(raw: string | readonly string[] | undefined) {
  return parseCsvValues(raw, 'by').map((entry) => {
    const parts = entry.split(':')
    if (parts.length > 3 || !parts[0])
      throw CliErrors.invalidInput(
        `Expected <field>[:<type>[:asc|desc]] for --by, got '${entry}'.`,
        'by',
      )
    const desc = parts[0].startsWith('-')
    const rawField = desc || parts[0].startsWith('+') ? parts[0].slice(1) : parts[0]
    return {
      field: parseFieldPath(rawField, 'by'),
      type: parts[1] || 'exact',
      direction: parts[2] ?? (desc ? 'desc' : 'asc'),
    }
  })
}

export async function prepareSummarizeRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(
    rawValues,
    ['entity', 'project', 'where', 'agg', 'by'],
    { allowDryRun: false, timeoutMs, signal },
  )
  if (source.fromJson) {
    return {
      mode: source.mode as 'validate' | 'execute',
      fromJson: true,
      whereList: [] as string[],
      projectId: undefined as number | undefined,
      raw: source.raw,
    }
  }

  const { entity, project, where, agg, by } = source.inline
  const entityStr = typeof entity === 'string' ? parseEntityName(entity, 'entity') : entity
  const projectId =
    project !== undefined ? parsePositiveInt(project as string | number, 'project') : undefined
  const whereList = asStringArray(where) ?? []
  const summaryFields = parseAggSpecs(agg as string | string[] | undefined)
  const grouping = by !== undefined ? parseGroupSpecs(by as string | string[]) : undefined

  return {
    mode: source.mode as 'validate' | 'execute',
    fromJson: false,
    whereList,
    projectId,
    raw: {
      ...(entityStr !== undefined ? { entity: entityStr } : {}),
      summaryFields,
      ...(grouping && grouping.length > 0 ? { grouping } : {}),
    } as Record<string, unknown>,
  }
}

function flattenSummaryGroups(
  groups: readonly SummaryGroup[],
  groupFields: readonly string[],
  summaryCols: readonly { field: string; label: string }[],
  depth = 0,
  prefix: Record<string, unknown> = {},
): Record<string, unknown>[] {
  const colName = groupFields[depth] ?? `group_${depth + 1}`
  const rows: Record<string, unknown>[] = []
  for (const grp of groups) {
    const current = { ...prefix, [colName]: grp.group_value ?? grp.group_name }
    if (Array.isArray(grp.groups) && grp.groups.length > 0) {
      rows.push(...flattenSummaryGroups(grp.groups, groupFields, summaryCols, depth + 1, current))
    } else {
      const row: Record<string, unknown> = { ...current }
      for (const col of summaryCols) {
        const key = Object.hasOwn(current, col.label) ? `summary_${col.label}` : col.label
        row[key] = grp.summaries?.[col.field] ?? null
      }
      rows.push(row)
    }
  }
  return rows
}

export async function runSummarize(
  prepared: Awaited<ReturnType<typeof prepareSummarizeRequest>>,
  parseSummarize: (val: unknown) => z.infer<typeof summarizeInput>,
  context: CommandContext,
) {
  const { mode, fromJson, whereList, projectId, raw } = prepared
  const preliminary = parseSummarize(attachFilters(raw, fromJson, projectId, whereList))

  if (mode === 'validate') {
    const unchecked =
      !fromJson && whereList.length > 0
        ? ['siteSchema', 'fieldTypes', 'permissions', 'records']
        : ['siteSchema', 'permissions', 'records']
    return {
      data: { valid: true as const, input: preliminary, unchecked },
      meta: { mode: 'validate', writeAttempted: false },
      text: offlineValidText,
    }
  }

  return await withReadClient(
    context,
    async ({ client, getEntityFields }) => {
      const resolver =
        !fromJson && whereList.length > 0
          ? await createFilterSchemaResolver(
              preliminary.entity,
              projectId,
              whereList,
              getEntityFields,
            )
          : undefined
      const query = resolver
        ? parseSummarize(attachFilters(raw, fromJson, projectId, whereList, resolver))
        : preliminary

      const result = await client.dynamic.summarize(
        query.entity,
        query.filters as DynamicFilters,
        query.summaryFields,
        { grouping: query.grouping, signal: context.signal },
      )

      const summaryCols = query.summaryFields.map((s) => ({
        field: s.field,
        label: `${s.field}_${s.type}`,
      }))
      const groupFields = query.grouping?.map((g) => g.field) ?? []
      const groupFieldSet = new Set(groupFields)
      const effectiveSummaryCols = summaryCols.map((c) =>
        groupFieldSet.has(c.label) ? `summary_${c.label}` : c.label,
      )
      let text: string
      if (result.groups && result.groups.length > 0) {
        const rows = flattenSummaryGroups(result.groups, groupFields, summaryCols)
        const cols = [...groupFields, ...effectiveSummaryCols]
        text = formatCollection(rows, cols, context)
      } else {
        const card = Object.fromEntries(
          summaryCols.map((col) => [col.label, result.summaries?.[col.field] ?? null]),
        )
        const labels = summaryCols.map((c) => c.label)
        text = formatSingleRecord(card, context, {
          ref: query.entity,
          cardRecord: card,
          cardTitle: `Summary for ${query.entity}`,
          columns: labels,
        })
      }

      return {
        data: {
          summaries: result.summaries ?? {},
          groups: (result.groups ?? []) as unknown as Record<string, unknown>[],
        },
        text,
      }
    },
    preliminary.entity,
  )
}
