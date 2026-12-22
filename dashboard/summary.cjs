const fs = require('node:fs'),
  path = require('node:path')
const root = path.resolve(__dirname, '..'),
  data = root + '/jobs/dashboard'
function write(file, obj) {
  const tmp = file + '.' + require('node:crypto').randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600, flag: 'wx' })
  fs.renameSync(tmp, file)
}
function summary(id, s, prev = {}) {
  const tests =
    s.tests?.map((t) => ({ code: t.code, timed: !!t.timed })) ||
    prev.tests ||
    []
  const calls =
    s.calls?.map(([model, http, time, cost]) => [model, http, time, cost]) ||
    prev.calls ||
    []
  const status = s.done ? (s.error ? 'Görev durdu' : s.reason) : s.status
  return {
    id,
    project: prev.project || 'VS Code',
    title: prev.title || 'Atölye görevi',
    started: prev.started || s.started || Date.now(),
    updated: Date.now(),
    finished: s.done ? s.finished || Date.now() : null,
    status: status?.slice(0, 180),
    done: !!s.done,
    ok: !!(
      s.done &&
      !s.error &&
      s.reason === 'Test komutu başarılı.' &&
      tests.at(-1)?.code === 0
    ),
    cost: s.cost ?? prev.cost ?? 0,
    calls,
    tests,
    events: s.events || prev.events || [],
    packages: s.installation?.packages ?? prev.packages,
    changes: s.patch?.map(([name]) => name) || [],
    mobile: !!prev.mobile,
    epoch: prev.epoch,
    source: prev.source,
    previous: prev.previous,
    runningAt: prev.runningAt,
  }
}
function record(id, state) {
  if (!fs.existsSync(data + '/history')) return
  const file = data + '/history/' + id
  const prev = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file))
    : undefined
  const entry = summary(id, state, prev)
  if (entry.ok && entry.mobile && entry.epoch && state.patch?.length) {
    try {
      entry.syncReady = require('./mobile.cjs').advance(entry, state)
    } catch {
      entry.syncReady = false
    }
  }
  write(file, entry)
}
module.exports = { summary, record, write, root, data }
