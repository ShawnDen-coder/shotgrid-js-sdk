import type { FieldSchemaInfo, ShotGridClient } from 'shotgrid-js-sdk'
import { environment, exchange, getProfileSession } from './auth-commands.js'
import { createAuthStore } from './auth-store.js'
import { CliError, CliErrors } from './errors.js'
import type { AuthContext, ClientSession, Outcome, Recovery } from './types.js'

const maxPayloadBytes = 4 * 1024 * 1024

/**
 * Pure outcome classifier isomorphic to verification/lean/Model/Cli.lean `classifyOutcome`:
 * - Not dispatched -> `not_attempted`
 * - Dispatched & valid receipt -> `confirmed`
 * - Dispatched & explicit 4xx server refusal -> `rejected`
 * - Dispatched & lost response / timeout / 5xx -> `unknown` (never safe to replay blindly)
 */
export function classifyWriteOutcome(
  dispatched: boolean,
  hasValidReceipt: boolean,
  explicitRefusal: boolean,
): Outcome {
  if (!dispatched) return 'not_attempted'
  if (hasValidReceipt) return 'confirmed'
  if (explicitRefusal) return 'rejected'
  return 'unknown'
}

function asSdkError(
  error: unknown,
):
  | { kind?: string; outcome?: 'not_sent' | 'unknown'; status?: number; cause?: unknown }
  | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const record = error as Record<string, unknown>
  return {
    kind: typeof record.kind === 'string' ? record.kind : undefined,
    outcome:
      record.outcome === 'not_sent' || record.outcome === 'unknown' ? record.outcome : undefined,
    status: typeof record.status === 'number' ? record.status : undefined,
    cause: record.cause,
  }
}

async function resolveConnection(
  context: AuthContext,
  authReplay: 'read-only' | 'never',
): Promise<ClientSession> {
  const { ShotGridClient } = await import('shotgrid-js-sdk')
  const envIdentity = environment(process.env)
  const schemaCache = new Map<string, Promise<Record<string, FieldSchemaInfo>>>()

  let client: ShotGridClient
  let site: string

  if (envIdentity) {
    site = envIdentity.site
    client = new ShotGridClient({
      baseUrl: site,
      credentials: envIdentity.credentials,
      authReplay,
      maxRetries: 0,
      timeoutMs: context.timeoutMs,
      maxRequestBytes: maxPayloadBytes,
      maxResponseBytes: maxPayloadBytes,
    })
    if (authReplay === 'never') {
      try {
        await client.connect({ signal: context.signal })
      } catch (error) {
        throw mapReadError(error, context.signal).withOutcome('not_attempted')
      }
    }
  } else {
    const store = createAuthStore(context.signal)
    if (!(await store.read()).current) {
      throw CliErrors.authRequired(
        'Not authenticated. Run shotgrid auth login or set SHOTGRID_BASE_URL and credentials.',
      )
    }
    const initial = await getProfileSession(store, (targetSite, refreshToken) =>
      exchange(targetSite, { grantType: 'refresh_token', refreshToken }, context),
    )
    site = initial.session.site
    const expectedProfile = { id: initial.session.id, site }
    let currentSession = initial.session
    let handedInitialToken = false
    client = new ShotGridClient({
      baseUrl: site,
      authReplay,
      maxRetries: 0,
      timeoutMs: context.timeoutMs,
      maxRequestBytes: maxPayloadBytes,
      maxResponseBytes: maxPayloadBytes,
      auth: {
        type: 'token',
        getAccessToken: async () => {
          const forceRenew = handedInitialToken
          handedInitialToken = true
          if (!forceRenew && currentSession.accessExpiresAt > Date.now()) {
            return {
              accessToken: currentSession.accessToken,
              expiresAt: currentSession.accessExpiresAt,
            }
          }
          const { session: renewed } = await getProfileSession(
            store,
            (targetSite, refreshToken) =>
              exchange(targetSite, { grantType: 'refresh_token', refreshToken }, context),
            Date.now,
            {
              expectedProfile,
              forceRenew,
              currentAccessToken: currentSession.accessToken,
            },
          )
          currentSession = renewed
          return {
            accessToken: renewed.accessToken,
            expiresAt: renewed.accessExpiresAt,
          }
        },
      },
    })
  }

  const getEntityFields = (entity: string, projectId?: number) => {
    const key = `${entity}:${projectId ?? ''}`
    const cached = schemaCache.get(key)
    if (cached) return cached
    const promise = client.dynamic
      .fieldRead(entity, undefined, projectId, { signal: context.signal })
      .catch((error) => {
        schemaCache.delete(key)
        throw mapReadError(error, context.signal, entity)
      })
    schemaCache.set(key, promise)
    return promise
  }

  return { client, site, getEntityFields }
}

export function mapReadError(error: unknown, signal: AbortSignal, entity?: string): CliError {
  if (error instanceof CliError) return error
  if (signal.aborted) {
    if (signal.reason instanceof CliError) return signal.reason
    return CliErrors.cancelled()
  }
  const err = asSdkError(error)
  if (err?.kind === 'auth_failed' && err.cause instanceof CliError) return err.cause
  if (err?.kind === 'auth_failed' || err?.status === 401) {
    return CliErrors.authRequired(
      'ShotGrid rejected the credentials or expired token. Run shotgrid auth login or provide fresh credentials.',
    )
  }
  if (err?.status === 403) {
    return CliErrors.forbidden('ShotGrid denied permission for this read request.')
  }
  if (err?.status === 404) {
    return CliErrors.notFound(
      entity
        ? `Entity '${entity}' or requested resource was not found on ShotGrid.`
        : 'Requested resource was not found on ShotGrid.',
      entity ? 'entity' : undefined,
      entity
        ? {
            hint: 'List available site entities with: shotgrid entities',
            recovery: { action: 'inspect_schema', command: ['entities', '--json'] },
          }
        : undefined,
    )
  }
  if (err?.status === 400 || err?.status === 422) {
    return CliErrors.invalidField(
      'ShotGrid rejected the query parameters, field names, or filter values.',
      undefined,
      entity
        ? {
            hint: `Check valid fields and types with: shotgrid explain ${entity}`,
            recovery: { action: 'inspect_schema', command: ['explain', entity, '--json'] },
          }
        : undefined,
    )
  }
  return CliErrors.requestFailed('Failed to complete request to ShotGrid.', { retryable: true })
}

export function mapWriteError(
  error: unknown,
  signal: AbortSignal,
  options: { entity: string; id?: number; verifyRecovery: Recovery },
): CliError {
  const { entity, id, verifyRecovery } = options
  const target = id ? `${entity}/${id}` : entity
  if (error instanceof CliError && error.outcome) return error

  const err = asSdkError(error)
  const status = err?.status
  const dispatched = err?.outcome !== 'not_sent'
  const explicitRefusal =
    typeof status === 'number' && status >= 400 && status < 500 && status !== 408
  const outcome = classifyWriteOutcome(dispatched, false, explicitRefusal)

  if (outcome === 'not_attempted') {
    if (err?.kind === 'auth_failed' && err.cause instanceof CliError) {
      return err.cause.withOutcome('not_attempted')
    }
    if (signal.aborted && signal.reason instanceof CliError) {
      return signal.reason.withOutcome('not_attempted')
    }
    if (err?.kind === 'auth_failed' || status === 401) {
      return CliErrors.authRequired('Authentication failed before sending the write request.', {
        outcome,
      })
    }
    return CliErrors.requestFailed('Failed before sending the write request to ShotGrid.', {
      outcome,
    })
  }

  if (outcome === 'rejected') {
    if (status === 401) {
      return CliErrors.authRequired('ShotGrid rejected the token (401). Write was not replayed.', {
        outcome,
      })
    }
    if (status === 403) {
      return CliErrors.forbidden(`ShotGrid denied permission to modify ${target}.`, { outcome })
    }
    if (status === 404) {
      return CliErrors.notFound(
        `Target ${target} was not found or is not visible on ShotGrid.`,
        id ? 'id' : 'entity',
        { outcome },
      )
    }
    if (status === 429) {
      return CliErrors.requestFailed(
        `ShotGrid rate-limited the write request for ${target} (429).`,
        { outcome, retryable: true },
      )
    }
    return CliErrors.invalidField(
      `ShotGrid rejected the field values or constraints for ${target}.`,
      undefined,
      {
        outcome,
        hint: `Inspect field rules with: shotgrid explain ${entity}`,
        recovery: { action: 'inspect_schema', command: ['explain', entity, '--json'] },
      },
    )
  }

  if (
    signal.aborted &&
    signal.reason instanceof CliError &&
    signal.reason.code === 'OPERATION_CANCELLED'
  ) {
    return CliErrors.cancelled(
      `Cancelled after sending write request for ${target}; server outcome is unconfirmed.`,
      {
        outcome: 'unknown',
        retryable: false,
        hint: 'Do NOT re-run the write blindly. Verify the current state first.',
        recovery: verifyRecovery,
      },
    )
  }

  return CliErrors.writeOutcomeUnknown(target, verifyRecovery)
}

export async function withReadClient<T>(
  context: AuthContext,
  action: (session: ClientSession) => Promise<T>,
  entity?: string,
): Promise<T> {
  const session = await resolveConnection(context, 'read-only')
  try {
    return await action(session)
  } catch (error) {
    throw mapReadError(error, context.signal, entity)
  }
}

export async function withWriteSession(context: AuthContext): Promise<ClientSession> {
  return await resolveConnection(context, 'never')
}
