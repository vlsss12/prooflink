import { randomBytes } from 'node:crypto'
import { dispatch, WorkspaceError, ownerKey } from '../lib/workspace.js'
import { privateStore } from '../lib/storage.js'
import { catalog } from '../app/catalog.js'
import { validateProvider } from '../app/rules.js'

async function getIssuer(env) {
  // Keep all previews non-signing. Production signing is enabled only when its
  // dedicated credentials, reviewed catalog and explicit daily budget validate.
  if (env.VERCEL_ENV !== 'production' || !env.PROOFLINK_APP_ID || !env.PROOFLINK_APP_SECRET)
    return null
  let selected
  try {
    selected = JSON.parse(env.PROOFLINK_TEMPLATES || '[]')
  } catch {
    return null
  }
  if (
    !Array.isArray(selected) ||
    !selected.length ||
    selected.length > 4 ||
    selected.some((s) => typeof s !== 'string') ||
    new Set(selected).size !== selected.length
  )
    return null
  const limit = Number(env.PROOFLINK_MAX_SIGNS)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return null
  let providers
  try {
    providers = Object.fromEntries(selected.map((source) => [source, validateProvider(source, catalog[source])]))
  } catch {
    return null
  }
  const { PrimusZKTLS } = await import('@primuslabs/zktls-js-sdk')
  const { Wallet } = await import('ethers')
  const appId = env.PROOFLINK_APP_ID.trim()
  const secret = env.PROOFLINK_APP_SECRET.trim()
  if (!/^0x[\da-f]{40}$/i.test(appId) || !/^(0x)?[\da-f]{64}$/i.test(secret)) return null
  if (new Wallet(secret).address.toLowerCase() !== appId.toLowerCase()) return null
  const sdk = new PrimusZKTLS()
  await sdk.init(appId, secret, { env: 'production' })
  return {
    appId,
    providers,
    limit,
    sdk,
    sign: (...args) => sdk.sign(sdk.generateRequestParams(...args).toJsonString()),
  }
}

export default async function handler(req, res) {
  const respond = (status, payload) => {
    res.statusCode = status
    res.end(JSON.stringify(payload))
  }
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  try {
    if (
      req.method !== 'POST' ||
      req.headers.origin !== 'https://' + req.headers.host ||
      req.headers['content-type']?.split(';')[0] !== 'application/json'
    )
      return respond(403, { error: 'Use this workspace to make requests.' })
    if (Number(req.headers['content-length']) > 65536)
      return respond(413, { error: 'Submission too large.' })
    const { path, body } = req.body || {}
    if (
      typeof path !== 'string' ||
      path.length > 90 ||
      (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)))
    )
      return respond(400, { error: 'Invalid request.' })
    let session = req.headers.cookie?.match(/(?:^|; *)__Host-plid=([0-9a-f]{40})(?:;|$)/)?.[1]
    if (!session) {
      session = randomBytes(20).toString('hex')
      res.setHeader(
        'Set-Cookie',
        '__Host-plid=' + session + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000',
      )
    }
    const store = privateStore(process.env)
    const issuer =
      path === 'config' || /\/(session|sign|submit)$/.test(path)
        ? await getIssuer(process.env)
        : null
    const result = await dispatch({ store, owner: ownerKey(session), path, body, issuer })
    return respond(200, result)
  } catch (e) {
    if (e instanceof WorkspaceError) return respond(e.status, { error: e.message })
    return respond(503, { error: 'The workspace is temporarily unavailable.' })
  }
}
