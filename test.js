const test = require('node:test'),
  assert = require('node:assert/strict')
const { stages, run } = require('./engine')
test('Türkçe yönlendirme', () => {
  for (const [q, r] of Object.entries({
    'test yaz': 'test',
    'hatayı bul': 'debug',
    'kod üret': 'code',
    mimari: 'plan',
    incele: 'review',
    sadeleştir: 'refactor',
    açıkla: 'explain',
  }))
    assert.equal(stages('auto', q)[0].id, r)
})
test('Rol ayarı', () =>
  assert.equal(stages('code', '', { code: 'a/b' })[0].model, 'a/b'))
test('Atölye yanıtları aktarır', async () => {
  let n = 0
  await run(
    stages('team', ''),
    { request: 'test' },
    'mock',
    new AbortController().signal,
    () => {},
    async (url, opts) => {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
      const { prior } = JSON.parse(JSON.parse(opts.body).messages[1].content)
      assert.equal(prior.length, n)
      if (n) assert.equal(prior[n - 1].answer, 'a' + n)
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'a' + ++n } }] }),
      }
    },
  )
  assert.equal(n, 3)
})
test('İptal istek göndermez', async () =>
  assert.rejects(
    run(
      stages('team', ''),
      {},
      '',
      AbortSignal.abort(),
      () => {},
      () => assert.fail(),
    ),
    { name: 'AbortError' },
  ))
test('Bakiye hatasında durur', async () =>
  assert.rejects(
    run(
      stages('team', ''),
      {},
      '',
      new AbortController().signal,
      () => {},
      async () => ({ ok: false, status: 402 }),
    ),
    /bakiye/,
  ))
test('Panel betiği', () =>
  new Function(
    require('fs')
      .readFileSync('panel.html', 'utf8')
      .split('<script nonce="NONCE">')[1]
      .split('</script>')[0],
  ))
const { check, safe } = require('./agent')
const { validate } = require('./harness.cjs')
test('Dosya sınırları', () => {
  for (const f of [
    '../a.js',
    'node_modules/a.js',
    '.git/x.js',
    '.env',
    'secret.json',
    '/a.js',
    'build/f.ts',
  ])
    assert(!safe(f))
  assert(safe('src/hello.ts'))
  assert.throws(() => check(__dirname, 'agent.js', 'eski'))
})
test('Harness araçları ve yolları kısıtlı', () => {
  const call = (name, file_path) =>
    validate(
      { function: { name, arguments: JSON.stringify({ file_path }) } },
      __dirname,
    )
  assert.throws(() => call('bash', 'a.js'))
  assert.throws(() => call('write', '../outside.js'))
  assert.equal(call('read', 'a.js').file, 'a.js')
})
const { outcome, protectedFile } = require('./agent')
test('Başarısız test yeniden planlanır', () => {
  assert.equal(outcome({ code: 1, output: '0 passed, 3 failed' }), 'retry')
  assert.equal(
    outcome({ code: 0, output: 'tests 4\npass 4' }),
    'Test komutu başarılı.',
  )
})
test('Atlanan, boş ve zaman aşımına uğrayan testler başarı sayılmaz', () => {
  for (const r of [
    { code: 0, output: 'tests 0' },
    { code: 0, output: '0 passed' },
    { skipped: true },
    { code: null },
    { timed: true },
  ])
    assert(!['retry', 'Test komutu başarılı.'].includes(outcome(r)))
})
test('Otomatik düzeltme test dosyalarını ve test komutunu korur', () => {
  for (const f of [
    'tests/x.js',
    'price.test.js',
    'x.spec.ts',
    'foo_test.go',
    'test_main.py',
    'package.json',
    'app/vitest.config.ts',
  ])
    assert(protectedFile(f), f)
  assert(!protectedFile('src/price.js'))
})
const { assignRepair } = require('./agent')
test('İkinci turda planın tüm işleri Qwen’e aktarılır', () => {
  const spec = {
    jobs: [
      { role: 'code', task: 'kargoyu hesapla' },
      { role: 'debug', task: 'eşik değerini denetle' },
    ],
  }
  assert.deepEqual(assignRepair(spec, 2).jobs, [
    { role: 'qwen', task: 'kargoyu hesapla\neşik değerini denetle' },
  ])
  assert.equal(stages('qwen', '')[0].model, 'qwen/qwen3-coder-next')
})
test('Diğer turlarda planlayıcının seçimi korunur', () => {
  for (const attempt of [0, 1, 3]) {
    const spec = { jobs: [{ role: 'code', task: 'iş' }] }
    assert.equal(assignRepair(spec, attempt).jobs[0].role, 'code')
  }
})
const bg = require('./background')
const fileApi = require('node:fs'),
  pathApi = require('node:path')
function scratch(t) {
  const dir = fileApi.mkdtempSync(
    pathApi.join(require('os').tmpdir(), 'yx-test-'),
  )
  t.after(() => fileApi.rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('Arka plan yazımı çakışmayı ve bağlantı yolunu reddeder', (t) => {
  const dir = scratch(t)
  bg.applyFiles(dir, [{ rel: 'src/math.js', src: 'one' }])
  assert.throws(() =>
    bg.applyFiles(dir, [{ rel: 'src/math.js', src: 'two', old: 'stale' }]),
  )
  fileApi.symlinkSync(pathApi.join(dir, 'src'), pathApi.join(dir, 'alias'))
  assert.throws(() =>
    bg.applyFiles(dir, [{ rel: 'alias/math.js', src: 'two', old: 'one' }]),
  )
  assert.equal(
    fileApi.readFileSync(pathApi.join(dir, 'src/math.js'), 'utf8'),
    'one',
  )
})
test('Arka plan kaydı anahtar saklamaz, aynı projede iki görev başlamaz ve iptal edilebilir', async (t) => {
  const root = scratch(t),
    storage = scratch(t),
    key = 'TEST_KEY_SENTINEL_19'
  const job = {
    root,
    key,
    task: { request: 'fake ' + key, testFirst: true },
    args: ['/bin/sleep', '15'],
    config: {},
    costLimit: 0,
  }
  const h = await bg.launch(storage, job)
  t.after(() => {
    if (fileApi.existsSync(h.dir)) bg.cancel(h.dir, h.id)
  })
  async function waitFor(f) {
    for (let i = 0; i < 120; i++) {
      const s = bg.read(h.dir)
      if (f(s)) return s
      await new Promise((r) => setTimeout(r, 60))
    }
    throw Error('Timeout')
  }
  await waitFor((s) => s.events.length >= 2)
  await assert.rejects(() => bg.launch(storage, job), /çalışan/)
  const log = []
  const unsubscribe = bg.follow(h.dir, (m) => log.push(m))
  unsubscribe()
  assert.equal(log[0].background, h.id)
  assert.equal(log[0].busy, true)
  bg.cancel(h.dir, 'invalid')
  assert(bg.active(bg.read(h.dir)))
  bg.cancel(h.dir, h.id)
  const final = await waitFor((s) => s.done)
  assert.match(final.status, /durduruldu/)
  assert(!JSON.stringify(final).includes(key))
  const replay = []
  bg.follow(h.dir, (m) => replay.push(m))
  assert(replay.at(-1).backgroundDone)
  assert.equal(replay.at(-1).busy, false)
})
test('Metin görevi maliyet sınırında API çağrısından önce durur', async (t) => {
  const root = scratch(t),
    storage = scratch(t)
  const h = await bg.launch(storage, {
    root,
    task: { request: 'test' },
    steps: stages('code', ''),
    key: 'dummy',
    costLimit: 0,
  })
  for (let i = 0; i < 100 && !bg.read(h.dir).done; i++)
    await new Promise((r) => setTimeout(r, 50))
  assert.match(bg.read(h.dir).status, /harcama/)
})
test('Eski görev kimliği yeni görevi iptal etmez ve canlı olaylar çoğalmaz', async (t) => {
  const root = scratch(t),
    storage = scratch(t)
  const dir = bg.location(storage, root)
  fileApi.mkdirSync(dir, { recursive: true })
  const s = { id: 'live', pid: process.pid, events: [{ log: 'a' }] }
  const store = () =>
    fileApi.writeFileSync(pathApi.join(dir, 'latest.json'), JSON.stringify(s))
  store()
  let seen = []
  const done = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Olay bekleme süresi bitti')),
      4000,
    )
    const stop = bg.follow(dir, (m) => {
      if (m.log) seen.push(m.log)
      if (m.backgroundDone) {
        clearTimeout(timeout)
        resolve()
      }
    })
    t.after(stop)
  })
  bg.cancel(dir, 'old')
  assert(!fileApi.existsSync(pathApi.join(dir, 'live.cancel')))
  s.events.push({ log: 'b' })
  s.done = true
  store()
  await done
  assert.deepEqual(seen, ['a', 'b'])
})
test('Yeniden açılışta metin akışı bitmiş modeli tekrar çağırmaz', async () => {
  const prior = [{ role: 'Plan', answer: 'ilk sonuç' }],
    requested = []
  await run(
    stages('team', ''),
    {},
    'fake',
    new AbortController().signal,
    () => {},
    async (url, opts) => {
      const body = JSON.parse(opts.body)
      requested.push(body.model)
      assert(body.messages[1].content.includes('ilk sonuç'))
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
      }
    },
    prior,
  )
  assert.deepEqual(
    requested,
    stages('team', '')
      .slice(1)
      .map((s) => s.model),
  )
})
test('Kesilen görev kimliği ve maliyet sınırı korunur, anahtar ve çift başlatma denetlenir', async (t) => {
  const root = scratch(t),
    storage = scratch(t),
    key = 'local-example-123'
  const h = await bg.launch(storage, {
    root,
    key,
    args: ['/bin/sleep', '1'],
    task: { testFirst: true, request: 'test-only' },
    persist: true,
    config: {},
    costLimit: 0,
  })
  const waitFor = async (pred) => {
    for (let i = 0; i < 120; i++) {
      const s = bg.read(h.dir)
      if (pred(s)) return s
      await new Promise((r) => setTimeout(r, 40))
    }
    throw Error('Bekleme süresi aşıldı')
  }
  await waitFor((s) => s.phase === 'test')
  assert(!JSON.stringify(bg.read(h.dir)).includes(key))
  process.kill(h.pid, 'SIGTERM')
  await waitFor((s) => s.suspended)
  assert((await bg.recover(storage, 'wrong'))[0].error)
  const [r] = await bg.recover(storage, key)
  assert.equal(h.id, r.id)
  assert.notEqual(h.pid, r.pid)
  assert.equal((await bg.recover(storage, key)).length, 0)
  const s = await waitFor((s) => s.done)
  assert.equal(s.restarts, 1)
  assert(!s.capsule)
  assert.equal(bg.pending(storage).length, 0)
  assert(s.events.some((e) => e.exitCode === 0))
  assert.match(s.status, /harcama/)
})
test('Kesintiden önce tamamlanan uzman ve plan tekrarlanmaz', async (t) => {
  const root = scratch(t)
  const seen = []
  const resume = {
    phase: 'expert',
    spec: { plan: 'done', jobs: [{ role: 'code', task: 'yaz' }] },
    index: 1,
    edits: [{ rel: 'new.js', src: 'module.exports=1' }],
    calls: 5,
    attempts: 1,
    history: [{ answer: 'önceki iş' }],
  }
  const { agent } = require('./agent')
  const reason = await agent({
    root,
    task: { request: 'örnek' },
    key: 'fake',
    config: {},
    resume,
    signal: new AbortController().signal,
    emit: () => {},
    checkpoint: (c) => seen.push(c.phase),
    apply: async (changes) => {
      assert.equal(changes.length, 1)
      return bg.applyFiles(root, changes)
    },
    test: async () => ({ code: 0, output: '1 passed' }),
    request: async (url, opt) => {
      const body = JSON.parse(opt.body)
      assert(body.model.includes('claude'))
      assert(body.messages[1].content.includes('önceki iş'))
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
      }
    },
  })
  assert.equal(reason, 'Test komutu başarılı.')
  assert.deepEqual(seen, ['apply', 'test', 'ready', 'review'])
  assert.equal(
    fileApi.readFileSync(pathApi.join(root, 'new.js'), 'utf8'),
    'module.exports=1',
  )
})
test('Dışarıdan değiştirilen proje üzerinde kaydedilmiş görev yürütülmez', async (t) => {
  const root = scratch(t),
    storage = scratch(t),
    key = 'key-sentinel'
  const file = pathApi.join(root, 'file.js')
  fileApi.writeFileSync(file, 'before')
  const h = await bg.launch(storage, {
    root,
    key,
    args: ['/bin/sleep', '3'],
    task: { testFirst: true, request: 'local' },
    persist: true,
    config: {},
    costLimit: 0,
  })
  const wait = async (pred) => {
    for (let i = 0; i < 150; i++) {
      const s = bg.read(h.dir)
      if (pred(s)) return s
      await new Promise((r) => setTimeout(r, 40))
    }
    throw Error('Bekleme süresi aşıldı')
  }
  await wait((s) => s.phase === 'test')
  process.kill(h.pid, 'SIGTERM')
  await wait((s) => s.suspended)
  fileApi.writeFileSync(file, 'after')
  await bg.recover(storage, key)
  const s = await wait((s) => s.done)
  assert.match(s.status, /dışarıdan değişti/)
  assert.equal(fileApi.readFileSync(file, 'utf8'), 'after')
  assert.equal(s.events.filter((e) => e.resumed).length, 0)
})

test('Bulut değişiklikleri çakışmada korunur ve tekrar eşitleme güvenlidir', async () => {
  const cloud = require('./cloud'),
    a = require('./agent'),
    fs = require('node:fs'),
    p = require('node:path')
  const storage = fs.mkdtempSync(p.join(require('os').tmpdir(), 'yx-sync-'))
  try {
    const root = p.join(fs.realpathSync(storage), 'project')
    fs.mkdirSync(root)
    const write = (file, src) => fs.writeFileSync(p.join(root, file), src)
    write('a.js', 'old')
    write('b.js', 'base')
    const job = cloud.prepare(storage, root, [...a.scan(root)])
    const result = {
      done: true,
      reason: 'Test komutu başarılı.',
      tests: [{ code: 0, output: 'pass 1' }],
      patch: [
        ['a.js', 'fixed'],
        ['nested/c.js', 'new'],
      ],
    }
    assert.throws(() => cloud.merge(job, result, () => true))
    assert.throws(() => cloud.merge(job, { ...result, tests: [{ code: 1 }] }))
    assert.throws(() =>
      cloud.merge(job, { ...result, patch: [['a.test.js', 'x']] }),
    )
    assert.throws(() =>
      cloud.merge(job, { ...result, patch: [['../oops.js', 'x']] }),
    )
    write('b.js', 'mine')
    assert.throws(() => cloud.merge(job, result))
    assert.equal(a.scan(root).get('a.js'), 'old')
    write('b.js', 'base')
    assert.equal(cloud.merge(job, result), 2)
    assert.equal(cloud.merge(job, result), 0)
    write('a.js', 'my local changes')
    await cloud.poll(
      storage,
      () => {},
      () => false,
      async () => JSON.stringify(result),
    )
    assert.equal(a.scan(root).get('a.js'), 'my local changes')
    assert.equal(
      JSON.parse(
        fs.readFileSync(p.join(storage, 'cloud', job.id, 'report.json')),
      ).failed,
      true,
    )
  } finally {
    fs.rmSync(storage, { recursive: true, force: true })
  }
})

test('Bulut npm kilidini aktarır, betikleri dışarıda bırakır ve kilit değişirse eşitlemez', async () => {
  const npm = require('./npm-cloud'),
    cloud = require('./cloud'),
    fs = require('node:fs'),
    p = require('node:path')
  const dir = fs.realpathSync(
    fs.mkdtempSync(p.join(require('os').tmpdir(), 'yx-ci-')),
  )
  try {
    const pkg = JSON.stringify({
      scripts: { postinstall: 'false' },
      dependencies: { x: '1.2.3' },
    })
    const entry = {
      version: '1.2.3',
      resolved: 'https://registry.npmjs.org/x/-/x-1.2.3.tgz',
      integrity: 'sha512-' + 'A'.repeat(86) + '==',
    }
    const raw = (x) =>
      JSON.stringify({
        lockfileVersion: 3,
        packages: { '': {}, 'node_modules/x': x },
      })
    const lock = raw(entry)
    assert.equal(npm.manifest(pkg, lock).pkg.scripts, undefined)
    assert.throws(() => npm.manifest(pkg))
    for (const change of [
      { resolved: 'file:local' },
      { link: true },
      { integrity: '' },
      { resolved: 'https://invalid.invalid/x.tgz' },
    ])
      assert.throws(() => npm.manifest(pkg, raw({ ...entry, ...change })))
    fs.writeFileSync(p.join(dir, 'package-lock.json'), lock)
    const id = await cloud.submit(
      dir,
      { root: dir, key: 'dummy' },
      [['package.json', pkg]],
      async (op, id, input) => {
        assert.equal(input.lock, lock)
        return id
      },
    )
    const pending = fs.readFileSync(p.join(dir, 'cloud', id, 'pending'), 'utf8')
    assert(!pending.includes('dummy'))
    fs.writeFileSync(p.join(dir, 'package-lock.json'), lock + ' ')
    assert.throws(
      () =>
        cloud.merge(JSON.parse(pending), {
          done: true,
          reason: 'Test komutu başarılı.',
          tests: [{ code: 0, output: 'pass 1' }],
          patch: [],
        }),
      /package-lock/,
    )
  } finally {
    fs.rmSync(dir, { force: true, recursive: true })
  }
})

test('Cloud host is explicit and pinned per job', async () => {
  const c = require('./cloud'),
    fs = require('node:fs'),
    p = require('node:path')
  for (const h of ['', undefined, '-oProxyCommand=bad', 'x y', 'x;echo', 'a/b'])
    assert.throws(() => c.validateHost(h))
  const dir = fs.realpathSync(
    fs.mkdtempSync(p.join(require('os').tmpdir(), 'yx-host-')),
  )
  try {
    const calls = []
    const transport = async (op, id, payload, host) => {
      calls.push([op, host])
      if (op === 'submit') return id
      return JSON.stringify({
        done: true,
        reason: 'Test komutu başarılı.',
        patch: [],
        tests: [{ code: 0, output: 'pass 1' }],
      })
    }
    await c.submit(
      dir,
      { host: 'example-1', root: dir, key: 'dummy' },
      [],
      transport,
    )
    await c.poll(
      dir,
      () => {},
      () => false,
      transport,
    )
    assert.deepEqual(calls, [
      ['submit', 'example-1'],
      ['status', 'example-1'],
      ['clean', 'example-1'],
    ])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
