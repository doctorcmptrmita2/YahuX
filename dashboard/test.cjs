const test = require('node:test'),
  assert = require('node:assert/strict')
const { app } = require('./server.cjs'),
  { summary } = require('./summary.cjs')
const token = 'b'.repeat(64)
test('Activity retains costs and excludes code, test output and key', () => {
  const s = summary('a'.repeat(32), {
    key: 'PRIVATE',
    patch: [['a.js', 'PRIVATE']],
    events: [[1, 'read · a.js']],
    tests: [{ code: 0, output: 'PRIVATE' }],
    calls: [['qwen', 200, 1, 0.02]],
    cost: 0.02,
    done: true,
    reason: 'Test komutu başarılı.',
  })
  assert(!JSON.stringify(s).includes('PRIVATE'))
  assert(s.ok)
  assert.equal(s.cost, 0.02)
  assert.deepEqual(s.changes, ['a.js'])
})
test('Authenticated requests and job submission', async (t) => {
  const messages = []
  const server = app(token, async (m) => {
    messages.push(m)
    return { jobs: [], projects: [] }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const headers = {
    authorization: 'Bearer ' + token,
    'content-type': 'application/json',
  }
  const f = (url, opts) => fetch(origin + url, opts)
  assert.equal((await f('/api/jobs')).status, 401)
  assert.equal(
    (
      await f('/api/jobs', {
        headers: { authorization: 'Bearer ' + token + 'x' },
      })
    ).status,
    401,
  )
  assert.equal((await f('/api/jobs', { headers })).status, 200)
  assert.equal(
    (
      await f('/api/jobs', {
        headers,
        method: 'POST',
        body: JSON.stringify({
          project: 'demo',
          key: 'private',
          request: 'new',
          op: 'clean',
        }),
      })
    ).status,
    200,
  )
  assert.equal(messages[1].op, 'submit')
  assert.equal(messages[1].project, 'demo')
  assert.equal(
    (await f('/api/jobs', { headers, method: 'POST', body: 'x'.repeat(25000) }))
      .status,
    413,
  )
  assert.equal((await f('/api/result/../token', { headers })).status, 404)
  assert.equal((await f('/dashboard/server.cjs', { headers })).status, 404)
  assert.equal((await f('/')).headers.get('cache-control'), 'no-store')
  assert.equal(messages.length, 2)
})

test('HTTPS login, origin checks, logout and token isolation', async (t) => {
  const password = 'test-credential-example'
  const hash = await require('./session.cjs').encode(password)
  const server = app(token, async () => ({ jobs: [] }), hash)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const host = '127.0.0.1:' + server.address().port
  const headers = {
    'x-forwarded-proto': 'https',
    authorization: 'Bearer ' + token,
    origin: 'https://' + host,
    'content-type': 'application/json',
  }
  const go = (path, body) =>
    fetch('http://' + host + '/api/' + path, {
      headers,
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
  assert.equal((await go('jobs')).status, 401)
  assert.equal((await go('login', { password: password + 'x' })).status, 401)
  const r = await go('login', { password })
  assert.equal(r.status, 200)
  const cookie = r.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/)
  headers.cookie = cookie.split(';')[0]
  assert.equal((await go('jobs')).status, 200)
  headers.origin = 'https://example.invalid'
  assert.equal((await go('jobs', {})).status, 403)
  headers.origin = 'https://' + host
  assert.equal((await go('logout', {})).status, 200)
  assert.equal((await go('jobs')).status, 401)
})
