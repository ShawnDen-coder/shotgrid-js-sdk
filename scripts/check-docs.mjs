import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

const packageReadmes = readdirSync('packages', { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `packages/${entry.name}/README.md`)
  .filter((path) => existsSync(path))
  .sort()

const files = [
  'README.md',
  'CONTRIBUTING.md',
  'verification/README.md',
  ...packageReadmes,
  ...['docs/cli', 'packages/sdk/docs'].flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.endsWith('.md') && !name.endsWith('.zh-CN.md'))
      .sort()
      .map((name) => `${dir}/${name}`),
  ),
]

const staleCommandPatterns = [
  /\bshotgrid\s+entity\s+find\b/,
  /\bshotgrid\s+schema\s+(?:entities|fields|field)\b/,
]

const userGuideFiles = new Set(['README.md', ...packageReadmes, 'docs/cli/install-skill.md'])

for (const file of files) {
  const translated = file.replace(/\.md$/, '.zh-CN.md')
  assert.ok(existsSync(translated), `${file}: missing translation ${translated}`)
  const english = readFileSync(file, 'utf8')
  const chinese = readFileSync(translated, 'utf8')
  const expectedSwitch = `[English](${basename(file)}) · [简体中文](${basename(translated)})`

  // Compare structure rather than prose, so either language can be edited idiomatically.
  for (const pattern of [/^#+/gm, /^```[^\n]*/gm]) {
    assert.deepEqual(chinese.match(pattern), english.match(pattern), `${file}: section/code parity`)
  }
  assert.equal(chinese.match(/^\|/gm)?.length, english.match(/^\|/gm)?.length, `${file}: tables`)

  for (const [path, text] of [
    [file, english],
    [translated, chinese],
  ]) {
    const firstLine = text.split(/\r?\n/, 1)[0]
    assert.equal(firstLine, expectedSwitch, `${path}: language switch format`)
    if (userGuideFiles.has(file)) {
      for (const pattern of staleCommandPatterns) {
        assert.doesNotMatch(text, pattern, `${path}: stale command example (${pattern})`)
      }
    }
    for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue
      assert.ok(existsSync(resolve(dirname(path), target.split('#')[0])), `${path}: ${target}`)
    }
  }
}

const rootSkill = readFileSync('skills/shotgrid-cli/SKILL.md', 'utf8').replaceAll('\r\n', '\n')
const piSkill = readFileSync(
  'packages/pi-shotgrid/skills/shotgrid-cli/SKILL.md',
  'utf8',
).replaceAll('\r\n', '\n')
assert.equal(
  piSkill,
  rootSkill,
  'packages/pi-shotgrid/skills/shotgrid-cli/SKILL.md must match skills/shotgrid-cli/SKILL.md',
)

console.log(`Checked ${files.length} English/Chinese documentation pairs, links, and skill parity.`)
