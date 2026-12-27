import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { CliError, CliErrors } from './errors.js'

export const authMethod = z.enum(['script', 'password', 'session'])
export const profileName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
export const profile = z.strictObject({
  name: profileName,
  site: z.string(),
  method: authMethod,
  id: z.uuid(),
  expiresAt: z.int().positive(),
})
const configSchema = z
  .strictObject({
    version: z.literal(1),
    current: profileName.nullable(),
    profiles: z.array(profile),
  })
  .refine(
    ({ current, profiles }) =>
      new Set(profiles.map(({ name }) => name)).size === profiles.length &&
      new Set(profiles.map(({ id }) => id)).size === profiles.length &&
      (current === null || profiles.some(({ name }) => name === current)),
  )
export const savedSession = profile.extend({
  accessToken: z.string().min(1),
  accessExpiresAt: z.int().positive(),
  refreshToken: z.string().min(1).nullable(),
})
export type Profile = z.infer<typeof profile>
export type Session = z.infer<typeof savedSession>
export type Config = z.infer<typeof configSchema>

function storeError() {
  return CliErrors.storageUnavailable()
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function atomicWrite(path: string, text: string) {
  const temporary = `${path}.${randomUUID()}.tmp`
  let renamed = false
  try {
    await writeFile(temporary, text, { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
    renamed = true
  } finally {
    if (!renamed) await rm(temporary, { force: true })
  }
}

function shell(script: string, env = process.env, signal?: AbortSignal) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw storeError()
  const executable = join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  return spawn(
    executable,
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    {
      env,
      signal,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  )
}

// Fixed scripts, no secret in argv, and no machine-wide protection scope.
export function protectWindows(
  value: string,
  operation: 'Protect' | 'Unprotect',
  signal: AbortSignal,
) {
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $result=[System.Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($result));`
  return new Promise<string>((resolve, reject) => {
    const child = shell(script, process.env, signal)
    let output = ''
    let overflow = false
    const failure = () => (signal.aborted ? signal.reason : storeError())
    child.stdout.setEncoding('ascii').on('data', (chunk: string) => {
      if (overflow) return
      output += chunk
      if (output.length > 1024 * 1024) {
        overflow = true
        child.kill()
      }
    })
    child.on('error', () => reject(failure()))
    child.on('close', (code) => {
      if (!overflow && code === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(output)) resolve(output)
      else reject(failure())
    })
    child.stdin.on('error', () => reject(failure()))
    child.stdin.end(value)
  })
}

// FileShare.None gives the lock process ownership rather than a time-based lease.
// If the CLI is killed, its pipe closes and PowerShell releases the file handle.
async function withLock<T>(lock: string, signal: AbortSignal, action: () => Promise<T>) {
  signal.throwIfAborted()
  const script = `$ErrorActionPreference='Stop'; while ($true) { try { $file=[IO.File]::Open($env:SHOTGRID_INTERNAL_LOCK, 'OpenOrCreate', 'ReadWrite', 'None'); break } catch [IO.IOException] { if (($_.Exception.HResult -band 65535) -ne 32) { throw }; Start-Sleep -Milliseconds 50 } }; try { [Console]::Write('1'); [void][Console]::In.ReadToEnd() } finally { $file.Dispose() }`
  const child = shell(script, { ...process.env, SHOTGRID_INTERNAL_LOCK: lock })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  child.stdin.on('error', () => {})
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        child.kill()
        reject(signal.reason)
      }
      const settle = (error?: Error) => {
        signal.removeEventListener('abort', abort)
        if (error) reject(error)
        else resolve()
      }
      child.stdout.once('data', (value: Buffer) =>
        settle(value.toString('ascii') === '1' ? undefined : storeError()),
      )
      child.once('error', () => settle(storeError()))
      child.once('close', () => settle(storeError()))
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
    signal.throwIfAborted()
    return await action()
  } finally {
    child.stdin.end()
    await closed
  }
}

export function createAuthStore(
  signal: AbortSignal,
  directory = join(process.env.LOCALAPPDATA || homedir(), 'shotgrid-cli'),
) {
  const configFile = join(directory, 'profiles.json')
  const lock = join(directory, 'profiles.lock')
  const file = (id: string) => join(directory, `${id}.dpapi`)
  return {
    async read(): Promise<Config> {
      try {
        return configSchema.parse(JSON.parse(await readFile(configFile, 'utf8')))
      } catch (error) {
        if (missing(error)) return { version: 1, current: null, profiles: [] }
        throw storeError()
      }
    },
    async write(config: Config) {
      await atomicWrite(configFile, JSON.stringify(configSchema.parse(config)))
    },
    async save(session: Session) {
      const clear = Buffer.from(JSON.stringify(savedSession.parse(session))).toString('base64')
      await atomicWrite(file(session.id), await protectWindows(clear, 'Protect', signal))
    },
    async load(item: Profile): Promise<Session> {
      try {
        const protectedData = await readFile(file(item.id), 'ascii')
        const clear = await protectWindows(protectedData, 'Unprotect', signal)
        const session = savedSession.parse(
          JSON.parse(Buffer.from(clear, 'base64').toString('utf8')),
        )
        if (
          Object.keys(item).some(
            (key) => item[key as keyof Profile] !== session[key as keyof Profile],
          )
        )
          throw storeError()
        return session
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof CliError) throw error
        if (missing(error))
          throw CliErrors.authRequired('Run shotgrid auth login to restore this profile.')
        throw storeError()
      }
    },
    async remove(id: string) {
      await rm(file(id), { force: true })
    },
    async locked<T>(action: () => Promise<T>): Promise<T> {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      return await withLock(lock, signal, action)
    },
  }
}
