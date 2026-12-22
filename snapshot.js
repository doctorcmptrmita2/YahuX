const crypto = require('node:crypto')
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex')
function manifest(files, lock) {
  const base = Array.from(files, ([name, content]) => [
    name,
    hash(content),
  ]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const lockHash = lock === undefined ? null : hash(lock)
  return { base, lockHash, digest: hash(JSON.stringify([base, lockHash])) }
}
module.exports = { manifest, hash }
