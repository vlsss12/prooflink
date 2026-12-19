import test from 'node:test'
import assert from 'node:assert/strict'
import { PrimusZKTLS } from '@primuslabs/zktls-js-sdk'
import { catalog } from '../app/catalog.js'
import {
  normalize,
  matchesRequestURL,
  validateProvider,
  conditions,
  binding,
  inspect,
  recipient,
  signature,
  verifyReceipt,
} from '../app/rules.js'
import { policies } from '../server.mjs'

const rule = { source: 'binance', op: '>', value: 1000 }
const request = {
  id: 'a'.repeat(40),
  name: 'Access',
  rules: [rule],
  days: 7,
  required: 1,
  created: 1_800_000_000_000,
  expires: 1_800_604_800_000,
}
const session = {
  nonce: 'b'.repeat(40),
  created: request.created,
  expires: request.created + 300_000,
}
const p = catalog.binance

test('normalization retains only the portable request fields', () => {
  assert.deepEqual(normalize({ ...request, name: '  Access  ', rules: [{ ...rule, extra: 1 }] }), {
    name: 'Access',
    days: 7,
    required: 1,
    rules: [rule],
  })
})
test('one, any, all and quorum use distinct sources', () => {
  const rules = Object.keys(catalog).map((source) => ({ ...rule, source, op: '>=' }))
  for (const required of [1, 2, 3, 4])
    assert.equal(normalize({ ...request, required, rules }).required, required)
  for (const required of [0, -1, 1.2, 5])
    assert.throws(() => normalize({ ...request, required, rules }))
})
test('reject blank, hidden-control and oversized titles', () => {
  for (const name of ['  ', 'x\u202ey', 'a'.repeat(61)])
    assert.throws(() => normalize({ ...request, name }))
})
test('reject unsupported expiries and sources', () => {
  for (const days of [0, '1', 31]) assert.throws(() => normalize({ ...request, days }))
  for (const rules of [[], [rule, rule], [{ ...rule, source: 'other' }]])
    assert.throws(() => normalize({ ...request, rules }))
})
test('only whole thresholds and supported comparisons are accepted', () => {
  for (const value of [0, -1, 1.1, NaN, Infinity, 1e9, '100'])
    assert.throws(() => normalize({ ...request, rules: [{ ...rule, value }] }))
  assert.throws(() => normalize({ ...request, rules: [{ ...rule, op: '=' }] }))
})
test('marketplace mappings must match a reviewed fixed URL and field', () => {
  const fixed = ['binance', 'bitget', 'bybit']
  assert.deepEqual(Object.keys(policies(fixed)), fixed)
  for (const key of fixed) assert.deepEqual(validateProvider(key, catalog[key]), catalog[key])
  for (const patch of [
    { url: 'https://www.binance.com/' },
    { field: 'other' },
    { path: '$.other' },
    { template: catalog.bybit.template },
  ]) {
    assert.throws(() => validateProvider(rule.source, { ...p, ...patch }))
  }
  for (const config of [['binance', 'binance'], ['other'], {}])
    assert.throws(() => policies(config))
})
test('the installed SDK serializes the intended comparison without signing or starting a task', async () => {
  const sdk = new PrimusZKTLS()
  const additionParams = await binding(request, session.nonce, rule.source)
  const params = sdk.generateRequestParams(p.template, recipient, {
    additionParams,
    attConditions: conditions(rule, p),
    timeout: 120000,
  })
  const data = JSON.parse(params.toJsonString())
  assert.equal(data.attTemplateID, p.template)
  assert.deepEqual(data.attConditions, [[{ field: p.field, op: '>', value: '1000' }]])
  assert.equal(data.additionParams, additionParams)
  assert.equal(data.userAddress, recipient)
  assert.equal(data.timeout, 120000)
  assert.equal(data.allJsonResponseFlag, 'false')
})
test('the challenge binds the request, threshold, lifetime, source and session', async () => {
  const challenge = await binding(request, session.nonce, rule.source)
  assert.equal(challenge, await binding({ ...request }, session.nonce, rule.source))
  for (const patch of [
    { id: 'other' },
    { name: 'Another' },
    { rules: [{ ...rule, value: 1001 }] },
    { expires: request.expires + 1 },
  ]) {
    assert.notEqual(challenge, await binding({ ...request, ...patch }, session.nonce, rule.source))
  }
  assert.notEqual(challenge, await binding(request, 'different', rule.source))
  assert.notEqual(challenge, await binding(request, session.nonce, 'bitget'))
})

// Unsigned field combinations exercise rejection paths. Never generate a signature or a success receipt.
async function fields() {
  return {
    recipient,
    request: { method: 'GET', url: p.url, header: '', body: '' },
    timestamp: session.created,
    attConditions: JSON.stringify(conditions(rule, p)),
    additionParams: await binding(request, session.nonce, rule.source),
    reponseResolve: [{ parsePath: p.path, parseType: 'json', keyName: p.field }],
    data: JSON.stringify({ [p.field]: true }),
  }
}
const examine = (a, r = request, t = session.created) => inspect(a, r, session, rule.source, p, t)
test('unsigned data never counts as a Primus attestation', async () => {
  const a = await fields()
  const sdk = new PrimusZKTLS()
  for (const x of [null, {}, a, { ...a, signatures: [] }]) assert.equal(signature(x, sdk), false)
  await assert.rejects(examine(a), /signature/)
})
test('reject raw volumes, extra disclosures, and failed comparisons locally', async () => {
  const a = await fields()
  for (const result of [{ [p.field]: 12 }, { [p.field]: '12' }, { [p.field]: true, other: 1 }]) {
    await assert.rejects(examine({ ...a, data: JSON.stringify(result) }), /disclosure/)
  }
  await assert.rejects(examine({ ...a, data: JSON.stringify({ [p.field]: false }) }), /not met/)
})
test('reject unrelated targets, response paths, thresholds and sessions', async () => {
  const a = await fields()
  for (const patch of [
    { recipient: '' },
    { request: { ...a.request, url: catalog.bybit.url } },
    { request: { ...a.request, method: 'POST' } },
    { reponseResolve: [{ ...a.reponseResolve[0], parsePath: '$.other' }] },
    { attConditions: JSON.stringify(conditions({ ...rule, value: 999 }, p)) },
    { additionParams: '' },
  ]) {
    await assert.rejects(examine({ ...a, ...patch }), /match/)
  }
})
test('expiration and clock boundaries apply before signature handling', async () => {
  const a = await fields()
  await assert.rejects(examine(a, { ...request, closed: true }), /Expired/)
  await assert.rejects(examine(a, request, session.expires), /Expired/)
  for (const dt of [-15001, 15001])
    await assert.rejects(examine({ ...a, timestamp: a.timestamp + dt }), /Expired/)
})

test('exported receipts also need signatures, even after all field checks', async () => {
  const proofs = [{ source: rule.source, proof: await fields() }]
  const sdk = new PrimusZKTLS()
  await assert.rejects(
    verifyReceipt({ request, session, time: session.created, proofs }, sdk),
    /signature/,
  )
})
test('receipt envelopes reject missing checks, repeated sources and invalid timing', async () => {
  const entry = { source: rule.source, proof: await fields() }
  const bundle = { request, session, time: session.created, proofs: [entry] }
  const two = { ...request, required: 2, rules: [rule, { ...rule, source: 'bybit' }] }
  const sdk = new PrimusZKTLS()
  for (const patch of [
    { proofs: [] },
    { request: two, proofs: [entry, entry] },
    { time: session.expires },
    { time: session.created - 1 },
    { session: { ...session, expires: session.expires + 1 } },
  ]) {
    await assert.rejects(verifyReceipt({ ...bundle, ...patch }, sdk), /match/)
  }
})

test('OKX accepts only the exact market path with a restricted optional timestamp', () => {
  assert.equal(policies(['okx']).okx.template, catalog.okx.template)
  const base = 'https://www.okx.com/v3/users/fee/trading-volume-progress'
  for (const suffix of ['', '?t=1800000000000', '?1800000000000'])
    assert.equal(matchesRequestURL('okx', base + suffix), true)
  for (const extra of [
    '?.*',
    '?user=42',
    '?t=1800000000000&more=1',
    '#foo',
    '/elsewhere',
    '?t=abc',
  ])
    assert.equal(matchesRequestURL('okx', base + extra), false)
  assert.equal(matchesRequestURL('okx', base.replace('www.okx.com', 'example.org')), false)
  assert.equal(matchesRequestURL('binance', catalog.binance.url + '?t=1800000000000'), false)
})
