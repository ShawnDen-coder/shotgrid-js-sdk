import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { runCliAsync } from './helpers/cli-runner.ts'
import { generateLoopbackCert } from './helpers/tls.ts'

const secretToken = 'SECRET-crud-token-sentinel'

interface EntityLinkValue {
  type: string
  id: number
}

interface MultiEntityPayload {
  multi_entity_update_mode: 'set' | 'add' | 'remove'
  value: EntityLinkValue[]
}

type MockRecord = Record<string, unknown> & { type?: string; id: number }

const fixtureFields = JSON.parse(
  await readFile(
    new URL('../../../verification/fixtures/shotgrid/fields.json', import.meta.url),
    'utf8',
  ),
) as Record<string, Record<string, FieldSchemaInfo>>

fixtureFields.Shot = {
  ...fixtureFields.Shot,
  code: {
    data_type: { editable: false, value: 'text' },
    visible: { editable: false, value: true },
    editable: { editable: false, value: true },
    mandatory: { editable: false, value: true },
    name: { value: 'Shot Code', editable: false },
    properties: {},
  },
}
fixtureFields.Task = {
  ...fixtureFields.Task,
  content: {
    data_type: { editable: false, value: 'text' },
    visible: { editable: false, value: true },
    editable: { editable: false, value: true },
    mandatory: { editable: false, value: false },
    name: { value: 'Task Name', editable: false },
    properties: {},
  },
  id: {
    data_type: { editable: false, value: 'number' },
    visible: { editable: false, value: true },
    editable: { editable: false, value: false },
    mandatory: { editable: false, value: false },
    name: { value: 'Id', editable: false },
    properties: {},
  },
}

const fixtureRecords = JSON.parse(
  await readFile(
    new URL('../../../verification/fixtures/shotgrid/records.json', import.meta.url),
    'utf8',
  ),
) as Record<string, MockRecord[]>

function toJsonApiRecord(entity: string, record: MockRecord) {
  const { type = entity, id, ...rest } = record
  const attributes: Record<string, unknown> = {}
  const relationships: Record<string, unknown> = {}
  const schema = fixtureFields[type] ?? {}
  for (const [key, val] of Object.entries(rest)) {
    const kind = schema[key]?.data_type?.value
    const isLink =
      kind === 'entity' ||
      kind === 'multi_entity' ||
      (val !== null &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        'type' in val &&
        'id' in val) ||
      (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object' && 'type' in val[0])
    if (isLink) relationships[key] = { data: val }
    else attributes[key] = val
  }
  return { type, id: String(id), attributes, relationships }
}

const restToEntity: Record<string, string> = {
  projects: 'Project',
  assets: 'Asset',
  tasks: 'Task',
  shots: 'Shot',
  versions: 'Version',
  custom_entity04s: 'CustomEntity04',
  project: 'Project',
  asset: 'Asset',
  task: 'Task',
  shot: 'Shot',
  version: 'Version',
  custom_entity04: 'CustomEntity04',
}

async function createMockShotGrid(t: TestContext, options: { hangWrites?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'shotgrid-crud-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const certFile = join(home, 'ca.crt')
  const { certPem, keyPem } = generateLoopbackCert()
  await writeFile(certFile, certPem)

  const db = structuredClone(fixtureRecords)
  db.Shot = db.Shot ?? []
  const retired: Record<string, Set<number>> = { Task: new Set(), Shot: new Set() }
  let nextId = 500
  const log: { method?: string; pathname: string; search: string; rawBody: string }[] = []

  const server = createServer({ cert: certPem, key: keyPem }, async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const rawBody = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url ?? '/', 'https://127.0.0.1')
    log.push({ method: req.method, pathname: url.pathname, search: url.search, rawBody })

    if (url.pathname === '/api/v1.1/auth/access_token') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          token_type: 'Bearer',
          access_token: secretToken,
          refresh_token: `${secretToken}-refresh`,
          expires_in: 3600,
        }),
      )
      return
    }

    if (req.headers.authorization !== `Bearer ${secretToken}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ errors: [{ status: 401, detail: secretToken }] }))
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/v1.1/schema') {
      const data: Record<string, unknown> = Object.fromEntries(
        Object.keys(fixtureFields).map((name) => [
          name,
          { name: { value: name, editable: false }, visible: { value: true, editable: false } },
        ]),
      )
      data.CustomEntity04 = {
        name: { value: 'Episode', editable: false },
        visible: { value: true, editable: false },
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data }))
      return
    }

    const fieldMatch = /^\/api\/v1\.1\/schema\/([^/]+)\/fields(?:\/([^/]+))?$/.exec(url.pathname)
    if (req.method === 'GET' && fieldMatch) {
      const entity = restToEntity[fieldMatch[1]] ?? fieldMatch[1]
      const field = fieldMatch[2]
      const entitySchema = fixtureFields[entity]
      if (!entitySchema || (field && !entitySchema[field])) {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ errors: [{ status: 404, title: 'Not Found' }] }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: field ? entitySchema[field] : entitySchema }))
      return
    }

    const searchMatch = /^\/api\/v1\.1\/entity\/([^/]+)\/_search$/.exec(url.pathname)
    if (req.method === 'POST' && searchMatch) {
      const entity = restToEntity[searchMatch[1]] ?? searchMatch[1]
      const rows = db[entity] ?? []
      const retiredSet = retired[entity] ?? new Set<number>()
      const wantRetired = url.searchParams.get('options[return_only]') === 'retired'
      const body = rawBody ? JSON.parse(rawBody) : {}
      const conditions: unknown[] = Array.isArray(body.filters)
        ? body.filters
        : (body.filters?.conditions ?? [])

      let filtered = rows.filter((row) => retiredSet.has(row.id) === wantRetired)
      for (const cond of conditions) {
        if (!Array.isArray(cond)) continue
        const [field, op, expected] = cond
        filtered = filtered.filter((row) => {
          const val = row[field]
          if (op === 'is') {
            if (expected && typeof expected === 'object' && 'id' in expected) {
              const link = val as EntityLinkValue | null | undefined
              const exp = expected as EntityLinkValue
              return link?.type === exp.type && link?.id === exp.id
            }
            return val === expected
          }
          if (op === 'in' && Array.isArray(expected)) return expected.includes(val)
          if (op === 'greater_than' && typeof expected === 'number')
            return typeof val === 'number' && val > expected
          if (op === 'contains' && typeof expected === 'string')
            return typeof val === 'string' && val.includes(expected)
          return true
        })
      }

      const pageSize = Number(url.searchParams.get('page[size]') ?? 25)
      const pageNum = Number(url.searchParams.get('page[number]') ?? 1)
      const start = (pageNum - 1) * pageSize
      const slice = filtered.slice(start, start + pageSize)
      const reqFields = (url.searchParams.get('fields') ?? 'id').split(',').filter(Boolean)

      const projected = slice.map((row) => {
        if (reqFields.includes('*')) return toJsonApiRecord(entity, row)
        const picked: MockRecord = { type: row.type ?? entity, id: row.id }
        for (const f of reqFields) if (f in row) picked[f] = row[f]
        return toJsonApiRecord(entity, picked)
      })

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          data: projected,
          links: {
            next:
              start + pageSize < filtered.length
                ? `/api/v1.1/entity/${searchMatch[1]}?page[number]=${pageNum + 1}`
                : null,
          },
        }),
      )
      return
    }

    const sumMatch = /^\/api\/v1\.1\/entity\/([^/]+)\/_summarize$/.exec(url.pathname)
    if (req.method === 'POST' && sumMatch) {
      const entity = restToEntity[sumMatch[1]] ?? sumMatch[1]
      const rows = db[entity] ?? []
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          data: {
            summaries: { id: rows.length },
            groups: [
              { group_name: 'option_1', group_value: 'option_1', summaries: { id: rows.length } },
            ],
          },
        }),
      )
      return
    }

    const createMatch = /^\/api\/v1\.1\/entity\/([^/]+)$/.exec(url.pathname)
    if (req.method === 'POST' && createMatch) {
      if (options.hangWrites) return
      const entity = restToEntity[createMatch[1]] ?? createMatch[1]
      const payload = JSON.parse(rawBody)
      const created = { type: entity, id: ++nextId, ...payload }
      db[entity] = db[entity] ?? []
      db[entity].unshift(created)
      res.writeHead(201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: toJsonApiRecord(entity, created) }))
      return
    }

    const recordMatch = /^\/api\/v1\.1\/entity\/([^/]+)\/(\d+)$/.exec(url.pathname)
    if (recordMatch) {
      const entity = restToEntity[recordMatch[1]] ?? recordMatch[1]
      const id = Number(recordMatch[2])
      const rows = db[entity] ?? []
      if (!retired[entity]) retired[entity] = new Set<number>()
      const retiredSet = retired[entity]
      const record = rows.find((r) => r.id === id)

      if (req.method === 'POST' && url.searchParams.get('revive') === 'true') {
        if (options.hangWrites) return
        if (!record) {
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ errors: [{ status: 404, title: 'Not Found' }] }))
          return
        }
        const didRevive = retiredSet.delete(id)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            data: toJsonApiRecord(entity, record),
            meta: { did_revive: didRevive },
          }),
        )
        return
      }

      if (!record || retiredSet.has(id)) {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ errors: [{ status: 404, title: 'Not Found' }] }))
        return
      }

      if (req.method === 'PUT') {
        if (options.hangWrites) return
        const payload = JSON.parse(rawBody) as Record<string, unknown>
        for (const [field, val] of Object.entries(payload)) {
          if (val && typeof val === 'object' && 'multi_entity_update_mode' in val) {
            const multi = val as MultiEntityPayload
            const current = Array.isArray(record[field])
              ? [...(record[field] as EntityLinkValue[])]
              : []
            if (multi.multi_entity_update_mode === 'set') {
              record[field] = multi.value
            } else if (multi.multi_entity_update_mode === 'add') {
              for (const link of multi.value) {
                if (!current.some((c) => c.type === link.type && c.id === link.id))
                  current.push(link)
              }
              record[field] = current
            } else if (multi.multi_entity_update_mode === 'remove') {
              record[field] = current.filter(
                (c) => !multi.value.some((link) => c.type === link.type && c.id === link.id),
              )
            }
          } else {
            record[field] = val
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: toJsonApiRecord(entity, record) }))
        return
      }

      if (req.method === 'DELETE') {
        if (options.hangWrites) return
        retiredSet.add(id)
        res.writeHead(204)
        res.end()
        return
      }
    }

    res.writeHead(404)
    res.end()
  })

  await new Promise<void>((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })

  const port = (server.address() as AddressInfo).port
  const site = `https://127.0.0.1:${port}`
  const clientEnv: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: home,
    NODE_EXTRA_CA_CERTS: certFile,
    SHOTGRID_BASE_URL: site,
    SHOTGRID_SCRIPT_NAME: 'pipeline-bot',
    SHOTGRID_SCRIPT_KEY: secretToken,
  }

  const execCli = (args: readonly string[], expectedCode = 0) =>
    runCliAsync(args, clientEnv, expectedCode, secretToken)

  return { execCli, log, db }
}

test('end-to-end schema introspection, get, find, summarize and output formats work over HTTPS', async (t) => {
  const { execCli } = await createMockShotGrid(t)

  const entitiesJson = JSON.parse((await execCli(['entities', '--custom', '--json'])).stdout)
  assert.equal(entitiesJson.ok, true)
  const ep = entitiesJson.data.find((e: { name: string }) => e.name === 'CustomEntity04')
  assert.ok(ep)
  assert.equal(ep.label, 'Episode')

  const explainAll = JSON.parse((await execCli(['explain', 'Task', '-p', '1', '--json'])).stdout)
  assert.equal(explainAll.data.entity, 'Task')
  assert.ok(explainAll.data.fields.some((f: { name: string }) => f.name === 'task_assignees'))

  const explainField = JSON.parse(
    (await execCli(['explain', 'Task.task_assignees', '-p', '1', '--json'])).stdout,
  )
  assert.equal(explainField.data.type, 'multi_entity')
  assert.deepEqual(explainField.data.constraints.validTypes, ['Group', 'HumanUser'])
  assert.deepEqual(explainField.data.operations, ['set', 'add', 'remove', 'clear'])

  const getCard = (await execCli(['get', 'Task/100'])).stdout
  assert.match(getCard, /Target:\s+Task\/100/)
  assert.match(getCard, /HumanUser\/3/)

  const getJson = JSON.parse((await execCli(['get', 'Task/100', '--json'])).stdout)
  assert.equal(getJson.data.id, 100)
  assert.deepEqual(getJson.data.task_assignees, [{ type: 'HumanUser', id: 3 }])

  const missing = JSON.parse((await execCli(['get', 'Task/9999', '--json'], 5)).stderr)
  assert.equal(missing.error.code, 'NOT_FOUND')

  const found = JSON.parse(
    (
      await execCli([
        'find',
        'Task',
        '-p',
        '1',
        '-w',
        'step=Step/8',
        '--fields',
        'sg_status_list,step',
        '--limit',
        '5',
        '--json',
      ])
    ).stdout,
  )
  assert.ok(found.data.length > 0 && found.data.length <= 5)
  assert.ok(found.data.every((row: { step: EntityLinkValue }) => row.step.id === 8))

  const namesOut = (await execCli(['find', 'Task', '-p', '1', '--limit', '2', '-o', 'name'])).stdout
  assert.deepEqual(namesOut.trim().split('\n'), ['Task/100', 'Task/99'])

  const tsvOut = (
    await execCli([
      'find',
      'Task',
      '-p',
      '1',
      '--fields',
      'sg_status_list',
      '--limit',
      '2',
      '-o',
      'tsv',
      '--no-headers',
    ])
  ).stdout
  assert.deepEqual(tsvOut.trim().split('\n'), ['100\toption_1', '99\toption_1'])

  const summary = JSON.parse(
    (
      await execCli([
        'summarize',
        'Task',
        '-p',
        '1',
        '--by',
        'sg_status_list',
        '--agg',
        'id:count',
        '--json',
      ])
    ).stdout,
  )
  assert.equal(summary.data.summaries.id, 100)
})

test('end-to-end create, diff, multi-entity add/remove, delete and revive preserve data integrity', async (t) => {
  const { execCli } = await createMockShotGrid(t)

  const quietCreate = (
    await execCli([
      'create',
      'Shot',
      '--set',
      'project=Project/1',
      '--set',
      'code=010',
      '--set',
      'sg_cut_in=1001',
      '-q',
      '-y',
    ])
  ).stdout.trim()
  assert.equal(quietCreate, 'Shot/501')

  const createdShot = JSON.parse((await execCli(['get', 'Shot/501', '--json'])).stdout).data
  assert.strictEqual(createdShot.code, '010')
  assert.strictEqual(createdShot.sg_cut_in, 1001)
  assert.deepEqual(createdShot.project, { type: 'Project', id: 1 })

  const diffRes = JSON.parse(
    (
      await execCli([
        '--read-only',
        'update',
        'Task/100',
        '--set',
        'sg_status_list=option_2',
        '--add',
        'task_assignees=HumanUser/99',
        '-n',
        '--diff',
        '--json',
      ])
    ).stdout,
  )
  assert.equal(diffRes.data.diff, true)
  assert.equal(diffRes.meta.outcome, 'not_attempted')
  assert.deepEqual(diffRes.data.changes, [
    { field: 'sg_status_list', operation: 'set', observed: 'option_1', proposed: 'option_2' },
    {
      field: 'task_assignees',
      operation: 'add',
      observed: [{ type: 'HumanUser', id: 3 }],
      proposed: [{ type: 'HumanUser', id: 99 }],
    },
  ])

  const tempDir = await mkdtemp(join(tmpdir(), 'sg-payload-'))
  t.after(() => rm(tempDir, { recursive: true, force: true }))
  const unsafeJson = join(tempDir, 'unsafe.json')
  await writeFile(
    unsafeJson,
    JSON.stringify({
      entity: 'Task',
      id: 100,
      data: { task_assignees: [{ type: 'HumanUser', id: 99 }] },
    }),
  )
  const blocked = JSON.parse(
    (await execCli(['update', '-f', unsafeJson, '-y', '--json'], 2)).stderr,
  )
  assert.equal(blocked.error.code, 'INVALID_FIELD_VALUE')
  assert.equal(blocked.meta.outcome, 'not_attempted')

  const updated = JSON.parse(
    (
      await execCli([
        'update',
        'Task/100',
        '--set',
        'sg_status_list=option_2',
        '--add',
        'task_assignees=HumanUser/99',
        '-y',
        '--json',
      ])
    ).stdout,
  )
  assert.equal(updated.meta.outcome, 'confirmed')
  assert.deepEqual(updated.data.task_assignees, [
    { type: 'HumanUser', id: 3 },
    { type: 'HumanUser', id: 99 },
  ])

  const del1 = JSON.parse((await execCli(['delete', 'Task/100', '-y', '--json'])).stdout)
  assert.equal(del1.data.changed, true)
  const del2 = JSON.parse((await execCli(['delete', 'Task/100', '-y', '--json'])).stdout)
  assert.equal(del2.data.changed, false)

  await execCli(['get', 'Task/100', '--json'], 5)
  const retiredRead = JSON.parse((await execCli(['get', 'Task/100', '--retired', '--json'])).stdout)
  assert.equal(retiredRead.data.id, 100)

  const rev = JSON.parse((await execCli(['revive', 'Task/100', '-y', '--json'])).stdout)
  assert.equal(rev.data.changed, true)
  assert.equal(JSON.parse((await execCli(['get', 'Task/100', '--json'])).stdout).data.id, 100)
})

test('a hung write dispatches at most once and exits 7 with WRITE_OUTCOME_UNKNOWN and verify_result', async (t) => {
  const { execCli, log } = await createMockShotGrid(t, { hangWrites: true })

  const failed = JSON.parse(
    (
      await execCli(
        ['--timeout-ms', '400', 'update', 'Task/100', '--set', 'milestone=true', '-y', '--json'],
        7,
      )
    ).stderr,
  )

  assert.equal(failed.error.code, 'WRITE_OUTCOME_UNKNOWN')
  assert.equal(failed.error.retryable, false)
  assert.equal(failed.meta.status, 'unknown')
  assert.equal(failed.meta.outcome, 'unknown')
  assert.deepEqual(failed.error.recovery, {
    action: 'verify_result',
    command: ['get', 'Task/100', '--fields', 'milestone', '--json'],
  })

  const putRequests = log.filter((entry) => entry.method === 'PUT')
  assert.equal(putRequests.length, 1)
})
