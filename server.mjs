import { catalog } from './app/catalog.js'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PrimusZKTLS } from '@primuslabs/zktls-js-sdk'
import {
  normalize,
  validateProvider,
  verifiedStatement,
  comparisonOptions,
  binding,
  recipient,
} from './app/rules.js'

const id = () => randomBytes(20).toString('hex')
const hash = (x) => createHash('sha256').update(x).digest('hex')
function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
export function policies(config) {
  if (
    !Array.isArray(config) ||
    config.some((k) => typeof k !== 'string') ||
    new Set(config).size !== config.length
  )
    throw Error('Use a list of reviewed sources.')
  return Object.fromEntries(config.map((key) => [key, validateProvider(key, catalog[key])]))
}
export async function makeServer({
  file = ':memory:',
  config = [],
  appId,
  secret,
  limit = 0,
  clock = Date.now,
} = {}) {
  const providers = policies(config)
  const enabled = Boolean(
    secret && appId && Object.keys(providers).length && Number.isSafeInteger(limit) && limit > 0,
  )
  const sdk = new PrimusZKTLS()
  if (enabled) await sdk.init(appId, secret, { env: 'production' })
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS links(id TEXT PRIMARY KEY, owner TEXT, spec TEXT, closed INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sessions(nonce TEXT PRIMARY KEY, link TEXT, owner TEXT, created INTEGER, expires INTEGER, receipt TEXT);
  CREATE TABLE IF NOT EXISTS issued(nonce TEXT, source TEXT, created INTEGER, PRIMARY KEY(nonce,source));
  CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, link TEXT, created INTEGER, data TEXT);`)
  const sql = (q) => db.prepare(q)
  const unpack = (row) => ({ ...JSON.parse(row.spec), closed: !!row.closed })
  function link(key, open = false) {
    const row = sql('SELECT * FROM links WHERE id=?').get(key)
    if (!row) fail(404, 'Request not found on this server.')
    const r = unpack(row)
    if (open && (r.closed || clock() >= r.expires)) fail(410, 'This request is closed or expired.')
    return r
  }
  function session(nonce, key, owner) {
    const s = sql('SELECT * FROM sessions WHERE nonce=? AND link=? AND owner=?').get(
      nonce,
      key,
      owner,
    )
    if (!s || s.expires <= clock() || s.receipt)
      fail(409, 'This session is invalid, expired or already used.')
    return s
  }
  const server = createServer(async (req, res) => {
    const host = req.headers.host
    const origin = 'http://' + host
    const json = (value) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; connect-src 'self' https://api.padolabs.org; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      if (!['127.0.0.1', 'localhost'].some((h) => host === h + ':' + server.address().port))
        fail(403, 'Local access only.')
      const url = req.url,
        post = req.method === 'POST'
      if (!post && req.method !== 'GET') fail(405, 'Unsupported method.')
      if (!url.startsWith('/api/')) {
        const name = url === '/' ? 'index.html' : url.slice(1)
        const type = {
          html: 'text/html',
          css: 'text/css',
          js: 'application/javascript',
          png: 'image/png',
          woff2: 'font/woff2',
          svg: 'image/svg+xml',
        }[name.split('.').at(-1)]
        const path = new URL('./dist/' + name, import.meta.url)
        if (
          post ||
          !type ||
          !/^[-a-zA-Z0-9]+\.(html|css|js|svg|png|woff2)$/.test(name) ||
          !existsSync(path)
        )
          fail(404, 'Not found.')
        res.setHeader('Content-Type', type)
        return res.end(readFileSync(path))
      }
      let cookie = req.headers.cookie?.match(/(?:^|; )plid=([0-9a-f]{40})(?:;|$)/)?.[1]
      if (!cookie) {
        cookie = id()
        res.setHeader(
          'Set-Cookie',
          'plid=' + cookie + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000',
        )
      }
      const owner = hash(cookie)
      let body = {}
      if (post) {
        if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
          fail(403, 'Use this workspace to send requests.')
        const chunks = []
        let n = 0
        for await (const chunk of req) {
          n += chunk.length
          if (n > 65536) fail(413, 'Submission too large.')
          chunks.push(chunk)
        }
        try {
          body = JSON.parse(Buffer.concat(chunks).toString())
        } catch {
          fail(400, 'Invalid JSON.')
        }
        if (!body || typeof body !== 'object') fail(400, 'Invalid request.')
      }
      if (url === '/api/config' && !post) {
        const issued = enabled
          ? sql('SELECT created FROM issued WHERE created>? ORDER BY created').all(clock() - 86400000)
          : []
        const now = clock()
        const recent = issued.filter((x) => x.created <= now)
        const used = recent.length
        return json({
          providers,
          appId: enabled ? appId : null,
          limit: enabled ? limit : 0,
          remaining: enabled ? Math.max(0, limit - used) : 0,
          consumed: enabled && used >= limit,
          nextAvailableAt: enabled && used >= limit ? recent[0]?.created + 86400000 : null,
        })
      }
      if (url === '/api/links') {
        if (!post)
          return json(
            sql('SELECT * FROM links WHERE owner=? ORDER BY rowid DESC')
              .all(owner)
              .map((row) => ({
                ...unpack(row),
                responses: sql(
                  'SELECT id,created FROM receipts WHERE link=? ORDER BY created DESC',
                ).all(row.id),
              })),
          )
        let spec
        try {
          spec = normalize(body)
        } catch {
          fail(400, 'Check the title, expiry and conditions.')
        }
        const r = { id: id(), created: clock(), ...spec }
        r.expires = r.created + r.days * 86400000
        sql('INSERT INTO links(id,owner,spec) VALUES(?,?,?)').run(r.id, owner, JSON.stringify(r))
        return json(r)
      }
      const match = url.match(
        /^\/api\/(link|receipt)\/([a-f0-9]{40})(?:\/(close|session|sign|submit))?$/,
      )
      if (!match) fail(404, 'No such link.')
      const [, kind, key, action] = match
      if (kind === 'receipt') {
        if (action || post) fail(405, 'Read only.')
        const row = sql('SELECT * FROM receipts WHERE id=?').get(key)
        if (!row) fail(404, 'Receipt not found.')
        return json({ request: link(row.link), ...JSON.parse(row.data), time: row.created })
      }
      if (!post && !action) return json(link(key))
      if (!post || !action) fail(405, 'Unsupported request.')
      if (action === 'close') {
        if (!sql('UPDATE links SET closed=1 WHERE id=? AND owner=?').run(key, owner).changes)
          fail(403, 'Only the creator can close this request.')
        return json({ closed: true })
      }
      const r = link(key, true)
      if (!enabled || r.rules.some((x) => !providers[x.source]))
        fail(503, 'Issuance unavailable. The host must configure all approved templates.')
      if (action === 'session') {
        const created = clock()
        const s = { nonce: id(), created, expires: Math.min(r.expires, created + 300000) }
        sql('INSERT INTO sessions(nonce,link,owner,created,expires) VALUES(?,?,?,?,?)').run(
          s.nonce,
          key,
          owner,
          s.created,
          s.expires,
        )
        return json(s)
      }
      const s = session(body.nonce, key, owner)
      if (action === 'sign') {
        const rule = r.rules.find((x) => x.source === body.source)
        if (!rule) fail(400, 'Unknown source.')
        const p = providers[rule.source]
        const additionParams = await binding(r, s.nonce, rule.source)
        session(s.nonce, key, owner)
        link(key, true)
        const now = clock()
        const used = sql('SELECT COUNT(*) n FROM issued WHERE created>? AND created<=?').get(
          now - 86400000,
          now,
        ).n
        const issuedForSession = sql('SELECT COUNT(*) n FROM issued WHERE nonce=?').get(s.nonce).n
        if (limit - used < r.required - issuedForSession)
          fail(429, 'The daily allowance cannot complete this request.')
        if (used >= limit)
          fail(429, 'This workspace has reached its daily signing limit.')
        if (
          !sql('INSERT OR IGNORE INTO issued VALUES(?,?,?)').run(s.nonce, rule.source, now)
            .changes
        )
          fail(409, 'Already requested in this session.')
        const params = sdk.generateRequestParams(
          p.template,
          recipient,
          comparisonOptions(rule, p, additionParams),
        )
        return json({ signed: await sdk.sign(params.toJsonString()) })
      }
      const items = body.proofs
      if (
        !Array.isArray(items) ||
        items.length !== r.required ||
        new Set(items.map((x) => x?.source)).size !== r.required
      )
        fail(400, 'Supply exactly the required number of distinct proofs.')
      const submittedAt = clock()
      const proofs = []
      for (const { source, proof } of items) {
        if (!r.rules.some((x) => x.source === source)) fail(400, 'Unexpected source.')
        if (!sql('SELECT 1 FROM issued WHERE nonce=? AND source=?').get(s.nonce, source))
          fail(400, 'No challenge issued.')
        let safe
        try {
          safe = await verifiedStatement(proof, r, s, source, providers[source], sdk, submittedAt)
        } catch {
          fail(422, 'The signed comparison could not be confirmed.')
        }
        proofs.push({ source, proof: safe })
      }
      const rid = id()
      const data = JSON.stringify({
        session: { nonce: s.nonce, created: s.created, expires: s.expires },
        proofs,
      })
      db.exec('BEGIN IMMEDIATE')
      try {
        session(body.nonce, key, owner)
        link(key, true)
        sql('UPDATE sessions SET receipt=? WHERE nonce=?').run(rid, s.nonce)
        sql('INSERT INTO receipts VALUES(?,?,?,?)').run(rid, key, submittedAt, data)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      return json({ id: rid })
    } catch (e) {
      res.statusCode = e.status || 400
      json({
        error: e.status ? e.message : 'Unable to validate this request. No result was accepted.',
      })
    }
  })
  server.on('close', () => db.close())
  return server
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  mkdirSync('.local', { recursive: true })
  const config = existsSync('.local/templates.json')
    ? JSON.parse(readFileSync('.local/templates.json', 'utf8'))
    : []
  const server = await makeServer({
    file: '.local/links.sqlite',
    config,
    appId: process.env.PROOFLINK_APP_ID,
    secret: process.env.PROOFLINK_APP_SECRET,
    limit: Number(process.env.PROOFLINK_MAX_SIGNS),
  })
  server.listen(Number(process.env.PORT || 4217), '127.0.0.1', () =>
    console.log('ProofLink • http://127.0.0.1:' + server.address().port),
  )
}
