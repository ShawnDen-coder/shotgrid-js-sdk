import assert from 'node:assert/strict'
import axios from 'axios'
import { test } from 'vitest'
import { AuthService, ShotGridClient } from '../src'
import { fixture, httpError, record, response } from './helpers'

test('read-only replays search and summary, not mutations or arbitrary POST', async () => {
  const { sg, calls } = fixture((config) => {
    throw httpError(config, 401)
  })
  const options = { authReplay: 'read-only' } as const
  await assert.rejects(sg.create('Asset', { code: 'a' }, [], options), { status: 401 })
  await assert.rejects(sg.update('Asset', 1, { code: 'b' }, undefined, options), { status: 401 })
  await assert.rejects(sg.rest.post('/example', {}, undefined, options), { status: 401 })
  await assert.rejects(
    sg.batch([{ request_type: 'delete', entity_type: 'Asset', entity_id: 1 }], options),
    { status: 401 },
  )
  assert.equal(calls.length, 4)
  await assert.rejects(sg.find('Asset', [], [], options), { status: 401 })
  await assert.rejects(sg.summarize('Asset', [], [], options), { status: 401 })
  assert.equal(calls.length, 8)
  await assert.rejects(sg.schema.entityRead(2, { authReplay: 'never' }), { status: 401 })
  assert.equal(calls.length, 9)
})

test('a suppressed 401 invalidates the token for the next operation, not the current one', async () => {
  let tokens = 0
  const httpClient = axios.create({
    adapter: async (config) => {
      if (config.headers.Authorization === 'Bearer token1') throw httpError(config, 401)
      return response(config, { data: record(2) })
    },
  })
  const sg = new ShotGridClient({
    baseUrl: 'https://example.com',
    httpClient,
    authReplay: 'never',
    auth: { type: 'token', getAccessToken: () => ({ accessToken: `token${++tokens}` }) },
  })
  await assert.rejects(sg.create('Asset', { code: 'A' }), { status: 401, outcome: 'unknown' })
  assert.equal(tokens, 1)
  await sg.create('Asset', { code: 'B' })
  assert.equal(tokens, 2)
})

test('aborting a schema waiter leaves shared authentication and other operations intact', async () => {
  let finish!: (value: { accessToken: string }) => void
  const token = new Promise<{ accessToken: string }>((resolve) => {
    finish = resolve
  })
  let exchanges = 0
  const urls: string[] = []
  const httpClient = axios.create({
    adapter: async (config) => {
      urls.push(config.url ?? '')
      return response(config, { data: {} })
    },
  })
  const sg = new ShotGridClient({
    baseUrl: 'https://example.com',
    httpClient,
    auth: {
      type: 'token',
      getAccessToken: () => {
        exchanges++
        return token
      },
    },
  })
  const controller = new AbortController()
  const waiting = sg.schema.fieldRead('Asset', undefined, 1, { signal: controller.signal })
  const other = sg.schema.entityRead()
  controller.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
  finish({ accessToken: 'shared' })
  await other
  assert.equal(exchanges, 1)
  assert.deepEqual(urls, ['/schema'])
})

test('authentication failure precedes dispatch, but a wrong update receipt is ambiguous', async () => {
  const sg = new ShotGridClient({
    baseUrl: 'https://example.com',
    auth: {
      type: 'token',
      getAccessToken() {
        throw Error('offline')
      },
    },
  })
  await assert.rejects(sg.create('Asset', { code: 'a' }), {
    kind: 'auth_failed',
    outcome: 'not_sent',
  })
  const bad = fixture(() => ({ data: record(9) }))
  await assert.rejects(bad.sg.update('Asset', 8, { code: 'b' }), { outcome: 'unknown' })
  assert.equal(bad.calls.length, 1)
})

test('dynamic names use the same queries, grouping, mutations and request controls', async () => {
  const item = { id: '13', type: 'CustomEntity32', attributes: { sg_tier: 'A' } }
  const { sg, calls } = fixture((config) => {
    if (config.url?.endsWith('_search'))
      return { data: [item], meta: { count: 1 }, links: { next: null } }
    if (config.url?.endsWith('_summarize')) return { data: { groups: [], summaries: { id: 1 } } }
    return { data: item }
  })
  const name: string = 'CustomEntity32'
  const options = { timeoutMs: 200, maxResponseBytes: 10000, maxRequestBytes: 3000 }
  const result = await sg.dynamic.findOne(name, [['sg_tier', 'is', 'A']], ['sg_tier'], options)
  assert.equal(result?.id, 13)
  assert.equal(result?.sg_tier, 'A')
  assert.equal(calls[0].url, '/entity/custom_entity_32s/_search')
  assert.equal(calls[0].timeout, 200)
  assert.equal(calls[0].maxContentLength, 10000)
  assert.equal(calls[0].maxBodyLength, 3000)
  const summary = await sg.dynamic.summarize(name, [], [{ field: 'id', type: 'count' }], {
    grouping: [{ field: 'sg_tier', type: 'exact', direction: 'asc' }],
  })
  assert.equal(summary.summaries.id, 1)
  await sg.dynamic.create(name, { sg_tier: 'A' })
  await sg.dynamic.update(name, 13, { sg_tier: 'B' })
  assert.equal(calls[3].url, '/entity/custom_entity_32s/13')
  await sg.dynamic.fieldRead(name)
  assert.equal(calls[4].url, '/schema/custom_entity_32/fields')
  const page = await sg.rest.search('custom_entity_32s')
  assert.equal(page.meta?.count, 1)
  assert.equal(page.links?.next, null)
})

test('standalone authentication obeys cancellation during retry backoff', async () => {
  const controller = new AbortController()
  let attempts = 0
  const httpClient = axios.create({
    adapter: async (config) => {
      attempts++
      assert.equal(config.timeout, 1234)
      throw httpError(config, 503)
    },
  })
  const auth = new AuthService({
    baseUrl: 'https://example.com',
    httpClient,
    logger: { warn: () => controller.abort() },
  })
  await assert.rejects(
    auth.authenticate(
      { grantType: 'client_credentials', clientId: 'name', clientSecret: 'key' },
      { signal: controller.signal, timeoutMs: 1234 },
    ),
    { name: 'AbortError' },
  )
  assert.equal(attempts, 1)
})

test('fluent request options do not mutate the original query', async () => {
  const { sg, calls } = fixture(() => ({ data: [] }))
  const query = sg.query('Asset')
  await query.requestOptions({ timeoutMs: 123 }).first()
  await query.first()
  assert.equal(calls[0].timeout, 123)
  assert.notEqual(calls[1].timeout, 123)
})
