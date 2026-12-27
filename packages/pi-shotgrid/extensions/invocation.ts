import { DEFAULT_CONFIG, type GuardPolicyConfig } from './config.ts'
import { FALLBACK_CONTRACT } from './contract.ts'
import { collectCommandTexts, tokenizeShellCommand, unquote } from './shell.ts'
import type { CliContract, ShotGridFlags, ShotGridInvocation } from './types.ts'

export const ENV_ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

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

const SHOTGRID_BINS = new Set(['shotgrid', 'shotgrid.exe', 'shotgrid.cmd'])
const NODE_BINS = new Set(['node', 'node.exe'])

export function isKnownBoolCluster(
  arg: string,
  clusterChars: readonly string[] = DEFAULT_CONFIG.policy.knownBoolClusterChars,
): boolean {
  if (!arg.startsWith('-') || arg.startsWith('--') || arg.length <= 2) return false
  const allowed = new Set(clusterChars)
  for (const ch of arg.slice(1)) {
    if (!allowed.has(ch)) return false
  }
  return true
}

export function normalizeBasename(token: string): string {
  const normalized = unquote(token).replaceAll('\\', '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function isShotGridBin(token: string): boolean {
  const base = normalizeBasename(token).toLowerCase()
  const unescaped = process.platform === 'win32' ? base : base.replaceAll('\\', '')
  return SHOTGRID_BINS.has(base) || SHOTGRID_BINS.has(unescaped)
}

function isNodeMainScript(token: string): boolean {
  const normalized = unquote(token).replaceAll('\\', '/').toLowerCase()
  return (
    normalized.endsWith('/packages/cli/dist/main.js') ||
    normalized.endsWith('/shotgrid-cli/dist/main.js') ||
    normalized === 'packages/cli/dist/main.js' ||
    normalized === 'dist/main.js'
  )
}

const PASS_THROUGH_WRAPPERS = new Set(['command', 'exec', 'nohup', 'time', 'sudo'])
const COMPOUND_PREFIX_KEYWORDS = new Set(['{', 'then', 'do', 'else', 'elif', '!'])
const ENV_VALUE_FLAGS = new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])
const ENV_BOOL_FLAGS = new Set(['-i', '--ignore-environment', '-0', '--null', '--'])
const SUDO_VALUE_FLAGS = new Set(['-u', '--user', '-g', '--group', '-h', '--host', '-C', '-p'])
const TIMEOUT_VALUE_FLAGS = new Set(['-s', '--signal', '-k', '--kill-after'])
const EXEC_VALUE_FLAGS = new Set(['-a'])

export interface LeadingEnvResult {
  tokens: string[]
  envOverrides: Record<string, string>
  unsetVars: string[]
  clearedEnvironment: boolean
  splitStringArgs: string[]
}

export function skipLeadingEnv(tokens: string[]): LeadingEnvResult {
  const envOverrides: Record<string, string> = {}
  const unsetVars: string[] = []
  const splitStringArgs: string[] = []
  let clearedEnvironment = false
  let index = 0

  while (index < tokens.length) {
    const token = tokens[index]
    const base = normalizeBasename(token).toLowerCase()
    if (base === 'env' && index + 1 < tokens.length) {
      index += 1
      while (index < tokens.length) {
        const envTok = tokens[index]
        if (ENV_BOOL_FLAGS.has(envTok)) {
          if (envTok === '-i' || envTok === '--ignore-environment') clearedEnvironment = true
          index += 1
          if (envTok === '--') break
          continue
        }
        if (ENV_VALUE_FLAGS.has(envTok) && index + 1 < tokens.length) {
          if (envTok === '-u' || envTok === '--unset') unsetVars.push(tokens[index + 1])
          if (envTok === '-S' || envTok === '--split-string') {
            splitStringArgs.push(tokens[index + 1])
          }
          index += 2
          continue
        }
        if (envTok.startsWith('-u') && envTok.length > 2) {
          unsetVars.push(envTok.slice(2))
          index += 1
          continue
        }
        if (envTok.startsWith('--unset=')) {
          unsetVars.push(envTok.slice('--unset='.length))
          index += 1
          continue
        }
        if (envTok.startsWith('-S') && envTok.length > 2) {
          splitStringArgs.push(envTok.slice(2))
          index += 1
          continue
        }
        if (envTok.startsWith('--split-string=')) {
          splitStringArgs.push(envTok.slice('--split-string='.length))
          index += 1
          continue
        }
        break
      }
      continue
    }
    const match = ENV_ASSIGNMENT_RE.exec(token)
    if (!match) break
    envOverrides[match[1]] = match[2]
    index += 1
  }

  return {
    tokens: tokens.slice(index),
    envOverrides,
    unsetVars,
    clearedEnvironment,
    splitStringArgs,
  }
}

export function stripLeadingPrefixes(tokens: string[]): LeadingEnvResult {
  let current = tokens
  const envOverrides: Record<string, string> = {}
  const unsetVars: string[] = []
  const splitStringArgs: string[] = []
  let clearedEnvironment = false

  for (;;) {
    let trimmedStart = 0
    while (trimmedStart < current.length && COMPOUND_PREFIX_KEYWORDS.has(current[trimmedStart])) {
      trimmedStart += 1
    }
    if (trimmedStart > 0) {
      current = current.slice(trimmedStart)
      continue
    }

    const envRes = skipLeadingEnv(current)
    Object.assign(envOverrides, envRes.envOverrides)
    unsetVars.push(...envRes.unsetVars)
    splitStringArgs.push(...envRes.splitStringArgs)
    if (envRes.clearedEnvironment) clearedEnvironment = true

    const afterWrapper = skipPassThroughWrappers(envRes.tokens)
    if (afterWrapper.length === current.length) {
      let end = afterWrapper.length
      while (end > 0 && afterWrapper[end - 1] === '}') end -= 1
      return {
        tokens: end === afterWrapper.length ? afterWrapper : afterWrapper.slice(0, end),
        envOverrides,
        unsetVars,
        clearedEnvironment,
        splitStringArgs,
      }
    }
    current = afterWrapper
  }
}

function skipPassThroughWrappers(tokens: string[]): string[] {
  let index = 0
  while (index < tokens.length) {
    const base = normalizeBasename(tokens[index]).toLowerCase()
    if (PASS_THROUGH_WRAPPERS.has(base) && index + 1 < tokens.length) {
      index += 1
      const valueFlags =
        base === 'sudo' ? SUDO_VALUE_FLAGS : base === 'exec' ? EXEC_VALUE_FLAGS : undefined
      while (index < tokens.length && tokens[index].startsWith('-') && tokens[index] !== '--') {
        const flag = tokens[index]
        if (valueFlags?.has(flag) && index + 1 < tokens.length) index += 2
        else index += 1
      }
      if (tokens[index] === '--') index += 1
      continue
    }
    if (base === 'timeout' && index + 2 < tokens.length) {
      index += 1
      while (index < tokens.length && tokens[index].startsWith('-')) {
        const flag = tokens[index]
        if (TIMEOUT_VALUE_FLAGS.has(flag) && index + 1 < tokens.length) index += 2
        else index += 1
      }
      if (index + 1 < tokens.length) index += 1 // skip duration token
      continue
    }
    break
  }
  return tokens.slice(index)
}

function resolveInvocationStart(
  tokens: string[],
): { executable: string; prefixArgs: string[]; argStartIndex: number } | null {
  if (tokens.length === 0) return null
  const first = normalizeBasename(tokens[0]).toLowerCase()

  if (isShotGridBin(tokens[0])) {
    return { executable: tokens[0], prefixArgs: [], argStartIndex: 1 }
  }
  if (first === 'npx') {
    let i = 1
    while (i < tokens.length && tokens[i].startsWith('-')) {
      if (tokens[i] === '-p' || tokens[i] === '--package') i += 2
      else i += 1
    }
    if (tokens[i] && isShotGridBin(tokens[i])) {
      return { executable: tokens[0], prefixArgs: tokens.slice(1, i + 1), argStartIndex: i + 1 }
    }
  }
  if (NODE_BINS.has(first)) {
    let i = 1
    while (i < tokens.length && tokens[i].startsWith('-')) i += 1
    if (tokens[i] && isNodeMainScript(tokens[i])) {
      return { executable: tokens[0], prefixArgs: tokens.slice(1, i + 1), argStartIndex: i + 1 }
    }
  }
  if (first === 'pnpm') {
    let i = 1
    while (i < tokens.length && tokens[i].startsWith('-')) {
      if (
        tokens[i] === '--filter' ||
        tokens[i] === '-F' ||
        tokens[i] === '-C' ||
        tokens[i] === '--dir'
      ) {
        i += 2
      } else {
        i += 1
      }
    }
    if (tokens[i] === 'cli') {
      const hasSep = tokens[i + 1] === '--'
      const argStartIndex = hasSep ? i + 2 : i + 1
      return {
        executable: tokens[0],
        prefixArgs: tokens.slice(1, argStartIndex),
        argStartIndex,
      }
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

function splitInlineOption(
  arg: string,
  shortValueFlags: ReadonlySet<string>,
): { name: string; value?: string } {
  const eq = arg.indexOf('=')
  if (eq >= 0) return { name: arg.slice(0, eq), value: arg.slice(eq + 1) }

  if (!arg.startsWith('--') && arg.length > 2) {
    const prefix = arg.slice(0, 2)
    if (shortValueFlags.has(prefix)) return { name: prefix, value: arg.slice(2) }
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
  policy: GuardPolicyConfig,
): { verb: string; target?: string } {
  const first = positionals[0] ?? ''
  const second = positionals[1]

  if (second) {
    const compound = `${first} ${second}`
    if (contract.effects.has(compound)) {
      const rawTarget = positionals[2]
      const maybeId = positionals[3]
      const target =
        rawTarget && maybeId && /^\d+$/.test(maybeId) ? `${rawTarget}/${maybeId}` : rawTarget
      return { verb: compound, target }
    }
  }

  const isLegacyEntity = first === 'entity' && Boolean(second)
  const aliasGroup = Object.hasOwn(policy.legacyAliases, first)
    ? policy.legacyAliases[first]
    : undefined
  const legacyMapped =
    aliasGroup && second && Object.hasOwn(aliasGroup, second) ? aliasGroup[second] : undefined

  const verb = isLegacyEntity ? second : (legacyMapped ?? first)
  const targetIndex = isLegacyEntity || legacyMapped ? 2 : 1
  const rawTarget = positionals[targetIndex]
  if (!rawTarget) return { verb }

  const maybeId = positionals[targetIndex + 1]
  const target = maybeId && /^\d+$/.test(maybeId) ? `${rawTarget}/${maybeId}` : rawTarget
  return { verb, target }
}

function parseFlagsAndCommand(
  rawArgs: string[],
  contract: CliContract,
  policy: GuardPolicyConfig,
): {
  verb: string
  target?: string
  flags: ShotGridFlags
} {
  const flags = createEmptyFlags()
  const shortValueFlags = new Set(policy.shortValueFlags)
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

    const { name, value } = splitInlineOption(arg, shortValueFlags)
    if (value !== undefined) {
      applyValueOption(name, value, flags)
      continue
    }

    if (contract.optionsWithValue.has(arg)) {
      applyValueOption(arg, rawArgs[i + 1], flags)
      i += 1
      continue
    }

    if (isKnownBoolCluster(arg, policy.knownBoolClusterChars)) {
      const cluster = arg.slice(1)
      if (cluster.includes('n')) flags.dryRun = true
      if (cluster.includes('y')) flags.yes = true
    }
  }

  return { ...resolveCommandTarget(positionals, contract, policy), flags }
}

export function parseShotGridInvocation(
  tokens: string[],
  contract: CliContract = FALLBACK_CONTRACT,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
  options: { trustedExecutable?: boolean; prefixLength?: number; fromShell?: boolean } = {},
): ShotGridInvocation | null {
  const { tokens: commandTokens, envOverrides } = options.trustedExecutable
    ? skipLeadingEnv(tokens)
    : stripLeadingPrefixes(tokens)
  const prefixLength = options.prefixLength ?? 0
  const start = options.trustedExecutable
    ? commandTokens.length > prefixLength
      ? {
          executable: commandTokens[0],
          prefixArgs: commandTokens.slice(1, 1 + prefixLength),
          argStartIndex: 1 + prefixLength,
        }
      : null
    : resolveInvocationStart(commandTokens)
  if (!start) return null

  const rawArgs = commandTokens.slice(start.argStartIndex)
  const { verb, target, flags } = parseFlagsAndCommand(rawArgs, contract, policy)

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
    ...(options.fromShell ? { fromShell: true } : {}),
  }
}

export function extractShotGridInvocations(
  command: string,
  contract: CliContract = FALLBACK_CONTRACT,
  policy: GuardPolicyConfig = DEFAULT_CONFIG.policy,
): ShotGridInvocation[] {
  const result: ShotGridInvocation[] = []

  for (const current of collectCommandTexts(command)) {
    for (const tokens of tokenizeShellCommand(current)) {
      const parsed = parseShotGridInvocation(tokens, contract, policy, { fromShell: true })
      if (parsed) result.push(parsed)
    }
  }

  return result
}
