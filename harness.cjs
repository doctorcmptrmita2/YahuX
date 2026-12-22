// Runs under the pinned Node runtime. The SDK child receives only a one-use local gateway token.
const fs = require('node:fs'),
  path = require('node:path'),
  http = require('node:http')
const { randomBytes } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { once } = require('node:events')
const tools = ['read', 'edit', 'write']
function validate(call, root) {
  const name = call.function.name
  if (!tools.includes(name)) throw Error('İzin verilmeyen araç: ' + name)
  const a = JSON.parse(call.function.arguments)
  const file = path.relative(root, path.resolve(root, a.file_path))
  if (
    !require('./agent').safe(file) ||
    !file ||
    file.startsWith('..') ||
    path.isAbsolute(file) ||
    file
      .split(path.sep)
      .some((p) => p.startsWith('.') || p === 'node_modules') ||
    /[\x00-\x1f]/.test(file)
  )
    throw Error('Geçersiz dosya yolu')
  const fields = {
    read: ['offset', 'limit'],
    edit: ['old_string', 'new_string', 'replace_all'],
    write: ['content'],
  }
  const clean = { file_path: path.join(root, file) }
  for (const k of fields[name]) if (Object.hasOwn(a, k)) clean[k] = a[k]
  return {
    file,
    call: {
      id: call.id,
      type: 'function',
      function: { name, arguments: JSON.stringify(clean) },
    },
  }
}
async function execute(
  { runtime, root, home, prompt },
  complete,
  notify,
  signal,
) {
  const { DeepSeekHarness } = await import(
    pathToFileURL(
      require.resolve('@deepseek-ai/dsh-sdk-client', { paths: [runtime] }),
    )
  )
  const token = randomBytes(32).toString('hex')
  let failure
  const server = http.createServer(async (req, res) => {
    if (
      req.headers.authorization !== 'Bearer ' + token ||
      req.url !== '/v1/chat/completions' ||
      req.method !== 'POST'
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      if (failure) throw failure
      let buf = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        buf += chunk
        if (buf.length > 900000) throw Error('Bağlam çok büyük.')
      }
      const b = JSON.parse(buf)
      const available = (b.tools || []).filter((t) =>
        tools.includes(t.function.name),
      )
      if (!available.length) throw Error('Harness dosya araçlarını sunmadı.')
      const msg = await complete({ messages: b.messages, tools: available })
      const calls = (msg.tool_calls || []).map((t, index) => {
        const { file, call } = validate(t, root)
        notify(call.function.name + ' · ' + file)
        return { ...call, index }
      })
      const delta = { role: 'assistant', content: msg.content || '' }
      if (calls.length) delta.tool_calls = calls
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const [d, reason] of [
        [delta, null],
        [{}, calls.length ? 'tool_calls' : 'stop'],
      ]) {
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'chatcmpl-yx',
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: b.model,
              choices: [{ index: 0, delta: d, finish_reason: reason }],
            }) +
            '\n\n',
        )
      }
      res.end('data: [DONE]\n\n')
    } catch (e) {
      failure = e
      res
        .writeHead(400, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ error: { message: e.message } }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let h
  const stop = () => h?.close().catch(() => {})
  try {
    const patch = path.join(home, 'yx.yml')
    fs.writeFileSync(
      patch,
      JSON.stringify([
        {
          id: 'llm-pi-ai',
          config: {
            providers: {
              yahux: {
                apiKeyEnv: 'YX_TOKEN',
                api: 'openai-completions',
                baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
                models: [
                  { id: 'yx-code', contextWindow: 128000, maxTokens: 8192 },
                ],
              },
            },
          },
        },
      ]),
    )
    h = new DeepSeekHarness({
      cwd: root,
      dshHome: home,
      patches: [patch],
      provider: 'yahux',
      model: 'yx-code',
      env: { PATH: process.env.PATH, HOME: home, YX_TOKEN: token },
      initializeTimeoutMs: 45000,
    })
    signal?.throwIfAborted()
    signal?.addEventListener('abort', stop, { once: true })
    const r = await h.run(
      'YahuX görevi. Sadece read, edit, write kullan. Dosya yollarını göreli ver. Değişiklikleri doğrudan uygula. Terminali YahuX yönetir. Türkçe kısa rapor ver.\n' +
        prompt,
    )
    if (failure) throw failure
    if (['error', 'aborted'].includes(r.finishReason) || !r.finalResponse)
      throw Error(
        'Harness görevi tamamlanamadı: ' +
          r.finishReason +
          ' ' +
          JSON.stringify(r.events.slice(-2)).slice(-500),
      )
    return r.finalResponse
  } finally {
    signal?.removeEventListener('abort', stop)
    server.closeAllConnections()
    server.close()
    await h?.close()
  }
}
module.exports = { execute, validate }
if (require.main === module) {
  const ac = new AbortController(),
    waiting = new Map()
  let id = 0
  process.on('disconnect', () => ac.abort())
  process.on('message', async (m) => {
    if (m.cancel) {
      ac.abort()
      for (const p of waiting.values()) p.reject(Error('İptal'))
      return
    }
    if (m.id) {
      const p = waiting.get(m.id)
      waiting.delete(m.id)
      if (p) m.error ? p.reject(Error(m.error)) : p.resolve(m.msg)
      return
    }
    try {
      const answer = await execute(
        m,
        (body) =>
          new Promise((resolve, reject) => {
            waiting.set(++id, { resolve, reject })
            process.send({ id, body })
          }),
        (event) => process.send({ event }),
        ac.signal,
      )
      process.send({ answer })
    } catch (e) {
      if (process.connected) process.send({ error: e.message.slice(-1200) })
    } finally {
      if (process.connected) process.disconnect()
    }
  })
}
