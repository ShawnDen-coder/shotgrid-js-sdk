import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cruise } from 'dependency-cruiser'

const sdk = 'shotgrid-js-sdk'
const cli = 'shotgrid-cli'

function allowed(owner, specifier) {
  if (owner === sdk) return specifier === 'axios'
  return [sdk, `${sdk}/types`, 'commander', 'jsonc-parser', 'zod'].includes(specifier)
}

async function check(member) {
  const dir = `packages/${member}`
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  assert.equal(pkg.name, member === 'sdk' ? sdk : cli)
  const errors = []
  for (const group of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, range] of Object.entries(pkg[group] ?? {})) {
      if (
        !allowed(pkg.name, name) ||
        name.includes('/') ||
        /^(npm|file|link):/.test(range) ||
        (name === sdk && range !== 'workspace:^')
      )
        errors.push(`${group}: ${name}`)
    }
  }
  if (Object.hasOwn(pkg.devDependencies ?? {}, member === 'sdk' ? cli : sdk))
    errors.push('cross-package devDependency')
  const src = `${dir}/src/`
  const { output } = await cruise([src], {
    outputType: 'json',
    tsPreCompilationDeps: true,
    tsConfig: { fileName: `${dir}/tsconfig.json` },
    doNotFollow: { path: 'node_modules' },
  })
  const modules = JSON.parse(output).modules.filter((m) => m.source.startsWith(src))
  const files = readdirSync(src, { recursive: true })
    .filter((name) => /\.[cm]?[jt]sx?$/.test(name))
    .map((name) => src + name.replaceAll('\\', '/'))
  assert(files.length > 0)
  assert.deepEqual(
    new Set(modules.map((m) => m.source)),
    new Set(files),
    `Incomplete dependency graph for ${member}`,
  )
  for (const { source, dependencies } of modules) {
    for (const dep of dependencies) {
      if (dep.coreModule) continue
      const name = dep.module
      const external =
        allowed(pkg.name, name) && Object.hasOwn(pkg.dependencies, name.split('/')[0])
      if (dep.couldNotResolve || (!dep.resolved.startsWith(src) && !external))
        errors.push(`${source} -> ${name}`)
    }
  }
  console.log(member, files.length, 'production files checked')
  return errors
}

for (const member of ['sdk', 'cli']) {
  const violations = await check(member)
  assert.deepEqual(
    violations,
    [],
    `${member}: forbidden imports or dependencies: ${violations.join(', ')}`,
  )
}

// Exercise type-only edges, re-exports and orphan files with the same resolver and rules.
const root = process.cwd()
const fixture = mkdtempSync(join(tmpdir(), 'shotgrid-boundaries-'))
try {
  process.chdir(fixture)
  for (const member of ['sdk', 'cli']) {
    const dir = `packages/${member}`
    mkdirSync(`${dir}/src`, { recursive: true })
    writeFileSync(
      `${dir}/package.json`,
      JSON.stringify({
        name: member === 'sdk' ? sdk : cli,
        dependencies: member === 'sdk' ? { commander: '1' } : {},
      }),
    )
    writeFileSync(`${dir}/tsconfig.json`, '{}')
    writeFileSync(`${dir}/src/index.ts`, 'export type Row = string')
  }
  writeFileSync('packages/sdk/src/orphan.ts', "import type { Row } from '../../cli/src/index'")
  writeFileSync('packages/cli/src/orphan.ts', "export * from '../../sdk/src/index'")
  assert.deepEqual(await check('sdk'), [
    'dependencies: commander',
    'packages/sdk/src/orphan.ts -> ../../cli/src/index',
  ])
  assert.deepEqual(await check('cli'), ['packages/cli/src/orphan.ts -> ../../sdk/src/index'])
  assert(
    allowed(cli, sdk) &&
      allowed(cli, `${sdk}/types`) &&
      !allowed(cli, `${sdk}/src/client`) &&
      !allowed(sdk, cli),
  )
  console.log('Boundary fixtures passed')
} finally {
  process.chdir(root)
  rmSync(fixture, { recursive: true, force: true })
}
