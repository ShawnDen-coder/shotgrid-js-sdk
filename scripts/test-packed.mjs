import assert from 'node:assert/strict'
import { execFileSync, execSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const { name, version } = read('package.json')
assert(['shotgrid-js-sdk', 'shotgrid-cli', 'pi-shotgrid'].includes(name))
const cwd = fs.mkdtempSync(join(tmpdir(), 'shotgrid-consumer-'))
const { NODE_PATH, NODE_AUTH_TOKEN, NPM_TOKEN, ...env } = process.env
const options = { cwd, env, encoding: 'utf8', timeout: 120000 }
try {
  // Use pnpm's exact archive path; never select an old build via glob.
  const pnpm = env.npm_execpath
  assert(pnpm, 'Run via pnpm test:package')
  const archive = join(cwd, 'package.tgz')
  const pack = (destination, directory = process.cwd()) => {
    const args = ['pack', '--out', destination]
    const settings = { cwd: directory, env }
    if (/\.[cm]?js$/.test(pnpm)) execFileSync(process.execPath, [pnpm, ...args], settings)
    else execFileSync(pnpm, args, settings)
  }
  pack(archive)
  if (name === 'shotgrid-cli') pack(join(cwd, 'sdk.tgz'), join(process.cwd(), '..', 'sdk'))
  fs.writeFileSync(join(cwd, 'package.json'), '{"private":true}')
  const archives = name === 'shotgrid-cli' ? './sdk.tgz ./package.tgz' : './package.tgz'
  execSync(
    `npm install ${archives} --ignore-scripts --no-audit --no-fund --prefer-offline`,
    options,
  )

  const pkg = join(cwd, 'node_modules', name)
  const manifest = read(join(pkg, 'package.json'))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert(!manifest.private)
  const files = fs.readdirSync(pkg)
  for (const path of ['verification', 'tests', 'src', 'scripts', '.env.local', 'moba.local'])
    assert(!files.includes(path), path)
  if (name === 'pi-shotgrid') {
    assert.deepEqual(manifest.pi?.extensions, ['./extensions/index.ts'])
    assert.deepEqual(manifest.pi?.skills, ['./skills'])
    assert.deepEqual(manifest.pi?.prompts, ['./prompts'])
    assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0)
    for (const rel of [
      'extensions/index.ts',
      'skills/shotgrid-cli/SKILL.md',
      'prompts/sg-triage.md',
      'prompts/sg-review-change.md',
      'README.md',
      'README.zh-CN.md',
      'dist/index.js',
      'dist/index.d.ts',
    ])
      fs.readFileSync(join(pkg, rel))
  } else if (name === 'shotgrid-js-sdk') {
    for (const [mode, entry] of [
      ['commonjs', "require('shotgrid-js-sdk')"],
      ['module', "await import('shotgrid-js-sdk')"],
    ]) {
      execFileSync(
        process.execPath,
        [
          `--input-type=${mode}`,
          '-e',
          `const {ShotGridClient}=${entry}; if(typeof ShotGridClient!=='function')process.exit(1)`,
        ],
        options,
      )
    }
    assert.deepEqual(Object.keys(manifest.dependencies), ['axios'])
    assert(!files.includes('CONTRIBUTING.md'))
    for (const path of [
      'README.md',
      'README.zh-CN.md',
      'docs/usage.md',
      'examples/python-compatible.ts',
      'dist/index.d.ts',
    ])
      fs.readFileSync(join(pkg, path))
  } else {
    for (const rel of ['README.md', 'README.zh-CN.md']) fs.readFileSync(join(pkg, rel))
    const bin = join('node_modules', '.bin', 'shotgrid')
    assert.equal(JSON.parse(execSync(`${bin} commands --json`, options)).ok, true)
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "const { AuthService } = await import('shotgrid-js-sdk'); if (typeof AuthService !== 'function') process.exit(1)",
      ],
      options,
    )
    const bad = spawnSync(`${bin} entity find Task --limit 0 --validate --json`, {
      ...options,
      shell: true,
      timeout: 5000,
    })
    assert.equal(bad.status, 2)
    assert.equal(bad.stdout, '')
    assert.equal(JSON.parse(bad.stderr).error.code, 'INVALID_INPUT')
  }
  const destination = env.RELEASE_ARTIFACT_DIR
  if (destination) {
    fs.mkdirSync(destination, { recursive: true })
    fs.copyFileSync(archive, join(destination, `${name}-${version}.tgz`))
  }
  console.log(`Installed and verified ${name}@${version}`)
} finally {
  fs.rmSync(cwd, { recursive: true, force: true })
}
