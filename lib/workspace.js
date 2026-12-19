import { randomBytes, createHash } from 'node:crypto'
import { catalog } from '../app/catalog.js'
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
// These create-only keys are fixed across all deployments, users and links.
// The original pilot remains spent. A follow-up is never selected from client input.
const firstSlot = 'pilot/single-binance'
const secondSlot = 'pilot/binance-second'
async function available(store, slot) {
  if (slot === secondSlot) {
    const first = (await store.read(firstSlot))?.value
    if (first?.source !== 'binance' || !Number.isSafeInteger(first.created)) return false
  }
  return !(await store.read(slot))
}
// Private, environment-scoped owner documents keep closure and receipt acceptance atomic.
// Random link and receipt pointers never contain the creator cookie.
export async function dispatch({ store, owner, path, body, issuer, clock = Date.now }) {
  const post = body !== undefined
  const now = clock()
  const pilot = Boolean(issuer)
  const slot = issuer?.followUp === true ? secondSlot : firstSlot
  if (path === 'config' && !post) {
    const consumed = pilot && !(await available(store, slot))
    return {
      hosted: true,
      appId: pilot ? issuer.appId : null,
      providers: pilot ? { binance: catalog.binance } : {},
      consumed,
      ...(slot === secondSlot ? { followUp: true } : {}),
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
    pilot && r.rules.length === 1 && r.rules[0].source === 'binance' && r.required === 1,
    503,
    'Live issuance is unavailable for these requirements.',
  )
  const rule = r.rules[0]
  const p = catalog.binance
  if (slot === secondSlot)
    requireState(
      r.days === 14 && rule.op === '>=' && rule.value === 1,
      503,
      'Only the original Binance check is available.',
    )
  if (action === 'session') {
    requireState(await available(store, slot), 429, 'The single test has already been reserved.')
    const s = { nonce: newId(), created: now, expires: Math.min(now + 300000, r.expires) }
    row.session = { ...s, owner, slot }
    await commit()
    return s
  }
  const s = row.session
  requireState(
    s && s.slot === slot && s.owner === owner && s.nonce === body.nonce && s.expires > now,
    409,
    'Session expired or already used.',
  )
  if (action === 'sign') {
    requireState(
      !s.issued && body.source === rule.source,
      409,
      'This source cannot be requested again.',
    )
    const additionParams = await binding(r, s.nonce, rule.source)
    const params = comparisonOptions(rule, p, additionParams)
    // A create-only reservation survives new tabs, deployments, cold starts and errors.
    // Nothing is signed until the record and its session have both been persisted.
    requireState(await available(store, slot), 429, 'No further attempts are available.')
    await store.write(slot, { created: now, source: rule.source })
    s.issued = true
    await commit()
    stillOpen(r, clock())
    requireState(s.expires > clock(), 409, 'Session expired.')
    return { signed: await issuer.sign(p.template, recipient, params) }
  }
  requireState(
    s.issued &&
      Array.isArray(body.proofs) &&
      body.proofs.length === 1 &&
      body.proofs[0]?.source === rule.source,
    400,
    'One matching challenge is required.',
  )
  const item = body.proofs[0]
  let safe
  try {
    safe = await verifiedStatement(item.proof, r, s, rule.source, p, issuer.sdk, now)
  } catch {
    throw new WorkspaceError(422, 'The statement does not match this request.')
  }
  const id = newId()
  await store.write('receipt/' + id, { owner: pointer.owner, link: key })
  stillOpen(r, clock())
  requireState(s.expires > clock(), 409, 'Session expired.')
  row.receipts.push({
    id,
    time: now,
    session: { nonce: s.nonce, created: s.created, expires: s.expires },
    proofs: [{ source: rule.source, proof: safe }],
  })
  delete row.session
  await commit()
  return { id }
}
