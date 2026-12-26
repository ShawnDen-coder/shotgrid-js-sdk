import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const model = process.argv[2]
const INITIAL_DISTINCT_STATES = {
  Sdk: 12,
  Cli: 192,
  PiShotgrid: 384,
}
assert(model in INITIAL_DISTINCT_STATES, 'Expected Sdk, Cli or PiShotgrid')
const root = fileURLToPath(new URL('./', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')
const cache = join(homedir(), '.cache', 'shotgrid-verify')
const jar = resolve(process.env.TLC_JAR ?? join(cache, 'tla2tools.jar'))
const version = read('lean/lean-toolchain').trim().split(':v')[1]
function tool(dir, name) {
  const local = join(cache, dir, 'bin', `${name}.exe`)
  return process.platform === 'win32' && existsSync(local) ? local : name
}
const lean = process.env.LEAN_BIN ?? tool(`lean-${version}-windows`, 'lean')
const java = process.env.JAVA_BIN ?? tool('jre', 'java')
const digest = createHash('sha256').update(readFileSync(jar)).digest('hex')
assert.equal(
  digest,
  '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88',
  'Expected official tla2tools.jar v1.7.4',
)
const cwd = mkdtempSync(join(tmpdir(), 'shotgrid-formal-'))
function run(bin, args, expectFailure = false) {
  const result = spawnSync(bin, args, {
    cwd,
    timeout: 90000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  if (result.signal || (result.status !== 0) !== expectFailure)
    throw new Error(`${bin}: unexpected exit ${result.status}\n${output.slice(-3000)}`)
  return output
}
function checkTla(source, property) {
  writeFileSync(join(cwd, `${model}.tla`), source)
  const output = run(
    java,
    ['-XX:+UseParallelGC', '-Xmx512m', '-cp', jar, 'tlc2.TLC', '-workers', '1', '-cleanup', model],
    !!property,
  )
  if (property) {
    assert(
      output.includes(` ${property} is violated`) && output.includes('State 1:'),
      output.slice(-1500),
    )
    return
  }
  assert.match(output, /Model checking completed. No error has been found/)
  assert(output.includes(`${INITIAL_DISTINCT_STATES[model]} distinct states generated`))
  console.log(model, 'TLC:', output.match(/\d+ states generated, .*states left on queue\./)[0])
}
function checkLean(source, property) {
  const file = `${model}.lean`
  assert(!/\b(sorry|admit|axiom|native_decide)\b/.test(source))
  writeFileSync(join(cwd, file), source)
  const output = run(lean, ['-DwarningAsError=true', file], !!property)
  if (property) {
    const start = source.indexOf(`theorem ${property} `)
    assert(start >= 0)
    const line = Number(output.match(/\.lean:(\d+):\d+: error/)?.[1])
    const proof = source.split('\n').slice(0, line).join('\n').split('\ntheorem ').at(-1)
    assert(proof.startsWith(`${property} `), output.slice(0, 900))
  } else console.log(model, 'Lean', version, ':', source.match(/^theorem /gm).length, 'theorems')
}
function verify(path, ext, check) {
  const source = read(`${path}.${ext}`)
  check(source)
  const mutations = JSON.parse(read(`${path}.mutations.json`))
  const properties =
    ext === 'lean'
      ? Array.from(source.matchAll(/^theorem (\w+)/gm), (match) => match[1])
      : read(`${path}.cfg`)
          .split('\n')
          .filter((line) => /^(INVARIANT|PROPERTY) /.test(line))
          .flatMap((line) => line.trim().split(/\s+/).slice(1))
  assert(properties.length > 0)
  assert.deepEqual(
    new Set(mutations.map(([name]) => name)),
    new Set(properties),
    'Mutation coverage',
  )
  for (const [property, original, replacement] of mutations) {
    assert.equal(source.split(original).length, 2, `Stale ${property} mutation`)
    check(source.replace(original, replacement), property)
    console.log('DETECTED', property)
  }
}
try {
  writeFileSync(join(cwd, 'lean-toolchain'), read('lean/lean-toolchain'))
  assert(run(lean, ['--version']).includes(`version ${version},`), `Expected Lean ${version}`)
  writeFileSync(join(cwd, `${model}.cfg`), read(`tla/${model}.cfg`))
  verify(`tla/${model}`, 'tla', checkTla)
  verify(`lean/Model/${model}`, 'lean', checkLean)
} finally {
  rmSync(cwd, { force: true, recursive: true })
}
