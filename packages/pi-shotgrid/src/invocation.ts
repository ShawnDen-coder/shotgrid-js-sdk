import { FALLBACK_CONTRACT } from './contract.ts'
import { extractCommandSubstitutions, tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, ShotGridFlags, ShotGridInvocation } from './types.ts'

export const ENV_ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

const LEGACY_SCHEMA_VERBS = new Map<string, string>([
  ['entities', 'entities'],
  ['fields', 'explain'],
  ['field', 'explain'],
])

const BOOLEAN_FLAGS = new Map<string, keyof ShotGridFlags>([
  ['--validate', 'validate'],
  ['-n', 'dryRun'],
  ['--dry-run', 'dryRun'],
  ['--diff', 'diff'],
  ['-y', 'yes'],
  ['--yes', 'yes'],
  ['--read-only', 'readOnly'],
  ['--json', 'json'],
])

const SHORT_VALUE_FLAGS = new Set(['-o', '-f', '-p', '-w'])
const KNOWN_BOOL_CLUSTER_CHARS = new Set(['n', 'y', 'q', 'h', 'V'])

const SHOTGRID_BINS = new Set(['shotgrid', 'shotgrid.exe', 'shotgrid.cmd'])
const NODE_BINS = new Set(['node', 'node.exe'])

export function isKnownBoolCluster(arg: string): boolean {
  if (!arg.startsWith('-') || arg.startsWith('--') || arg.length <= 2) return false
  for (const ch of arg.slice(1)) {
    if (!KNOWN_BOOL_CLUSTER_CHARS.has(ch)) return false
  }
  return true
}

function normalizeBasename(token: string): string {
  const normalized = unquote(token).replaceAll('\\', '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function isShotGridBin(token: string): boolean {
  return SHOTGRID_BINS.has(normalizeBasename(token).toLowerCase())
}

function isNodeMainScript(token: string): boolean {
  const normalized = unquote(token).replaceAll('\\', '/').toLowerCase()
  return (
    normalized.endsWith('/packages/cli/dist/main.js') ||
    normalized.endsWith('/shotgrid-cli/dist/main.js') ||
    normalized === 'packages/cli/dist/main.js'
  )
}

function resolveInvocationStart(
  tokens: string[],
): { executable: string; prefixArgs: string[]; argStartIndex: number } | null {
  if (tokens.length === 0) return null
  const first = normalizeBasename(tokens[0]).toLowerCase()

  if (isShotGridBin(tokens[0])) {
    return { executable: tokens[0], prefixArgs: [], argStartIndex: 1 }
  }
  if (first === 'npx' && tokens[1] && isShotGridBin(tokens[1])) {
    return { executable: tokens[0], prefixArgs: [tokens[1]], argStartIndex: 2 }
  }
  if (NODE_BINS.has(first) && tokens[1] && isNodeMainScript(tokens[1])) {
    return { executable: tokens[0], prefixArgs: [tokens[1]], argStartIndex: 2 }
  }
  if (first === 'pnpm' && tokens[1] === 'cli') {
    const hasSep = tokens[2] === '--'
    return {
      executable: tokens[0],
      prefixArgs: hasSep ? ['cli', '--'] : ['cli'],
      argStartIndex: hasSep ? 3 : 2,
    }
  }
  return null
}

function createEmptyFlags(): ShotGridFlags {
  return {
    validate: false,
    dryRun: false,
    diff: false,
    yes: false,
    readOnly: false,
    json: false,
    hasInputFile: false,
    inputUsesStdin: false,
  }
}

function splitInlineOption(arg: string): { name: string; value?: string } {
  const eq = arg.indexOf('=')
  if (eq >= 0) return { name: arg.slice(0, eq), value: arg.slice(eq + 1) }

  // Handle attached short value options such as `-ojson`, `-oname`, `-p91`, `-f-`.
  if (!arg.startsWith('--') && arg.length > 2) {
    const prefix = arg.slice(0, 2)
    if (SHORT_VALUE_FLAGS.has(prefix)) return { name: prefix, value: arg.slice(2) }
  }
  return { name: arg }
}

function applyValueOption(name: string, value: string | undefined, flags: ShotGridFlags): boolean {
  if (name === '-o' || name === '--output') {
    if (value === 'json') flags.json = true
    return true
  }
  if (name === '-f' || name === '--input') {
    flags.hasInputFile = true
    if (value === '-') flags.inputUsesStdin = true
    return true
  }
  return false
}

function resolveCommandTarget(
  positionals: string[],
  contract: CliContract,
): { verb: string; target?: string } {
  const first = positionals[0] ?? ''
  const second = positionals[1]

  if (second) {
    const compound = `${first} ${second}`
    if (contract.effects.has(compound)) return { verb: compound, target: positionals[2] }
  }

  const isLegacyEntity = first === 'entity' && Boolean(second)
  const legacySchemaVerb =
    first === 'schema' && second ? LEGACY_SCHEMA_VERBS.get(second) : undefined

  const verb = isLegacyEntity ? second : (legacySchemaVerb ?? first)
  const targetIndex = isLegacyEntity || legacySchemaVerb ? 2 : 1
  const rawTarget = positionals[targetIndex]
  if (!rawTarget) return { verb }

  const maybeId = positionals[targetIndex + 1]
  const target = maybeId && /^\d+$/.test(maybeId) ? `${rawTarget}/${maybeId}` : rawTarget
  return { verb, target }
}

function parseFlagsAndCommand(
  rawArgs: string[],
  contract: CliContract,
): {
  verb: string
  target?: string
  flags: ShotGridFlags
} {
  const flags = createEmptyFlags()
  const positionals: string[] = []
  let stopFlags = false

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i]

    if (stopFlags || (!arg.startsWith('-') && arg !== '--')) {
      positionals.push(arg)
      continue
    }
    if (arg === '--') {
      stopFlags = true
      continue
    }

    const boolKey = BOOLEAN_FLAGS.get(arg)
    if (boolKey) {
      flags[boolKey] = true
      continue
    }

    const { name, value } = splitInlineOption(arg)
    if (value !== undefined) {
      applyValueOption(name, value, flags)
      continue
    }

    if (contract.optionsWithValue.has(arg)) {
      applyValueOption(arg, rawArgs[i + 1], flags)
      i += 1
      continue
    }

    // Only expand clusters composed solely of known boolean short flags (e.g. -ny, -yq).
    if (isKnownBoolCluster(arg)) {
      const cluster = arg.slice(1)
      if (cluster.includes('n')) flags.dryRun = true
      if (cluster.includes('y')) flags.yes = true
    }
  }

  return { ...resolveCommandTarget(positionals, contract), flags }
}

export function parseShotGridInvocation(
  tokens: string[],
  contract: CliContract = FALLBACK_CONTRACT,
): ShotGridInvocation | null {
  const envOverrides: Record<string, string> = {}
  let index = 0

  while (index < tokens.length) {
    const token = tokens[index]
    if (token === 'env' && index + 1 < tokens.length) {
      index += 1
      continue
    }
    const match = ENV_ASSIGNMENT_RE.exec(token)
    if (!match) break
    envOverrides[match[1]] = match[2]
    index += 1
  }

  const commandTokens = tokens.slice(index)
  const start = resolveInvocationStart(commandTokens)
  if (!start) return null

  const rawArgs = commandTokens.slice(start.argStartIndex)
  const { verb, target, flags } = parseFlagsAndCommand(rawArgs, contract)

  return {
    executable: start.executable,
    prefixArgs: start.prefixArgs,
    rawArgs,
    verb,
    target,
    effect: contract.effects.get(verb) ?? 'unknown',
    flags,
    envOverrides,
    rawSegment: tokens.join(' '),
  }
}

export function extractShotGridInvocations(
  command: string,
  contract: CliContract = FALLBACK_CONTRACT,
): ShotGridInvocation[] {
  const result: ShotGridInvocation[] = []
  const queue = [command]
  const seen = new Set<string>()

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current || seen.has(current)) continue
    seen.add(current)

    for (const tokens of tokenizeShellCommand(current)) {
      const parsed = parseShotGridInvocation(tokens, contract)
      if (parsed) result.push(parsed)
    }
    for (const nested of extractCommandSubstitutions(current)) {
      if (!seen.has(nested)) queue.push(nested)
    }
  }

  return result
}
