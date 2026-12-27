import type { MultiEntityUpdateMode } from 'shotgrid-js-sdk'
import { z } from 'zod'
import { mapWriteError, withReadClient, withWriteSession } from '../client.js'
import { validateMutationAgainstSchema } from '../coercion.js'
import { CliErrors, guardPreWrite } from '../errors.js'
import { entityLink, entityName, positiveId, uniqueFields, validationResult } from '../find.js'
import {
  asStringArray,
  entityPattern,
  parseCsvValues,
  parseEntityName,
  parseTarget,
  resolveRequestSource,
} from '../input.js'
import {
  buildDiffChanges,
  compileMutationFlags,
  inferProjectIdFromMutation,
} from '../mutation-flags.js'
import { formatSingleRecord, renderDiff } from '../output.js'
import { authorizeExecution } from '../policy.js'
import type { CommandContext, DiffChange } from '../types.js'
import { recordOutputSchema } from './read.js'

const offlineValidText = 'Valid local input. Site schema, permissions and records were not checked.'

const mutableFieldName = z
  .string()
  .regex(entityPattern)
  .refine(
    (key) => !['id', 'type', '__proto__', 'constructor', 'prototype'].includes(key),
    'Reserved or immutable field name.',
  )

export const mutationDataSchema = z
  .record(mutableFieldName, z.unknown())
  .refine((obj) => Object.keys(obj).length > 0, 'At least one field value is required.')

export const updateModesSchema = z.record(mutableFieldName, z.enum(['set', 'add', 'remove']))

export const createInput = z.strictObject({
  entity: entityName,
  data: mutationDataSchema,
  returnFields: uniqueFields.default([]),
})

export const updateInput = z
  .strictObject({
    entity: entityName,
    id: positiveId,
    data: mutationDataSchema,
    multiEntityUpdateModes: updateModesSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.multiEntityUpdateModes) return
    for (const [field, mode] of Object.entries(val.multiEntityUpdateModes)) {
      if (!Object.hasOwn(val.data, field)) {
        ctx.addIssue({
          code: 'custom',
          path: ['multiEntityUpdateModes', field],
          message: `Mode '${mode}' specified for '${field}', but '${field}' is missing from data.`,
        })
        continue
      }
      const fieldVal = val.data[field]
      if (!Array.isArray(fieldVal)) {
        ctx.addIssue({
          code: 'custom',
          path: ['data', field],
          message: `Multi-entity mode '${mode}' requires '${field}' to be an array of entity links.`,
        })
        continue
      }
      for (const [idx, item] of fieldVal.entries()) {
        if (!entityLink.safeParse(item).success) {
          ctx.addIssue({
            code: 'custom',
            path: ['data', field, idx],
            message: 'Expected an entity link object { type, id }.',
          })
          break
        }
      }
    }
  })

export const targetRecordInput = z.strictObject({
  entity: entityName,
  id: positiveId,
})

const diffChangeSchema = z.strictObject({
  field: z.string(),
  operation: z.enum(['set', 'add', 'remove', 'clear']),
  observed: z.unknown().optional(),
  proposed: z.unknown(),
})

export const planPreviewOutput = z.strictObject({
  dryRun: z.literal(true),
  diff: z.boolean().optional(),
  action: z.enum(['create', 'update', 'delete', 'revive']),
  target: z.strictObject({
    type: entityName,
    id: positiveId.optional(),
  }),
  changes: z.array(diffChangeSchema).optional(),
})

export const lifecycleOutput = z.strictObject({
  type: entityName,
  id: positiveId,
  retired: z.boolean().optional(),
  revived: z.boolean().optional(),
  changed: z.boolean(),
})

export const createCommandOutput = z.union([
  recordOutputSchema,
  planPreviewOutput,
  validationResult,
])
export const updateCommandOutput = z.union([
  recordOutputSchema,
  planPreviewOutput,
  validationResult,
])
export const deleteCommandOutput = z.union([lifecycleOutput, planPreviewOutput, validationResult])
export const reviveCommandOutput = z.union([lifecycleOutput, planPreviewOutput, validationResult])

function formatOfflineValidation(input: unknown, hasInlineFields: boolean) {
  const unchecked = hasInlineFields
    ? ['siteSchema', 'fieldTypes', 'permissions', 'records']
    : ['siteSchema', 'permissions', 'records']
  return {
    data: { valid: true as const, input, unchecked },
    meta: { mode: 'validate', outcome: 'not_attempted', writeAttempted: false },
    text: offlineValidText,
  }
}

export async function prepareCreateRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(rawValues, ['entity', 'set', 'clear', 'returnFields'], {
    allowDryRun: true,
    timeoutMs,
    signal,
  })
  if (source.fromJson) {
    return { mode: source.mode, fromJson: true, flags: undefined, raw: source.raw }
  }

  const { entity, set, clear, returnFields } = source.inline
  const parsedEntity = typeof entity === 'string' ? parseEntityName(entity, 'entity') : undefined
  if (!parsedEntity)
    throw CliErrors.invalidInput(
      'Expected an entity API name (e.g. shotgrid create Task ...).',
      'entity',
    )
  const setList = asStringArray(set)
  const clearList = asStringArray(clear)
  const retFields =
    returnFields !== undefined
      ? parseCsvValues(returnFields as string | string[], 'returnFields')
      : undefined
  const offlineCompiled = compileMutationFlags({ set: setList, clear: clearList }, undefined, false)

  return {
    mode: source.mode,
    fromJson: false,
    flags: { entity: parsedEntity, set: setList, clear: clearList, returnFields: retFields },
    raw: {
      entity: parsedEntity,
      data: offlineCompiled.data,
      ...(retFields ? { returnFields: retFields } : {}),
    },
  }
}

export async function runCreate(
  prepared: Awaited<ReturnType<typeof prepareCreateRequest>>,
  parseCreate: (val: unknown) => z.infer<typeof createInput>,
  context: CommandContext,
) {
  const { mode, fromJson, flags, raw } = prepared
  const localInput = parseCreate(raw)

  const decision = await authorizeExecution({
    effect: 'write',
    mode,
    supportsDiff: false,
    readOnly: context.readOnly,
    confirmed: context.yes,
    interactive: context.interactive,
    signal: context.signal,
    targetLabel: `new ${localInput.entity}`,
    prompt: context.prompt,
  })

  if (decision === 'localOnly') {
    if (mode === 'validate') return formatOfflineValidation(localInput, !fromJson)
    const changes = buildDiffChanges(localInput.data)
    return {
      data: {
        dryRun: true as const,
        action: 'create' as const,
        target: { type: localInput.entity },
        changes,
      },
      meta: { mode: 'dryRun', outcome: 'not_attempted', writeAttempted: false },
      text: renderDiff({ type: localInput.entity }, changes, {
        hasObserved: false,
        color: context.colorStdout,
      }),
    }
  }

  const { session, finalInput } = await guardPreWrite(async () => {
    const writeSession = await withWriteSession(context)
    const projectId = inferProjectIdFromMutation(localInput.data, flags?.set)
    const schemas = await writeSession.getEntityFields(localInput.entity, projectId)
    if (!fromJson && flags) {
      const compiled = compileMutationFlags({ set: flags.set, clear: flags.clear }, schemas, false)
      return {
        session: writeSession,
        finalInput: parseCreate({
          entity: flags.entity,
          data: compiled.data,
          ...(flags.returnFields ? { returnFields: flags.returnFields } : {}),
        }),
      }
    }
    validateMutationAgainstSchema(localInput.data, undefined, schemas, false)
    return { session: writeSession, finalInput: localInput }
  })

  const requestedFields = Object.keys(finalInput.data)
  try {
    const created = await session.client.dynamic.create(
      finalInput.entity,
      finalInput.data,
      finalInput.returnFields,
      { signal: context.signal, authReplay: 'never' },
    )
    const ref = `${created.type}/${created.id}`
    return {
      data: created,
      meta: { outcome: 'confirmed', requestedFields },
      text: formatSingleRecord(created, context, {
        ref,
        defaultText: `${ref} created`,
        cardTitle: `${ref} created`,
      }),
    }
  } catch (error) {
    throw mapWriteError(error, context.signal, {
      entity: finalInput.entity,
      verifyRecovery: {
        action: 'verify_result',
        command: ['find', finalInput.entity, '--sort', '-id', '--limit', '5', '--json'],
      },
    })
  }
}

export async function prepareUpdateRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(
    rawValues,
    ['target', 'id', 'set', 'add', 'remove', 'clear'],
    { allowDryRun: true, timeoutMs, signal },
  )
  if (source.fromJson) {
    return { mode: source.mode, fromJson: true, flags: undefined, raw: source.raw }
  }

  const { target, id, set, add, remove, clear } = source.inline
  const parsedTarget = parseTarget(
    typeof target === 'string' ? target : undefined,
    typeof id === 'string' || typeof id === 'number' ? id : undefined,
    true,
  )
  const flags = {
    entity: parsedTarget.entity,
    id: parsedTarget.id,
    set: asStringArray(set),
    add: asStringArray(add),
    remove: asStringArray(remove),
    clear: asStringArray(clear),
  }
  const offlineCompiled = compileMutationFlags(flags, undefined, true)

  return {
    mode: source.mode,
    fromJson: false,
    flags,
    raw: {
      entity: parsedTarget.entity,
      id: parsedTarget.id,
      data: offlineCompiled.data,
      ...(offlineCompiled.multiEntityUpdateModes
        ? { multiEntityUpdateModes: offlineCompiled.multiEntityUpdateModes }
        : {}),
    },
  }
}

async function resolveSchemaTypedUpdate(
  localInput: z.infer<typeof updateInput>,
  fromJson: boolean,
  flags: NonNullable<Awaited<ReturnType<typeof prepareUpdateRequest>>['flags']> | undefined,
  getEntityFields: Awaited<ReturnType<typeof withWriteSession>>['getEntityFields'],
  parseUpdate: (val: unknown) => z.infer<typeof updateInput>,
) {
  const projectId = inferProjectIdFromMutation(localInput.data, flags?.set)
  const schemas = await getEntityFields(localInput.entity, projectId)
  if (!fromJson && flags) {
    const compiled = compileMutationFlags(flags, schemas, true)
    return parseUpdate({
      entity: flags.entity,
      id: flags.id,
      data: compiled.data,
      ...(compiled.multiEntityUpdateModes
        ? { multiEntityUpdateModes: compiled.multiEntityUpdateModes }
        : {}),
    })
  }
  validateMutationAgainstSchema(localInput.data, localInput.multiEntityUpdateModes, schemas, true)
  return localInput
}

export async function runUpdate(
  prepared: Awaited<ReturnType<typeof prepareUpdateRequest>>,
  parseUpdate: (val: unknown) => z.infer<typeof updateInput>,
  context: CommandContext,
) {
  const { mode, fromJson, flags, raw } = prepared
  const localInput = parseUpdate(raw)
  const targetRef = `${localInput.entity}/${localInput.id}`

  const decision = await authorizeExecution({
    effect: 'write',
    mode,
    supportsDiff: true,
    readOnly: context.readOnly,
    confirmed: context.yes,
    interactive: context.interactive,
    signal: context.signal,
    targetLabel: targetRef,
    prompt: context.prompt,
  })

  if (decision === 'localOnly') {
    if (mode === 'validate') return formatOfflineValidation(localInput, !fromJson)
    const changes = buildDiffChanges(localInput.data, localInput.multiEntityUpdateModes)
    return {
      data: {
        dryRun: true as const,
        action: 'update' as const,
        target: { type: localInput.entity, id: localInput.id },
        changes,
      },
      meta: { mode: 'dryRun', outcome: 'not_attempted', writeAttempted: false },
      text: renderDiff({ type: localInput.entity, id: localInput.id }, changes, {
        hasObserved: false,
        color: context.colorStdout,
      }),
    }
  }

  if (decision === 'fetch') {
    return await guardPreWrite(() =>
      withReadClient(
        context,
        async ({ client, getEntityFields }) => {
          const resolved = await resolveSchemaTypedUpdate(
            localInput,
            fromJson,
            flags,
            getEntityFields,
            parseUpdate,
          )
          const current = await client.dynamic.findOne(
            resolved.entity,
            [['id', 'is', resolved.id]],
            Object.keys(resolved.data),
            { signal: context.signal },
          )
          if (!current) {
            throw CliErrors.notFound(`${targetRef} was not found or is not visible.`, 'id')
          }
          const changes = buildDiffChanges(resolved.data, resolved.multiEntityUpdateModes, current)
          return {
            data: {
              dryRun: true as const,
              diff: true,
              action: 'update' as const,
              target: { type: resolved.entity, id: resolved.id },
              changes,
            },
            meta: { mode: 'diff', outcome: 'not_attempted', writeAttempted: false },
            text: renderDiff({ type: resolved.entity, id: resolved.id }, changes, {
              hasObserved: true,
              color: context.colorStdout,
            }),
          }
        },
        localInput.entity,
      ),
    )
  }

  const { session, finalInput } = await guardPreWrite(async () => {
    const writeSession = await withWriteSession(context)
    const resolved = await resolveSchemaTypedUpdate(
      localInput,
      fromJson,
      flags,
      writeSession.getEntityFields,
      parseUpdate,
    )
    return { session: writeSession, finalInput: resolved }
  })

  const requestedFields = Object.keys(finalInput.data)
  try {
    const updated = await session.client.dynamic.update(
      finalInput.entity,
      finalInput.id,
      finalInput.data,
      finalInput.multiEntityUpdateModes as Record<string, MultiEntityUpdateMode> | undefined,
      { signal: context.signal, authReplay: 'never' },
    )
    return {
      data: updated,
      meta: { outcome: 'confirmed', requestedFields },
      text: formatSingleRecord(updated, context, {
        ref: targetRef,
        defaultText: `${targetRef} updated (${requestedFields.join(', ')})`,
        cardTitle: `${targetRef} updated`,
      }),
    }
  } catch (error) {
    throw mapWriteError(error, context.signal, {
      entity: finalInput.entity,
      id: finalInput.id,
      verifyRecovery: {
        action: 'verify_result',
        command: ['get', targetRef, '--fields', requestedFields.join(','), '--json'],
      },
    })
  }
}

export async function prepareLifecycleRequest(
  rawValues: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const source = await resolveRequestSource(rawValues, ['target', 'id'], {
    allowDryRun: true,
    timeoutMs,
    signal,
  })
  if (source.fromJson) return { mode: source.mode, raw: source.raw }

  const { target, id } = source.inline
  const parsedTarget = parseTarget(
    typeof target === 'string' ? target : undefined,
    typeof id === 'string' || typeof id === 'number' ? id : undefined,
    true,
  )
  return { mode: source.mode, raw: { entity: parsedTarget.entity, id: parsedTarget.id } }
}

export async function runDelete(
  prepared: Awaited<ReturnType<typeof prepareLifecycleRequest>>,
  parseTargetInput: (val: unknown) => z.infer<typeof targetRecordInput>,
  context: CommandContext,
) {
  const { mode, raw } = prepared
  const targetInput = parseTargetInput(raw)
  const targetRef = `${targetInput.entity}/${targetInput.id}`

  const decision = await authorizeExecution({
    effect: 'destructive',
    mode,
    supportsDiff: false,
    readOnly: context.readOnly,
    confirmed: context.yes,
    interactive: context.interactive,
    signal: context.signal,
    targetLabel: targetRef,
    prompt: context.prompt,
  })

  if (decision === 'localOnly') {
    if (mode === 'validate') return formatOfflineValidation(targetInput, false)
    return {
      data: {
        dryRun: true as const,
        action: 'delete' as const,
        target: { type: targetInput.entity, id: targetInput.id },
      },
      meta: { mode: 'dryRun', outcome: 'not_attempted', writeAttempted: false },
      text: `Dry-run plan: retire ${targetRef}`,
    }
  }

  const session = await guardPreWrite(() => withWriteSession(context))
  try {
    const changed = await session.client.dynamic.delete(targetInput.entity, targetInput.id, {
      signal: context.signal,
      authReplay: 'never',
    })
    const text =
      context.quiet || context.outputFormat === 'name'
        ? targetRef
        : changed
          ? `${targetRef} retired`
          : `${targetRef} unchanged (already retired)`
    return {
      data: { type: targetInput.entity, id: targetInput.id, retired: true, changed },
      meta: { outcome: 'confirmed' },
      text,
    }
  } catch (error) {
    throw mapWriteError(error, context.signal, {
      entity: targetInput.entity,
      id: targetInput.id,
      verifyRecovery: {
        action: 'verify_result',
        command: ['get', targetRef, '--retired', '--json'],
      },
    })
  }
}

export async function runRevive(
  prepared: Awaited<ReturnType<typeof prepareLifecycleRequest>>,
  parseTargetInput: (val: unknown) => z.infer<typeof targetRecordInput>,
  context: CommandContext,
) {
  const { mode, raw } = prepared
  const targetInput = parseTargetInput(raw)
  const targetRef = `${targetInput.entity}/${targetInput.id}`

  const decision = await authorizeExecution({
    effect: 'write',
    mode,
    supportsDiff: true,
    readOnly: context.readOnly,
    confirmed: context.yes,
    interactive: context.interactive,
    signal: context.signal,
    targetLabel: targetRef,
    prompt: context.prompt,
  })

  if (decision === 'localOnly') {
    if (mode === 'validate') return formatOfflineValidation(targetInput, false)
    return {
      data: {
        dryRun: true as const,
        action: 'revive' as const,
        target: { type: targetInput.entity, id: targetInput.id },
      },
      meta: { mode: 'dryRun', outcome: 'not_attempted', writeAttempted: false },
      text: `Dry-run plan: revive ${targetRef}`,
    }
  }

  if (decision === 'fetch') {
    return await guardPreWrite(() =>
      withReadClient(
        context,
        async ({ client }) => {
          const retiredRecord = await client.dynamic.findOne(
            targetInput.entity,
            [['id', 'is', targetInput.id]],
            ['id'],
            { retired_only: true, signal: context.signal },
          )
          const activeRecord = retiredRecord
            ? null
            : await client.dynamic.findOne(
                targetInput.entity,
                [['id', 'is', targetInput.id]],
                ['id'],
                { signal: context.signal },
              )
          if (!retiredRecord && !activeRecord) {
            throw CliErrors.notFound(
              `${targetRef} was not found in active or retired records.`,
              'id',
            )
          }
          const changes: DiffChange[] = [
            {
              field: 'retired',
              operation: 'set',
              observed: Boolean(retiredRecord),
              proposed: false,
            },
          ]
          return {
            data: {
              dryRun: true as const,
              diff: true,
              action: 'revive' as const,
              target: { type: targetInput.entity, id: targetInput.id },
              changes,
            },
            meta: { mode: 'diff', outcome: 'not_attempted', writeAttempted: false },
            text: renderDiff({ type: targetInput.entity, id: targetInput.id }, changes, {
              hasObserved: true,
              color: context.colorStdout,
            }),
          }
        },
        targetInput.entity,
      ),
    )
  }

  const session = await guardPreWrite(() => withWriteSession(context))
  try {
    const changed = await session.client.dynamic.revive(targetInput.entity, targetInput.id, {
      signal: context.signal,
      authReplay: 'never',
    })
    const text =
      context.quiet || context.outputFormat === 'name'
        ? targetRef
        : changed
          ? `${targetRef} revived`
          : `${targetRef} unchanged (already active)`
    return {
      data: { type: targetInput.entity, id: targetInput.id, revived: true, changed },
      meta: { outcome: 'confirmed' },
      text,
    }
  } catch (error) {
    throw mapWriteError(error, context.signal, {
      entity: targetInput.entity,
      id: targetInput.id,
      verifyRecovery: {
        action: 'verify_result',
        command: ['get', targetRef, '--json'],
      },
    })
  }
}
