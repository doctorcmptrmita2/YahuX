const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto')
const { manifest, hash } = require('./snapshot')
const cloud = require('./cloud'),
  { scan } = require('./agent')
const { lock } = require('./npm-cloud')
const rootDir = (storage, root) => path.join(storage, 'mobile', hash(root))
function save(file, d) {
  const t = file + '.' + crypto.randomUUID()
  fs.writeFileSync(t, JSON.stringify(d), {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  })
  fs.renameSync(t, file)
}
async function request(host, input) {
  const result = JSON.parse(
    await cloud.remote('mobile', '0'.repeat(32), input, host),
  )
  if (result.error) throw Error(result.error)
  return result
}
function links(storage) {
  const folder = path.join(storage, 'mobile')
  if (!fs.existsSync(folder)) return []
  return fs
    .readdirSync(folder)
    .filter((n) => /^[a-f0-9]{64}$/.test(n))
    .flatMap((n) => {
      const file = path.join(folder, n, 'link.json')
      if (!fs.existsSync(file)) return []
      const link = JSON.parse(fs.readFileSync(file))
      if (hash(link.root) !== n) throw Error('Eşleştirme kaydı geçersiz.')
      return [link]
    })
}
async function pair(storage, root, host, project, send = request) {
  cloud.validateHost(host)
  root = fs.realpathSync(root)
  const dir = rootDir(storage, root)
  const source = manifest(scan(root), lock(root))
  const { epoch, digest } = await send(host, {
    action: 'pair',
    project,
    digest: source.digest,
  })
  if (!epoch || source.digest !== digest) throw Error('Proje içeriği farklı.')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  save(path.join(dir, 'link.json'), { root, host, project, epoch, ...source })
}
function unlink(storage, root) {
  fs.rmSync(path.join(rootDir(storage, root), 'link.json'), { force: true })
}
async function poll(storage, notify, dirty = () => false, send = request) {
  for (const link of links(storage)) {
    const { root, host, project, epoch, digest } = link
    const dir = rootDir(storage, root),
      file = path.join(dir, 'link.json')
    try {
      const reply = await send(host, { action: 'pull', project, epoch, digest })
      if (reply.unchanged) continue
      if (!fs.existsSync(file)) continue
      const current = JSON.parse(fs.readFileSync(file))
      if (
        current.epoch !== epoch ||
        current.digest !== digest ||
        current.host !== host ||
        current.project !== project
      )
        continue
      if (
        epoch !== reply.epoch ||
        !/^[a-f0-9]{32}$/.test(reply.id) ||
        !Array.isArray(reply.files)
      )
        throw Error('Mobil sonuç geçersiz.')
      const next = manifest(reply.files, lock(root))
      if (next.digest !== reply.digest || next.lockHash !== link.lockHash)
        throw Error('Proje kilidi veya dosya içeriği uyuşmuyor.')
      const before = new Map(link.base),
        after = new Map(next.base)
      if (
        after.size !== reply.files.length ||
        link.base.some(([name]) => !after.has(name))
      )
        throw Error('Dosya silme veya yinelenen yol reddedildi.')
      const patch = reply.files.filter(
        ([name]) => before.get(name) !== after.get(name),
      )
      const result = {
        id: reply.id,
        patch,
        tests: reply.tests,
        reason: reply.reason,
        done: reply.done,
      }
      const record = path.join(dir, reply.id + '.json')
      try {
        const count = cloud.merge(link, result, dirty)
        if (manifest(scan(root), lock(root)).digest !== next.digest)
          throw Error('Yazma sonrası proje değişti.')
        save(record, {
          id: reply.id,
          project,
          applied: patch.map(([n]) => n),
          time: Date.now(),
        })
        save(file, { ...link, ...next, last: reply.id })
        notify(
          'YahuX · ' + project + ' · ' + count + ' dosya telefondan eşitlendi.',
          false,
        )
      } catch (e) {
        if (!fs.existsSync(record))
          save(record, { ...result, conflict: e.message })
        throw Error(e.message + ' · ' + record)
      }
    } catch (e) {
      notify('YahuX · ' + project + ' · ' + e.message, true)
    }
  }
}
module.exports = { pair, links, unlink, poll, request }
