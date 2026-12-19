import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeServer } from '../server.mjs'

const spec = {
  name: 'Club',
  days: 1,
  required: 1,
  rules: [{ source: 'binance', op: '>', value: 500 }],
}

async function workspace(t) {
  let time = 1_800_000_000_000
  const host = await makeServer({ config: ['binance'], clock: () => time })
  await new Promise((ok, err) => host.once('error', err).listen(0, '127.0.0.1', ok))
  t.after(() => new Promise((resolve) => host.close(resolve)))
  const origin = 'http://127.0.0.1:' + host.address().port
  const client = () => {
    let cookie
    return async (path, body) => {
      const headers = { origin, 'content-type': 'application/json' }
      if (cookie) headers.cookie = cookie
      const res = await fetch(origin + '/api/' + path, {
        headers,
        method: body ? 'POST' : 'GET',
        body: JSON.stringify(body),
      })
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) {
        assert.match(setCookie, /HttpOnly; SameSite=Strict/)
        cookie = setCookie.split(';')[0]
      }
      assert.equal(res.headers.get('cache-control'), 'no-store')
      return { status: res.status, data: await res.json() }
    }
  }
  return { owner: client(), visitor: client(), tick: (ms) => (time += ms) }
}

test('only the creator lists and closes a local link', async (t) => {
  const { owner, visitor } = await workspace(t)
  const { data: r } = await owner('links', spec)
  assert.match(r.id, /^[a-f0-9]{40}$/)
  assert.equal(r.expires - r.created, 86400000)
  assert.equal((await owner('links')).data.length, 1)
  assert.deepEqual((await visitor('links')).data, [])
  const path = 'link/' + r.id
  assert.equal((await visitor(path)).data.name, spec.name)
  assert.equal((await visitor(path + '/close', {})).status, 403)
  assert.equal((await owner(path + '/close', {})).status, 200)
  assert.equal((await visitor(path)).data.closed, true)
  assert.equal((await visitor(path + '/session', {})).status, 410)
})
test('preview mode never signs or accepts submissions', async (t) => {
  const { owner } = await workspace(t)
  assert.equal((await owner('config')).data.appId, null)
  const { data: r } = await owner('links', spec)
  for (const step of ['session', 'sign', 'submit'])
    assert.equal((await owner('link/' + r.id + '/' + step, {})).status, 503)
  assert.deepEqual((await owner('links')).data[0].responses, [])
  assert.equal((await owner('receipt/' + r.id)).status, 404)
})
test('a link expires exactly at its advertised time', async (t) => {
  const { owner, tick } = await workspace(t)
  const { data: r } = await owner('links', spec)
  const session = 'link/' + r.id + '/session'
  tick(86400000 - 1)
  assert.equal((await owner(session, {})).status, 503)
  tick(1)
  assert.equal((await owner(session, {})).status, 410)
})
test('invalid drafts do not create a request', async (t) => {
  const { owner } = await workspace(t)
  assert.equal((await owner('links', { ...spec, required: 2 })).status, 400)
  assert.deepEqual((await owner('links')).data, [])
})
