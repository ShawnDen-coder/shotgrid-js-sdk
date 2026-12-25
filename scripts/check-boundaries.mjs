import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { cruise } from 'dependency-cruiser'

const sdk = 'shotgrid-js-sdk'
const cli = 'shotgrid-cli'
const imports = {
  [sdk]: ['axios'],
  [cli]: ['commander', 'jsonc-parser', 'zod', sdk, `${sdk}/types`],
}

function checkManifest(pkg, other) {
  for (const group of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, range] of Object.entries(pkg[group] ?? {})) {
      assert(
        imports[pkg.name].includes(name) && !name.includes('/'),
        `${pkg.name} cannot declare ${name}`,
      )
      assert.doesNotMatch(range, /^(npm|file|link):/)
      if (name === sdk) assert.equal(range, 'workspace:^')
    }
  }
  assert(!Object.hasOwn(pkg.devDependencies ?? {}, other), 'cross-package devDependency')
}

async function graph(src, tsConfig, expected = []) {
  const { output } = await cruise([src], {
    outputType: 'json',
    tsPreCompilationDeps: true,
    tsConfig,
    doNotFollow: { path: 'node_modules' },
    validate: true,
    ruleSet: {
      forbidden: [
        {
          name: 'unresolved',
          severity: 'error',
          from: { path: `^${src}` },
          to: { couldNotResolve: true },
        },
        {
          name: 'private-source',
          severity: 'error',
          from: { path: `^${src}` },
          to: { path: '^packages/[^/]+/src/', pathNot: `^${src}` },
        },
      ],
    },
  })
  const { modules, summary } = JSON.parse(output)
  const violations = summary.violations.map(
    ({ rule, from, to }) => `${rule.name}: ${from} -> ${to}`,
  )
  assert.deepEqual(violations.sort(), expected)
  const own = modules.filter((m) => m.source.startsWith(src))
  const files = readdirSync(src, { recursive: true }).filter((name) => /\.[cm]?[jt]sx?$/.test(name))
  assert(files.length)
  assert.deepEqual(
    new Set(own.map((m) => m.source)),
    new Set(files.map((name) => src + name.replaceAll('\\', '/'))),
  )
  return own
}

for (const [member, name, other] of [
  ['sdk', sdk, cli],
  ['cli', cli, sdk],
]) {
  const dir = `packages/${member}`
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  assert.equal(pkg.name, name)
  checkManifest(pkg, other)
  const src = `${dir}/src/`
  const modules = await graph(src, { fileName: `${dir}/tsconfig.json` })
  // Native path rules see the resolved file, not the original public specifier.
  for (const { source, dependencies } of modules) {
    for (const dep of dependencies) {
      if (dep.coreModule || dep.resolved.startsWith(src)) continue
      assert(
        imports[name].includes(dep.module) &&
          Object.hasOwn(pkg.dependencies, dep.module.split('/')[0]),
        `${source} -> ${dep.module}`,
      )
    }
  }
  console.log(member, modules.length, 'production files checked')
}

await graph('verification/fixtures/boundaries/', { fileName: 'tsconfig.base.json' }, [
  'private-source: verification/fixtures/boundaries/orphan.ts -> packages/cli/src/find.ts',
  'private-source: verification/fixtures/boundaries/orphan.ts -> packages/sdk/src/index.ts',
])
assert.throws(
  () => checkManifest({ name: sdk, dependencies: { commander: '1' } }, cli),
  /cannot declare/,
)
assert(imports[cli].includes(sdk) && imports[cli].includes(`${sdk}/types`))
assert(!imports[cli].includes(`${sdk}/src/client`) && !imports[sdk].includes(cli))
