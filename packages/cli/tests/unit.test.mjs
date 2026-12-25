import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { findInput } from '../dist/find.js'
import { readInput } from '../dist/input.js'
import { buildRegistry, catalog, catalogInput, commands, describe } from '../dist/registry.js'

test('registry rejects invalid paths, unclassified commands and dangling recovery links', () => {
  const original = commands[0]
  for (const change of [
    { path: [] },
    { path: ['help'] },
    { path: ['entity'] },
    { path: ['missing', 'find'] },
    { effect: undefined },
    { relatedCommands: [['missing']] },
  ]) {
    assert.throws(
      () => buildRegistry([{ ...original, relatedCommands: [], ...change }]),
      /Invalid|Unknown/,
    )
  }
  for (const entry of commands) {
    const descriptor = describe(entry.path)
    assert.equal(descriptor.effect, 'read')
    assert.equal(descriptor.capabilities.dryRun, false)
    assert.equal(descriptor.capabilities.execute, entry.mode !== 'validate')
    assert.equal(descriptor.requiresAuth, entry.path.join(' ') === 'auth status')
  }
})

test('all catalog windows agree with the sorted registry and advance until exhaustion', () => {
  const names = commands.map((c) => c.path.join(' ')).sort((a, b) => a.localeCompare(b, 'en'))
  for (let limit = 1; limit <= 100; limit++) {
    for (let offset = 0; offset <= names.length + 1; offset++) {
      const { data, meta } = catalog(catalogInput.parse({ limit, offset, effect: 'read' }))
      assert.deepEqual(
        data.map((r) => r.name),
        names.slice(offset, offset + limit),
      )
      assert.equal(meta.count, data.length)
      assert.equal(meta.nextOffset, offset + limit < names.length ? offset + limit : null)
    }
  }
})

test('every allowed page size uses exact safe-offset checks and stable defaults', () => {
  const max = BigInt(Number.MAX_SAFE_INTEGER)
  for (let limit = 1; limit <= 500; limit++) {
    const boundary = Number(max / BigInt(limit))
    for (const page of [1, boundary, boundary + 1, boundary + 2]) {
      const result = findInput.safeParse({ entity: 'CustomEntity04', limit, page })
      assert.equal(
        result.success,
        Number.isSafeInteger(page) && BigInt(page - 1) * BigInt(limit) <= max,
      )
      if (result.success) assert.deepEqual(findInput.parse(result.data), result.data)
    }
  }
})

test('UTF-8 input enforces inclusive byte, depth and value budgets, with per-object key scopes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sg-input-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'input')
  const read = (text) => {
    writeFileSync(path, text)
    return readInput(path, 5000)
  }
  const nested = (n) => `${'['.repeat(n)}0${']'.repeat(n)}`
  const values = (n) => JSON.stringify(Array(n).fill(0))
  const max = `"汉"${' '.repeat(1024 * 1024 - 5)}`
  for (const text of [max, nested(32), values(9999), '[{"x":0},{"x":1}]']) {
    assert.deepEqual(await read(text), JSON.parse(text))
  }
  for (const text of [`${max} `, nested(33), values(10000), '{"a":1,"\\u0061":2}']) {
    await assert.rejects(read(text), { code: 'INVALID_INPUT', path: 'input' })
  }
})
