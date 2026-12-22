const test = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  p = require('node:path'),
  os = require('node:os')
const { rpc, advance } = require('./dashboard/mobile.cjs')
const { summary } = require('./dashboard/summary.cjs')
const { pair, links, unlink, poll } = require('./mobile')
const { manifest } = require('./snapshot')
function fixture(t) {
  const storage = fs.realpathSync(
    fs.mkdtempSync(p.join(os.tmpdir(), 'yx-mobile-')),
  )
  t.after(() => fs.rmSync(storage, { force: true, recursive: true }))
  const root = p.join(storage, 'client'),
    directory = p.join(storage, 'server')
  for (const d of [root, directory]) fs.mkdirSync(d)
  const project = 'shop',
    file = p.join(directory, project)
  const files = [
    ['a.js', '1'],
    ['b.js', '1'],
    ['a.test.js', '1'],
  ]
  for (const [rel, src] of files) fs.writeFileSync(p.join(root, rel), src)
  const reset = () => fs.writeFileSync(file, JSON.stringify({ files }))
  reset()
  const transport = async (host, payload) => {
    assert.equal(host, 'my-host')
    const result = rpc(payload, directory)
    if (result.error) throw Error(result.error)
    return result
  }
  const events = []
  const sync = (dirty, send = transport) =>
    poll(storage, (msg, error) => events.push({ msg, error }), dirty, send)
  let n = 0
  const finish = (patch, code = 0) => {
    const state = JSON.parse(fs.readFileSync(file))
    const job = {
      done: true,
      tests: [{ code }],
      patch,
      reason: 'Test komutu başarılı.',
    }
    const entry = summary((++n).toString(16).padStart(32, '0'), job, {
      epoch: state.epoch,
      project,
      mobile: true,
      source: manifest(state.files).digest,
    })
    return advance(entry, job, directory)
  }
  return {
    storage,
    root,
    events,
    sync,
    finish,
    reset,
    transport,
    link: () => pair(storage, root, 'my-host', project, transport),
    change: (s) => fs.writeFileSync(p.join(root, 'a.js'), s),
    read: () => fs.readFileSync(p.join(root, 'a.js'), 'utf8'),
  }
}
test('Multiple completed phone jobs catch up after restart, only once', async (t) => {
  const f = fixture(t)
  await f.link()
  assert(f.finish([['a.js', '2']]))
  assert(
    f.finish([
      ['a.js', '3'],
      ['sub/c.js', 'added'],
    ]),
  )
  assert.equal(f.read(), '1')
  await f.sync()
  assert.equal(f.read(), '3')
  assert.equal(fs.readFileSync(p.join(f.root, 'sub/c.js'), 'utf8'), 'added')
  await f.sync()
  assert.equal(f.events.length, 1)
  assert.equal(f.events[0].error, false)
})
test('Unrelated snapshots, failing tests, test edits and replaced projects never apply', async (t) => {
  const f = fixture(t)
  f.change('wrong')
  await assert.rejects(f.link)
  f.change('1')
  await f.link()
  assert(!f.finish([['a.js', 'bad']], 1))
  assert(!f.finish([['a.test.js', 'bad']]))
  assert(!f.finish([['../bad.js', 'bad']]))
  assert(f.finish([['a.js', '2']]))
  f.reset()
  await f.sync()
  assert(f.events[0].error)
  assert.equal(f.read(), '1')
})
test('Unsaved documents and conflicts preserve local edits. Network retries are safe', async (t) => {
  const f = fixture(t)
  await f.link()
  assert(f.finish([['a.js', '2']]))
  await f.sync(undefined, async () => {
    throw Error('offline')
  })
  await f.sync(() => true)
  assert.equal(f.read(), '1')
  f.change('mine')
  await f.sync()
  assert.equal(f.read(), 'mine')
  assert(f.events.every((e) => e.error))
  f.change('1')
  await f.sync()
  assert.equal(f.read(), '2')
})
test('Unlink while a result is in flight prevents writes', async (t) => {
  const f = fixture(t)
  await f.link()
  assert(f.finish([['a.js', '2']]))
  await f.sync(undefined, async (...args) => {
    unlink(f.storage, f.root)
    return f.transport(...args)
  })
  assert.equal(links(f.storage).length, 0)
  assert.equal(f.read(), '1')
})
test('Changed lockfile or altered response blocks mobile synchronization', async (t) => {
  const f = fixture(t)
  await f.link()
  f.finish([['a.js', '2']])
  await f.sync(undefined, async (...args) => ({
    ...(await f.transport(...args)),
    files: [['a.js', 'tampered']],
  }))
  fs.writeFileSync(p.join(f.root, 'package-lock.json'), '{}')
  await f.sync()
  assert.equal(f.read(), '1')
  assert.equal(f.events.filter((e) => e.error).length, 2)
})
