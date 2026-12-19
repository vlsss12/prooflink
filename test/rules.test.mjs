import test from 'node:test'
import assert from 'node:assert/strict'
import { PrimusZKTLS } from '@primuslabs/zktls-js-sdk'
import { catalog } from '../app/catalog.js'
import {
  normalize,
  standaloneSignature,
  matchesRequestURL,
  validateProvider,
  conditions,
  comparisonOptions,
  verifiedStatement,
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
  const params = sdk.generateRequestParams(
    p.template,
    recipient,
    comparisonOptions(rule, p, additionParams),
  )
  const data = JSON.parse(params.toJsonString())
  assert.equal(data.attTemplateID, p.template)
  assert.deepEqual(data.attConditions, [[{ field: p.field, op: '>', value: '1000' }]])
  assert.equal(data.additionParams, additionParams)
  assert.equal(data.userAddress, recipient)
  assert.equal(data.timeout, 120000)
  assert.equal(data.allJsonResponseFlag, 'false')
  assert.equal(data.computeMode, 'normal')
  assert.deepEqual(data.attMode, { algorithmType: 'proxytls', resultType: 'plain' })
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
  await assert.rejects(
    examine({ ...a, timestamp: session.expires }, request, session.expires - 1),
    /Expired/,
  )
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

// Field-level fixtures only. No credentials, recorded user data, test signatures or approvals.
async function rangeFields() {
  const original = await fields()
  return {
    ...original,
    additionParams: JSON.stringify({
      algorithmType: 'proxytls',
      ...JSON.parse(original.additionParams),
    }),
    attConditions: JSON.stringify([
      { op: rule.op, field: p.path, value: String(rule.value), reveal_id: null },
    ]),
    reponseResolve: [{ keyName: '', parseType: '', parsePath: p.path }],
    data: '{}',
    // Deliberately fake envelope values for local unit tests only. The mock
    // verifier below never accepts a production attestation or receipt.
    attestors: [{ attestorAddr: '0x5ed3176045f68617b0958a61ac1868875c98c14d' }],
    signatures: ['0x' + '1'.repeat(130)],
  }
}
test('the signed extension range mapping is a passing conditional attestation', async () => {
  const a = await rangeFields()
  const snapshot = structuredClone(a)
  assert.deepEqual(await examine(a), {
    keyName: '',
    parsePath: p.path,
    parseType: '',
  })
  const acceptedRange = await verifiedStatement(
    a,
    request,
    session,
    'binance',
    p,
    { verifyAttestation: (candidate) => candidate === a },
    session.created,
  )
  assert.equal(acceptedRange.data, '{}')
  assert.deepEqual(a, snapshot)
  for (const value of [true, 'true']) {
    assert.deepEqual(
      await examine({ ...a, data: JSON.stringify({ [p.field]: value }) }),
      { keyName: '', parsePath: p.path, parseType: '' },
    )
  }
  for (const value of [true, 'true']) {
    const sdk = new PrimusZKTLS()
    const aFalse = { ...a, data: JSON.stringify({ [p.field]: value }) }
    const proofSDK = { verifyAttestation: (candidate) => candidate === aFalse }
    const accepted = await verifiedStatement(
      aFalse,
      request,
      session,
      'binance',
      p,
      proofSDK,
      session.created,
    )
    assert.equal(accepted.data, JSON.stringify({ [p.field]: value }))
  }
  for (const value of [false, 'false']) {
    await assert.rejects(examine({ ...a, data: JSON.stringify({ [p.field]: value }) }), /not met/)
  }
  for (const data of [
    'null',
    'true',
    '[]',
    '{"spotVolume30d":123}',
    '{"spotVolume30d":true,"extra":1}',
    '{"spotVolume30d":false,"spotVolume30d":true}',
  ])
    await assert.rejects(examine({ ...a, data }), /disclosure/)
})
test('verified extension response shape passes full checks only with a valid SDK signature', async () => {
  const a = await rangeFields()
  const valid = { verifyAttestation: () => true }
  const accepted = await verifiedStatement(
    a,
    request,
    session,
    'binance',
    p,
    valid,
    session.created,
  )
  assert.equal(accepted.data, '{}')
  assert.equal(accepted.reponseResolve[0].parsePath, p.path)
  assert.equal(accepted.additionParams, a.additionParams)
  for (const patch of [
    { recipient: '0x' + '1'.repeat(40) },
    { request: { ...a.request, method: 'POST' } },
    { attConditions: JSON.stringify([{ op: '>=', field: p.path, value: '1', reveal_id: p.path }]) },
    {
      additionParams: JSON.stringify({ ...JSON.parse(a.additionParams), algorithmType: 'mpctls' }),
    },
    { timestamp: session.expires },
  ]) {
    await assert.rejects(
      verifiedStatement({ ...a, ...patch }, request, session, 'binance', p, valid, session.created),
      /match|Expired/,
    )
  }
  const rejected = { verifyAttestation: () => false }
  await assert.rejects(
    verifiedStatement(a, request, session, 'binance', p, rejected, session.created),
    /Invalid Primus signature/,
  )
})
test('standalone signature identifies the signed Binance predicate without claiming a matching ProofLink receipt', async () => {
  const a = await rangeFields(),
    sdk = { verifyAttestation: () => true }
  assert.equal(standaloneSignature(a, sdk), 'binance-condition')
  assert.equal(standaloneSignature({ ...a, data: '{"spotVolume30d":"1"}' }, sdk), 'signature')
  for (const proof of [
    { ...a, data: '{"spotVolume30d":1}' },
    {
      ...a,
      attConditions: JSON.stringify([{ op: '>', field: p.path, value: '-1', reveal_id: null }]),
    },
    { ...a, request: { ...a.request, method: 'POST' } },
    { ...a, recipient: '0x' + '1'.repeat(40) },
    {
      ...a,
      attConditions: JSON.stringify([{ op: '>=', field: p.path, value: '01', reveal_id: null }]),
    },
  ])
    assert.ok(['signature', 'undisclosed'].includes(standaloneSignature(proof, sdk)))
})
test('signed binary condition keeps the existing ProofLink challenge binding', async () => {
  const a = await rangeFields(),
    wrong = JSON.stringify({ ...JSON.parse(a.additionParams), prooflink: '0'.repeat(64) })
  await assert.rejects(examine({ ...a, additionParams: wrong }), /match/)
  await assert.rejects(
    examine({
      ...a,
      attConditions: JSON.stringify([{ op: '>=', field: p.path, value: '2', reveal_id: null }]),
    }),
    /match/,
  )
})

test('flat named comparison still requires exactly one explicit statement and a signature', async () => {
  const a = await fields()
  const flat = JSON.stringify(conditions(rule, p)[0])
  await assert.rejects(examine({ ...a, attConditions: flat }), /signature/)
  await assert.rejects(examine({ ...a, attConditions: flat, data: '{}' }), /No comparison/)
})
test('range metadata must identify the precise algorithm, digest, request and nonce', async () => {
  const a = await rangeFields(),
    meta = JSON.parse(a.additionParams)
  for (const raw of [
    JSON.stringify({ ...meta, extra: true }),
    JSON.stringify({ ...meta, algorithmType: 'mpctls' }),
    JSON.stringify({ ...meta, prooflink: '0'.repeat(64) }),
    a.additionParams.replace('{', '{"algorithmType":"proxytls",'),
    JSON.stringify({ prooflink: meta.prooflink }),
  ])
    await assert.rejects(examine({ ...a, additionParams: raw }), /match/)
  await assert.rejects(examine(a, { ...request, id: 'f'.repeat(40) }), /match/)
  await assert.rejects(
    inspect(a, request, { ...session, nonce: 'e'.repeat(40) }, rule.source, p, session.created),
    /match/,
  )
})
test('both response paths, operator, threshold, and null reveal id must agree', async () => {
  const a = await rangeFields(),
    [c] = JSON.parse(a.attConditions)
  for (const changes of [
    { op: '>=' },
    { field: p.field },
    { field: '$.other' },
    { value: '999' },
    { value: 1000 },
    { reveal_id: p.field },
    { reveal_id: undefined },
    { extra: true },
  ]) {
    await assert.rejects(
      examine({ ...a, attConditions: JSON.stringify([{ ...c, ...changes }]) }),
      /match/,
    )
  }
  for (const raw of [
    JSON.stringify([c, c]),
    JSON.stringify([[c]]),
    a.attConditions.replace('{', '{"op":">",'),
  ])
    await assert.rejects(examine({ ...a, attConditions: raw }), /match/)
  for (const changes of [{ keyName: 'other' }, { parseType: 'json' }, { parsePath: '$.other' }])
    await assert.rejects(
      examine({ ...a, reponseResolve: [{ ...a.reponseResolve[0], ...changes }] }),
      /match/,
    )
})
test('unnamed resolvers are scoped to the reviewed Binance extension response', async () => {
  const a = await rangeFields(),
    provider = catalog.bybit
  const r = { ...request, rules: [{ ...rule, source: 'bybit' }] }
  const x = {
    ...a,
    request: { ...a.request, url: provider.url },
    additionParams: JSON.stringify({
      algorithmType: 'proxytls',
      ...JSON.parse(await binding(r, session.nonce, 'bybit')),
    }),
    reponseResolve: [{ keyName: '', parseType: '', parsePath: provider.path }],
    attConditions: JSON.stringify([
      { op: rule.op, field: provider.path, value: String(rule.value), reveal_id: null },
    ]),
  }
  await assert.rejects(inspect(x, r, session, 'bybit', provider, session.created), /match/)
})
test('no outcome is shown before signature verification with the installed SDK', async () => {
  const a = await rangeFields()
  const sdk = new PrimusZKTLS()
  for (const data of ['{}', '{"spotVolume30d":true}', '{"spotVolume30d":false}'])
    await assert.rejects(
      verifiedStatement({ ...a, data }, request, session, 'binance', p, sdk, session.created),
      /Invalid Primus signature/,
    )
})
test('a receipt selected within a link must be for that exact request', async () => {
  const bundle = {
    request,
    session,
    proofs: [{ source: 'binance', proof: await rangeFields() }],
    time: session.created,
  }
  const sdk = new PrimusZKTLS()
  for (const change of [
    { id: 'f'.repeat(40) },
    { name: 'Other' },
    { created: request.created - 1 },
    { expires: request.expires + 1 },
    { rules: [{ ...rule, value: 1 }] },
  ])
    await assert.rejects(verifyReceipt(bundle, sdk, { ...request, ...change }), /open request/)
  await assert.rejects(verifyReceipt(bundle, sdk, { ...request, closed: true }), /signature/)
})
test('the SDK request builder rejects unexpected operators and unbound settings', async () => {
  const digest = await binding(request, session.nonce, 'binance')
  for (const op of ['NONE', 'REVEAL_STRING', 'SHA256', '<'])
    assert.throws(() => comparisonOptions({ ...rule, op }, p, digest))
  for (const bad of ['', '{}', JSON.stringify({ ...JSON.parse(digest), extra: true })])
    assert.throws(() => comparisonOptions(rule, p, bad))
  assert.throws(() => comparisonOptions(rule, catalog.bybit, digest))
})
