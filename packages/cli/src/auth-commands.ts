import { randomUUID } from 'node:crypto'
import type { AuthCredentials, AuthTokens } from 'shotgrid-js-sdk'
import { createAuthStore, type Profile, profileName, type Session } from './auth-store.js'
import { CliError, CliErrors } from './errors.js'
import type { AuthContext } from './types.js'

export type { AuthContext }

const weekMs = 7 * 24 * 60 * 60 * 1000
const sizeLimit = 64 * 1024
const envNames = [
  'SHOTGRID_BASE_URL',
  'SHOTGRID_SCRIPT_NAME',
  'SHOTGRID_SCRIPT_KEY',
  'SHOTGRID_USERNAME',
  'SHOTGRID_PASSWORD',
  'SHOTGRID_AUTH_TOKEN',
  'SHOTGRID_SESSION_TOKEN',
] as const

function invalid(message: string, path?: string): never {
  throw CliErrors.configInvalid(message, path)
}

export function rootSite(value: string, path: string) {
  try {
    if (!/^https:\/\/[^\s\\/@?#]+\/?$/i.test(value)) throw new Error()
    return new URL(value).origin
  } catch {
    return invalid(
      'Expected an HTTPS site root without credentials, path, query, or fragment.',
      path,
    )
  }
}

export function environment(env: NodeJS.ProcessEnv) {
  if (!envNames.some((name) => env[name] !== undefined)) return
  const present = (name: (typeof envNames)[number]) => env[name] !== undefined
  const required = (name: (typeof envNames)[number]) => {
    const value = env[name]
    if (!value?.trim()) return invalid(`Set ${name}.`, name)
    return value
  }
  const site = rootSite(required('SHOTGRID_BASE_URL'), 'SHOTGRID_BASE_URL')
  const script = present('SHOTGRID_SCRIPT_NAME') || present('SHOTGRID_SCRIPT_KEY')
  const password =
    present('SHOTGRID_USERNAME') || present('SHOTGRID_PASSWORD') || present('SHOTGRID_AUTH_TOKEN')
  const session = present('SHOTGRID_SESSION_TOKEN')
  if (Number(script) + Number(password) + Number(session) !== 1)
    return invalid('Provide exactly one group of ShotGrid credentials in the environment.')
  if (script)
    return {
      site,
      method: 'script' as const,
      credentials: {
        grantType: 'client_credentials',
        clientId: required('SHOTGRID_SCRIPT_NAME'),
        clientSecret: required('SHOTGRID_SCRIPT_KEY'),
      } satisfies AuthCredentials,
    }
  if (password)
    return {
      site,
      method: 'password' as const,
      credentials: {
        grantType: 'password',
        username: required('SHOTGRID_USERNAME'),
        password: required('SHOTGRID_PASSWORD'),
        authToken: present('SHOTGRID_AUTH_TOKEN') ? required('SHOTGRID_AUTH_TOKEN') : undefined,
      } satisfies AuthCredentials,
    }
  return {
    site,
    method: 'session' as const,
    credentials: {
      grantType: 'session_token',
      sessionToken: required('SHOTGRID_SESSION_TOKEN'),
    } satisfies AuthCredentials,
  }
}

function reauthenticate(
  message = 'Run shotgrid auth login or provide fresh ShotGrid credentials.',
): never {
  throw CliErrors.authRequired(message)
}

export async function exchange(site: string, credentials: AuthCredentials, context: AuthContext) {
  const { AuthService, AuthServiceError } = await import('shotgrid-js-sdk')
  const service = new AuthService({
    baseUrl: site,
    maxRetries: 0,
    timeoutMs: context.timeoutMs,
    maxResponseBytes: sizeLimit,
    maxRequestBytes: sizeLimit,
  })
  try {
    return await service.authenticate(credentials, { signal: context.signal })
  } catch (error) {
    context.signal.throwIfAborted()
    if (error instanceof AuthServiceError && [400, 401, 403].includes(error.status ?? 0))
      reauthenticate('ShotGrid rejected the credentials. Provide fresh credentials and try again.')
    throw CliErrors.requestFailed('No usable token response was received from ShotGrid.')
  }
}

const summarize = ({ id: _id, ...item }: Profile) => item

function tokens(profile: Profile, result: AuthTokens): Session {
  return {
    ...profile,
    accessToken: result.accessToken,
    accessExpiresAt: result.expiresAt,
    refreshToken: result.refreshToken,
  }
}

export async function login(_: unknown, context: AuthContext) {
  if (!context.prompt)
    throw new CliError(
      'Run shotgrid auth login in an interactive terminal, or supply credentials via the environment.',
      undefined,
      'INTERACTION_REQUIRED',
    )
  if (process.platform !== 'win32')
    throw CliErrors.storageUnavailable(
      'Local sign-in storage is currently supported on Windows. Use environment credentials on this platform.',
    )
  const ask = context.prompt
  const store = createAuthStore(context.signal)
  const name = profileName.safeParse((await ask('Profile name [default]: ')).trim() || 'default')
  if (!name.success)
    throw CliErrors.invalidInput(
      'Use 1–64 letters, digits, hyphens or underscores for the profile name.',
      'name',
    )
  const previous = (await store.read()).profiles.find((item) => item.name === name.data)
  if (previous) {
    const answer = (await ask(`Replace profile ${name.data}? [y/N]: `)).trim().toLowerCase()
    if (answer !== 'y' && answer !== 'yes')
      throw CliErrors.invalidInput('The existing profile was not changed.', 'name')
  }
  const site = rootSite((await ask('ShotGrid HTTPS site: ')).trim(), 'site')
  const choice = (
    await ask('Method: [1] Username and password, [2] Script, [3] Session token: ')
  ).trim()
  const required = async (label: string, secret = false) => {
    const value = await ask(`${label}: `, secret)
    if (!value.trim()) invalid(`${label} is required.`)
    return value
  }
  let method: Profile['method']
  let credentials: AuthCredentials
  switch (choice) {
    case '1':
      method = 'password'
      credentials = {
        grantType: 'password',
        username: await required('Username'),
        password: await required('Password', true),
        authToken: (await ask('Two-factor code (Enter to skip): ', true)).trim() || undefined,
      }
      break
    case '2':
      method = 'script'
      credentials = {
        grantType: 'client_credentials',
        clientId: await required('Script name'),
        clientSecret: await required('Script key', true),
      }
      break
    case '3':
      method = 'session'
      credentials = {
        grantType: 'session_token',
        sessionToken: await required('Session token', true),
      }
      break
    default:
      throw CliErrors.invalidInput('Choose method 1, 2 or 3.', 'method')
  }
  const result = await exchange(site, credentials, context)
  const item: Profile = {
    name: name.data,
    site,
    method,
    id: randomUUID(),
    expiresAt: Date.now() + weekMs,
  }
  return await store.locked(async () => {
    const config = await store.read()
    if (config.profiles.find((entry) => entry.name === item.name)?.id !== previous?.id)
      throw CliErrors.invalidInput(
        'This profile changed in another terminal. Run login again.',
        'name',
      )
    await store.save(tokens(item, result))
    try {
      await store.write({
        version: 1,
        current: item.name,
        profiles: [...config.profiles.filter((entry) => entry.name !== item.name), item],
      })
    } catch (error) {
      await store.remove(item.id).catch(() => {})
      throw error
    }
    if (previous) await store.remove(previous.id).catch(() => {})
    return {
      data: summarize(item),
      text: `Signed in to ${item.site} as profile ${item.name}. Local session expires ${new Date(item.expiresAt).toISOString()}.`,
    }
  })
}

export async function list(_: unknown, context: AuthContext) {
  const { current, profiles } = await createAuthStore(context.signal).read()
  return {
    data: { current, profiles: profiles.map(summarize) },
    text:
      profiles
        .map(
          (item) =>
            `${item.name}${item.name === current ? ' (current)' : ''}${item.expiresAt <= Date.now() ? ' (expired)' : ''}`,
        )
        .join('\n') || 'No local profiles. Run shotgrid auth login.',
  }
}

export async function use({ name }: { name: string }, context: AuthContext) {
  const store = createAuthStore(context.signal)
  return await store.locked(async () => {
    const config = await store.read()
    const item = config.profiles.find((entry) => entry.name === name)
    if (!item)
      throw CliErrors.invalidInput(
        'Unknown authentication profile. Run shotgrid auth list.',
        'name',
      )
    await store.write({ ...config, current: name })
    return { data: summarize(item), text: `Selected profile ${name}. No connection was made.` }
  })
}

export async function logout(_: unknown, context: AuthContext) {
  const store = createAuthStore(context.signal)
  return await store.locked(async () => {
    const config = await store.read()
    const item = config.profiles.find((entry) => entry.name === config.current)
    if (!item) return { data: { removed: null }, text: 'No current local profile.' }
    await store.remove(item.id)
    await store.write({
      ...config,
      current: null,
      profiles: config.profiles.filter((entry) => entry.id !== item.id),
    })
    return { data: { removed: item.name }, text: `Removed local profile ${item.name}.` }
  })
}

type Store = Pick<ReturnType<typeof createAuthStore>, 'locked' | 'read' | 'load' | 'save'>
export interface GetProfileSessionOptions {
  expectedProfile?: { id: string; site: string }
  forceRenew?: boolean
  currentAccessToken?: string
}

export async function getProfileSession(
  store: Store,
  refresh: (site: string, refreshToken: string) => Promise<AuthTokens>,
  now = Date.now,
  options: GetProfileSessionOptions = {},
) {
  return await store.locked(async () => {
    const config = await store.read()
    const item = config.profiles.find((entry) => entry.name === config.current)
    if (!item) return reauthenticate()
    if (
      options.expectedProfile &&
      (item.id !== options.expectedProfile.id || item.site !== options.expectedProfile.site)
    ) {
      return reauthenticate(
        'The active authentication profile changed in another terminal. Re-run the command.',
      )
    }
    if (item.expiresAt <= now())
      return reauthenticate('The local session has expired. Run shotgrid auth login.')
    const site = rootSite(item.site, 'site')
    const session = await store.load(item)
    if (
      options.currentAccessToken !== undefined &&
      session.accessToken !== options.currentAccessToken &&
      session.accessExpiresAt > now()
    ) {
      return { session, verified: false }
    }
    if (!options.forceRenew && session.accessExpiresAt > now()) return { session, verified: false }
    if (!session.refreshToken)
      return reauthenticate('The previous renewal did not complete. Run shotgrid auth login.')
    // Persist the no-replay state before starting the single-use exchange.
    await store.save({ ...session, refreshToken: null })
    let result: AuthTokens
    try {
      result = await refresh(site, session.refreshToken)
    } catch (error) {
      if (error instanceof CliError && error.code === 'AUTH_REQUIRED') throw error
      if (error instanceof CliError && error.code === 'REQUEST_FAILED')
        throw CliErrors.requestFailed(
          'Token renewal was not confirmed. Run shotgrid auth login before trying again.',
        )
      throw error
    }
    if (item.expiresAt <= now())
      return reauthenticate('The local session has expired. Run shotgrid auth login.')
    const renewed = tokens(item, result)
    await store.save(renewed)
    return { session: renewed, verified: true }
  })
}

export async function status(_: unknown, context: AuthContext) {
  const identity = environment(process.env)
  if (identity) {
    const { expiresAt } = await exchange(identity.site, identity.credentials, context)
    return {
      text: `ShotGrid accepted the environment credentials for ${identity.site}.`,
      data: {
        source: 'environment',
        site: identity.site,
        method: identity.method,
        accessExpiresAt: expiresAt,
        verified: true,
      },
    }
  }
  const store = createAuthStore(context.signal)
  if (!(await store.read()).current) return reauthenticate()
  const { session, verified } = await getProfileSession(store, (site, refreshToken) =>
    exchange(site, { grantType: 'refresh_token', refreshToken }, context),
  )
  return {
    text: verified
      ? `Renewed profile ${session.name} with ShotGrid.`
      : `Profile ${session.name} has a valid cached token. No connection was made.`,
    data: {
      source: 'profile',
      name: session.name,
      site: session.site,
      method: session.method,
      expiresAt: session.expiresAt,
      accessExpiresAt: session.accessExpiresAt,
      verified,
    },
  }
}
