import { catalog } from './catalog.js'
export const sources = {
  binance: ['Binance', 'binance.com'],
  okx: ['OKX', 'okx.com'],
  bybit: ['Bybit', 'bybit.com'],
  bitget: ['Bitget', 'bitget.com'],
}
export const windows = { 1: '24 hours', 3: '3 days', 7: '7 days', 14: '14 days', 30: '30 days' }
export function check(ok, message = 'Proof does not match this request.') {
  if (!ok) throw new Error(message)
}
export function normalize(input) {
  const { name, days, rules, required } = input
  check(
    typeof name === 'string' && name.trim() && name.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(name),
    'Enter a title of 1–60 characters.',
  )
  check(Number.isInteger(days) && Object.hasOwn(windows, days), 'Choose an expiry.')
  check(
    Array.isArray(rules) &&
      rules.length >= 1 &&
      rules.length <= 4 &&
      Number.isInteger(required) &&
      required > 0 &&
      required <= rules.length,
    'Choose how many sources must pass.',
  )
  const used = new Set()
  return {
    name: name.trim(),
    days,
    required,
    rules: rules.map(({ source, op, value }) => {
      check(
        typeof source === 'string' && Object.hasOwn(sources, source) && !used.has(source),
        'Choose a different exchange for each condition.',
      )
      used.add(source)
      check(
        ['>', '>='].includes(op) && Number.isSafeInteger(value) && value >= 1 && value <= 999999999,
        'Use a whole USD amount between 1 and 999,999,999.',
      )
      return { source, op, value }
    }),
  }
}
export function validateProvider(source, p) {
  check(Object.hasOwn(sources, source))
  const official = catalog[source]
  check(
    official && p && Object.keys(official).every((k) => official[k] === p[k]),
    'Unknown marketplace configuration.',
  )
  // Dev Hub publishes a query pattern for OKX. Never treat a catalog pattern as a signed URL.
  const url = new URL(source === 'okx' ? p.url.slice(0, -3) : p.url),
    domain = sources[source][1]
  check(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      (url.hostname === domain || url.hostname.endsWith('.' + domain)),
  )
  check(
    /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/.test(p.field) &&
      typeof p.path === 'string' &&
      p.path.startsWith('$.'),
  )
  check(
    typeof p.template === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.template),
  )
  return { url: p.url, template: p.template, field: p.field, path: p.path }
}
export function matchesRequestURL(source, url) {
  const expected = catalog[source]?.url
  if (!expected || typeof url !== 'string') return false
  if (source !== 'okx') return url === expected
  const base = expected.slice(0, -3)
  // Accept only the precise path and an optional numeric timestamp. Reject all other query data.
  return url.startsWith(base) && /^(?:\?(?:t=)?[0-9]{13})?$/.test(url.slice(base.length))
}
export const conditions = (rule, p) => [
  [{ field: p.field, op: rule.op, value: String(rule.value) }],
]
// Generate only comparison requests. The extension maps this template key to
// the full response path when constructing a FIELD_RANGE operation.
export function comparisonOptions(rule, p, additionParams) {
  validateProvider(rule.source, p)
  check(
    ['>', '>='].includes(rule.op) &&
      Number.isSafeInteger(rule.value) &&
      rule.value > 0 &&
      rule.value <= 999999999,
  )
  check(/^\{"prooflink":"[a-f0-9]{64}"\}$/.test(additionParams))
  return {
    additionParams,
    attConditions: conditions(rule, p),
    timeout: 120000,
    attMode: { algorithmType: 'proxytls', resultType: 'plain' },
    computeMode: 'normal',
    allJsonResponseFlag: 'false',
  }
}
export const recipient = '0x0000000000000000000000000000000000000000'
export const signer = '0x5ed3176045f68617b0958a61ac1868875c98c14d'
export async function binding(request, nonce, source) {
  const payload = JSON.stringify([
    'prooflink-v1',
    request.id,
    request.created,
    request.expires,
    normalize(request),
    nonce,
    source,
  ])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  return JSON.stringify({
    prooflink: Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''),
  })
}
function signerMetadata(a) {
  return (
    Array.isArray(a.attestors) &&
    a.attestors.length === 1 &&
    typeof a.attestors[0]?.attestorAddr === 'string' &&
    a.attestors[0].attestorAddr.toLowerCase() === signer &&
    Array.isArray(a.signatures) &&
    a.signatures.length === 1 &&
    typeof a.signatures[0] === 'string' &&
    /^0x[\da-f]{130}$/i.test(a.signatures[0])
  )
}
export function signature(a, sdk) {
  try {
    return (
      !!a &&
      typeof a.data === 'string' &&
      typeof a.attConditions === 'string' &&
      typeof a.additionParams === 'string' &&
      typeof a.recipient === 'string' &&
      Array.isArray(a.reponseResolve) &&
      a.reponseResolve.length > 0 &&
      Number.isSafeInteger(a.timestamp) &&
      signerMetadata(a) &&
      sdk.verifyAttestation(a) === true
    )
  } catch {
    return false
  }
}
// These messages are application constants. Never display arbitrary SDK errors or private data.
export class ProofError extends Error {}
function requireProof(ok, message = 'The proof does not match this request.') {
  if (!ok) throw new ProofError(message)
}
function hasFields(obj, keys) {
  return (
    !!obj &&
    !Array.isArray(obj) &&
    typeof obj === 'object' &&
    Object.keys(obj).length === keys.length &&
    keys.every((k) => Object.hasOwn(obj, k))
  )
}
// Read the signed wire strings without rewriting them. Reject duplicate attributes,
// whitespace variations and extra fields in compact SDK objects.
function compactJSON(str) {
  requireProof(typeof str === 'string' && str.length <= 2048)
  let parsed
  try {
    parsed = JSON.parse(str)
  } catch {
    throw new ProofError('Malformed proof metadata.')
  }
  requireProof(JSON.stringify(parsed) === str)
  return parsed
}
export function proxyMetadata(raw) {
  requireProof(typeof raw === 'string' && raw.length > 0)
  const meta = compactJSON(raw)
  requireProof(
    hasFields(meta, ['algorithmType', 'prooflink']) &&
      meta.algorithmType === 'proxytls' &&
      typeof meta.prooflink === 'string' &&
      /^[0-9a-f]{64}$/.test(meta.prooflink),
  )
  return meta
}
function boundMode(raw, expected, source) {
  if (raw === expected) return 'original'
  requireProof(
    source === 'binance' && proxyMetadata(raw).prooflink === JSON.parse(expected).prooflink,
    'The proof does not match this request or session.',
  )
  return 'proxytls'
}
function checkMapping(a, rule, p, mode) {
  requireProof(Array.isArray(a.reponseResolve) && a.reponseResolve.length === 1)
  const [item] = a.reponseResolve
  requireProof(item?.parsePath === p.path)
  const outer = compactJSON(a.attConditions)
  requireProof(Array.isArray(outer) && outer.length === 1)
  const nested = Array.isArray(outer[0])
  if (nested) requireProof(outer[0].length === 1)
  const match = nested ? outer[0][0] : outer[0]
  requireProof(match?.op === rule.op && match?.value === String(rule.value))
  if (item.keyName === p.field && item.parseType === 'json') {
    // Original request echo and the flat, named SDK response.
    requireProof(hasFields(match, ['field', 'op', 'value']) && match.field === p.field)
  } else {
    // Only the reviewed Binance comparison may use the empty resolver labels.
    // The pinned JSON path must occur in both the mapping and signed condition.
    requireProof(
      rule.source === 'binance' &&
        mode === 'proxytls' &&
        !nested &&
        item.keyName === '' &&
        item.parseType === '' &&
        hasFields(match, ['field', 'op', 'value', 'reveal_id']) &&
        match.field === p.path &&
        match.reveal_id === null,
    )
  }
  return { keyName: item.keyName, parsePath: item.parsePath, parseType: item.parseType }
}
// Primus' CEX registry reads the signed predicate from attConditions. The
// extension's FIELD_RANGE branch has no reveal id. See docs/integration.md.
// This function classifies disclosure only, after checkMapping and boundMode.
// It grants no authority to share anything; verifiedStatement checks the SDK.
function checkDisclosure(a, rule, p, resolver, mode) {
  if (a.data === '{}') {
    requireProof(
      rule.source === 'binance' &&
        mode === 'proxytls' &&
        resolver.keyName === '' &&
        resolver.parseType === '' &&
        resolver.parsePath === catalog.binance.path &&
        ['>', '>='].includes(rule.op) &&
        Number.isSafeInteger(rule.value) &&
        rule.value >= 1 &&
        rule.value <= 999999999,
      'No comparison result was returned. The threshold is unconfirmed.',
    )
    return
  }
  const allowed = [true, false, 'true', 'false'].find(
    (v) => a.data === JSON.stringify({ [p.field]: v }),
  )
  requireProof(allowed !== undefined, 'Unexpected disclosure. Nothing was submitted.')
  requireProof(allowed === true || allowed === 'true', 'The condition was not met.')
}

// Check the shape and binding independently. Never return a proof from this helper.
export async function inspect(a, r, s, source, p, now = Date.now()) {
  requireProof(
    typeof r.id === 'string' &&
      /^[a-f0-9]{40}$/.test(r.id) &&
      typeof s.nonce === 'string' &&
      /^[a-f0-9]{40}$/.test(s.nonce),
  )
  const rule = r.rules.find((x) => x.source === source)
  validateProvider(source, p)
  check(
    rule &&
      p &&
      a &&
      a.recipient === recipient &&
      matchesRequestURL(source, a.request?.url) &&
      a.request.method === 'GET' &&
      a.request.header === '' &&
      a.request.body === '',
  )
  requireProof(
    Number.isSafeInteger(a.timestamp) &&
      [s.created, s.expires, r.created, r.expires, now].every(Number.isSafeInteger) &&
      s.created >= r.created &&
      s.created <= now &&
      s.expires <= Math.min(s.created + 300000, r.expires) &&
      a.timestamp >= Math.max(s.created - 15000, now - 300000) &&
      a.timestamp <= now + 15000 &&
      a.timestamp < s.expires &&
      a.timestamp < r.expires &&
      now < r.expires &&
      now < s.expires &&
      !r.closed,
    'Expired or closed request.',
  )
  const mode = boundMode(a.additionParams, await binding(r, s.nonce, source), source)
  const resolver = checkMapping(a, rule, p, mode)
  checkDisclosure(a, rule, p, resolver, mode)
  check(signerMetadata(a), 'Missing or unexpected Primus signature.')
  return resolver
}

// This is the sole acceptance path for the browser, both servers and receipt imports.
export async function verifiedStatement(a, r, s, source, p, sdk, now = Date.now()) {
  requireProof(signature(a, sdk), 'Invalid Primus signature.')
  const resolver = await inspect(a, r, s, source, p, now)
  // Only forward signed fields and the pinned signer. Drop SDK auxiliary data.
  return {
    recipient,
    request: { url: a.request.url, method: 'GET', header: '', body: '' },
    reponseResolve: [resolver],
    data: a.data,
    attConditions: a.attConditions,
    timestamp: a.timestamp,
    additionParams: a.additionParams,
    attestors: [{ attestorAddr: a.attestors[0].attestorAddr }],
    signatures: a.signatures,
  }
}

// A standalone file has no trusted link or session. Report only the type of
// signed statement. Never infer a matching request or issue a receipt here.
export function standaloneSignature(a, sdk) {
  requireProof(signature(a, sdk), 'Invalid Primus signature.')
  if (a.data !== '{}') return 'signature'
  try {
    const p = catalog.binance,
      meta = proxyMetadata(a.additionParams)
    const [condition] = compactJSON(a.attConditions)
    requireProof(
      ['>', '>='].includes(condition.op) &&
        typeof condition.value === 'string' &&
        /^(?:[1-9][0-9]{0,8})$/.test(condition.value),
    )
    const value = Number(condition.value)
    const rule = { source: 'binance', op: condition.op, value }
    requireProof(
      a.recipient === recipient &&
        a.request?.url === p.url &&
        a.request.method === 'GET' &&
        a.request.header === '' &&
        a.request.body === '' &&
        Number.isSafeInteger(a.timestamp),
    )
    const mode = 'proxytls'
    const resolver = checkMapping(a, rule, p, mode)
    checkDisclosure(a, rule, p, resolver, mode)
    return 'binance-condition'
  } catch {
    return 'undisclosed'
  }
}

// Recheck receipts without trusting a status label or an issuer's current settings.
// The envelope's time is a reference point, not independently signed proof of submission.
export async function verifyReceipt(bundle, sdk, expectedRequest) {
  const { request: r, session: s, proofs, time } = bundle
  const normalized = normalize(r)
  if (expectedRequest) {
    requireProof(
      expectedRequest.id === r.id &&
        expectedRequest.created === r.created &&
        expectedRequest.expires === r.expires &&
        JSON.stringify(normalize(expectedRequest)) === JSON.stringify(normalized),
      'This file does not match the open request.',
    )
  }
  check(
    typeof r.id === 'string' &&
      typeof s.nonce === 'string' &&
      /^[a-f0-9]{40}$/.test(r.id) &&
      /^[a-f0-9]{40}$/.test(s.nonce),
  )
  check([time, r.created, r.expires, s.created, s.expires].every(Number.isSafeInteger))
  check(r.expires === r.created + r.days * 86400000 && r.created <= s.created && s.created <= time)
  check(s.expires === Math.min(r.expires, s.created + 300000) && time < s.expires)
  check(
    Array.isArray(proofs) &&
      proofs.length === r.required &&
      new Set(proofs.map((x) => x.source)).size === r.required,
  )
  for (const { source, proof } of proofs) {
    await verifiedStatement(proof, { ...r, closed: false }, s, source, catalog[source], sdk, time)
  }
}
