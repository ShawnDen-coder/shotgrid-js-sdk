// Run from one workspace member. Install the real archive outside the workspace.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'))
assert(['shotgrid-js-sdk', 'shotgrid-cli'].includes(name))
const cwd = mkdtempSync(join(tmpdir(), 'shotgrid-consumer-'))
const env = { ...process.env }
delete env.NODE_PATH
delete env.NODE_AUTH_TOKEN
delete env.NPM_TOKEN
function run(command, args, dir = cwd) {
  return execFileSync(command, args, { cwd: dir, env, encoding: 'utf8', timeout: 120000 })
}
try {
  const pnpm = process.env.npm_execpath
  assert(pnpm, 'Run via pnpm test:package')
  const args = ['pack', '--pack-destination', cwd]
  if (/\.[cm]?js$/.test(pnpm)) run(process.execPath, [pnpm, ...args], process.cwd())
  else run(pnpm, args, process.cwd())
  const [archive] = readdirSync(cwd).filter((path) => path.endsWith('.tgz'))
  assert(archive)
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ private: true, dependencies: { [name]: `file:${archive}` } }),
  )
  const install = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline']
  if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', 'npm', ...install])
  else run('npm', install)
  const pkg = join(cwd, 'node_modules', name)
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
  assert.equal(manifest.version, version)
  for (const dir of ['verification', 'tests', 'src', '.env.local', 'moba.local'])
    assert(!readdirSync(pkg).includes(dir))
  if (name === 'shotgrid-js-sdk') {
    for (const entry of ["require('shotgrid-js-sdk')", "await import('shotgrid-js-sdk')"]) {
      run(process.execPath, [
        entry.startsWith('require') ? '--input-type=commonjs' : '--input-type=module',
        '-e',
        `const {ShotGridClient}=${entry}; if(typeof ShotGridClient!=='function')process.exit(1)`,
      ])
    }
    assert.deepEqual(Object.keys(manifest.dependencies), ['axios'])
    for (const path of [
      'docs/usage.md',
      'docs/brief.zh-CN.md',
      'examples/python-compatible.ts',
      'dist/index.d.ts',
    ])
      readFileSync(join(pkg, path))
  } else {
    const bin = join(pkg, manifest.bin.shotgrid)
    const json =
      process.platform === 'win32'
        ? run('cmd.exe', ['/d', '/c', 'node_modules\\.bin\\shotgrid.cmd', 'commands', '--json'])
        : run(join(cwd, 'node_modules/.bin/shotgrid'), ['commands', '--json'])
    assert.equal(JSON.parse(json).ok, true)
    const bad = spawnSync(
      process.execPath,
      [bin, 'entity', 'find', 'Task', '--limit', '0', '--validate', '--json'],
      { cwd, env, encoding: 'utf8', timeout: 5000 },
    )
    assert.equal(bad.status, 2)
    assert.equal(bad.stdout, '')
    assert.equal(JSON.parse(bad.stderr).error.code, 'INVALID_INPUT')
  }
  console.log('Installed and verified', archive)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
