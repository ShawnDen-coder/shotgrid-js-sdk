import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CliContract, PreviewExecutionResult, ShotGridEffect } from './types.ts'

const execFileAsync = promisify(execFile)

/**
 * Minimal fail-closed fallback contract used only when the `shotgrid` binary
 * cannot be inspected at runtime. Unknown commands are treated as potentially
 * mutating (blocked in read-only mode, confirmed in write-approval mode).
 */
export const FALLBACK_CONTRACT: CliContract = {
  source: 'fallback',
  effects: new Map<string, ShotGridEffect>([
    ['commands', 'read'],
    ['inspect', 'read'],
    ['describe', 'read'],
    ['help', 'read'],
    ['auth', 'auth'],
    ['get', 'read'],
    ['find', 'read'],
    ['summarize', 'read'],
    ['entities', 'read'],
    ['explain', 'read'],
    ['create', 'write'],
    ['update', 'write'],
    ['revive', 'write'],
    ['delete', 'destructive'],
  ]),
  dryRunVerbs: new Set(['create', 'update', 'revive', 'delete']),
  diffVerbs: new Set(['update', 'revive']),
  optionsWithValue: new Set([
    '-o',
    '--output',
    '--color',
    '--timeout-ms',
    '-f',
    '--input',
    '-p',
    '--project',
    '-w',
    '--where',
    '--fields',
    '--sort',
    '--limit',
    '--page',
    '--by',
    '--agg',
    '--set',
    '--add',
    '--remove',
    '--clear',
    '--return-fields',
    '--search',
    '--effect',
    '--offset',
    '--type',
  ]),
}

interface CatalogRow {
  name?: string
  effect?: string
}

interface CatalogEnvelope {
  ok?: boolean
  data?: CatalogRow[]
  meta?: {
    nextOffset?: number | null
  }
}

interface InspectPayload {
  path?: string[]
  effect?: string
  capabilities?: {
    dryRun?: boolean
    diff?: boolean
  }
  options?: Array<{ flag?: string }>
  globalOptions?: Array<{ flag?: string }>
}

const VALID_EFFECTS = new Set<ShotGridEffect>(['read', 'write', 'destructive', 'auth'])
const FLAG_TOKEN_RE = /--?[A-Za-z][A-Za-z0-9-]*/g
const SAFE_CMD_TOKEN_RE = /^[A-Za-z0-9-]+$/
const WINDOWS_UNSAFE_ARG_RE = /[\r\n%!&|<>^]/
const WINDOWS_DIRECT_BIN_RE = /^(?:node|node\.exe)$/i

export function extractFlagSpec(flag: string): { names: string[]; takesValue: boolean } {
  const names = flag.match(FLAG_TOKEN_RE) ?? []
  const takesValue = flag.includes('<') || flag.includes('[')
  return { names, takesValue }
}

function asEffect(value: string | undefined): ShotGridEffect {
  return value && VALID_EFFECTS.has(value as ShotGridEffect) ? (value as ShotGridEffect) : 'unknown'
}

function needsWindowsShell(executable: string): boolean {
  if (process.platform !== 'win32') return false
  const normalized = executable.replaceAll('\\', '/')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  if (WINDOWS_DIRECT_BIN_RE.test(base) || base.toLowerCase().endsWith('.exe')) return false
  return true
}

const EFFECT_SEVERITY: Record<ShotGridEffect, number> = {
  read: 0,
  auth: 1,
  write: 2,
  unknown: 3,
  destructive: 4,
}

function moreSevereEffect(a: ShotGridEffect, b: ShotGridEffect): ShotGridEffect {
  return EFFECT_SEVERITY[b] > EFFECT_SEVERITY[a] ? b : a
}

function quoteWindowsArg(arg: string): string {
  if (arg === '') return '""'
  if (!/[\s"]/.test(arg)) return arg
  // Escape backslashes immediately preceding quotes and trailing backslashes before the closing quote.
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')
  return `"${escaped}"`
}

/**
 * Executes a ShotGrid CLI command safely across POSIX and Windows.
 * On Windows, npm/pnpm `.cmd` shims cannot run with `execFile` directly;
 * when a shell shim is required, arguments containing cmd.exe metacharacters
 * are rejected instead of risking command injection.
 */
export async function execCliCommand(
  executable: string,
  args: string[],
  cwd: string,
  timeout = 30_000,
  options: { readOnly?: boolean; signal?: AbortSignal } = {},
): Promise<PreviewExecutionResult> {
  const useShell = needsWindowsShell(executable)
  if (
    useShell &&
    (WINDOWS_UNSAFE_ARG_RE.test(executable) || args.some((arg) => WINDOWS_UNSAFE_ARG_RE.test(arg)))
  ) {
    return {
      ok: false,
      exitCode: 2,
      stdout: '',
      stderr: '',
      error:
        'Skipped executing Windows .cmd shim because an argument contains shell metacharacters. Invoke via "node <path>/main.js" instead.',
    }
  }

  const cmdLine = useShell
    ? `"${[quoteWindowsArg(executable), ...args.map(quoteWindowsArg)].join(' ')}"`
    : ''
  const targetExecutable = useShell ? (process.env.COMSPEC ?? 'cmd.exe') : executable
  const targetArgs = useShell ? ['/d', '/s', '/c', cmdLine] : args

  const cleanEnv: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase()
    if (upper === 'FORCE_COLOR' || upper === 'SHOTGRID_READ_ONLY') continue
    cleanEnv[key] = value
  }
  const readOnlyEnv: NodeJS.ProcessEnv =
    options.readOnly === false ? {} : { SHOTGRID_READ_ONLY: '1' }
  try {
    const { stdout, stderr } = await execFileAsync(targetExecutable, targetArgs, {
      cwd,
      timeout,
      signal: options.signal,
      maxBuffer: 1024 * 1024,
      windowsVerbatimArguments: useShell,
      env: { ...cleanEnv, ...readOnlyEnv, NO_COLOR: '1' },
    })
    return { ok: true, exitCode: 0, stdout, stderr }
  } catch (err) {
    const record = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {}
    return {
      ok: false,
      exitCode: typeof record.code === 'number' ? record.code : 1,
      stdout: typeof record.stdout === 'string' ? record.stdout : '',
      stderr: typeof record.stderr === 'string' ? record.stderr : '',
      error: typeof record.message === 'string' ? record.message : undefined,
    }
  }
}

/**
 * Builds a `CliContract` from offline `shotgrid commands --json` and
 * `shotgrid inspect <cmd> --json` responses.
 */
export function parseContractFromCliOutputs(
  commandsJson: string,
  inspectJsons: string[],
): CliContract {
  const effects = new Map<string, ShotGridEffect>([
    ['help', 'read'],
    ['auth', 'auth'],
  ])
  const dryRunVerbs = new Set<string>()
  const diffVerbs = new Set<string>()
  const optionsWithValue = new Set<string>()

  let catalogParsed: CatalogEnvelope | undefined
  try {
    catalogParsed = JSON.parse(commandsJson) as CatalogEnvelope
  } catch {
    catalogParsed = undefined
  }
  if (catalogParsed?.ok === true && Array.isArray(catalogParsed.data)) {
    for (const row of catalogParsed.data) {
      if (!row.name) continue
      const key = row.name.trim()
      const effect = asEffect(row.effect)
      effects.set(key, effect)
      const head = key.split(/\s+/)[0]
      if (head) {
        const existing = effects.get(head)
        effects.set(head, existing ? moreSevereEffect(existing, effect) : effect)
      }
    }
  }

  for (const raw of inspectJsons) {
    try {
      const parsed = JSON.parse(raw) as { ok?: boolean; data?: InspectPayload }
      if (parsed.ok !== true || !parsed.data) continue
      const data = parsed.data
      const key = Array.isArray(data.path) ? data.path.join(' ') : ''
      if (key) effects.set(key, asEffect(data.effect))
      if (data.capabilities?.dryRun && key) dryRunVerbs.add(key)
      if (data.capabilities?.diff && key) diffVerbs.add(key)

      for (const opt of [...(data.globalOptions ?? []), ...(data.options ?? [])]) {
        if (!opt.flag) continue
        const spec = extractFlagSpec(opt.flag)
        if (!spec.takesValue) continue
        for (const name of spec.names) optionsWithValue.add(name)
      }
    } catch {
      // Skip malformed inspect payloads while keeping fail-closed defaults.
    }
  }

  return {
    source: 'dynamic',
    effects,
    dryRunVerbs,
    diffVerbs,
    optionsWithValue,
  }
}

const contractCache = new Map<string, Promise<CliContract>>()

async function fetchAllCatalogRows(
  executable: string,
  prefixArgs: string[],
  cwd: string,
  run: typeof execCliCommand,
  timeoutMs = 5_000,
  signal?: AbortSignal,
): Promise<CatalogRow[] | null> {
  const rows: CatalogRow[] = []
  let offset = 0

  for (let page = 0; page < 20; page += 1) {
    if (signal?.aborted) return null
    const args = [...prefixArgs, 'commands', '--json', '--limit', '100', '--offset', String(offset)]
    const result = await run(executable, args, cwd, timeoutMs, { signal })
    if (!result.ok) return null

    let parsed: CatalogEnvelope
    try {
      parsed = JSON.parse(result.stdout) as CatalogEnvelope
    } catch {
      return null
    }
    if (parsed.ok !== true || !Array.isArray(parsed.data)) return null
    rows.push(...parsed.data)

    const nextOffset = parsed.meta?.nextOffset
    if (typeof nextOffset !== 'number' || nextOffset <= offset) return rows
    offset = nextOffset
  }

  // Fail closed instead of silently truncating a huge command catalog.
  return null
}

/**
 * Loads and caches the offline CLI contract via paginated `commands --json`
 * and bounded `inspect --json` calls. Fallback results are NOT permanently
 * cached so subsequent calls retry after transient failures.
 */
export function loadCliContract(
  executable: string,
  prefixArgs: string[],
  cwd: string,
  run: typeof execCliCommand = execCliCommand,
  options: { discoveryTimeoutMs?: number; inspectConcurrency?: number; signal?: AbortSignal } = {},
): Promise<CliContract> {
  const discoveryTimeoutMs = options.discoveryTimeoutMs ?? 5_000
  const inspectConcurrency = Math.max(1, options.inspectConcurrency ?? 4)
  const signal = options.signal
  const cacheKey = JSON.stringify([cwd, executable, prefixArgs])
  const existing = contractCache.get(cacheKey)
  if (existing) return existing

  const promise = (async (): Promise<CliContract> => {
    const rows = await fetchAllCatalogRows(
      executable,
      prefixArgs,
      cwd,
      run,
      discoveryTimeoutMs,
      signal,
    )
    if (!rows) {
      contractCache.delete(cacheKey)
      return FALLBACK_CONTRACT
    }

    const names = [
      ...new Set(
        rows
          .map((row) => row.name?.trim())
          .filter((name): name is string => Boolean(name))
          .filter((name) => name.split(/\s+/).every((part) => SAFE_CMD_TOKEN_RE.test(part))),
      ),
    ]

    // Bound concurrent subprocesses to avoid Windows spawn spikes.
    const validInspects: string[] = []
    for (let i = 0; i < names.length; i += inspectConcurrency) {
      if (signal?.aborted) break
      const batch = names.slice(i, i + inspectConcurrency)
      const results = await Promise.all(
        batch.map((name) =>
          run(
            executable,
            [...prefixArgs, 'inspect', ...name.split(/\s+/), '--json'],
            cwd,
            discoveryTimeoutMs,
            { signal },
          ),
        ),
      )
      for (const res of results) {
        if (res.ok) validInspects.push(res.stdout)
      }
    }

    const catalogEnvelope = JSON.stringify({ ok: true, data: rows })
    const contract = parseContractFromCliOutputs(catalogEnvelope, validInspects)
    // Never permanently cache a partial contract when any inspect call failed or was aborted.
    if (validInspects.length < names.length) {
      contractCache.delete(cacheKey)
      return {
        ...contract,
        optionsWithValue: new Set([
          ...FALLBACK_CONTRACT.optionsWithValue,
          ...contract.optionsWithValue,
        ]),
      }
    }
    return contract
  })().catch((error) => {
    contractCache.delete(cacheKey)
    throw error
  })

  contractCache.set(cacheKey, promise)
  return promise
}

export function clearContractCache(): void {
  contractCache.clear()
}
