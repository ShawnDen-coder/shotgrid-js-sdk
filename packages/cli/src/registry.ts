import { z } from 'zod'
import type { AuthContext } from './auth-commands.js'
import { findInput, validationResult } from './find.js'
import { InputError } from './input.js'

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  if (issue.path[0] === 'filters' && issue.code === 'invalid_union') {
    // Prefer the failing child over the alternative branch's generic wrong-type error.
    const path = ['filters']
    let current: z.core.$ZodIssue = issue
    while (current.code === 'invalid_union') {
      const child: z.core.$ZodIssue | undefined = current.errors
        .flat()
        .find(
          (item) =>
            item.path.length > 0 &&
            (item.code === 'invalid_union' || item.path.includes('filters')),
        )
      if (!child) break
      path.push(...child.path.map(String))
      current = child
    }
    throw new InputError(
      'Expected a filter tuple with a supported operator and matching operands, or an all/any group.',
      path.join('.'),
    )
  }
  const field = issue.path.join('.') || 'input'
  const message =
    issue.code === 'unrecognized_keys' ? 'Unexpected property in input.' : issue.message
  throw new InputError(message, field)
}

export const resourceDescriptions = new Map([
  ['entity', 'Inspect record queries offline. No remote operations are available.'],
  ['auth', 'Sign in and select a ShotGrid authentication profile.'],
])

export const catalogInput = z.strictObject({
  resource: z.string().min(1).optional(),
  search: z.string().min(1).optional(),
  effect: z.enum(['read', 'write', 'destructive']).optional(),
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(25),
})
export const describeInput = z.strictObject({
  path: z.array(z.string().min(1)).min(1).max(2),
})

export const globalOptions = [
  ['--json', 'Return one JSON document; errors go to stderr.'],
  ['--no-input', 'Never prompt (already the default).'],
  ['--read-only', 'Do not permit remote record writes.'],
  ['--timeout-ms <ms>', 'Input or operation deadline in milliseconds (default 30000).'],
] as const

type CommandResult = { data: unknown; meta?: Record<string, unknown>; text?: string }
interface Descriptor {
  run: (values: unknown, context: AuthContext) => CommandResult | Promise<CommandResult>
  path: string[]
  description: string
  effect: 'read'
  requiresAuth: boolean
  mode: 'discover' | 'validate' | 'execute'
  localWrite?: boolean
  errors?: string[]
  arguments: { name: string; description: string; variadic?: boolean }[]
  options: { flag: string; description: string; encoding?: 'csv' | 'integer' }[]
  input: z.ZodType
  output: z.ZodType
  constraints: string[]
  examples: string[][]
  inputExample?: Record<string, unknown>
  relatedCommands: string[][]
}

const summary = z.strictObject({
  name: z.string(),
  description: z.string(),
  effect: z.literal('read').optional(),
  mode: z.enum(['discover', 'validate', 'execute']).optional(),
})
const descriptorOutput = z
  .object({
    path: z.array(z.string()),
    description: z.string(),
    effect: z.literal('read'),
    mode: z.enum(['discover', 'validate', 'execute']),
    requiresAuth: z.boolean(),
    inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()),
  })
  .loose()

function operation<T>(
  input: z.ZodType<T>,
  handler: (value: T, context: AuthContext) => ReturnType<Descriptor['run']>,
) {
  return {
    input,
    run: (value: unknown, context: AuthContext) => handler(parse(input, value), context),
  }
}

const empty = z.strictObject({})
const profileName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const profileSummary = z.strictObject({
  name: profileName,
  site: z.string(),
  method: z.enum(['script', 'password', 'session']),
  expiresAt: z.int().positive(),
})
const authErrors = ['AUTH_STORAGE_UNAVAILABLE', 'AUTH_REQUIRED', 'CONFIG_INVALID', 'REQUEST_FAILED']

export const commands: Descriptor[] = [
  {
    path: ['auth', 'login'],
    description: 'Sign in interactively and save a local profile.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: [...authErrors, 'INTERACTION_REQUIRED'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).login(input, context),
    ),
    output: profileSummary,
    constraints: [
      'Requires an interactive Windows terminal. Protects stored tokens with Windows user-scoped data protection. The local session expires after seven days. Never stores passwords or two-factor codes.',
    ],
    examples: [['auth', 'login']],
    relatedCommands: [
      ['auth', 'status'],
      ['auth', 'logout'],
    ],
  },
  {
    path: ['auth', 'list'],
    description: 'List local authentication profiles without contacting ShotGrid.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).list(input, context),
    ),
    output: z.strictObject({ current: profileName.nullable(), profiles: z.array(profileSummary) }),
    constraints: [],
    examples: [['auth', 'list', '--json']],
    relatedCommands: [['auth', 'use']],
  },
  {
    path: ['auth', 'use'],
    description: 'Select a local authentication profile without contacting ShotGrid.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [{ name: 'name', description: 'Existing profile name.' }],
    options: [],
    ...operation(z.strictObject({ name: profileName }), async (input, context) =>
      (await import('./auth-commands.js')).use(input, context),
    ),
    output: profileSummary,
    constraints: ['Explicit ShotGrid environment configuration takes precedence.'],
    examples: [['auth', 'use', 'studio']],
    relatedCommands: [['auth', 'list']],
  },
  {
    path: ['auth', 'status'],
    description: 'Check active authentication and renew an expired access token if possible.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    localWrite: true,
    errors: authErrors,
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).status(input, context),
    ),
    output: z.strictObject({
      source: z.enum(['environment', 'profile']),
      site: z.string(),
      method: profileSummary.shape.method,
      name: profileName.optional(),
      expiresAt: z.int().positive().optional(),
      accessExpiresAt: z.int().positive(),
      verified: z.boolean(),
    }),
    constraints: [
      'A cached access token is not remotely verified unless renewed. Set SHOTGRID_BASE_URL and exactly one credential group: SHOTGRID_SCRIPT_NAME + SHOTGRID_SCRIPT_KEY, SHOTGRID_USERNAME + SHOTGRID_PASSWORD (optionally SHOTGRID_AUTH_TOKEN), or SHOTGRID_SESSION_TOKEN. Environment configuration does not mix with profiles.',
    ],
    examples: [['auth', 'status', '--json']],
    relatedCommands: [
      ['auth', 'login'],
      ['auth', 'list'],
    ],
  },
  {
    path: ['auth', 'logout'],
    description: 'Remove the current local profile and its stored session.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).logout(input, context),
    ),
    output: z.strictObject({ removed: profileName.nullable() }),
    constraints: ['Does not revoke server tokens or clear environment credentials.'],
    examples: [['auth', 'logout']],
    relatedCommands: [['auth', 'login']],
  },
  {
    path: ['commands'],
    description: 'List resources or search command paths.',
    effect: 'read',
    requiresAuth: false,
    mode: 'discover',
    arguments: [{ name: 'resource', description: 'List actions in this resource.' }],
    options: [
      { flag: '--search <text>', description: 'Search command names and descriptions.' },
      { flag: '--effect <effect>', description: 'Filter by read, write or destructive.' },
      { flag: '--limit <count>', description: 'Page size (1–100).', encoding: 'integer' },
      { flag: '--offset <index>', description: 'Zero-based starting index.', encoding: 'integer' },
    ],
    ...operation(catalogInput, catalog),
    output: z.array(summary),
    constraints: [],
    examples: [
      ['commands', '--json'],
      ['commands', 'entity', '--json'],
    ],
    relatedCommands: [['describe']],
  },
  {
    path: ['describe'],
    description: 'Show an offline command contract and examples.',
    effect: 'read',
    requiresAuth: false,
    mode: 'discover',
    arguments: [{ name: 'path', description: 'Command path, e.g. entity find.', variadic: true }],
    ...operation(describeInput, ({ path }) => ({ data: describe(path) })),
    options: [],
    output: descriptorOutput,
    constraints: [],
    examples: [['describe', 'entity', 'find', '--json']],
    relatedCommands: [['commands']],
  },
  {
    path: ['entity', 'find'],
    description: 'Validate a find request locally. Requires --validate; never queries a site.',
    effect: 'read',
    requiresAuth: false,
    mode: 'validate',
    arguments: [{ name: 'entity', description: 'Entity API name. Omit with --input.' }],
    options: [
      {
        flag: '--fields <names>',
        description: 'Comma-separated field API names.',
        encoding: 'csv',
      },
      { flag: '--limit <count>', description: 'Result limit (1–500).', encoding: 'integer' },
      { flag: '--page <number>', description: 'One-based page.', encoding: 'integer' },
      { flag: '--input <file>', description: 'Read JSON from a file or - for stdin.' },
      {
        flag: '--validate',
        description: 'Required. Validate only, without credentials or network.',
      },
    ],
    ...operation(findInput, (input) => ({
      data: { valid: true, input, unchecked: ['siteSchema', 'permissions', 'records'] },
      meta: { writeAttempted: false },
    })),
    output: validationResult,
    inputExample: {
      entity: 'Task',
      fields: ['content'],
      filters: [['project', 'is', { type: 'Project', id: 91 }]],
      limit: 5,
    },
    constraints: [
      'Pass --validate. Supply either positional entity and flags or one --input JSON object, not both.',
      'Fields must be unique. (page - 1) * limit must be a safe integer.',
      'JSON: UTF-8, at most 1 MiB, 32 levels and 10000 values including containers, no duplicate keys.',
      'Only local structure is checked. No records are returned.',
    ],
    examples: [
      ['entity', 'find', 'Task', '--fields', 'content,due_date', '--validate', '--json'],
      ['entity', 'find', '--input', '-', '--validate', '--json'],
    ],
    relatedCommands: [['commands']],
  },
]

export function buildRegistry(definitions: Descriptor[]) {
  const registry = new Map<string, Descriptor>()
  for (const command of definitions) {
    const key = command.path.join(' ')
    if (
      !command.effect ||
      command.path.length < 1 ||
      command.path.length > 2 ||
      command.path.some((part) => !/^[a-z][a-z0-9-]*$/.test(part) || part === 'help') ||
      (command.path.length === 2) !== resourceDescriptions.has(command.path[0]) ||
      registry.has(key)
    )
      throw new Error('Invalid or duplicate command definition.')
    registry.set(key, command)
  }
  for (const command of definitions) {
    for (const path of command.relatedCommands) {
      if (!registry.has(path.join(' '))) throw new Error('Unknown related command.')
    }
  }
  return registry
}
const registry = buildRegistry(commands)

export function describe(path: string[]) {
  const entry = registry.get(path.join(' '))
  if (!entry || entry.path.length !== path.length)
    throw new InputError('Unknown path. Run shotgrid commands --json.', 'path', 'UNKNOWN_COMMAND')
  const { input, output, run: _run, errors = [], ...metadata } = entry
  return {
    ...metadata,
    capabilities: {
      validate: entry.mode === 'validate',
      execute: entry.mode !== 'validate',
      dryRun: false,
      diff: false,
    },
    globalOptions: globalOptions.map(([flag, description]) => ({ flag, description })),
    inputSchema: z.toJSONSchema(input, { io: 'input' }),
    outputSchema: z.toJSONSchema(output, { reused: 'ref' }),
    errors: ['INVALID_INPUT', 'UNKNOWN_COMMAND', 'DEADLINE_EXCEEDED', 'INTERNAL_ERROR', ...errors],
  }
}

export function catalog(input: z.infer<typeof catalogInput>) {
  const { resource, search, effect, offset, limit } = input
  if (resource && !resourceDescriptions.has(resource))
    throw new InputError(
      'Unknown resource. Run shotgrid commands --json.',
      'resource',
      'UNKNOWN_COMMAND',
    )
  const rows =
    resource || search || effect
      ? commands
          .filter((command) => !resource || command.path[0] === resource)
          .filter((command) => !effect || command.effect === effect)
          .map(({ path, description, effect, mode }) => ({
            name: path.join(' '),
            description,
            effect,
            mode,
          }))
          .filter(
            (row) =>
              !search ||
              `${row.name} ${row.description}`.toLowerCase().includes(search.toLowerCase()),
          )
      : Array.from(resourceDescriptions, ([name, description]) => ({ name, description }))
  rows.sort((a, b) => a.name.localeCompare(b.name, 'en'))
  const data = rows.slice(offset, offset + limit)
  return {
    data,
    meta: { count: data.length, nextOffset: offset + limit < rows.length ? offset + limit : null },
  }
}
