import { z } from 'zod'
import {
  findCommandOutput,
  getCommandOutput,
  getInput,
  prepareFindRequest,
  prepareGetRequest,
  prepareSummarizeRequest,
  runFind,
  runGet,
  runSummarize,
  summarizeCommandOutput,
  summarizeInput,
} from './commands/read.js'
import {
  entitiesInput,
  entitiesOutput,
  explainInput,
  explainOutput,
  runEntities,
  runExplain,
} from './commands/schema.js'
import {
  createCommandOutput,
  createInput,
  deleteCommandOutput,
  prepareCreateRequest,
  prepareLifecycleRequest,
  prepareUpdateRequest,
  reviveCommandOutput,
  runCreate,
  runDelete,
  runRevive,
  runUpdate,
  targetRecordInput,
  updateCommandOutput,
  updateInput,
} from './commands/write.js'
import { CliErrors } from './errors.js'
import { findInput } from './find.js'
import type { CommandContext, CommandResult, Descriptor, OptionDefinition } from './types.js'

export type { CommandResult, Descriptor, OptionDefinition }

export function parseSchema<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  if (issue.path[0] === 'filters' && issue.code === 'invalid_union') {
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
    throw CliErrors.invalidInput(
      'Expected a filter tuple with a supported operator and matching operands, or an all/any group.',
      path.join('.'),
    )
  }
  const field = issue.path.join('.') || 'input'
  const message =
    issue.code === 'unrecognized_keys' ? 'Unexpected property in input.' : issue.message
  throw CliErrors.invalidInput(message, field)
}

export const resourceDescriptions = new Map([
  ['auth', 'Sign in and select a ShotGrid authentication profile.'],
])

export const entityVerbs = new Set([
  'get',
  'find',
  'summarize',
  'create',
  'update',
  'delete',
  'revive',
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
  ['-o, --output <format>', 'Output format: table, card, tsv, name or json.'],
  ['--no-headers', 'Omit header line in table and tsv output.'],
  ['--color <mode>', 'Color output: auto, always or never.'],
  ['-q, --quiet', 'Suppress non-essential text; print Type/ID on record actions.'],
  ['--verbose', 'Print redacted phase diagnostics to stderr.'],
  ['--no-input', 'Never prompt interactively.'],
  ['--read-only', 'Do not permit remote record writes.'],
  ['--timeout-ms <ms>', 'Input or operation deadline in milliseconds (default 30000).'],
] as const

const summary = z.strictObject({
  name: z.string(),
  description: z.string(),
  effect: z.enum(['read', 'write', 'destructive']).optional(),
  mode: z.enum(['discover', 'validate', 'execute']).optional(),
})

const descriptorOutput = z
  .object({
    path: z.array(z.string()),
    description: z.string(),
    effect: z.enum(['read', 'write', 'destructive']),
    mode: z.enum(['discover', 'validate', 'execute']),
    requiresAuth: z.boolean(),
    inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()),
  })
  .loose()

function operation<T>(
  input: z.ZodType<T>,
  handler: (value: T, context: CommandContext) => ReturnType<Descriptor['run']>,
) {
  return {
    input,
    run: (value: Record<string, unknown>, context: CommandContext) =>
      handler(parseSchema(input, value), context),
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
const onlineReadErrors = [...authErrors, 'FORBIDDEN', 'NOT_FOUND', 'INVALID_FIELD_VALUE']
const onlineWriteErrors = [
  ...onlineReadErrors,
  'READ_ONLY',
  'CONFIRMATION_REQUIRED',
  'WRITE_OUTCOME_UNKNOWN',
]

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
    description: 'List or search available CLI commands.',
    effect: 'read',
    requiresAuth: false,
    mode: 'discover',
    arguments: [{ name: 'resource', description: 'Optional group filter (e.g. auth, entity).' }],
    options: [
      { flag: '--search <text>', description: 'Search command names and descriptions.' },
      { flag: '--effect <effect>', description: 'Filter by read, write or destructive.' },
      { flag: '--limit <count>', description: 'Page size (1–100).', encoding: 'integer' },
      { flag: '--offset <index>', description: 'Zero-based starting index.', encoding: 'integer' },
    ],
    ...operation(catalogInput, catalog),
    output: z.array(summary),
    constraints: [],
    examples: [['commands'], ['commands', '--effect', 'write', '--json']],
    relatedCommands: [['inspect']],
  },
  {
    path: ['inspect'],
    aliases: ['describe'],
    description: 'Show an offline JSON Schema contract, capabilities and examples for a command.',
    effect: 'read',
    requiresAuth: false,
    mode: 'discover',
    arguments: [
      { name: 'path', description: 'Command path, e.g. find or update.', variadic: true },
    ],
    ...operation(describeInput, ({ path }) => ({ data: describe(path) })),
    options: [],
    output: descriptorOutput,
    constraints: ['Alias: describe.'],
    examples: [
      ['inspect', 'find', '--json'],
      ['inspect', 'update', '--json'],
    ],
    relatedCommands: [['commands']],
  },
  {
    path: ['entities'],
    description: 'List ShotGrid entity types available on the site.',
    effect: 'read',
    requiresAuth: true,
    mode: 'execute',
    errors: onlineReadErrors,
    arguments: [],
    options: [
      {
        flag: '-p, --project <id>',
        description: 'Project ID for schema context.',
        encoding: 'integer',
      },
      { flag: '--search <text>', description: 'Filter by entity API name or label.' },
      { flag: '--custom', description: 'Show only CustomEntity types.' },
      {
        flag: '--limit <count>',
        description: 'Page size (1–200, default 50).',
        encoding: 'integer',
      },
      { flag: '--offset <index>', description: 'Zero-based starting index.', encoding: 'integer' },
    ],
    ...operation(entitiesInput, runEntities),
    output: entitiesOutput,
    constraints: ['Always pass API names (not display labels) to entity commands.'],
    examples: [['entities'], ['entities', '-p', '91', '--custom', '--json']],
    relatedCommands: [['explain'], ['find']],
  },
  {
    path: ['explain'],
    description: 'Inspect entity fields or a single Entity.field schema and allowed operations.',
    effect: 'read',
    requiresAuth: true,
    mode: 'execute',
    errors: onlineReadErrors,
    arguments: [
      {
        name: 'target',
        description: 'Entity API name (Task) or Entity.field (Task.task_assignees).',
      },
    ],
    options: [
      {
        flag: '-p, --project <id>',
        description: 'Project ID for project-specific schema.',
        encoding: 'integer',
      },
      { flag: '--search <text>', description: 'Filter entity fields by API name or label.' },
      { flag: '--type <dataType>', description: 'Filter entity fields by ShotGrid data type.' },
      { flag: '--editable', description: 'Show only editable fields.' },
      { flag: '--required', description: 'Show only mandatory fields.' },
      {
        flag: '--limit <count>',
        description: 'Page size (1–200, default 50).',
        encoding: 'integer',
      },
      { flag: '--offset <index>', description: 'Zero-based starting index.', encoding: 'integer' },
    ],
    ...operation(explainInput, runExplain),
    output: explainOutput,
    constraints: [
      'Pass <Entity> to list fields or <Entity>.<field> to inspect validTypes, validValues and operations.',
    ],
    examples: [
      ['explain', 'Task', '-p', '91'],
      ['explain', 'Task.task_assignees', '-p', '91', '--json'],
    ],
    relatedCommands: [['entities'], ['find'], ['update']],
  },
  {
    path: ['get'],
    description: 'Read one visible record by ID (e.g. Task/123 or Task 123).',
    effect: 'read',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'target', description: 'Entity/ID (Task/123) or Entity API name (Task).' },
      { name: 'id', description: 'Positive integer record ID when not using Type/ID.' },
    ],
    options: [
      {
        flag: '--fields <names>',
        description: 'Comma-separated field API names (defaults to all readable fields).',
        repeatable: true,
      },
      { flag: '--retired', description: 'Read a retired (soft-deleted) record.' },
      { flag: '-f, --input <file>', description: 'Read JSON request from file or - for stdin.' },
      { flag: '--validate', description: 'Validate local request shape offline without network.' },
    ],
    input: getInput,
    run: async (values, context) => {
      const prepared = await prepareGetRequest(values, context.timeoutMs, context.signal)
      return await runGet(
        { mode: prepared.mode, input: parseSchema(getInput, prepared.raw) },
        context,
      )
    },
    output: getCommandOutput,
    inputExample: { entity: 'Task', id: 123, fields: ['content', 'sg_status_list'] },
    constraints: [
      'Returns exit code 5 (NOT_FOUND) if the record does not exist or is not visible.',
      'Do not combine -f/--input with positional target or --fields.',
    ],
    examples: [
      ['get', 'Task/123'],
      ['get', 'Task', '123', '--fields', 'content,sg_status_list', '--json'],
    ],
    relatedCommands: [['find'], ['explain'], ['update']],
  },
  {
    path: ['find'],
    description:
      'Search entity records with bounded pagination, or validate offline with --validate.',
    effect: 'read',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'entity', description: 'Entity API name (e.g. Task). Omit with -f/--input.' },
    ],
    options: [
      { flag: '-p, --project <id>', description: 'Filter by project ID.', encoding: 'integer' },
      {
        flag: '-w, --where <expr>',
        description: 'Filter expression (repeatable, combined with AND).',
        repeatable: true,
      },
      {
        flag: '--fields <names>',
        description: 'Comma-separated field API names.',
        repeatable: true,
      },
      {
        flag: '--sort <fields>',
        description: 'Comma-separated sort fields; prefix - for descending (e.g. -updated_at,id).',
        repeatable: true,
      },
      { flag: '--retired', description: 'Search retired records instead of active records.' },
      {
        flag: '--limit <count>',
        description: 'Result limit (1–500, default 25).',
        encoding: 'integer',
      },
      { flag: '--page <number>', description: 'One-based page number.', encoding: 'integer' },
      { flag: '-f, --input <file>', description: 'Read JSON from a file or - for stdin.' },
      {
        flag: '--validate',
        description: 'Validate request structure offline without credentials or network.',
      },
    ],
    input: findInput,
    run: async (values, context) => {
      const prepared = await prepareFindRequest(values, context.timeoutMs, context.signal)
      return await runFind(prepared, (candidate) => parseSchema(findInput, candidate), context)
    },
    output: findCommandOutput,
    inputExample: {
      entity: 'Task',
      fields: ['content'],
      filters: [['project', 'is', { type: 'Project', id: 91 }]],
      limit: 5,
    },
    constraints: [
      'Supply either positional entity and flags or one -f/--input JSON object, not both.',
      'Inline -w/--where coerces field values against the site schema when executed online.',
      'Fields must be unique. (page - 1) * limit must be a safe integer.',
      'JSON: UTF-8, at most 1 MiB, 32 levels and 10000 values including containers, no duplicate keys.',
    ],
    examples: [
      ['find', 'Task', '-p', '91', '-w', 'sg_status_list=ip', '--fields', 'content,due_date'],
      ['find', '--input', '-', '--validate', '--json'],
    ],
    relatedCommands: [['get'], ['summarize'], ['explain']],
  },
  {
    path: ['summarize'],
    description: 'Aggregate and group entity records on the server.',
    effect: 'read',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'entity', description: 'Entity API name (e.g. Task). Omit with -f/--input.' },
    ],
    options: [
      { flag: '-p, --project <id>', description: 'Filter by project ID.', encoding: 'integer' },
      {
        flag: '-w, --where <expr>',
        description: 'Filter expression (repeatable, combined with AND).',
        repeatable: true,
      },
      {
        flag: '--agg <field:type>',
        description: 'Aggregation spec such as id:count or duration:sum (repeatable).',
        repeatable: true,
      },
      {
        flag: '--by <field>',
        description: 'Group by field[:type[:asc|desc]] (up to 3 levels).',
        repeatable: true,
      },
      { flag: '-f, --input <file>', description: 'Read JSON from a file or - for stdin.' },
      { flag: '--validate', description: 'Validate request structure offline without network.' },
    ],
    input: summarizeInput,
    run: async (values, context) => {
      const prepared = await prepareSummarizeRequest(values, context.timeoutMs, context.signal)
      return await runSummarize(
        prepared,
        (candidate) => parseSchema(summarizeInput, candidate),
        context,
      )
    },
    output: summarizeCommandOutput,
    inputExample: {
      entity: 'Task',
      filters: [['project', 'is', { type: 'Project', id: 91 }]],
      summaryFields: [{ field: 'id', type: 'count' }],
      grouping: [{ field: 'sg_status_list', type: 'exact', direction: 'asc' }],
    },
    constraints: ['At most one summary aggregation per field and up to 3 grouping fields.'],
    examples: [
      ['summarize', 'Task', '-p', '91', '--by', 'sg_status_list', '--agg', 'id:count'],
      ['summarize', 'Task', '-p', '91', '--agg', 'duration:sum', '--json'],
    ],
    relatedCommands: [['find'], ['explain']],
  },
  {
    path: ['create'],
    description: 'Create one entity record with explicit field values.',
    effect: 'write',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    supportsDryRun: true,
    supportsDiff: false,
    errors: onlineWriteErrors,
    arguments: [{ name: 'entity', description: 'Entity API name (e.g. Shot, Task).' }],
    options: [
      {
        flag: '--set <field=value>',
        description: 'Set field value (typed automatically from site schema).',
        repeatable: true,
      },
      { flag: '--clear <fields>', description: 'Set nullable field(s) to null.', repeatable: true },
      {
        flag: '--return-fields <names>',
        description: 'Additional comma-separated field names to return.',
        repeatable: true,
      },
      { flag: '-f, --input <file>', description: 'Read JSON payload from file or - for stdin.' },
      { flag: '--validate', description: 'Validate input structure offline without network.' },
      { flag: '-n, --dry-run', description: 'Preview proposed fields offline without writing.' },
      { flag: '-y, --yes', description: 'Confirm execution without interactive prompt.' },
    ],
    input: createInput,
    run: async (values, context) => {
      const prepared = await prepareCreateRequest(values, context.timeoutMs, context.signal)
      return await runCreate(prepared, (candidate) => parseSchema(createInput, candidate), context)
    },
    output: createCommandOutput,
    inputExample: {
      entity: 'Shot',
      data: { project: { type: 'Project', id: 91 }, code: '010', sg_cut_in: 1001 },
      returnFields: ['sg_status_list'],
    },
    constraints: [
      'Non-interactive runs require -y/--yes. Blocked when --read-only or SHOTGRID_READ_ONLY is active.',
      'Write requests are never automatically replayed. On timeout (exit 7), verify before retrying.',
    ],
    examples: [
      ['create', 'Shot', '--set', 'project=Project/91', '--set', 'code=010', '-n'],
      ['create', 'Shot', '--set', 'project=Project/91', '--set', 'code=010', '-y'],
    ],
    relatedCommands: [['explain'], ['update'], ['get']],
  },
  {
    path: ['update'],
    description: 'Patch explicit fields or add/remove multi-entity links on one record.',
    effect: 'write',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    supportsDryRun: true,
    supportsDiff: true,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Entity/ID (Task/123) or Entity API name (Task).' },
      { name: 'id', description: 'Positive integer record ID when not using Type/ID.' },
    ],
    options: [
      {
        flag: '--set <field=value>',
        description: 'Set scalar/link field, or replace an entire multi_entity list.',
        repeatable: true,
      },
      {
        flag: '--add <field=Type/ID,...>',
        description: 'Append link(s) to a multi_entity field without overwriting existing members.',
        repeatable: true,
      },
      {
        flag: '--remove <field=Type/ID,...>',
        description: 'Remove link(s) from a multi_entity field.',
        repeatable: true,
      },
      {
        flag: '--clear <fields>',
        description: 'Clear field(s) to null (or [] for multi_entity).',
        repeatable: true,
      },
      { flag: '-f, --input <file>', description: 'Read JSON payload from file or - for stdin.' },
      { flag: '--validate', description: 'Validate input structure offline without network.' },
      { flag: '-n, --dry-run', description: 'Preview field operations without writing.' },
      {
        flag: '--diff',
        description: 'With -n/--dry-run, read current values online and show field-level diff.',
      },
      { flag: '-y, --yes', description: 'Confirm execution without interactive prompt.' },
    ],
    input: updateInput,
    run: async (values, context) => {
      const prepared = await prepareUpdateRequest(values, context.timeoutMs, context.signal)
      return await runUpdate(prepared, (candidate) => parseSchema(updateInput, candidate), context)
    },
    output: updateCommandOutput,
    inputExample: {
      entity: 'Task',
      id: 123,
      data: { sg_status_list: 'ip', task_assignees: [{ type: 'HumanUser', id: 456 }] },
      multiEntityUpdateModes: { task_assignees: 'add' },
    },
    constraints: [
      'At most one operation per field. Multi-entity fields in JSON require an explicit multiEntityUpdateModes entry.',
      'Preview safely with -n --diff (allowed even in --read-only mode).',
      'Never automatically replayed; exit code 7 (WRITE_OUTCOME_UNKNOWN) returns a read-only get recovery command.',
    ],
    examples: [
      [
        'update',
        'Task/123',
        '--set',
        'sg_status_list=ip',
        '--add',
        'task_assignees=HumanUser/456',
        '-n',
        '--diff',
      ],
      [
        'update',
        'Task/123',
        '--set',
        'sg_status_list=ip',
        '--add',
        'task_assignees=HumanUser/456',
        '-y',
      ],
    ],
    relatedCommands: [['get'], ['explain'], ['create']],
  },
  {
    path: ['delete'],
    description: 'Retire (soft-delete) one entity record by ID.',
    effect: 'destructive',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    supportsDryRun: true,
    supportsDiff: false,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Entity/ID (Task/123) or Entity API name (Task).' },
      { name: 'id', description: 'Positive integer record ID when not using Type/ID.' },
    ],
    options: [
      { flag: '-f, --input <file>', description: 'Read JSON { entity, id } from file or -.' },
      { flag: '--validate', description: 'Validate input structure offline.' },
      { flag: '-n, --dry-run', description: 'Preview retire target offline without writing.' },
      { flag: '-y, --yes', description: 'Confirm retirement without interactive prompt.' },
    ],
    input: targetRecordInput,
    run: async (values, context) => {
      const prepared = await prepareLifecycleRequest(values, context.timeoutMs, context.signal)
      return await runDelete(
        prepared,
        (candidate) => parseSchema(targetRecordInput, candidate),
        context,
      )
    },
    output: deleteCommandOutput,
    inputExample: { entity: 'Task', id: 123 },
    constraints: [
      'Idempotent when the record is already retired (changed: false). Use revive to undo.',
    ],
    examples: [
      ['delete', 'Task/123', '-n'],
      ['delete', 'Task/123', '-y'],
    ],
    relatedCommands: [['revive'], ['get']],
  },
  {
    path: ['revive'],
    description: 'Restore a previously retired (soft-deleted) record by ID.',
    effect: 'write',
    requiresAuth: true,
    mode: 'execute',
    supportsValidate: true,
    supportsDryRun: true,
    supportsDiff: true,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Entity/ID (Task/123) or Entity API name (Task).' },
      { name: 'id', description: 'Positive integer record ID when not using Type/ID.' },
    ],
    options: [
      { flag: '-f, --input <file>', description: 'Read JSON { entity, id } from file or -.' },
      { flag: '--validate', description: 'Validate input structure offline.' },
      { flag: '-n, --dry-run', description: 'Preview revive target without writing.' },
      { flag: '--diff', description: 'With -n/--dry-run, check current retired state online.' },
      { flag: '-y, --yes', description: 'Confirm revival without interactive prompt.' },
    ],
    input: targetRecordInput,
    run: async (values, context) => {
      const prepared = await prepareLifecycleRequest(values, context.timeoutMs, context.signal)
      return await runRevive(
        prepared,
        (candidate) => parseSchema(targetRecordInput, candidate),
        context,
      )
    },
    output: reviveCommandOutput,
    inputExample: { entity: 'Task', id: 123 },
    constraints: ['Restores retired records via ShotGrid revive endpoint.'],
    examples: [
      ['revive', 'Task/123', '-n', '--diff'],
      ['revive', 'Task/123', '-y'],
    ],
    relatedCommands: [['delete'], ['get']],
  },
]

export function buildRegistry(definitions: Descriptor[]) {
  const registry = new Map<string, Descriptor>()
  const seenAliases = new Set<string>()
  for (const command of definitions) {
    const key = command.path.join(' ')
    if (
      !command.effect ||
      command.path.length < 1 ||
      command.path.length > 2 ||
      command.path.some((part) => !/^[a-z][a-z0-9-]*$/.test(part) || part === 'help') ||
      (command.path.length === 2) !== resourceDescriptions.has(command.path[0]) ||
      registry.has(key) ||
      seenAliases.has(key)
    )
      throw new Error('Invalid or duplicate command definition.')
    registry.set(key, command)
    for (const alias of command.aliases ?? []) {
      const aliasKey = [...command.path.slice(0, -1), alias].join(' ')
      if (registry.has(aliasKey) || seenAliases.has(aliasKey))
        throw new Error('Duplicate command alias.')
      seenAliases.add(aliasKey)
    }
  }
  for (const command of definitions) {
    for (const path of command.relatedCommands) {
      if (!registry.has(path.join(' '))) throw new Error('Unknown related command.')
    }
  }
  return registry
}

const registry = buildRegistry(commands)

function normalizeCommandPath(path: readonly string[]): string[] {
  if (path.length === 1 && path[0] === 'describe') return ['inspect']
  if (path.length === 2 && path[0] === 'entity' && entityVerbs.has(path[1])) return [path[1]]
  return [...path]
}

function editDistance(a: string, b: string, maxDistance?: number): number {
  if (maxDistance !== undefined && Math.abs(a.length - b.length) > maxDistance) {
    return maxDistance + 1
  }
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }
  return dp[a.length][b.length]
}

export function suggestCommand(attempt: string): string | undefined {
  const clean = attempt.trim().toLowerCase()
  if (!clean) return undefined
  const candidates = [...commands.map((c) => c.path.join(' ')), ...resourceDescriptions.keys()]
  let best: { name: string; score: number } | undefined
  for (const candidate of candidates) {
    const threshold = Math.max(2, Math.floor(candidate.length / 3))
    const score = editDistance(clean, candidate, threshold)
    if (score <= threshold && (!best || score < best.score)) {
      best = { name: candidate, score }
    }
  }
  return best?.name
}

export function unknownCommandHint(attempt: string): string {
  const suggestion = suggestCommand(attempt)
  return suggestion
    ? `Did you mean 'shotgrid ${suggestion}'? Run 'shotgrid commands' to list all commands.`
    : "Run 'shotgrid commands' to list all commands."
}

export function describe(path: string[]) {
  const normalized = normalizeCommandPath(path)
  const entry = registry.get(normalized.join(' '))
  if (!entry || entry.path.length !== normalized.length) {
    throw CliErrors.unknownCommand(
      `Unknown command path '${path.join(' ')}'.`,
      'path',
      unknownCommandHint(path.join(' ')),
    )
  }
  const {
    input,
    output,
    run: _run,
    errors = [],
    supportsValidate,
    supportsDryRun,
    supportsDiff,
    ...metadata
  } = entry
  return {
    ...metadata,
    capabilities: {
      validate: Boolean(supportsValidate) || entry.mode === 'validate',
      execute: entry.mode !== 'validate',
      dryRun: Boolean(supportsDryRun),
      diff: Boolean(supportsDiff),
    },
    globalOptions: globalOptions.map(([flag, description]) => ({ flag, description })),
    inputSchema: z.toJSONSchema(input, { io: 'input' }),
    outputSchema: z.toJSONSchema(output, { reused: 'ref' }),
    errors: ['INVALID_INPUT', 'UNKNOWN_COMMAND', 'DEADLINE_EXCEEDED', 'INTERNAL_ERROR', ...errors],
  }
}

export function catalog(input: z.infer<typeof catalogInput>) {
  const { resource, search, effect, offset, limit } = input
  if (resource && resource !== 'entity' && !resourceDescriptions.has(resource)) {
    throw CliErrors.unknownCommand(
      `Unknown command group '${resource}'.`,
      'resource',
      unknownCommandHint(resource),
    )
  }
  const rows = commands
    .filter((command) => {
      if (!resource) return true
      if (resource === 'entity')
        return command.path.length === 1 && entityVerbs.has(command.path[0])
      return command.path[0] === resource
    })
    .filter((command) => !effect || command.effect === effect)
    .map(({ path, description, effect: cmdEffect, mode }) => ({
      name: path.join(' '),
      description,
      effect: cmdEffect,
      mode,
    }))
    .filter(
      (row) =>
        !search || `${row.name} ${row.description}`.toLowerCase().includes(search.toLowerCase()),
    )
  rows.sort((a, b) => a.name.localeCompare(b.name, 'en'))
  const data = rows.slice(offset, offset + limit)
  return {
    data,
    meta: { count: data.length, nextOffset: offset + limit < rows.length ? offset + limit : null },
  }
}
