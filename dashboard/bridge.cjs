// Local UNIX socket only. Never execute client-supplied paths or commands.
const fs = require('node:fs'),
  net = require('node:net'),
  crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const { data, root, write, record } = require('./summary.cjs')
const socket = '/run/yahux-bridge/jobs.sock'
const history = data + '/history/',
  projects = data + '/projects/'
const read = (f) => JSON.parse(fs.readFileSync(f))
const valid = (id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
const active = new Set()
const list = () =>
  fs
    .readdirSync(history)
    .filter(valid)
    .map((id) => read(history + id))
    .sort((a, b) => b.started - a.started)
async function handle(m) {
  if (m.op === 'list')
    return {
      projects: fs.readdirSync(projects).filter((n) => /^[\w-]{1,48}$/.test(n)),
      jobs: list()
        .slice(0, 100)
        .map((j, i, rows) =>
          j.queued
            ? { ...j, position: rows.slice(i).filter((x) => x.queued).length }
            : j,
        ),
    }
  if (m.op === 'result' && valid(m.id)) {
    const entry = read(history + m.id)
    if (!entry.mobile || !entry.ok) throw Error()
    return {
      id: m.id,
      project: entry.project,
      patch: read(root + '/jobs/' + m.id + '/state').patch,
    }
  }
  if (
    m.op !== 'submit' ||
    typeof m.project !== 'string' ||
    !/^[-\w]{1,48}$/.test(m.project) ||
    typeof m.request !== 'string' ||
    !m.request.trim() ||
    m.request.length > 4000 ||
    (m.checkOnly !== true &&
      (typeof m.key !== 'string' ||
        !/^sk-or-[a-zA-Z0-9_-]{16,200}$/.test(m.key)))
  )
    throw Error()
  const response = jobs.add(m)
  schedule()
  return response
}
const jobs = require('./queue.cjs').queue({
  list,
  save: (j) => write(history + j.id, j),
  readJob: (id) => read(history + id),
  identify: () => crypto.randomBytes(16).toString('hex'),
  load: (name) => {
    const { files, lock, epoch, job } = read(projects + name)
    return {
      files,
      lock,
      epoch,
      job,
      digest: require('../snapshot').manifest(files, lock).digest,
    }
  },
  launch,
})
function schedule() {
  jobs.tick().catch(() => console.error('Queue unavailable'))
}
async function launch(id, m, { files, lock }) {
  active.add(id)
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(
        '/usr/bin/node',
        [root + '/remote.cjs', 'submit', id],
        { stdio: ['pipe', 'pipe', 'ignore'] },
      )
      let ack = ''
      child.stdout.on('data', (d) => (ack += d))
      child.on('error', reject)
      child.stdin.on('error', () => {})
      child.on('close', (code) =>
        code === 0 && ack.trim() === id ? resolve() : reject(Error()),
      )
      child.stdin.end(
        JSON.stringify({
          files,
          lock,
          config: {},
          key: m.checkOnly === true ? undefined : m.key,
          verify: m.checkOnly === true ? [] : undefined,
          task: { request: m.request.trim(), testFirst: !!m.repair },
        }),
      )
    })
    return { id }
  } catch {
    if (!fs.existsSync(root + '/jobs/' + id + '/state'))
      record(id, { error: true, done: true })
    return { error: 'Teslim doğrulanamadı. Listeyi kontrol edin.' }
  } finally {
    active.delete(id)
  }
}
function reconcile() {
  for (const j of list()) {
    if (
      j.queued ||
      j.done ||
      active.has(j.id) ||
      Date.now() - j.updated < 60000
    )
      continue
    const file = root + '/jobs/' + j.id + '/state'
    if (fs.existsSync(file) && read(file).done) record(j.id, read(file))
    else if (
      spawnSync('/usr/bin/systemctl', ['is-active', '--quiet', 'yahux-' + j.id])
        .status === 3
    )
      record(j.id, { done: true, error: true })
  }
}
jobs.recover()
setInterval(schedule, 1000)
setInterval(reconcile, 30000)
fs.rmSync(socket, { force: true })
const server = net.createServer({ allowHalfOpen: true }, (c) => {
  let body = ''
  c.setTimeout(60000, () => c.destroy())
  c.on('error', () => {})
  c.setEncoding('utf8')
  c.on('data', (d) => {
    body += d
    if (body.length > 32000) c.destroy()
  })
  c.on('end', async () => {
    try {
      c.end(JSON.stringify(await handle(JSON.parse(body))))
    } catch {
      c.end('{"error":"Geçersiz istek veya proje."}')
    }
  })
})
server.listen(socket, () => fs.chmodSync(socket, 0o660))
