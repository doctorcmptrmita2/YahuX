const fs = require('node:fs'),
  crypto = require('node:crypto')
const { data, write } = require('./summary.cjs')
const { manifest } = require('../snapshot')
const { safe, protectedFile } = require('../agent')
const valid = (name) =>
  typeof name === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(name)
function pathFor(dir, name) {
  if (!valid(name)) throw Error('project')
  return dir + '/' + name
}
function rpc({ action, project, digest, epoch }, dir = data + '/projects') {
  if (action === 'list') return fs.readdirSync(dir).filter(valid)
  const file = pathFor(dir, project)
  if (!fs.existsSync(file)) return { error: 'Proje kaydı bulunamadı.' }
  const state = JSON.parse(fs.readFileSync(file))
  const current = manifest(state.files, state.lock).digest
  if (action === 'pair') {
    if (digest !== current)
      return { error: 'Dosyalar paneldeki proje kopyasıyla eşleşmiyor.' }
    if (!state.epoch) {
      state.epoch = crypto.randomUUID()
      write(file, state)
    }
    return { epoch: state.epoch, digest: current }
  }
  if (action !== 'pull' || !state.epoch || state.epoch !== epoch)
    return { error: 'Proje yeniden kaydedildi. Tekrar eşleştir.' }
  if (current === digest) return { unchanged: true }
  if (!state.job) return { error: 'Doğrulanmış mobil sonuç yok.' }
  return {
    epoch,
    digest: current,
    id: state.job,
    files: state.files,
    tests: state.tests,
    reason: state.reason,
    done: state.done,
  }
}
// Commit only a tested successor of exactly the snapshot given to this task.
function advance(entry, state, dir = data + '/projects') {
  if (!entry.mobile || !entry.ok || !entry.epoch || !state.patch?.length)
    return false
  const file = pathFor(dir, entry.project)
  const project = JSON.parse(fs.readFileSync(file))
  if (project.job === entry.id) return true
  if (
    project.epoch !== entry.epoch ||
    manifest(project.files, project.lock).digest !== entry.source
  )
    return false
  const files = new Map(project.files)
  for (const [name, text] of state.patch) {
    if (
      !safe(name) ||
      protectedFile(name) ||
      typeof text !== 'string' ||
      text.includes('\0') ||
      Buffer.byteLength(text) > 250000
    )
      return false
    files.set(name, text)
  }
  if (
    files.size > 1500 ||
    [...files.values()].reduce((n, x) => n + Buffer.byteLength(x), 0) > 12000000
  )
    return false
  write(file, {
    ...project,
    files: [...files],
    job: entry.id,
    tests: entry.tests,
    reason: state.reason,
    done: state.done,
  })
  return true
}
module.exports = { advance, rpc }
