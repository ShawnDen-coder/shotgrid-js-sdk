import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'vitest'
import { releaseTarget } from './release-target.mjs'
import { listWorkspacePackages } from './workspace-packages.mjs'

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
    'unknown-1.0.0',
    '../sdk-1.2.0',
    'sdk-1.2.0\n',
  ]
  for (const tag of invalid) {
    assert.throws(
      () => releaseTarget(tag, () => assert.fail('unexpected file access')),
      /Expected|placeholder|Unknown release package/,
    )
  }
})

for (const { member, name, path: dir, changelogPath } of listWorkspacePackages(repoRoot)) {
  test(`${member}: changelog has Cocogitto separator`, () => {
    const changelog = readFileSync(resolve(repoRoot, changelogPath), 'utf8')
    assert.match(changelog, /^- - -\r?$/m, `${changelogPath} must contain '- - -' for cog bump`)
  })

  test(`${member}: check package identity and isolate the current release notes`, () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, `${dir}/package.json`), 'utf8'))
    const version = '1.2.3'
    const tag = `${member}-${version}`
    const notes = `## ${tag} - 2026-01-01\nChanges`
    const load =
      (changes: Record<string, unknown> = {}, entry = notes) =>
      (path: string) => {
        if (path === `${dir}/package.json`) return JSON.stringify({ ...pkg, version, ...changes })
        assert.equal(path, changelogPath)
        return `# Changelog\r\n- - -\r\n${entry}\n- - -\nOld entry`
      }
    assert.deepEqual(releaseTarget(tag, load()), { member, name, notes })
    for (const changes of [{ private: true }, { version: '0.0.0' }, { name: 'wrong-package' }]) {
      assert.throws(() => releaseTarget(tag, load(changes)))
    }
    assert.throws(() => releaseTarget(tag, load({}, `## ${member}-4.0.0 - stale`)), /changelog/)
  })
}
