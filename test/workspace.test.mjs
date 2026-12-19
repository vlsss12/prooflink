import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, ownerKey, WorkspaceError } from '../lib/workspace.js'
import { privateStore } from '../lib/storage.js'
import { catalog } from '../app/catalog.js'

const spec = {
  name: 'Test',
  days: 14,
  required: 1,
  rules: [{ source: 'binance', op: '>=', value: 1 }],
}
function isolated() {
  const records = new Map()
  const store = {
    async read(key) {
      return structuredClone(records.get(key))
    },
    async write(key, value, etag) {
      const prev = records.get(key)
      if (prev?.etag !== etag) throw new WorkspaceError(409, 'Changed')
      records.set(key, { value: structuredClone(value), etag: (etag || 0) + 1 })
    },
  }
  const run = (owner, path, body, issuer) =>
    dispatch({ store, owner: ownerKey(owner), path, body, issuer })
  return { run, records }
}
test('hosted link opens across browsers and only the creator can close it', async () => {
  const { run } = isolated()
  const r = await run('A', 'links', spec)
  assert.equal(r.expires - r.created, 14 * 86400000)
  const path = 'link/' + r.id
  assert.equal((await run('B', path)).name, 'Test')
  assert.equal((await run('A', 'links')).length, 1)
  assert.deepEqual(await run('B', 'links'), [])
  await assert.rejects(run('B', path + '/close', {}), { status: 403 })
  await run('A', path + '/close', {})
  assert.equal((await run('B', path)).closed, true)
  await assert.rejects(run('A', path + '/session', {}), { status: 410 })
})
test('public workspace rejects all signing operations and no credentials are exposed', async () => {
  const { run } = isolated()
  const r = await run('creator', 'links', spec)
  assert.deepEqual(await run('user', 'config'), {
    hosted: true,
    appId: null,
    providers: {},
    consumed: false,
    remaining: 0,
    limit: 0,
    nextAvailableAt: null,
  })
  for (const op of ['session', 'sign', 'submit'])
    await assert.rejects(run('user', 'link/' + r.id + '/' + op, {}), { status: 503 })
})
test('a failed Primus request consumes one workspace budget slot across users and links', async () => {
  const { run, records } = isolated()
  let calls = 0
  const issuer = {
    appId: '0x0000000000000000000000000000000000000001',
    providers: { binance: catalog.binance, bitget: catalog.bitget },
    limit: 2,
    sign: async (template) => {
      calls++
      assert.ok([catalog.binance.template, catalog.bitget.template].includes(template))
      throw Error('intentionally offline')
    },
  }
  const actions = []
  for (const [owner, source] of [['a', 'binance'], ['b', 'bitget'], ['c', 'binance']]) {
    const r = await run(owner, 'links', {
      ...spec,
      rules: [{ ...spec.rules[0], source }],
    })
    const path = 'link/' + r.id
    const { nonce } = await run(owner, path + '/session', {}, issuer)
    actions.push(() => run(owner, path + '/sign', { nonce, source }, issuer))
  }
  await assert.rejects(actions[0](), /intentionally offline/)
  await assert.rejects(actions[1](), /intentionally offline/)
  await assert.rejects(actions[2](), { status: 429 })
  assert.equal(calls, 2)
  assert.equal(records.get('budget/signing').value.timestamps.length, 2)
  const config = await run('a', 'config', undefined, issuer)
  assert.equal(config.remaining, 0)
  assert.equal(config.consumed, true)
  assert.equal((await run('a', 'links'))[0].responses.length, 0)
})
test('the issuer only offers the reviewed providers and every request rule must be enabled', async () => {
  const { run } = isolated()
  const issuer = {
    appId: '0x0000000000000000000000000000000000000001',
    providers: { binance: catalog.binance },
    limit: 2,
    sign() {
      throw Error('should never reach signing')
    },
  }
  for (const source of ['okx', 'bybit', 'bitget']) {
    const r = await run('owner', 'links', { ...spec, rules: [{ ...spec.rules[0], source }] })
    await assert.rejects(run('owner', 'link/' + r.id + '/session', {}, issuer), { status: 503 })
  }
  const multiple = await run('owner', 'links', {
    ...spec,
    required: 2,
    rules: [spec.rules[0], { ...spec.rules[0], source: 'bitget' }],
  })
  await assert.rejects(run('owner', 'link/' + multiple.id + '/session', {}, issuer), { status: 503 })
})
test('a multi-source request does not start unless the daily budget can finish it', async () => {
  const { run, records } = isolated()
  let calls = 0
  const issuer = {
    appId: '0x0000000000000000000000000000000000000001',
    providers: { binance: catalog.binance, bitget: catalog.bitget },
    limit: 1,
    sign: async () => {
      calls++
      throw Error('must not sign')
    },
  }
  const r = await run('owner', 'links', {
    ...spec,
    required: 2,
    rules: [spec.rules[0], { ...spec.rules[0], source: 'bitget' }],
  })
  const path = 'link/' + r.id
  const { nonce } = await run('owner', path + '/session', {}, issuer)
  await assert.rejects(run('owner', path + '/sign', { nonce, source: 'binance' }, issuer), {
    status: 429,
  })
  assert.equal(calls, 0)
  assert.equal(records.has('budget/signing'), false)
})
test('simultaneous users cannot exceed the shared daily signing budget', async () => {
  const { run, records } = isolated()
  let calls = 0
  const issuer = {
    appId: '0x0000000000000000000000000000000000000001',
    providers: { binance: catalog.binance },
    limit: 1,
    sign: async () => {
      calls++
      throw Error('offline only')
    },
  }
  const attempt = async (owner) => {
    const id = (await run(owner, 'links', spec)).id
    const path = 'link/' + id
    const { nonce } = await run(owner, path + '/session', {}, issuer)
    return run(owner, path + '/sign', { nonce, source: 'binance' }, issuer)
  }
  const outcomes = await Promise.allSettled([attempt('a'), attempt('b')])
  assert.equal(outcomes.filter((result) => result.status === 'rejected').length, 2)
  assert.equal(calls, 1)
  assert.equal(records.get('budget/signing').value.timestamps.length, 1)
})
test('private storage never falls back to an unscoped credential', () => {
  const env = { VERCEL_ENV: 'production', BLOB_STORE_ID: 'store_offline' }
  assert.throws(() => privateStore({ VERCEL_ENV: 'production' }), { status: 503 })
  assert.throws(() => privateStore({ ...env, BLOB_READ_WRITE_TOKEN: 'disallowed' }), {
    status: 503,
  })
  assert.throws(() => privateStore({ ...env, VERCEL_ENV: 'development' }), { status: 503 })
  assert.equal(typeof privateStore(env).read, 'function')
})

test('a signing slot becomes available when its rolling 24-hour window expires', async () => {
  const { run, records } = isolated()
  let now = Date.now()
  let calls = 0
  const issuer = {
    appId: '0x0000000000000000000000000000000000000001',
    providers: { binance: catalog.binance },
    limit: 1,
    sign: async () => {
      calls++
      throw Error('offline only')
    },
  }
  const createAttempt = async (owner) => {
    const id = (await run(owner, 'links', spec)).id
    const path = 'link/' + id
    const { nonce } = await run(owner, path + '/session', {}, issuer)
    return () => run(owner, path + '/sign', { source: 'binance', nonce }, issuer)
  }
  await assert.rejects((await createAttempt('a'))(), /offline only/)
  await assert.rejects((await createAttempt('b'))(), { status: 429 })
  const budget = records.get('budget/signing')
  records.set('budget/signing', {
    value: { timestamps: budget.value.timestamps.map((t) => t - 86400000 - 1) },
    etag: budget.etag + 1,
  })
  await assert.rejects((await createAttempt('c'))(), /offline only/)
  assert.equal(calls, 2)
})

test('two visitors can use the same link without replacing each other', async () => {
  const { run } = isolated()
  const path = 'link/' + (await run('creator', 'links', spec)).id
  const issuer = { providers: {binance: catalog.binance}, limit: 2,
    sign: async () => { throw Error('offline only') } }
  const a = await run('a', path+'/session', {}, issuer)
  const b = await run('b', path+'/session', {}, issuer)
  const sign = (who, session) => run(who, path+'/sign', {nonce: session.nonce, source:'binance'}, issuer)
  await assert.rejects(sign('b', a), {status:409})
  await assert.rejects(sign('a', a), /offline only/)
  await assert.rejects(sign('b', b), /offline only/)
})
