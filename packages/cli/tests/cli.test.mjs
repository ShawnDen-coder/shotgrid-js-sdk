import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildRegistry, commands } from '../dist/registry.js'

const bin = fileURLToPath(new URL('../dist/main.js', import.meta.url))
const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
function run(args, input = '') {
  const result = spawnSync(process.execPath, [bin, ...args], {
    input,
    env,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(result.error)
  return result
}

function json(args, input = '', status = 0) {
  const { stdout, stderr, status: actual } = run([...args, '--json'], input)
  assert.equal(actual, status, `${args}: ${stdout.slice(0, 300)} / ${stderr}`)
  assert.equal(status === 0 ? stderr : stdout, '')
  const data = JSON.parse(status === 0 ? stdout : stderr)
  assert.equal(data.ok, status === 0)
  assert.equal(data.meta.contractVersion, 1)
  if (status !== 0) assert.equal(data.error.retryable, false)
  return data
}
const find = ['entity', 'find']

test('offline cases keep the success and recovery contracts across process boundaries', () => {
  const cases = JSON.parse(
    readFileSync(
      new URL('../../../verification/fixtures/shotgrid/cases.json', import.meta.url),
      'utf8',
    ),
  )
  for (const { input, error } of cases) {
    const result = json(
      [...find, '--validate', '--input', '-'],
      JSON.stringify(input),
      error ? 2 : 0,
    )
    assert.equal(result.meta.command, 'entity find')
    if (error) {
      assert.equal(result.error.code, error)
      assert.equal(result.meta.status, 'failed')
      assert.deepEqual(result.error.recovery.command, ['describe', 'entity', 'find', '--json'])
    } else {
      assert.equal(result.meta.status, 'succeeded')
      assert.deepEqual(result.data.input, { filters: [], limit: 25, page: 1, ...input })
    }
  }
})

test('inline and JSON pagination agree at normalization and overflow boundaries', () => {
  for (const [limit, page] of [
    [1, Number.MAX_SAFE_INTEGER],
    [500, 1],
    [500, Math.floor(Number.MAX_SAFE_INTEGER / 500) + 2],
    [501, 1],
  ]) {
    const status =
      limit <= 500 && BigInt(page - 1) * BigInt(limit) <= BigInt(Number.MAX_SAFE_INTEGER) ? 0 : 2
    const inline = json(
      [...find, 'Task', '--validate', '--limit', String(limit), '--page', String(page)],
      '',
      status,
    )
    const piped = json(
      [...find, '--validate', '--input', '-'],
      JSON.stringify({ entity: 'Task', limit, page }),
      status,
    )
    assert.deepEqual(inline, piped)
  }
})
const check = [...find, '--validate']
const stdin = [...check, '--input', '-']

test('a fresh process discovers the validation action from help without credentials', () => {
  const root = run([])
  assert.equal(root.status, 0)
  assert.equal(root.stderr, '')
  assert.match(root.stdout, /commands --json/)
  assert.match(json(['entity', '--help']).data.help, /find/)
  const resource = json(['commands']).data.find(({ name }) => name === 'entity')
  assert.ok(resource)
  const [action] = json(['commands', resource.name]).data
  assert.equal(action.mode, 'validate')
  const { data } = json(['describe', ...action.name.split(' ')])
  assert.equal(data.requiresAuth, false)
  assert.equal(data.capabilities.execute, false)
  assert.equal(data.inputSchema.properties.limit.maximum, 500)
  assert.equal(data.inputSchema.properties.limit.default, 25)
  assert.equal(data.inputSchema.additionalProperties, false)
  assert.equal(data.outputSchema.properties.valid.const, true)
  assert.equal(data.inputSchema.properties.fields.default.length, 0)
  const piped = run(data.examples[1], JSON.stringify(data.inputExample))
  assert.equal(piped.status, 0, piped.stderr)
  assert.deepEqual(JSON.parse(piped.stdout).data.input.filters, data.inputExample.filters)
  const result = run(data.examples[0])
  assert.equal(result.status, 0)
  assert.equal(JSON.parse(result.stdout).data.valid, true)
})

test('catalog search, filters, pagination and descriptor links agree with the registry', () => {
  const page = json(['commands', '--effect', 'read', '--limit', '1'])
  assert.equal(page.meta.nextOffset, 1)
  assert.equal(
    json(['commands', '--effect', 'read', '--offset', String(commands.length)]).meta.nextOffset,
    null,
  )
  assert.equal(json(['commands', '--effect', 'write']).data.length, 0)
  assert.equal(json(['commands', '--search', 'FIND']).data[0].name, 'entity find')
  for (const { path } of commands) assert.deepEqual(json(['describe', ...path]).data.path, path)
  for (const invalid of [
    commands[0],
    { ...commands[0], path: ['help'] },
    { ...commands[0], path: ['extra'], effect: undefined },
    { ...commands[0], path: ['extra'], relatedCommands: [['missing']] },
  ]) {
    assert.throws(() => buildRegistry([...commands, invalid]))
  }
})

test('equivalent flags, file and stdin yield identical normalized inputs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'shotgrid-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, '查询 request.json')
  const request = { entity: 'CustomEntity32', fields: ['code', 'entity.Asset.code'], limit: 5 }
  writeFileSync(file, JSON.stringify(request))
  const inline = json([
    ...check,
    request.entity,
    '--fields',
    request.fields.join(','),
    '--limit',
    '5',
  ])
  assert.deepEqual(inline, json([...check, '--input', file]))
  assert.deepEqual(inline, json(['--read-only', '--no-input', ...stdin], JSON.stringify(request)))
  assert.deepEqual(inline.data.input, { ...request, page: 1, filters: [] })
  assert.equal(inline.meta.writeAttempted, false)
  assert.equal(inline.meta.mode, 'validate')
  assert.ok(inline.data.unchecked.includes('siteSchema'))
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
    json(stdin, JSON.stringify({ entity: 'Task', filters })).data.input.filters,
    filters,
  )
})

test('invalid requests fail closed with a repair path; no implicit remote execution', () => {
  const bad = json([...check, 'Task', '--limit', '0'], '', 2)
  assert.equal(bad.error.path, 'limit')
  const malformed = json(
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
  assert.deepEqual(bad.error.recovery.command, ['describe', 'entity', 'find', '--json'])
  for (const args of [
    [...find, 'Task'],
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
    ['commands', '--offset', '-1'],
    ['commands', '--search'],
  ])
    assert.equal(json(args, '', 2).error.code, 'INVALID_INPUT')
  for (const args of [
    ['entit'],
    ['entity', 'delete'],
    ['commands', 'unknown'],
    ['describe', 'entity', 'create'],
  ])
    assert.equal(json(args, '', 2).error.code, 'UNKNOWN_COMMAND')
})

test('bounded strict UTF-8 JSON rejects duplicate keys, comments and malformed filters', () => {
  for (const input of [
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
  ])
    assert.equal(json(stdin, input, 2).error.code, 'INVALID_INPUT')
})

test('idle stdin has a bounded deadline and produces exactly one structured failure', {
  timeout: 5500,
}, async (t) => {
  const child = spawn(process.execPath, [bin, ...stdin, '--timeout-ms', '50', '--json'], { env })
  t.after(() => child.kill())
  let stderr = '',
    stdout = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  child.stdout.on('data', (chunk) => {
    stdout += chunk
  })
  const [status] = await once(child, 'close')
  assert.equal(stdout, '')
  assert.equal(status, 6, stderr)
  assert.equal(JSON.parse(stderr).error.code, 'DEADLINE_EXCEEDED')
})
