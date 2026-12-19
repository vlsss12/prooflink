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
// Reject plaintext or unexpected fields before any attestation leaves the browser.
export async function inspect(a, r, s, source, p, now = Date.now()) {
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
  check(
    Number.isSafeInteger(a.timestamp) &&
      a.timestamp >= Math.max(s.created - 15000, now - 300000) &&
      a.timestamp <= now + 15000 &&
      a.timestamp < r.expires &&
      now < r.expires &&
      now < s.expires &&
      !r.closed,
    'Expired or closed request.',
  )
  check(a.additionParams === (await binding(r, s.nonce, source)))
  check(
    Array.isArray(a.reponseResolve) &&
      typeof a.attConditions === 'string' &&
      typeof a.data === 'string',
  )
  const [item] = a.reponseResolve
  check(
    a.reponseResolve.length === 1 &&
      item.keyName === p.field &&
      item.parsePath === p.path &&
      item.parseType === 'json',
  )
  const c = JSON.parse(a.attConditions)
  check(Array.isArray(c) && c.length === 1 && Array.isArray(c[0]) && c[0].length === 1)
  const condition = c[0][0]
  check(
    Object.keys(condition).length === 3 &&
      condition.field === p.field &&
      condition.op === rule.op &&
      condition.value === String(rule.value),
  )
  const allowed = [true, false, 'true', 'false'].find(
    (v) => a.data === JSON.stringify({ [p.field]: v }),
  )
  check(allowed !== undefined, 'Unexpected disclosure. Nothing was submitted.')
  check(allowed === true || allowed === 'true', 'The condition was not met.')
  check(signerMetadata(a), 'Missing or unexpected Primus signature.')
  // Only forward signed fields and the pinned signer. Drop SDK auxiliary data.
  return {
    recipient,
    request: { url: a.request.url, method: 'GET', header: '', body: '' },
    reponseResolve: [{ keyName: p.field, parsePath: p.path, parseType: 'json' }],
    data: a.data,
    attConditions: a.attConditions,
    timestamp: a.timestamp,
    additionParams: a.additionParams,
    attestors: [{ attestorAddr: a.attestors[0].attestorAddr }],
    signatures: a.signatures,
  }
}

// Recheck receipts without trusting a status label or an issuer's current settings.
// The envelope's time is a reference point, not independently signed proof of submission.
export async function verifyReceipt(bundle, sdk) {
  const { request: r, session: s, proofs, time } = bundle
  normalize(r)
  check(/^[a-f0-9]{40}$/.test(r.id) && /^[a-f0-9]{40}$/.test(s.nonce))
  check([time, r.created, r.expires, s.created, s.expires].every(Number.isSafeInteger))
  check(r.expires === r.created + r.days * 86400000 && r.created <= s.created && s.created <= time)
  check(s.expires === Math.min(r.expires, s.created + 300000) && time < s.expires)
  check(
    Array.isArray(proofs) &&
      proofs.length === r.required &&
      new Set(proofs.map((x) => x.source)).size === r.required,
  )
  for (const { source, proof } of proofs) {
    const clean = await inspect(proof, { ...r, closed: false }, s, source, catalog[source], time)
    check(signature(clean, sdk), 'Invalid Primus signature.')
  }
}
