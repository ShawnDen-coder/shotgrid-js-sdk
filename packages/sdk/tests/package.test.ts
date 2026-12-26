import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import axios from 'axios'
import { test } from 'vitest'

const require = createRequire(import.meta.url)
const esmEntry = '../dist/index.mjs'
const cjsEntry = '../dist/index.cjs'

for (const format of ['esm', 'cjs'] as const) {
  test(`published ${format} entry supports Python-style usage`, async () => {
    const { ShotGridClient } = (
      format === 'esm' ? await import(esmEntry) : require(cjsEntry)
    ) as typeof import('../src/index')
    const httpClient = axios.create({
      baseURL: 'https://example.com/api/v1.1',
      adapter: async (config) => ({
        config,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { data: [{ type: 'Asset', id: 1, attributes: { code: 'Hero' } }] },
      }),
    })
    const sg = new ShotGridClient({
      baseUrl: 'https://example.com',
      httpClient,
      auth: { type: 'token', getAccessToken: () => ({ accessToken: 'test-token' }) },
    })
    assert.deepEqual(await sg.findOne('Asset', [], ['code']), {
      type: 'Asset',
      id: 1,
      code: 'Hero',
    })
  })
}
