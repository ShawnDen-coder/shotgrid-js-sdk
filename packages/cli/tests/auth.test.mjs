import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { getProfileSession } from '../dist/auth-commands.js'
import { createAuthStore } from '../dist/auth-store.js'

const run = promisify(execFile)
const bin = fileURLToPath(new URL('../dist/main.js', import.meta.url))
const authModule = new URL('../dist/auth-commands.js', import.meta.url).href
const signal = () => AbortSignal.timeout(15000)
const sentinel = 'SECRET-sentinel-for-auth-fixture'
const baseEnv = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'shotgrid-auth-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

async function cli(args, home, extra = {}, expected = 0) {
  const result = await run(process.execPath, [bin, ...args, '--json'], {
    timeout: 15000,
    env: { ...baseEnv, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, ...extra },
  }).catch((error) => error)
  assert.equal(result.code ?? 0, expected, result.stderr)
  assert.equal(expected ? result.stdout : result.stderr, '')
  assert.ok(!`${result.stdout}${result.stderr}`.includes(sentinel))
  return JSON.parse(expected ? result.stderr : result.stdout)
}

function sample(overrides = {}) {
  return {
    name: 'studio',
    id: randomUUID(),
    site: 'https://studio.example',
    method: 'password',
    expiresAt: Date.now() + 86400000,
    accessExpiresAt: Date.now() - 1000,
    accessToken: `${sentinel}-access`,
    refreshToken: `${sentinel}-refresh`,
    ...overrides,
  }
}

const profileOf = ({
  accessToken: _access,
  refreshToken: _refresh,
  accessExpiresAt: _expires,
  ...profile
}) => profile

async function fixture(t, handler) {
  const path = await directory(t)
  const cert = join(path, 'test.crt')
  const key = join(path, 'test.key')
  const config = join(path, 'openssl.cnf')
  // Use a config file so this fixture also works with macOS LibreSSL.
  await writeFile(
    config,
    '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1\n',
  )
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-config',
      config,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const server = createServer(
    { cert: await readFile(cert), key: await readFile(key) },
    async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      handler(req, res, new URLSearchParams(Buffer.concat(chunks).toString()))
    },
  )
  await new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { path, cert, site: `https://127.0.0.1:${server.address().port}` }
}

function respond(res, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(
    JSON.stringify(
      status === 200
        ? {
            token_type: 'Bearer',
            access_token: `${sentinel}-new`,
            refresh_token: `${sentinel}-new-refresh`,
            expires_in: 3600,
          }
        : { errors: [{ detail: sentinel }] },
    ),
  )
}

test('discovery and validation stay offline; missing or mixed credentials fail closed', async (t) => {
  const home = await directory(t)
  const env = { SHOTGRID_BASE_URL: 'not-a-site', SHOTGRID_SCRIPT_KEY: sentinel }
  const describe = await cli(['describe', 'auth', 'status'], home, env)
  assert.equal(describe.data.requiresAuth, true)
  assert.equal(describe.data.capabilities.execute, true)
  assert.equal((await cli(['entity', 'find', 'Task', '--validate'], home, env)).data.valid, true)
  assert.equal((await cli(['auth', 'status'], home, env, 3)).error.code, 'CONFIG_INVALID')
  assert.equal((await cli(['auth', 'status'], home, {}, 3)).error.code, 'AUTH_REQUIRED')
  assert.equal((await cli(['auth', 'login'], home, {}, 2)).error.code, 'INTERACTION_REQUIRED')
  assert.deepEqual((await cli(['auth', 'list'], home, env)).data, { current: null, profiles: [] })
})

test('interactive login on macOS and Linux stops before prompting or writing local files', {
  skip: !['darwin', 'linux'].includes(process.platform),
}, async (t) => {
  const home = await directory(t)
  const result = await run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import { login } from ${JSON.stringify(authModule)};
    await assert.rejects(
      login({}, { signal: AbortSignal.timeout(5000), timeoutMs: 5000,
        prompt: async () => assert.fail('Unexpected prompt') }),
      { code: 'AUTH_STORAGE_UNAVAILABLE', message: /Use environment credentials/ },
    );
  `,
    ],
    { env: { HOME: home, LOCALAPPDATA: home }, timeout: 10000 },
  )
  assert.equal(result.stdout + result.stderr, '')
  assert.deepEqual(await readdir(home), [])
})

test('real CLI exchanges each environment credential group over HTTPS and redacts replies', async (t) => {
  const requests = []
  const { path, site, cert } = await fixture(t, (req, res, fields) => {
    requests.push({
      url: req.url,
      grant: fields.get('grant_type'),
      twoFactor: fields.get('auth_token'),
      credentialsMatch: {
        client_credentials: fields.get('client_secret') === sentinel,
        password: fields.get('username') === 'operator' && fields.get('password') === sentinel,
        session_token: fields.get('session_token') === sentinel,
      }[fields.get('grant_type')],
    })
    respond(res, fields.get('client_id') === 'rejected' ? 401 : 200)
  })
  const env = { SHOTGRID_BASE_URL: site, NODE_EXTRA_CA_CERTS: cert }
  const cases = [
    ['script', { SHOTGRID_SCRIPT_NAME: 'script', SHOTGRID_SCRIPT_KEY: sentinel }],
    [
      'password',
      { SHOTGRID_USERNAME: 'operator', SHOTGRID_PASSWORD: sentinel, SHOTGRID_AUTH_TOKEN: '123456' },
    ],
    ['session', { SHOTGRID_SESSION_TOKEN: sentinel }],
  ]
  for (const [method, settings] of cases) {
    const { data } = await cli(['auth', 'status'], path, { ...env, ...settings })
    assert.equal(data.method, method)
    assert.equal(data.verified, true)
  }
  assert.equal(
    (await cli(['auth', 'status'], path, { ...env, ...cases[0][1], ...cases[2][1] }, 3)).error.code,
    'CONFIG_INVALID',
  )
  assert.equal(
    (
      await cli(
        ['auth', 'status'],
        path,
        { ...env, ...cases[0][1], SHOTGRID_SCRIPT_NAME: 'rejected' },
        3,
      )
    ).error.code,
    'AUTH_REQUIRED',
  )
  assert.deepEqual(
    requests.map(({ grant }) => grant),
    ['client_credentials', 'password', 'session_token', 'client_credentials'],
  )
  assert.equal(requests[1].twoFactor, '123456')
  assert.ok(
    requests.every(
      ({ url, credentialsMatch }) => url === '/api/v1.1/auth/access_token' && credentialsMatch,
    ),
  )
})

test('an uncertain renewal is not replayed; expired local sessions are not opened', async () => {
  let session = sample()
  let calls = 0
  const store = {
    locked: (action) => action(),
    read: async () => ({ current: 'studio', profiles: [profileOf(session)] }),
    load: async () => session,
    save: async (value) => {
      session = value
    },
  }
  const refresh = async () => {
    calls++
    throw new Error('response was lost')
  }
  await assert.rejects(getProfileSession(store, refresh), /response was lost/)
  assert.equal(session.refreshToken, null)
  await assert.rejects(getProfileSession(store, refresh), /previous renewal did not complete/)
  assert.equal(calls, 1)
  session = sample({ expiresAt: Date.now() - 10 })
  await assert.rejects(
    getProfileSession({ ...store, load: () => assert.fail() }, refresh),
    /local session has expired/,
  )
})

test('Windows password login persists tokens but not the password or two-factor code', {
  skip: process.platform !== 'win32',
  timeout: 20000,
}, async (t) => {
  const { path, site, cert } = await fixture(t, (_req, res, fields) => {
    assert.equal(fields.get('grant_type'), 'password')
    assert.equal(fields.get('password'), `${sentinel}-password`)
    assert.equal(fields.get('auth_token'), '123456')
    respond(res)
  })
  const result = await run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import { login } from ${JSON.stringify(authModule)};
    const answers = ['studio', process.env.FIXTURE_SITE, '1', 'operator', process.env.FIXTURE_PASSWORD, '123456'];
    const hidden = [];
    await login({}, { signal: AbortSignal.timeout(12000), timeoutMs: 12000,
      prompt: async (_, secret = false) => { hidden.push(secret); return answers.shift(); } });
    assert.deepEqual(hidden, [false, false, false, false, true, true]);
  `,
    ],
    {
      env: {
        ...baseEnv,
        LOCALAPPDATA: path,
        NODE_EXTRA_CA_CERTS: cert,
        FIXTURE_SITE: site,
        FIXTURE_PASSWORD: `${sentinel}-password`,
      },
      timeout: 15000,
    },
  )
  assert.equal(result.stdout + result.stderr, '')
  const store = createAuthStore(signal(), join(path, 'shotgrid-cli'))
  const config = await store.read()
  assert.equal(config.current, 'studio')
  const saved = await store.load(config.profiles[0])
  assert.equal(saved.accessToken, `${sentinel}-new`)
  assert.ok(!JSON.stringify(saved).includes(`${sentinel}-password`))
  assert.ok(!Object.hasOwn(saved, 'authToken'))
  assert.equal((await cli(['auth', 'status'], path)).data.verified, false)
})

test('Windows DPAPI profiles survive process boundaries and only one terminal renews', {
  skip: process.platform !== 'win32',
  timeout: 30000,
}, async (t) => {
  let exchanges = 0
  const { path, site, cert } = await fixture(t, (_req, res, fields) => {
    assert.equal(fields.get('grant_type'), 'refresh_token')
    assert.equal(fields.get('refresh_token'), `${sentinel}-refresh`)
    exchanges++
    setTimeout(() => respond(res), 500)
  })
  const store = createAuthStore(signal(), join(path, 'shotgrid-cli'))
  const session = sample({ site })
  await store.locked(async () => {
    await store.save(session)
    await store.write({ version: 1, current: session.name, profiles: [profileOf(session)] })
  })
  assert.ok(
    !(await readFile(join(path, 'shotgrid-cli', `${session.id}.dpapi`), 'ascii')).includes(
      sentinel,
    ),
  )
  assert.equal((await cli(['auth', 'use', session.name], path)).data.name, session.name)
  const env = { NODE_EXTRA_CA_CERTS: cert }
  const results = await Promise.all([
    cli(['auth', 'status'], path, env),
    cli(['auth', 'status'], path, env),
  ])
  assert.deepEqual(results.map(({ data }) => data.verified).sort(), [false, true])
  assert.equal(exchanges, 1)
  assert.equal((await cli(['auth', 'logout'], path)).data.removed, session.name)
  await assert.rejects(readFile(join(path, 'shotgrid-cli', `${session.id}.dpapi`)), {
    code: 'ENOENT',
  })
})
