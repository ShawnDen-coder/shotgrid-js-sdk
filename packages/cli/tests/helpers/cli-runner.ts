import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const cliBin = fileURLToPath(new URL('../../dist/main.js', import.meta.url))
export const baseEnv: NodeJS.ProcessEnv =
  process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}

export interface CliEnvelope<T = Record<string, unknown>> {
  ok: boolean
  data: T
  error: {
    code: string
    message: string
    path?: string
    hint?: string
    retryable: boolean
    recovery: { action: string; command: string[] }
  }
  meta: Record<string, unknown>
}

export function runCliSync(args: readonly string[], input = '', extraEnv: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [cliBin, ...args], {
    input,
    env: { ...baseEnv, ...extraEnv },
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(result.error)
  return result
}

export function runCliJsonSync<T = Record<string, unknown>>(
  args: readonly string[],
  input = '',
  expectedStatus = 0,
  extraEnv: NodeJS.ProcessEnv = {},
): CliEnvelope<T> {
  const { stdout, stderr, status } = runCliSync([...args, '--json'], input, extraEnv)
  assert.equal(status, expectedStatus, `${args.join(' ')}: ${stdout.slice(0, 300)} / ${stderr}`)
  assert.equal(expectedStatus === 0 ? stderr : stdout, '')
  const parsed = JSON.parse(expectedStatus === 0 ? stdout : stderr) as CliEnvelope<T>
  assert.equal(parsed.ok, expectedStatus === 0)
  assert.equal(parsed.meta.contractVersion, 1)
  if (expectedStatus !== 0) assert.equal(parsed.error.retryable, false)
  return parsed
}

export async function runCliAsync(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  expectedCode = 0,
  secretSentinel?: string,
): Promise<{ stdout: string; stderr: string }> {
  let actualCode = 0
  let stdout = ''
  let stderr = ''
  try {
    const res = await execFileAsync(process.execPath, [cliBin, ...args], {
      env: { ...baseEnv, ...env },
      timeout: 15000,
    })
    stdout = res.stdout
    stderr = res.stderr
  } catch (err) {
    const failure = err as NodeJS.ErrnoException & {
      stdout?: string
      stderr?: string
      code?: number
    }
    actualCode = typeof failure.code === 'number' ? failure.code : 1
    stdout = failure.stdout ?? ''
    stderr = failure.stderr ?? ''
  }

  assert.equal(
    actualCode,
    expectedCode,
    `Args [${args.join(' ')}] exited ${actualCode}: stdout=${stdout} stderr=${stderr}`,
  )
  if (secretSentinel) {
    assert.ok(!`${stdout}${stderr}`.includes(secretSentinel), 'Leaked secret sentinel!')
  }
  return { stdout, stderr }
}
