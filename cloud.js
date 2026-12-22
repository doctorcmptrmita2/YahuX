const fs = require('node:fs'),
  p = require('node:path'),
  crypto = require('node:crypto')
const { execFile } = require('node:child_process')
const { scan, safe, protectedFile, check, outcome } = require('./agent')
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex')
function validateHost(host) {
  if (
    typeof host !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(host)
  )
    throw Error(
      'Önce VS Code kullanıcı ayarlarında yahux.sshHost değerini bir SSH takma adı olarak tanımla.',
    )
  return host
}
function remote(op, id, input, host) {
  validateHost(host)
  if (!['submit', 'status', 'clean','mobile'].includes(op) || !/^[a-f0-9]{32}$/.test(id))
    throw Error('Geçersiz bulut işlemi')
  return new Promise((resolve, reject) => {
    const child = execFile(
      '/usr/bin/ssh',
      [
        '-T',
        '-o',
        'BatchMode=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'ClearAllForwardings=yes',
        '-o',
        'ForwardAgent=no',
        '-o',
        'ConnectTimeout=12',
        host,
        '/usr/bin/node',
        '/opt/yahux/remote.cjs',
        op,
        id,
      ],
      { timeout: 50000, maxBuffer: 80000000 },
      (err, s) => {
        if (err) return reject(Error('SSH bağlantısı doğrulanamadı.'))
        resolve(s.trim())
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(input ? JSON.stringify(input) : '')
  })
}
function store(file, data) {
  const tmp = file + '.' + crypto.randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  fs.renameSync(tmp, file)
}
function prepare(storage, root, files, lock, host) {
  const id = crypto.randomBytes(16).toString('hex'),
    dir = p.join(storage, 'cloud', id)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const job = {
    root,
    id,
    host,
    created: Date.now(),
    lockHash: lock === undefined ? null : hash(lock),
    base: files.map(([rel, src]) => [rel, hash(src)]),
  }
  store(p.join(dir, 'pending'), job)
  return job
}
async function submit(storage, job, files, transport = remote) {
  const npm = require('./npm-cloud')
  const lock = Object.hasOwn(job, 'lock') ? job.lock : npm.lock(job.root)
  npm.manifest(new Map(files).get('package.json'), lock)
  if (transport === remote) validateHost(job.host)
  const { id } = prepare(storage, job.root, files, lock, job.host)
  if (
    (await transport(
      'submit',
      id,
      {
        files,
        lock,
        key: job.key,
        task: job.task,
        config: job.config,
      },
      job.host,
    )) !== id
  )
    throw Error('Sunucu onayı alınamadı.')
  return id
}
function merge({ root, base, lockHash }, result, dirty = () => false) {
  if (
    result.error ||
    !result.done ||
    !Array.isArray(result.patch) ||
    result.reason !== 'Test komutu başarılı.' ||
    outcome(result.tests?.at(-1) || {}) !== 'Test komutu başarılı.'
  )
    throw Error(result.error || result.reason || 'Test sonucu eksik')
  if (fs.realpathSync(root) !== root || dirty(root))
    throw Error('Proje taşınmış veya kaydedilmemiş değişiklik var.')
  const lock = require('./npm-cloud').lock(root)
  if (
    lockHash !== undefined &&
    lockHash !== (lock === undefined ? null : hash(lock))
  )
    throw Error('package-lock.json değişti.')
  const before = new Map(base),
    current = scan(root),
    patch = new Map(result.patch)
  if (patch.size !== result.patch.length || patch.size > 1500)
    throw Error('Geçersiz değişiklik listesi')
  const changes = []
  for (const [rel, src] of patch) {
    if (
      typeof rel !== 'string' ||
      !safe(rel) ||
      protectedFile(rel) ||
      typeof src !== 'string' ||
      Buffer.byteLength(src) > 250000 ||
      src.includes('\0')
    )
      throw Error('Korunan veya geçersiz dosya')
    const old = current.get(rel)
    check(root, rel, old)
    if (old !== src) changes.push({ rel, src, old })
  }
  for (const rel of new Set([...before.keys(), ...current.keys()])) {
    const src = current.get(rel)
    if (patch.has(rel) && src === patch.get(rel)) continue
    if (src === undefined || hash(src) !== before.get(rel))
      throw Error('Yerel proje değişti · ' + rel)
  }
  require('./background').applyFiles(root, changes)
  return changes.length
}
async function poll(storage, notify, dirty, transport = remote) {
  const folder = p.join(storage, 'cloud')
  if (!fs.existsSync(folder)) return
  for (const id of fs
    .readdirSync(folder)
    .filter((x) => /^[a-f0-9]{32}$/.test(x))) {
    const dir = p.join(folder, id),
      file = p.join(dir, 'pending'),
      cleanup = p.join(dir, 'cleanup')
    try {
      if (fs.existsSync(cleanup)) {
        await transport(
          'clean',
          id,
          undefined,
          JSON.parse(fs.readFileSync(cleanup)).host,
        )
        fs.rmSync(cleanup, { force: true })
        continue
      }
      if (!fs.existsSync(file)) continue
      const job = JSON.parse(fs.readFileSync(file))
      const r = JSON.parse(await transport('status', id, undefined, job.host))
      if (!fs.existsSync(file)) continue
      if (!r && Date.now() - job.created < 120000) continue
      if (r && !r.done) {
        store(p.join(dir, 'progress.json'), r)
        continue
      }
      const result = r || { done: true, error: 'Görev sunucuda bulunamadı.' }
      store(p.join(dir, 'result.json'), result)
      let message,
        failed = false
      try {
        message = 'YahuX · ' + merge(job, result, dirty) + ' dosya eşitlendi.'
      } catch (e) {
        failed = true
        message =
          'YahuX · ' + e.message + ' · Sonuç ' + p.join(dir, 'result.json')
      }
      store(p.join(dir, 'report.json'), { message, failed })
      if (r) store(cleanup, { id, host: job.host })
      fs.renameSync(file, p.join(dir, 'job.json'))
      notify(message, failed)
      if (r) {
        await transport(
          'clean',
          id,
          undefined,
          JSON.parse(fs.readFileSync(cleanup)).host,
        )
        fs.rmSync(cleanup, { force: true })
      }
    } catch (e) {
      if (fs.existsSync(file)) notify(e.message, true)
    }
  }
}
module.exports = { validateHost, submit, prepare, merge, poll, remote }
