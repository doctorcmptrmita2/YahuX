const test = require('node:test'),
  assert = require('node:assert/strict')
const { queue } = require('./queue.cjs')
function fixture() {
  const rows = {},
    runs = [],
    project = { digest: 'a', epoch: 'E' }
  const opts = {
    list: () => Object.values(rows),
    save: (j) => (rows[j.id] = j),
    readJob: (id) => rows[id],
    load: () => project,
    identify: () => String(Object.keys(rows).length + 1),
    launch: async (id, m, s) => runs.push([id, s.digest]),
  }
  const q = queue(opts)
  const add = (project = 'demo') =>
    q.add({ project, request: 'private', key: 'sensitive' })
  return { rows, project, q, add, runs, opts }
}
test('Three tasks run sequentially on latest tested snapshots, secrets never enter history', async () => {
  const { rows, project, q, add, runs } = fixture()
  add()
  await q.tick()
  add()
  add()
  await q.tick()
  assert.deepEqual(runs, [['1', 'a']])
  for (const id of ['1', '2']) {
    Object.assign(rows[id], { done: true, ok: true, syncReady: true })
    Object.assign(project, { job: id, digest: 'v' + id })
    await Promise.all([q.tick(), q.tick()])
  }
  assert.deepEqual(runs, [
    ['1', 'a'],
    ['2', 'v1'],
    ['3', 'v2'],
  ])
  assert.doesNotMatch(JSON.stringify(rows), /private|sensitive/)
})
test('Failed predecessor stops dependent jobs only', async () => {
  const { rows, q, add, runs } = fixture()
  add()
  add()
  add()
  add('other')
  await q.tick()
  rows[1].done = true
  await q.tick()
  await q.tick()
  await q.tick()
  assert.ok(rows[2].done && rows[3].done)
  assert.deepEqual(runs, [
    ['1', 'a'],
    ['4', 'a'],
  ])
})
test('Restart clears pending entries, capacity and pairing enforced', async () => {
  const { rows, q, add, opts, project } = fixture()
  project.epoch = undefined
  add()
  assert.ok(add().error)
  for (let i = 0; i < 7; i++) add('other' + i)
  assert.ok(add('more').error)
  await q.tick()
  queue(opts).recover()
  assert.ok(!rows[1].done && rows[2].done && rows[8].done)
})
test('Changed project blocks launch', async () => {
  const { rows, q, add, project, runs } = fixture()
  add()
  project.epoch = 'replacement'
  await q.tick()
  assert.ok(rows[1].done && !runs.length)
})
