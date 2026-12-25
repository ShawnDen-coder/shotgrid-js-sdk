// Preserve the published flat docs layout without keeping a second source tree.
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const sdk = join(root, 'packages/sdk')
mkdirSync(join(sdk, 'scripts'), { recursive: true })
copyFileSync(join(root, 'scripts/install-hooks.mjs'), join(sdk, 'scripts/install-hooks.mjs'))
const outputs = new Set()
for (const source of [
  'README.md',
  'README.zh-CN.md',
  'CONTRIBUTING.md',
  'CONTRIBUTING.zh-CN.md',
  ...readdirSync(join(root, 'docs'), { recursive: true })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join('docs', name)),
]) {
  const target = join(sdk, dirname(source) === '.' ? '' : 'docs', basename(source))
  if (outputs.has(target)) throw new Error(`Duplicate SDK document: ${target}`)
  outputs.add(target)
  const contents = readFileSync(join(root, source), 'utf8')
    .replace(/\]\(docs\/(sdk|cli|architecture)\//g, '](docs/')
    .replaceAll('](packages/sdk/examples/', '](examples/')
    .replaceAll('](../../packages/sdk/examples/', '](../examples/')
    .replaceAll('](../../packages/cli/README', '](../README')
    .replaceAll(
      '](../../packages/sdk/src/',
      '](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/sdk/src/',
    )
    .replace(/\]\(\.\.\/(sdk|architecture)\//g, '](')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, contents)
}
// Do not retain obsolete documents after a source rename or removal.
for (const file of readdirSync(join(sdk, 'docs'))) {
  const path = join(sdk, 'docs', file)
  if (file.endsWith('.md') && !outputs.has(path)) unlinkSync(path)
}
