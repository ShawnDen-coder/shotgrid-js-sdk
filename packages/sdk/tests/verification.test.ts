import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import axios, { AxiosError } from 'axios'
import { onTestFinished, test } from 'vitest'
import { ShotGridClient, ShotGridClientError } from '../src'
import { toRestFilters } from '../src/entities/filters'
import { mutationData } from '../src/entities/mutations'
import { prepareQuery } from '../src/entities/query'
import { fixture, httpError, response } from './helpers'

function sample(name: string) {
  return JSON.parse(
    readFileSync(
      new URL(`../../../verification/fixtures/shotgrid/${name}.json`, import.meta.url),
      'utf8',
    ),
  )
}

test('projected schema and JSON:API relationships round-trip every offline entity', async () => {
  const fields = sample('fields')
  const records: Record<string, Record<string, unknown>[]> = sample('records')
  for (const [entity, rows] of Object.entries(records)) {
    const schema = fields[entity]
    const data = rows.map(({ type, id, ...values }) => {
      const attributes: Record<string, unknown> = {}
      const relationships: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(values)) {
        const kind = schema[key].data_type.value
        if (kind === 'entity' || kind === 'multi_entity') {
          relationships[key] = {
            data: JSON.parse(JSON.stringify(value, (k, v) => (k === 'id' ? String(v) : v))),
          }
        } else attributes[key] = value
      }
      return { type, id: String(id), attributes, relationships }
    })
    const { sg, calls } = fixture((config) =>
      config.url?.startsWith('/schema/') ? { data: schema } : { data },
    )
    assert.deepEqual(await sg.dynamic.fieldRead(entity, undefined, 1), schema)
    assert.equal(calls[0].params.project_id, 1)
    assert.deepEqual(await sg.dynamic.find(entity, [], Object.keys(schema)), rows)
    assert.equal(calls[1].params.fields, Object.keys(schema).join(','))
  }
})

test('a real HTTP write deadline leaves the outcome unknown without sending a second request', {
  timeout: 5000,
}, async () => {
  let writes = 0
  const server = createServer((req) => {
    req.resume()
    if (req.method === 'PUT') writes++
    // Leave the response open until the SDK closes the socket.
  })
  server.listen(0, '127.0.0.1')
  onTestFinished(() => {
    server.close()
    server.closeAllConnections()
  })
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const baseUrl = `http://127.0.0.1:${address.port}`
  const sg = new ShotGridClient({
    baseUrl,
    auth: { type: 'token', getAccessToken: async () => ({ accessToken: 'offline' }) },
    httpClient: axios.create({ baseURL: baseUrl, proxy: false }),
  })
  await assert.rejects(
    sg.dynamic.update('Task', 1, { milestone: true }, undefined, { timeoutMs: 300 }),
    (error: unknown) =>
      error instanceof ShotGridClientError &&
      error.outcome === 'unknown' &&
      axios.isAxiosError(error.cause) &&
      error.cause.code === 'ECONNABORTED',
  )
  assert.equal(writes, 1)
})

test('nested groups keep order and scalar values; list operators accept both spellings', () => {
  for (const operator of [
    'in',
    'not_in',
    'between',
    'not_between',
    'in_last',
    'not_in_last',
    'in_next',
    'not_in_next',
  ] as const) {
    const args = operator.includes('last') || operator.includes('next') ? [2, 'DAY'] : [1, 3]
    for (const values of [args, [args]]) {
      const filters: Parameters<typeof toRestFilters<'Task'>>[0] = [
        ['id', operator, values[0], ...values.slice(1)],
        {
          filter_operator: 'any',
          filters: [
            ['entity', 'is', null],
            ['id', 'is_not', 0],
          ],
        },
      ]
      const snapshot = structuredClone(filters)
      assert.deepEqual(toRestFilters(filters), {
        logical_operator: 'and',
        conditions: [
          ['id', operator, args],
          {
            logical_operator: 'or',
            conditions: [
              ['entity', 'is', null],
              ['id', 'is_not', 0],
            ],
          },
        ],
      })
      assert.deepEqual(filters, snapshot)
    }
  }
})

test('update modes preserve the array and unrelated fields and reject missing or scalar operands', () => {
  for (const mode of ['set', 'add', 'remove'] as const) {
    for (const count of sample('model').syntheticBoundaries.assigneeCounts) {
      const users = Array.from({ length: count }, (_, i) => ({ type: 'HumanUser', id: i + 1 }))
      const data = Object.freeze({ task_assignees: users, milestone: false })
      assert.deepEqual(mutationData(data, { task_assignees: mode }), {
        task_assignees: { multi_entity_update_mode: mode, value: users },
        milestone: false,
      })
    }
    for (const data of [{}, { users: 1 }, { users: null }])
      assert.throws(() => mutationData(data, { users: mode }), TypeError)
  }
})

test('logical pages match array slices across REST boundaries and safe integer limits', async () => {
  const source = Array.from({ length: 2500 }, (_, i) => ({ type: 'Task', id: i + 1 }))
  for (const limit of [...sample('model').syntheticBoundaries.limits, 499, 999]) {
    for (const page of [0, 1, 2, 3, 6]) {
      if (page && !limit) {
        assert.throws(() => prepareQuery([], [], { limit, page }), TypeError)
        continue
      }
      const { sg } = fixture(({ params }) => {
        const size = params['page[size]'],
          n = params['page[number]']
        assert.equal(size, Math.min(limit || 500, 500))
        return {
          data: source.slice((n - 1) * size, n * size),
          links: { next: n * size < source.length ? `?page[number]=${n + 1}` : null },
        }
      })
      const start = Math.max(page - 1, 0) * limit
      assert.deepEqual(
        await sg.find('Task', [], ['id'], { limit, page }),
        source.slice(start, limit ? start + limit : undefined),
      )
    }
    if (limit > 1) {
      const page = Number(BigInt(Number.MAX_SAFE_INTEGER) / BigInt(limit)) + 1
      assert.equal(prepareQuery([], [], { limit, page }).offset, (page - 1) * limit)
      assert.throws(() => prepareQuery([], [], { limit, page: page + 1 }), TypeError)
    }
  }
})

function gate() {
  let open!: () => void
  const waiting = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, waiting }
}

test('a cancelled refresh waiter and late 401 cannot evict a newer shared token', {
  timeout: 5000,
}, async () => {
  const refresh = gate(),
    pending = gate(),
    late = gate(),
    sent = gate()
  let acquired = 0
  const requests: string[] = []
  const sg = new ShotGridClient({
    baseUrl: 'https://example.com',
    authReplay: 'read-only',
    auth: {
      type: 'token',
      async getAccessToken() {
        const generation = ++acquired
        if (generation === 2) {
          pending.open()
          await refresh.waiting
        }
        return { accessToken: String(generation) }
      },
    },
    httpClient: axios.create({
      adapter: async (config) => {
        const token = config.headers.get('Authorization')
        requests.push(`${config.url}:${token}`)
        if (token === 'Bearer 1') {
          if (config.url === '/late') {
            sent.open()
            await late.waiting
          }
          throw httpError(config, 401)
        }
        return response(config, 'ok')
      },
    }),
  })
  const slow = sg.rest.get('/late')
  await sent.waiting
  const controller = new AbortController()
  const cancelled = sg.rest.get('/cancel', undefined, { signal: controller.signal })
  await pending.waiting
  const survivor = sg.rest.get('/survivor')
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  refresh.open()
  assert.equal(await survivor, 'ok')
  late.open()
  assert.equal(await slow, 'ok')
  assert.equal(acquired, 2)
  assert.deepEqual(requests, [
    '/late:Bearer 1',
    '/cancel:Bearer 1',
    '/survivor:Bearer 2',
    '/late:Bearer 2',
  ])
})

test('failed shared acquisition releases all callers without dispatch and allows new acquisition', async () => {
  let attempts = 0
  const calls: string[] = []
  const sg = new ShotGridClient({
    baseUrl: 'https://example.com',
    auth: {
      type: 'token',
      async getAccessToken() {
        if (++attempts === 1) throw new Error('unavailable')
        return { accessToken: 'second' }
      },
    },
    httpClient: axios.create({
      adapter: async (config) => {
        calls.push(String(config.url))
        return response(config, 'ok')
      },
    }),
  })
  await Promise.all(
    ['/first', '/second'].map((path) =>
      assert.rejects(sg.rest.post(path), { kind: 'auth_failed', outcome: 'not_sent' }),
    ),
  )
  assert.equal(attempts, 1)
  assert.deepEqual(calls, [])
  assert.equal(await sg.rest.get('/next'), 'ok')
  assert.deepEqual(calls, ['/next'])
  assert.equal(attempts, 2)
})

test('cancellation during a write ignores late adapter success and does not redispatch', {
  timeout: 5000,
}, async () => {
  const pending = gate(),
    late = gate()
  const { sg, calls } = fixture(async () => {
    pending.open()
    await late.waiting
    return { data: { type: 'Task', id: 1 } }
  })
  const controller = new AbortController()
  const update = sg.dynamic.update('Task', 1, { milestone: true }, undefined, {
    signal: controller.signal,
  })
  await pending.waiting
  controller.abort()
  late.open()
  await assert.rejects(update, { outcome: 'unknown' })
  assert.equal(calls.length, 1)
})

test('query.where rejects zero filter values and AuthService/TokenManager reject NaN', async () => {
  const { sg } = fixture(() => ({ data: [] }))
  assert.throws(
    () =>
      (sg.query('Task') as unknown as { where: (f: string, o: string) => unknown }).where(
        'id',
        'is',
      ),
    TypeError,
  )
  const { AuthService, ShotGridClient } = await import('../src')
  assert.throws(
    () => new AuthService({ baseUrl: 'https://example.com', maxRetries: Number.NaN }),
    TypeError,
  )
  assert.throws(
    () =>
      new ShotGridClient({
        baseUrl: 'https://example.com',
        auth: { type: 'token', getAccessToken: async () => ({ accessToken: 'tok' }) },
        leewayMs: Number.NaN,
      }),
    TypeError,
  )
})

test('binary error payloads preserve ShotGrid details and pre-dispatch path errors stay not_sent', async () => {
  const { sg } = fixture((config) => {
    const payload = new TextEncoder().encode(
      JSON.stringify({
        errors: [{ code: 103, title: 'Forbidden', detail: 'No access to asset file' }],
      }),
    )
    throw new AxiosError(
      'Request failed with status code 403',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      {
        status: 403,
        statusText: 'Forbidden',
        headers: { 'content-type': 'application/json' },
        config,
        data: payload.buffer,
      },
    )
  })
  await assert.rejects(sg.files.download('Asset', 1, 'image'), {
    kind: 'http_error',
    status: 403,
    code: 103,
    title: 'Forbidden',
    detail: 'No access to asset file',
    message: 'No access to asset file',
  })
  await assert.rejects(sg.rest.get('//evil.example.com/steal'), {
    kind: 'unexpected',
    outcome: 'not_sent',
  })
})

test('EntityQuery.filter clones FilterGroup inputs to preserve immutability', async () => {
  const captured: unknown[] = []
  const { sg } = fixture((config) => {
    captured.push(JSON.parse(String(config.data)))
    return { data: [] }
  })
  const group = { filter_operator: 'any' as const, filters: [['id', 'is', 1] as const] }
  const q = sg.query('Task').filter(group)
  group.filter_operator = 'all' as unknown as 'any'
  ;(group.filters as unknown[]).push(['id', 'is', 2])
  await q.all()
  assert.deepEqual(captured[0], {
    filters: {
      logical_operator: 'and',
      conditions: [{ logical_operator: 'or', conditions: [['id', 'is', 1]] }],
    },
  })
})

test('401 replay policy bounds dispatch; timeouts and malformed receipts never cause a retry', async () => {
  for (const authReplay of ['always', 'read-only', 'never'] as const) {
    for (const read of [true, false]) {
      for (const failure of ['401', 'timeout', 'receipt']) {
        const { sg, calls } = fixture((config) => {
          if (failure === '401') throw httpError(config, 401)
          if (failure === 'timeout') throw new AxiosError('timeout', 'ECONNABORTED', config)
          return { data: { type: 'Task', id: 2 } }
        })
        const opts = { authReplay, timeoutMs: 42 }
        const operation = read
          ? sg.find('Task', [], [], opts)
          : sg.dynamic.update('Task', 1, { milestone: true }, undefined, opts)
        if (failure === 'receipt' && read) await assert.rejects(operation, TypeError)
        else
          await assert.rejects(
            operation,
            failure === '401' ? { status: 401 } : { outcome: 'unknown' },
          )
        const replay = authReplay === 'always' || (authReplay === 'read-only' && read)
        assert.equal(calls.length, failure === '401' && replay ? 2 : 1)
        assert.ok(calls.every((c) => c.timeout === 42))
      }
    }
  }
})
