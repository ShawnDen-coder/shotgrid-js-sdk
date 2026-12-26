import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PresentationFormat } from './present.ts'

export interface GuardCliConfig {
  /** Executable invoked by slash commands (e.g. `shotgrid`, or `node`). */
  executable: string
  /** Optional prefix arguments prepended before CLI subcommands. */
  prefixArgs: string[]
  /** Timeout for offline discovery (`commands` / `inspect`) calls in ms. */
  discoveryTimeoutMs: number
  /** Timeout for preview and read-only slash commands in ms. */
  commandTimeoutMs: number
  /** Max concurrency when running `inspect <cmd> --json`. */
  inspectConcurrency: number
  /** Default row limit applied to `/sg-find` when omitted. */
  defaultFindLimit: number
  /** Maximum characters shown for plain-text fallback outputs. */
  maxOutputChars: number
  /** Default presentation format (`auto`, `table`, `graph`, `json`). */
  defaultFormat: PresentationFormat
  /** Whether to inject `-p <projectId>` automatically on project-scoped slash commands. */
  autoApplyProject: boolean
}

export interface GuardPolicyConfig {
  /** Fail-closed default read-only mode when a session starts. */
  defaultReadOnly: boolean
  /** Default ShotGrid project id applied to prompts and slash commands. */
  defaultProjectId?: number
  /** Commands treated as potentially mutating even if absent from dynamic contract. */
  extraProtectedVerbs: string[]
  /** Commands always considered opaque wrappers when referencing ShotGrid. */
  alwaysOpaqueCommands: string[]
  /** Nested interpreters/shells and the flags that execute arbitrary code. */
  shellFlagWrappers: Record<string, string[]>
  /** Legacy CLI alias remappings (first token -> subverb -> canonical verb). */
  legacyAliases: Record<string, Record<string, string>>
  /** Flags stripped before executing safe dry-run previews. */
  previewStripFlags: string[]
  /** Short flags that take an attached inline value (e.g. `-ojson`, `-p91`). */
  shortValueFlags: string[]
  /** Single-letter boolean flags eligible for cluster expansion (e.g. `-ny`). */
  knownBoolClusterChars: string[]
}

export interface ShotGridSlashCommandSpec {
  /** Pi slash command name (without leading `/`). */
  name: string
  /** ShotGrid CLI command path tokens (e.g. `['auth', 'status']`). */
  cliPath: string[]
  /** Help text shown in Pi command palette. */
  description: string
  /** Append `-p <projectId>` automatically when configured and not supplied by user. */
  projectScoped?: boolean
  /** Append `--limit <defaultFindLimit>` when user omits `--limit`. */
  defaultLimit?: boolean
  /** Require at least one argument from the user. */
  requiresArgs?: boolean
  /** Require read-only guard override (SG:RW) and live diff confirmation before executing. */
  mutating?: boolean
  /** Presentation format override for this slash command (`auto`, `table`, `graph`, `json`). */
  format?: PresentationFormat
  /** Usage hint displayed when required args are missing. */
  usage?: string
}

export interface ShotGridExtensionConfig {
  cli: GuardCliConfig
  policy: GuardPolicyConfig
  slashCommands: ShotGridSlashCommandSpec[]
}

export const DEFAULT_CONFIG: ShotGridExtensionConfig = {
  cli: {
    executable: 'shotgrid',
    prefixArgs: [],
    discoveryTimeoutMs: 5_000,
    commandTimeoutMs: 30_000,
    inspectConcurrency: 4,
    defaultFindLimit: 10,
    maxOutputChars: 1_200,
    defaultFormat: 'auto',
    autoApplyProject: true,
  },
  policy: {
    defaultReadOnly: true,
    defaultProjectId: undefined,
    extraProtectedVerbs: [],
    alwaysOpaqueCommands: [
      'eval',
      'iex',
      'invoke-expression',
      'xargs',
      'start-process',
      'invoke-command',
      'icm',
    ],
    shellFlagWrappers: {
      bash: ['-c'],
      sh: ['-c'],
      zsh: ['-c'],
      dash: ['-c'],
      cmd: ['/c'],
      'cmd.exe': ['/c'],
      pwsh: ['-c', '-command', '-encodedcommand', '-enc'],
      'pwsh.exe': ['-c', '-command', '-encodedcommand', '-enc'],
      powershell: ['-c', '-command', '-encodedcommand', '-enc'],
      'powershell.exe': ['-c', '-command', '-encodedcommand', '-enc'],
      node: ['-e', '--eval', '-p', '--print'],
      'node.exe': ['-e', '--eval', '-p', '--print'],
      python: ['-c'],
      python3: ['-c'],
      'python.exe': ['-c'],
      perl: ['-e'],
      ruby: ['-e'],
    },
    legacyAliases: {
      schema: {
        entities: 'entities',
        fields: 'explain',
        field: 'explain',
      },
    },
    previewStripFlags: [
      '-y',
      '--yes',
      '-q',
      '--quiet',
      '-n',
      '--dry-run',
      '--diff',
      '--json',
      '--validate',
    ],
    shortValueFlags: ['-o', '-f', '-p', '-w'],
    knownBoolClusterChars: ['n', 'y', 'q', 'h', 'V'],
  },
  slashCommands: [
    {
      name: 'sg-auth',
      cliPath: ['auth', 'status'],
      description: 'Check active ShotGrid authentication profile and token expiry',
    },
    {
      name: 'sg-entities',
      cliPath: ['entities'],
      description: 'List ShotGrid entity API names: /sg-entities [--search <text>]',
      projectScoped: true,
    },
    {
      name: 'sg-explain',
      cliPath: ['explain'],
      description: 'Inspect entity fields or constraints: /sg-explain <Entity>[.<field>]',
      projectScoped: true,
      requiresArgs: true,
      usage: 'Usage: /sg-explain <Entity>[.<field>] [-p <projectId>]',
    },
    {
      name: 'sg-get',
      cliPath: ['get'],
      description: 'Read one ShotGrid record: /sg-get <Entity/ID> [--fields ...]',
      requiresArgs: true,
      usage: 'Usage: /sg-get <Entity/ID> [--fields <names>]',
    },
    {
      name: 'sg-graph',
      cliPath: ['get'],
      description: 'Visualize a ShotGrid record and its entity links as a Mermaid flowchart',
      requiresArgs: true,
      format: 'graph',
      usage: 'Usage: /sg-graph <Entity/ID> [--fields <names>]',
    },
    {
      name: 'sg-find',
      cliPath: ['find'],
      description: 'Query ShotGrid records: /sg-find <Entity> [-w <expr>...] [--limit <n>]',
      projectScoped: true,
      defaultLimit: true,
      requiresArgs: true,
      usage: 'Usage: /sg-find <Entity> [-p <projectId>] [-w <expr>...] [--fields <names>]',
    },
    {
      name: 'sg-commands',
      cliPath: ['commands'],
      description: 'List or search available ShotGrid CLI commands',
    },
    {
      name: 'sg-inspect',
      cliPath: ['inspect'],
      description: 'Show JSON Schema contract and examples for a ShotGrid CLI command',
      requiresArgs: true,
      usage: 'Usage: /sg-inspect <command>',
    },
    {
      name: 'sg-summarize',
      cliPath: ['summarize'],
      description: 'Aggregate ShotGrid records: /sg-summarize <Entity> --agg <field:type>',
      projectScoped: true,
      requiresArgs: true,
      usage: 'Usage: /sg-summarize <Entity> --agg <field:type> [--by <field>]',
    },
    {
      name: 'sg-create',
      cliPath: ['create'],
      description: 'Create a ShotGrid record (preview + confirm): /sg-create <Entity> --set k=v',
      requiresArgs: true,
      mutating: true,
      usage: 'Usage: /sg-create <Entity> --set field=value [--set ...]',
    },
    {
      name: 'sg-update',
      cliPath: ['update'],
      description: 'Update a ShotGrid record (diff + confirm): /sg-update <Entity/ID> --set k=v',
      requiresArgs: true,
      mutating: true,
      usage: 'Usage: /sg-update <Entity/ID> --set/--add/--remove/--clear ...',
    },
    {
      name: 'sg-delete',
      cliPath: ['delete'],
      description: 'Retire a ShotGrid record (confirm): /sg-delete <Entity/ID>',
      requiresArgs: true,
      mutating: true,
      usage: 'Usage: /sg-delete <Entity/ID>',
    },
    {
      name: 'sg-revive',
      cliPath: ['revive'],
      description: 'Restore a retired ShotGrid record (diff + confirm): /sg-revive <Entity/ID>',
      requiresArgs: true,
      mutating: true,
      usage: 'Usage: /sg-revive <Entity/ID>',
    },
  ],
}

export interface ShotGridExtensionConfigOverrides {
  cli?: Partial<GuardCliConfig>
  policy?: Partial<GuardPolicyConfig>
  slashCommands?: ShotGridSlashCommandSpec[]
}

function asPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) return Number(value.trim())
  return undefined
}

function parseReadOnlyEnv(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined
  const normalized = raw.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true') return true
  if (normalized === '0' || normalized === 'false') return false
  return undefined
}

function readOptionalConfigFile(cwd: string): ShotGridExtensionConfigOverrides {
  const candidate = join(cwd, '.pi-shotgrid.json')
  if (!existsSync(candidate)) return {}
  try {
    const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as ShotGridExtensionConfigOverrides
  } catch {
    return {}
  }
}

/**
 * Merges defaults, optional project `.pi-shotgrid.json`, explicit overrides,
 * and safe environment variables (`SHOTGRID_CLI_BIN`, `SHOTGRID_GUARD_READ_ONLY`,
 * `SHOTGRID_DEFAULT_PROJECT`). Invalid read-only values always fail closed (`true`).
 */
export function resolveConfig(
  overrides: ShotGridExtensionConfigOverrides = {},
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): ShotGridExtensionConfig {
  const fileOverrides = options.cwd ? readOptionalConfigFile(options.cwd) : {}
  const env = options.env ?? process.env

  const cli: GuardCliConfig = {
    ...DEFAULT_CONFIG.cli,
    ...fileOverrides.cli,
    ...overrides.cli,
  }
  const policy: GuardPolicyConfig = {
    ...DEFAULT_CONFIG.policy,
    ...fileOverrides.policy,
    ...overrides.policy,
    shellFlagWrappers: {
      ...DEFAULT_CONFIG.policy.shellFlagWrappers,
      ...fileOverrides.policy?.shellFlagWrappers,
      ...overrides.policy?.shellFlagWrappers,
    },
    legacyAliases: {
      ...DEFAULT_CONFIG.policy.legacyAliases,
      ...fileOverrides.policy?.legacyAliases,
      ...overrides.policy?.legacyAliases,
    },
  }

  if (env.SHOTGRID_CLI_BIN?.trim()) cli.executable = env.SHOTGRID_CLI_BIN.trim()
  const envReadOnly = parseReadOnlyEnv(env.SHOTGRID_GUARD_READ_ONLY)
  if (envReadOnly !== undefined) policy.defaultReadOnly = envReadOnly
  const envProject = asPositiveInt(env.SHOTGRID_DEFAULT_PROJECT)
  if (envProject !== undefined) policy.defaultProjectId = envProject

  // Fail-closed: only accept explicit boolean `false` to disable default read-only mode.
  policy.defaultReadOnly = policy.defaultReadOnly !== false
  policy.defaultProjectId = asPositiveInt(policy.defaultProjectId)
  cli.discoveryTimeoutMs = asPositiveInt(cli.discoveryTimeoutMs) ?? 5_000
  cli.commandTimeoutMs = asPositiveInt(cli.commandTimeoutMs) ?? 30_000
  cli.inspectConcurrency = asPositiveInt(cli.inspectConcurrency) ?? 4
  cli.defaultFindLimit = asPositiveInt(cli.defaultFindLimit) ?? 10
  cli.maxOutputChars = asPositiveInt(cli.maxOutputChars) ?? 1_200

  const slashCommands =
    overrides.slashCommands ?? fileOverrides.slashCommands ?? DEFAULT_CONFIG.slashCommands

  return { cli, policy, slashCommands }
}
