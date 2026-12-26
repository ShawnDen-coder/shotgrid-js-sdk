import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { buildRegistry, commands, type describe } from '../dist/registry.js'
import type { Descriptor } from '../src/types.ts'
import { baseEnv, cliBin, runCliJsonSync, runCliSync } from './helpers/cli-runner.ts'

type ValidationPayload = {
  valid: boolean
  input: Record<string, unknown> & { filters?: unknown }
  unchecked: string[]
}

const check = ['find', '--validate'] as const
const stdin = [...check, '-f', '-'] as const

test('offline cases keep the success and recovery contracts across process boundaries', () => {
  const cases = JSON.parse(
    readFileSync(
      new URL('../../../verification/fixtures/shotgrid/cases.json', import.meta.url),
      'utf8',
    ),
  ) as { input: Record<string, unknown>; error?: string }[]

  for (const { input, error } of cases) {
    const result = runCliJsonSync(
      ['find', '--validate', '--input', '-'],
      JSON.stringify(input),
      error ? 2 : 0,
    )
    assert.equal(result.meta.command, 'find')
    if (error) {
      assert.equal(result.error.code, error)
      assert.equal(result.meta.status, 'failed')
      assert.deepEqual(result.error.recovery.command, ['inspect', 'find', '--json'])
    } else {
      assert.equal(result.meta.status, 'succeeded')
      assert.deepEqual(result.data.input, { filters: [], limit: 25, page: 1, ...input })
    }
  }
  // Legacy `entity find` and `describe` compatibility forwarding still works seamlessly
  const legacy = runCliJsonSync(
    ['entity', 'find', '--validate', '--input', '-'],
    JSON.stringify(cases[0].input),
  )
  assert.equal(legacy.data.valid, true)
  assert.deepEqual(runCliJsonSync(['describe', 'entity', 'find']).data.path, ['find'])
})

test('inline and JSON pagination agree at normalization and overflow boundaries', () => {
  for (const [limit, page] of [
    [1, Number.MAX_SAFE_INTEGER],
    [500, 1],
    [500, Math.floor(Number.MAX_SAFE_INTEGER / 500) + 2],
    [501, 1],
  ] as const) {
    const status =
      limit <= 500 && BigInt(page - 1) * BigInt(limit) <= BigInt(Number.MAX_SAFE_INTEGER) ? 0 : 2
    const inline = runCliJsonSync(
      ['find', 'Task', '--validate', '--limit', String(limit), '--page', String(page)],
      '',
      status,
    )
    const piped = runCliJsonSync(
      ['find', '--validate', '--input', '-'],
      JSON.stringify({ entity: 'Task', limit, page }),
      status,
    )
    assert.deepEqual(inline, piped)
  }
})

test('a fresh process discovers version, help and CRUD contracts offline without credentials', () => {
  const ver = runCliSync(['--version'])
  assert.equal(ver.status, 0)
  assert.match(ver.stdout, /^shotgrid-cli\/\d+\.\d+\.\d+/)
  assert.equal(runCliJsonSync(['-V']).data.contractVersion, 1)

  const root = runCliSync([])
  assert.equal(root.status, 0)
  assert.equal(root.stderr, '')
  assert.match(root.stdout, /commands --json/)
  assert.match(runCliSync(['help', 'update']).stdout, /--dry-run/)

  const all = runCliJsonSync<{ name: string }[]>(['commands']).data
  assert.ok(all.some(({ name }) => name === 'find'))
  assert.ok(all.some(({ name }) => name === 'update'))
  const { data } = runCliJsonSync<ReturnType<typeof describe>>(['inspect', 'find'])
  assert.equal(data.requiresAuth, true)
  assert.equal(data.capabilities.validate, true)
  assert.equal(data.capabilities.execute, true)
  const props = data.inputSchema.properties as Record<string, Record<string, unknown>>
  assert.equal(props.limit.maximum, 500)
  assert.equal(props.limit.default, 25)
  assert.equal(data.inputSchema.additionalProperties, false)

  const piped = runCliSync(
    ['find', '--input', '-', '--validate', '--json'],
    JSON.stringify(data.inputExample),
  )
  assert.equal(piped.status, 0, piped.stderr)
  assert.deepEqual(JSON.parse(piped.stdout).data.input.filters, data.inputExample?.filters)
})

test('catalog search, filters, pagination and descriptor links agree with the registry', () => {
  const page = runCliJsonSync(['commands', '--effect', 'read', '--limit', '1'])
  assert.equal(page.meta.nextOffset, 1)
  assert.equal(
    runCliJsonSync(['commands', '--effect', 'read', '--offset', String(commands.length)]).meta
      .nextOffset,
    null,
  )
  assert.deepEqual(
    runCliJsonSync<{ name: string }[]>(['commands', '--effect', 'write']).data.map((c) => c.name),
    ['create', 'revive', 'update'],
  )
  assert.deepEqual(
    runCliJsonSync<{ name: string }[]>(['commands', '--effect', 'destructive']).data.map(
      (c) => c.name,
    ),
    ['delete'],
  )
  assert.equal(
    runCliJsonSync<{ name: string }[]>(['commands', '--search', 'FIND']).data[0].name,
    'find',
  )
  for (const { path } of commands) {
    assert.deepEqual(runCliJsonSync(['inspect', ...path]).data.path, path)
  }
  const invalidEntries: Descriptor[] = [
    commands[0],
    { ...commands[0], path: ['help'] },
    { ...commands[0], path: ['extra'], effect: undefined as unknown as Descriptor['effect'] },
    { ...commands[0], path: ['extra'], relatedCommands: [['missing']] },
  ]
  for (const invalid of invalidEntries) {
    assert.throws(() => buildRegistry([...commands, invalid]))
  }
})

test('equivalent flags, file and stdin yield identical normalized inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shotgrid-cli-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, '查询 request.json')
  const request = {
    entity: 'CustomEntity32',
    fields: ['code', 'entity.Asset.code'],
    filters: [['project', 'is', { type: 'Project', id: 91 }]],
    limit: 5,
  }
  writeFileSync(file, JSON.stringify(request))
  const inline = runCliJsonSync<ValidationPayload>([
    ...check,
    request.entity,
    '-p',
    '91',
    '--fields',
    request.fields.join(','),
    '--limit',
    '5',
  ])
  assert.deepEqual(inline, runCliJsonSync<ValidationPayload>([...check, '-f', file]))
  assert.deepEqual(
    inline,
    runCliJsonSync<ValidationPayload>(
      ['--read-only', '--no-input', ...stdin],
      JSON.stringify(request),
    ),
  )
  assert.deepEqual(inline.data.input, { ...request, page: 1 })
  assert.equal(inline.meta.writeAttempted, false)
  assert.equal(inline.meta.mode, 'validate')
  assert.ok(inline.data.unchecked.includes('siteSchema'))
})

test('offline dry-run and write safety gates work without network or credentials', () => {
  const dryUpdate = runCliJsonSync([
    'update',
    'Task/123',
    '--set',
    'sg_status_list=ip',
    '--add',
    'task_assignees=HumanUser/456',
    '-n',
  ])
  assert.equal(dryUpdate.data.dryRun, true)
  assert.equal(dryUpdate.meta.outcome, 'not_attempted')
  assert.deepEqual(dryUpdate.data.target, { type: 'Task', id: 123 })

  const roFlag = runCliJsonSync(['--read-only', 'delete', 'Task/123', '-y'], '', 4)
  assert.equal(roFlag.error.code, 'READ_ONLY')
  assert.equal(roFlag.meta.outcome, 'not_attempted')

  const roEnv = runCliJsonSync(['update', 'Task/123', '--set', 'code=010', '-y'], '', 4, {
    SHOTGRID_READ_ONLY: '1',
  })
  assert.equal(roEnv.error.code, 'READ_ONLY')

  const unconfirmed = runCliJsonSync(['create', 'Shot', '--set', 'code=010'], '', 4)
  assert.equal(unconfirmed.error.code, 'CONFIRMATION_REQUIRED')
  assert.equal(unconfirmed.meta.outcome, 'not_attempted')
})

test('recursive groups and entity links preserve values including false, null and zero', () => {
  const filters = {
    filter_operator: 'all',
    filters: [
      ['project', 'is', { type: 'Project', id: 91 }],
      {
        filter_operator: 'any',
        filters: [
          ['sg_flag', 'is', false],
          ['due_date', 'is', null],
          ['duration', 'between', 0, 100],
          ['created_at', 'in_last', 1, 'DAY'],
          ['content', 'contains', '走路'],
          ['id', 'in', [1, 2]],
        ],
      },
    ],
  }
  assert.deepEqual(
    runCliJsonSync<ValidationPayload>(stdin, JSON.stringify({ entity: 'Task', filters })).data.input
      .filters,
    filters,
  )
})

test('invalid requests fail closed with a repair path and typo hints', () => {
  const bad = runCliJsonSync([...check, 'Task', '--limit', '0'], '', 2)
  assert.equal(bad.error.path, 'limit')
  const malformed = runCliJsonSync(
    stdin,
    JSON.stringify({
      entity: 'Task',
      filters: [
        ['id', 'is', 1],
        ['id', 'between', 1],
      ],
    }),
    2,
  )
  assert.equal(malformed.error.path, 'filters.1')
  assert.deepEqual(bad.error.recovery.command, ['inspect', 'find', '--json'])

  const typoJson = runCliJsonSync(['upadte'], '', 2)
  assert.equal(typoJson.error.code, 'UNKNOWN_COMMAND')
  assert.match(typoJson.error.hint ?? '', /shotgrid update/)
  const typoHuman = runCliSync(['upadte'])
  assert.equal(typoHuman.status, 2)
  assert.match(typoHuman.stderr, /Did you mean 'shotgrid update'\?/)

  for (const args of [
    [...check, 'Task', '--limt', '2'],
    [...check, 'Task', '--limit', '1', '--limit', '2'],
    [...check, 'Asset', '--limit', '2x'],
    [...check, 'Task', '--fields', 'id,id'],
    [...stdin, 'Task'],
    [...stdin, '--fields', 'code'],
    [...check, '--input', 'nonexistent.json'],
    [...check, 'Task', '--validate'],
    [...check, 'Task', '--page', '0'],
    [...check, 'Task', '--yes'],
    [...check, 'Task', '--timeout-ms', '0'],
    ['get', 'Task'],
    ['find', 'Task', '-n'],
    ['create', 'Task', '--set', 'code=010', '-n', '--diff'],
    ['update', 'Task/1', '--set', 'code=a', '--clear', 'code', '-n'],
    ['commands', '--offset', '-1'],
    ['commands', '--search'],
  ]) {
    assert.equal(runCliJsonSync(args, '', 2).error.code, 'INVALID_INPUT')
  }

  for (const args of [
    ['entit'],
    ['auth', 'unknown'],
    ['commands', 'unknown'],
    ['inspect', 'nonexistent'],
  ]) {
    assert.equal(runCliJsonSync(args, '', 2).error.code, 'UNKNOWN_COMMAND')
  }
})

test('bounded strict UTF-8 JSON rejects duplicate keys, comments and malformed filters', () => {
  const badPayloads: (string | Buffer)[] = [
    '',
    Buffer.from([255]),
    JSON.stringify({ entity: 'Task', filters: [['id', 'in', Array(10000).fill(1)]] }),
    '{}',
    '[]',
    '{"entity":"Task",}',
    '{"entity":"Task"/* comment */}',
    '{"entity":"Task","entity":"Asset"}',
    String.raw`{"entity":"Task","limit":2,"l\u0069mit":3}`,
    '{"entity":"Task","filters":[["project","is",{"type":"Project","id":1,"id":2}]]}',
    '{"entity":"Task","__proto__":{}}',
    '{"entity":"Task","limit":"2"}',
    '{"entity":"Task","limit":501}',
    '{"entity":"Task","page":9007199254740991}',
    '{"entity":"Task","filters":[["project","is",{"type":"Project","id":0}]]}',
    '{"entity":"Task","filters":[["id","between",2]]}',
    '{"entity":"Task","filters":[["code","unknown","x"]]}',
    '['.repeat(33) + ']'.repeat(33),
    `${' '.repeat(1024 * 1024)}{}`,
  ]
  for (const payload of badPayloads) {
    const res = spawnSyncRaw([...stdin, '--json'], payload)
    assert.equal(res.status, 2)
    assert.equal(JSON.parse(res.stderr).error.code, 'INVALID_INPUT')
  }
})

function spawnSyncRaw(args: readonly string[], input: string | Buffer) {
  const res = runCliSyncRaw(args, input)
  return res
}

function runCliSyncRaw(args: readonly string[], input: string | Buffer) {
  if (typeof input === 'string') return runCliSync(args, input)
  const { spawnSync } = requireBuiltinChildProcess()
  const result = spawnSync(process.execPath, [cliBin, ...args], {
    input,
    env: baseEnv,
    timeout: 5000,
  })
  assert.ifError(result.error)
  return {
    status: result.status,
    stdout: result.stdout.toString('utf8'),
    stderr: result.stderr.toString('utf8'),
  }
}

function requireBuiltinChildProcess() {
  return {
    spawnSync: (
      process as unknown as {
        getBuiltinModule: (id: string) => typeof import('node:child_process')
      }
    ).getBuiltinModule('node:child_process').spawnSync,
  }
}

test('idle stdin has a bounded deadline and produces exactly one structured failure', {
  timeout: 5500,
}, async () => {
  const child = spawn(process.execPath, [cliBin, ...stdin, '--timeout-ms', '50', '--json'], {
    env: baseEnv,
  })
  onTestFinished(() => {
    child.kill()
  })
  let stderr = ''
  let stdout = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8')
  })
  const [status] = (await once(child, 'close')) as [number]
  assert.equal(stdout, '')
  assert.equal(status, 6, stderr)
  assert.equal(JSON.parse(stderr).error.code, 'DEADLINE_EXCEEDED')
})
