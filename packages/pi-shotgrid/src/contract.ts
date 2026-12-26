import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CliContract, ShotGridEffect } from './types.ts'

const execFileAsync = promisify(execFile)

/**
 * Minimal fail-closed fallback contract used only when the `shotgrid` binary
 * cannot be inspected at runtime. Unknown commands are treated as potentially
 * mutating (blocked in read-only mode, confirmed in write-approval mode).
 */
export const FALLBACK_CONTRACT: CliContract = {
  source: 'fallback',
  effects: {
    commands: 'read',
    inspect: 'read',
    describe: 'read',
    help: 'read',
    auth: 'auth',
    get: 'read',
    find: 'read',
    summarize: 'read',
    entities: 'read',
    explain: 'read',
    create: 'write',
    update: 'write',
    revive: 'write',
    delete: 'destructive',
  },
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
  ]),
}

interface CatalogRow {
  name?: string
  effect?: string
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

export function extractFlagSpec(flag: string): { names: string[]; takesValue: boolean } {
  const names = flag.match(FLAG_TOKEN_RE) ?? []
  const takesValue = flag.includes('<') || flag.includes('[')
  return { names, takesValue }
}

function asEffect(value: string | undefined): ShotGridEffect {
  return value && VALID_EFFECTS.has(value as ShotGridEffect) ? (value as ShotGridEffect) : 'unknown'
}

/**
 * Builds a `CliContract` from offline `shotgrid commands --json` and
 * `shotgrid inspect <cmd> --json` responses.
 */
export function parseContractFromCliOutputs(
  commandsJson: string,
  inspectJsons: string[],
): CliContract {
  const effects: Record<string, ShotGridEffect> = {
    help: 'read',
    auth: 'auth',
  }
  const dryRunVerbs = new Set<string>()
  const diffVerbs = new Set<string>()
  const optionsWithValue = new Set<string>()

  const catalogParsed = JSON.parse(commandsJson) as { ok?: boolean; data?: CatalogRow[] }
  if (catalogParsed.ok === true && Array.isArray(catalogParsed.data)) {
    for (const row of catalogParsed.data) {
      if (!row.name) continue
      const key = row.name.trim()
      effects[key] = asEffect(row.effect)
      const head = key.split(/\s+/)[0]
      if (head && !(head in effects)) effects[head] = asEffect(row.effect)
    }
  }

  for (const raw of inspectJsons) {
    try {
      const parsed = JSON.parse(raw) as { ok?: boolean; data?: InspectPayload }
      if (parsed.ok !== true || !parsed.data) continue
      const data = parsed.data
      const key = Array.isArray(data.path) ? data.path.join(' ') : ''
      if (key) effects[key] = asEffect(data.effect)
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

async function runCliJson(executable: string, args: string[], cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(executable, args, {
      cwd,
      timeout: 5_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, SHOTGRID_READ_ONLY: '1', NO_COLOR: '1' },
    })
    return stdout
  } catch {
    return null
  }
}

/**
 * Loads and caches the offline CLI contract via `commands --json` and `inspect --json`.
 * Falls back to `FALLBACK_CONTRACT` when the CLI binary cannot be queried.
 */
export function loadCliContract(
  executable: string,
  prefixArgs: string[],
  cwd: string,
): Promise<CliContract> {
  const cacheKey = `${executable}::${prefixArgs.join(' ')}`
  const existing = contractCache.get(cacheKey)
  if (existing) return existing

  const promise = (async (): Promise<CliContract> => {
    const commandsOut = await runCliJson(
      executable,
      [...prefixArgs, 'commands', '--json', '--limit', '100'],
      cwd,
    )
    if (!commandsOut) return FALLBACK_CONTRACT

    let names: string[] = []
    try {
      const parsed = JSON.parse(commandsOut) as { ok?: boolean; data?: CatalogRow[] }
      if (parsed.ok === true && Array.isArray(parsed.data)) {
        names = parsed.data.map((row) => row.name).filter((n): n is string => Boolean(n))
      }
    } catch {
      return FALLBACK_CONTRACT
    }

    const inspectResults = await Promise.all(
      names.map((name) =>
        runCliJson(executable, [...prefixArgs, 'inspect', ...name.split(/\s+/), '--json'], cwd),
      ),
    )
    const validInspects = inspectResults.filter((item): item is string => item !== null)
    return parseContractFromCliOutputs(commandsOut, validInspects)
  })()

  contractCache.set(cacheKey, promise)
  return promise
}

export function clearContractCache(): void {
  contractCache.clear()
}
