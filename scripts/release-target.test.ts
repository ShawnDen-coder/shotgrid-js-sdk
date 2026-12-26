import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'vitest'
import { releaseTarget } from './release-target.mjs'

const repoRoot = resolve(import.meta.dirname, '..')

test('only stable package tags without v are accepted', () => {
  assert.equal(JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')).private, true)
  const invalid = [
    'v1.2.0',
    '1.2.0',
    'sdk-v1.2.0',
    'cli-v0.1.0',
    'cli-0.0.0',
    'cli-01.0.0',
    'sdk-1.2.3-beta',
    '../sdk-1.2.0',
    'sdk-1.2.0\n',
  ]
  for (const tag of invalid) {
    assert.throws(
      () => releaseTarget(tag, () => assert.fail('unexpected file access')),
      /Expected|placeholder/,
    )
  }
})

for (const [member, name, version] of [
  ['sdk', 'shotgrid-js-sdk', '1.2.1'],
  ['cli', 'shotgrid-cli', '0.1.0'],
  ['pi-shotgrid', 'pi-shotgrid-guard', '0.1.0'],
] as const) {
  test(`${member}: check package identity and isolate the current release notes`, () => {
    const dir = `packages/${member}`
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, `${dir}/package.json`), 'utf8'))
    const tag = `${member}-${version}`
    const notes = `## ${tag} - 2026-01-01\nChanges`
    const load =
      (changes: Record<string, unknown> = {}, entry = notes) =>
      (path: string) => {
        if (path === `${dir}/package.json`) return JSON.stringify({ ...pkg, version, ...changes })
        assert.equal(path, `${dir}/CHANGELOG.md`)
        return `# Changelog\r\n- - -\r\n${entry}\n- - -\nOld entry`
      }
    assert.deepEqual(releaseTarget(tag, load()), { member, name, notes })
    for (const changes of [{ private: true }, { version: '0.0.0' }, { name: 'wrong-package' }]) {
      assert.throws(() => releaseTarget(tag, load(changes)))
    }
    assert.throws(() => releaseTarget(tag, load({}, '## cli-4.0.0 - stale')), /changelog/)
  })
}
