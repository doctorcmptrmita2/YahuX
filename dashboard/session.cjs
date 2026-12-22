const crypto = require('node:crypto')
const scrypt = require('node:util').promisify(crypto.scrypt)
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
async function encode(password, salt = crypto.randomBytes(16).toString('hex')) {
  if (
    typeof password !== 'string' ||
    password.length < 16 ||
    password.length > 128
  )
    throw Error('Password must be 16–128 characters')
  return salt + ':' + (await scrypt(password, salt, 32, params)).toString('hex')
}
function sessions(hash) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(hash))
    throw Error('Invalid password configuration')
  const active = new Map()
  let pending = 0
  return async function (req, res, json) {
    const name = '__Host-yahux'
    const cookie = (req.headers.cookie || '')
      .split(/; */)
      .find((x) => x.startsWith(name + '='))
      ?.slice(name.length + 1)
    const set = (value, age) =>
      res.setHeader(
        'Set-Cookie',
        name +
          '=' +
          value +
          '; Max-Age=' +
          age +
          '; Path=/; HttpOnly; Secure; SameSite=Strict',
      )
    const now = Date.now()
    for (const [k, v] of active) if (v <= now) active.delete(k)
    if (
      req.method === 'POST' &&
      (req.headers.origin !== 'https://' + req.headers.host ||
        req.headers['content-type'] !== 'application/json')
    ) {
      json(403, { error: 'Geçersiz kaynak.' })
      return false
    }
    if (req.url === '/api/login' && req.method === 'POST') {
      if (pending >= 2) {
        json(429, { error: 'Lütfen bekleyin.' })
        return false
      }
      let text = ''
      for await (const part of req) {
        text += part
        if (text.length > 1024) {
          json(413, {})
          return false
        }
      }
      let valid = false
      pending++
      try {
        const result = await encode(
          JSON.parse(text).password,
          hash.split(':')[0],
        )
        valid = crypto.timingSafeEqual(Buffer.from(result), Buffer.from(hash))
      } catch {
      } finally {
        pending--
      }
      if (!valid) {
        json(401, { error: 'Parola geçersiz.' })
        return false
      }
      const id = crypto.randomBytes(32).toString('hex')
      active.delete(cookie)
      if (active.size >= 12) active.delete(active.keys().next().value)
      active.set(id, Date.now() + 8 * 3600000)
      set(id, 28800)
      json(200, { ok: true })
      return false
    }
    if (req.url === '/api/logout' && req.method === 'POST') {
      active.delete(cookie)
      set('', 0)
      json(200, { ok: true })
      return false
    }
    if (!active.has(cookie)) {
      json(401, { error: 'Oturum açın.' })
      return false
    }
    return true
  }
}
module.exports = { encode, sessions }
if (require.main === module) {
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (s) => (input += s))
  process.stdin.on('end', async () => console.log(await encode(input.trim())))
}
