import { randomBytes, createHash } from 'node:crypto'
import {
  binding,
  comparisonOptions,
  normalize,
  recipient,
  verifiedStatement,
} from '../app/rules.js'

const newId = () => randomBytes(20).toString('hex')
export const ownerKey = (value) => createHash('sha256').update(value).digest('hex')
const day = 86400000
const quotaKey = 'budget/signing'
export class WorkspaceError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function requireState(value, status, message) {
  if (!value) throw new WorkspaceError(status, message)
}
const publicLink = ({ spec, closed }) => ({ ...spec, closed })
function stillOpen(r, time) {
  requireState(!r.closed && time < r.expires, 410, 'This request is closed or expired.')
}
async function readQuota(store, limit, now) {
  const state = await store.read(quotaKey)
  const history = state ? state.value?.timestamps : []
  requireState(Array.isArray(history) && history.every(Number.isSafeInteger), 503, 'Signing history unavailable.')
  const timestamps = history.filter(t => t > now - day).sort((a,b) => a-b)
  const nextAvailableAt = timestamps.length >= limit ? timestamps[timestamps.length-limit] + day : null
  return { state, timestamps, remaining: Math.max(0, limit - timestamps.length), nextAvailableAt }
}
export async function reserveSigningSlot(store, limit, now, needed = 1) {
  requireState(Number.isSafeInteger(limit) && limit > 0 && limit <= 1000, 503, 'Signing budget unavailable.')
  const quota = await readQuota(store, limit, now)
  requireState(quota.remaining >= Math.max(1, needed), 429, 'The workspace daily signing budget is exhausted.')
  await store.write(quotaKey, { timestamps: [...quota.timestamps, now] }, quota.state?.etag)
  return { remaining: quota.remaining - 1 }
}
// Private, environment-scoped owner documents keep closure and receipt acceptance atomic.
// Random link and receipt pointers never contain the creator cookie.
export async function dispatch({ store, owner, path, body, issuer, clock = Date.now }) {
  const post = body !== undefined
  const now = clock()
  const live = Boolean(issuer)
  const providers = live && issuer.providers && typeof issuer.providers === 'object' ? issuer.providers : {}
  if (path === 'config' && !post) {
    const budget = live ? await readQuota(store, issuer.limit, now) : { remaining: 0, nextAvailableAt: null }
    return {
      hosted: true,
      appId: live ? issuer.appId : null,
      providers: live ? providers : {},
      consumed: live && budget.remaining === 0,
      remaining: budget.remaining,
      limit: live ? issuer.limit : 0,
      nextAvailableAt: budget.nextAvailableAt,
    }
  }
  const bucket = 'owner/' + owner
  if (path === 'links') {
    const state = await store.read(bucket)
    const rows = state?.value || []
    if (!post)
      return rows.map((row) => ({
        ...publicLink(row),
        responses: row.receipts.map(({ id, time }) => ({ id, created: time })),
      }))
    let spec
    try {
      spec = normalize(body)
    } catch {
      throw new WorkspaceError(400, 'Invalid request settings.')
    }
    const kept = rows.filter((row) => row.spec.expires + 30 * day > now || row.receipts.length)
    requireState(
      kept.length < 100 && kept.filter((row) => row.spec.created > now - day).length < 20,
      429,
      'Request limit reached for this browser.',
    )
    const id = newId()
    const link = { ...spec, id, created: now, expires: now + spec.days * day }
    await store.write('link/' + id, { owner })
    await store.write(bucket, [{ spec: link, closed: false, receipts: [] }, ...kept], state?.etag)
    return link
  }
  const match = /^(link|receipt)\/([a-f0-9]{40})(?:\/(close|session|sign|submit))?$/.exec(path)
  requireState(match, 404, 'Unknown request.')
  const [, kind, key, action] = match
  requireState(post === !!action && !(action && kind === 'receipt'), 405, 'Unsupported operation.')
  const pointer = (await store.read(kind + '/' + key))?.value
  requireState(pointer, 404, 'Link unavailable.')
  const target = 'owner/' + pointer.owner
  const state = await store.read(target)
  const row = state?.value?.find((e) => e.spec.id === (kind === 'link' ? key : pointer.link))
  requireState(row, 404, 'Request unavailable.')
  const r = publicLink(row)
  if (kind === 'receipt') {
    const record = row.receipts.find((e) => e.id === key)
    requireState(record, 404, 'Receipt unavailable.')
    return { request: r, session: record.session, proofs: record.proofs, time: record.time }
  }
  if (!post) return r
  const commit = () => store.write(target, state.value, state.etag)
  if (action === 'close') {
    requireState(owner === pointer.owner, 403, 'Only the creator can close this request.')
    row.closed = true
    await commit()
    return { closed: true }
  }
  stillOpen(r, now)
  requireState(
    live && r.rules.every((x) => providers[x.source]),
    503,
    'Live issuance is unavailable for these requirements.',
  )
  if (action === 'session') {
    const s = { nonce: newId(), created: now, expires: Math.min(now + 300000, r.expires) }
    row.sessions = (row.sessions || []).filter(entry => entry.expires > now)
    requireState(row.sessions.length < 100, 429, 'Too many active sessions. Try again in five minutes.')
    row.sessions.push({ ...s, owner, issued: [] })
    await commit()
    return s
  }
  const s = row.sessions?.find(entry => entry.nonce === body.nonce)
  requireState(
    s && s.owner === owner && s.nonce === body.nonce && s.expires > now,
    409,
    'Session expired or already used.',
  )
  if (action === 'sign') {
    const rule = r.rules.find((x) => x.source === body.source)
    requireState(rule, 400, 'This source is not part of the request.')
    requireState(
      Array.isArray(s.issued) && !s.issued.includes(rule.source),
      409,
      'This source cannot be requested again.',
    )
    const p = providers[rule.source]
    const additionParams = await binding(r, s.nonce, rule.source)
    const params = comparisonOptions(rule, p, additionParams)
    await reserveSigningSlot(store, issuer.limit, clock(), r.required - s.issued.length)
    s.issued.push(rule.source)
    await commit()
    stillOpen(r, clock())
    requireState(s.expires > clock(), 409, 'Session expired.')
    return { signed: await issuer.sign(p.template, recipient, params) }
  }
  const items = body.proofs
  requireState(
    Array.isArray(items) &&
      items.length === r.required &&
      new Set(items.map((x) => x?.source)).size === r.required &&
      items.every((x) => s.issued.includes(x?.source) && r.rules.some((rule) => rule.source === x.source)),
    400,
    'Supply the required distinct signed challenges.',
  )
  const proofs = []
  for (const item of items) {
    const provider = providers[item.source]
    try {
      const proof = await verifiedStatement(item.proof, r, s, item.source, provider, issuer.sdk, now)
      proofs.push({ source: item.source, proof })
    } catch {
      throw new WorkspaceError(422, 'The statement does not match this request.')
    }
  }
  const id = newId()
  await store.write('receipt/' + id, { owner: pointer.owner, link: key })
  stillOpen(r, clock())
  requireState(s.expires > clock(), 409, 'Session expired.')
  row.receipts.push({
    id,
    time: now,
    session: { nonce: s.nonce, created: s.created, expires: s.expires },
    proofs,
  })
  row.sessions = row.sessions.filter(entry => entry !== s)
  await commit()
  return { id }
}
