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
  })
  for (const op of ['session', 'sign', 'submit'])
    await assert.rejects(run('user', 'link/' + r.id + '/' + op, {}), { status: 503 })
})
test('an isolated failure consumes the single reservation across all links without issuing any proof', async () => {
  const { run, records } = isolated()
  let calls = 0
  const issuer = {
    sign: async (template) => {
      calls++
      assert.equal(template, catalog.binance.template)
      throw Error('intentionally offline')
    },
  }
  const actions = []
  for (const owner of ['a', 'b']) {
    const r = await run(owner, 'links', spec)
    const path = 'link/' + r.id
    const { nonce } = await run(owner, path + '/session', {}, issuer)
    const sign = () => run(owner, path + '/sign', { nonce, source: 'binance' }, issuer)
    actions.push(sign)
  }
  const results = await Promise.allSettled(actions.map((sign) => sign()))
  assert.ok(results.every((r) => r.status === 'rejected'))
  assert.equal(calls, 1)
  assert.ok(records.has('pilot/single-binance'))
  for (const sign of actions) await assert.rejects(sign())
  assert.equal(calls, 1)
  assert.equal((await run('a', 'links'))[0].responses.length, 0)
})
test('pilot does not enable any additional source', async () => {
  const { run } = isolated()
  const issuer = {
    sign() {
      throw Error('should never reach signing')
    },
  }
  for (const source of ['okx', 'bybit', 'bitget']) {
    const r = await run('owner', 'links', { ...spec, rules: [{ ...spec.rules[0], source }] })
    await assert.rejects(run('owner', 'link/' + r.id + '/session', {}, issuer), { status: 503 })
  }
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

test('a follow-up requires the previous Binance reservation and cannot reuse an earlier session', async () => {
  const { run, records } = isolated()
  const first = { sign: assert.fail }
  const next = { followUp: true, sign: assert.fail }
  const id = (await run('owner', 'links', spec)).id
  const path = 'link/' + id
  assert.equal((await run('owner', 'config', undefined, next)).consumed, true)
  await assert.rejects(run('owner', path + '/session', {}, next), { status: 429 })
  const { nonce } = await run('owner', path + '/session', {}, first)
  records.set('pilot/single-binance', {
    value: { created: Date.now(), source: 'binance' },
    etag: 1,
  })
  await assert.rejects(run('owner', path + '/sign', { source: 'binance', nonce }, next), {
    status: 409,
  })
  assert.equal((await run('owner', 'config', undefined, next)).consumed, false)
  await assert.rejects(run('owner', path + '/session', {}, first), { status: 429 })
  for (const rule of [
    { ...spec.rules[0], value: 2 },
    { ...spec.rules[0], op: '>' },
    { ...spec.rules[0], source: 'okx' },
  ]) {
    const disallowed = await run('owner', 'links', { ...spec, rules: [rule] })
    await assert.rejects(run('owner', 'link/' + disallowed.id + '/session', {}, next), {
      status: 503,
    })
  }
})

test('only one more attempt survives concurrent links, failure and reloading', async () => {
  const { run, records } = isolated()
  let calls = 0
  const sign = async () => {
    calls++
    throw Error('offline only')
  }
  const first = { sign }
  const next = { sign, followUp: true }
  async function prepare(who, issuer) {
    const r = await run(who, 'links', spec)
    const path = 'link/' + r.id
    const { nonce } = await run(who, path + '/session', {}, issuer)
    return () => run(who, path + '/sign', { source: 'binance', nonce }, issuer)
  }
  await assert.rejects((await prepare('first', first))(), /offline only/)
  const preserved = structuredClone(records.get('pilot/single-binance'))
  const second = await Promise.all(['tab1', 'tab2', 'tab3'].map((who) => prepare(who, next)))
  const outcomes = await Promise.allSettled(second.map((start) => start()))
  assert.ok(outcomes.every((x) => x.status === 'rejected'))
  assert.equal(calls, 2)
  assert.deepEqual(records.get('pilot/single-binance'), preserved)
  assert.ok(records.has('pilot/binance-second'))
  for (const start of second) await assert.rejects(start())
  for (const issuer of [first, next, { ...next }]) {
    assert.equal((await run('x', 'config', undefined, issuer)).consumed, true)
    await assert.rejects(prepare('other', issuer), { status: 429 })
  }
  assert.equal(calls, 2)
})
