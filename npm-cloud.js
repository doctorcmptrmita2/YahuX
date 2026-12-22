const fs = require('node:fs'),
  p = require('node:path')
function lock(root) {
  const file = p.join(root, 'package-lock.json')
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isFile() || stat.size > 4000000)
    throw Error('Geçersiz package-lock.json veya 4 MB sınırı aşıldı.')
  return fs.readFileSync(file, 'utf8')
}
function manifest(pkg, raw) {
  if (!pkg && !raw) return
  if (!pkg) throw Error('package.json bulunamadı.')
  const json = JSON.parse(pkg)
  const deps = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ]
  if (!raw && !deps.some((k) => Object.keys(json[k] || {}).length)) return
  if (!raw) throw Error('Bağımlılıklar için package-lock.json gerekli.')
  const data = JSON.parse(raw)
  if (
    data.lockfileVersion !== 3 ||
    !data.packages?.[''] ||
    json.workspaces ||
    json.overrides ||
    data.dependencies
  )
    throw Error('Tek proje ve npm lockfileVersion 3 gerekli.')
  const clean = {}
  function validate(obj) {
    for (const k of deps)
      for (const [name, v] of Object.entries(obj[k] || {})) {
        if (
          !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) ||
          typeof v !== 'string' ||
          !v ||
          !/^[\w.*+~^<>= |\-]+$/.test(v)
        )
          throw Error('Yalnızca npm sürüm aralıkları desteklenir.')
      }
  }
  validate(json)
  for (const k of deps) if (json[k]) clean[k] = json[k]
  const packages = Object.entries(data.packages)
  for (const [key, entry] of packages) {
    validate(entry)
    if (!key) continue
    if (
      !/^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/.test(
        key,
      ) ||
      key.split('/').some((x) => x.startsWith('.')) ||
      entry.link ||
      !/^https:\/\/registry\.npmjs\.org\/[\w@./+%-]+\.tgz$/.test(
        entry.resolved,
      ) ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity)
    )
      throw Error(
        'Yalnızca SHA-512 doğrulamalı npmjs.org paketleri desteklenir.',
      )
  }
  return { pkg: clean, raw, count: packages.length - 1 }
}
module.exports = { lock, manifest }
