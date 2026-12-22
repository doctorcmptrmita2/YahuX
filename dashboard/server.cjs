const http = require('node:http'),
  net = require('node:net'),
  fs = require('node:fs'),
  crypto = require('node:crypto')
function bridge(msg) {
  return new Promise((resolve, reject) => {
    const c = net.connect('/run/yahux-bridge/jobs.sock', () =>
      c.end(JSON.stringify(msg)),
    )
    let body = ''
    c.setEncoding('utf8')
    c.setTimeout(54000, () => c.destroy(Error()))
    c.on('data', (s) => (body += s))
    c.on('error', reject)
    c.on('end', () => {
      try {
        resolve(JSON.parse(body))
      } catch {
        reject(Error())
      }
    })
  })
}
function app(token, call = bridge, hash) {
  const session = hash && require('./session.cjs').sessions(hash)
  if (!/^[a-f0-9]{64}$/.test(token))
    throw Error('Invalid dashboard configuration')
  const assets = {
    '/': ['index.html', 'text/html'],
    '/style.css': ['style.css', 'text/css'],
    '/app.js': ['app.js', 'text/javascript'],
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    const json = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(obj))
    }
    try {
      const url = req.url
      if (req.method === 'GET' && Object.hasOwn(assets, url)) {
        const [file, mime] = assets[url]
        res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' })
        return res.end(fs.readFileSync(__dirname + '/' + file))
      }
      if (req.headers['x-forwarded-proto'] === 'https') {
        if (!session) return json(503, { error: 'Parola ayarlanmadı.' })
        if (!(await session(req, res, json))) return
      } else {
        const auth = Buffer.from(req.headers.authorization || ''),
          expected = Buffer.from('Bearer ' + token)
        if (
          auth.length !== expected.length ||
          !crypto.timingSafeEqual(auth, expected)
        )
          return json(401, { error: 'Panel anahtarı geçersiz.' })
      }
      let msg
      if (req.method === 'GET' && url === '/api/jobs') msg = { op: 'list' }
      else if (
        req.method === 'GET' &&
        /^\/api\/result\/[a-f0-9]{32}$/.test(url)
      )
        msg = { op: 'result', id: url.split('/').pop() }
      else if (
        req.method === 'POST' &&
        url === '/api/jobs' &&
        req.headers['content-type'] === 'application/json'
      ) {
        let input = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          input += part
          if (input.length > 24000)
            return json(413, { error: 'İstek çok büyük.' })
        }
        const { project, request, key, repair, checkOnly } = JSON.parse(input)
        msg = { op: 'submit', project, request, key, repair, checkOnly }
      } else return json(404, { error: 'Bulunamadı.' })
      const result = await call(msg)
      json(result.error ? 400 : 200, result)
    } catch {
      json(503, { error: 'Görev servisine erişilemiyor.' })
    }
  })
  server.requestTimeout = 15000
  return server
}
if (require.main === module)
  app(
    fs
      .readFileSync(process.env.CREDENTIALS_DIRECTORY + '/token', 'utf8')
      .trim(),
    bridge,
    fs.existsSync(process.env.CREDENTIALS_DIRECTORY + '/password')
      ? fs
          .readFileSync(process.env.CREDENTIALS_DIRECTORY + '/password', 'utf8')
          .trim()
      : undefined,
  ).listen(18741, '127.0.0.1')
module.exports = { app }
