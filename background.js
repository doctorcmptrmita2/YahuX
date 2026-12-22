// A single detached process owns each active workspace job. The host only follows its journal.
const fs = require('node:fs'),
  p = require('node:path'),
  crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const runtime = require('./runtime')
let session
try {
  session = require('node:child_process')
    .execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    .trim()
} catch {}
function seal(key, id, dir, data) {
  const iv = crypto.randomBytes(12)
  const k = crypto.hkdfSync('sha256', key, id, 'YahuX resume v1', 32)
  const c = crypto.createCipheriv('aes-256-gcm', k, iv)
  c.setAAD(Buffer.from(dir))
  return Buffer.concat([
    iv,
    c.update(JSON.stringify(data), 'utf8'),
    c.final(),
    c.getAuthTag(),
  ]).toString('base64')
}
function unseal(key, id, dir, capsule) {
  const b = Buffer.from(capsule, 'base64')
  const k = crypto.hkdfSync('sha256', key, id, 'YahuX resume v1', 32)
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12))
  d.setAAD(Buffer.from(dir))
  d.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]))
}
function pending(storage) {
  const base = p.join(storage, 'jobs')
  if (!fs.existsSync(base)) return []
  return fs
    .readdirSync(base)
    .filter((n) => /^[0-9a-f]{64}$/.test(n))
    .map((n) => p.join(base, n))
    .filter((dir) => fs.existsSync(p.join(dir, 'pending')))
}
async function recover(storage, key) {
  const jobs = []
  for (const dir of pending(storage)) {
    try {
      const s = read(dir)
      if (!s?.capsule || s.done) {
        fs.rmSync(p.join(dir, 'pending'), { force: true })
        continue
      }
      if (active(s)) continue
      if (fs.existsSync(p.join(dir, s.id + '.cancel'))) {
        finish(dir, s, 'Görev durduruldu.')
        continue
      }
      if (!key) throw Error('OpenRouter anahtarı yok.')
      const data = unseal(key, s.id, dir, s.capsule)
      if (data.id !== s.id || location(storage, data.job.root) !== dir)
        throw Error('Proje konumu değişti.')
      if (data.restarts >= 5) {
        finish(dir, s, 'Otomatik devam sınırına ulaşıldı.')
        continue
      }
      jobs.push(await launch(storage, { ...data.job, key }, s.id))
    } catch (e) {
      jobs.push({ dir, error: e.message })
    }
  }
  return jobs
}
function finish(dir, s, status) {
  s.done = true
  s.finished = Date.now()
  s.status = status
  delete s.capsule
  save(dir, s)
  fs.rmSync(p.join(dir, 'pending'), { force: true })
  fs.rmSync(p.join(dir, s.id + '.cancel'), { force: true })
}
function location(storage, root) {
  return p.join(
    storage,
    'jobs',
    crypto.createHash('sha256').update(fs.realpathSync(root)).digest('hex'),
  )
}
function read(dir) {
  try {
    return JSON.parse(fs.readFileSync(p.join(dir, 'latest.json'), 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return null
  }
}
function save(dir, state) {
  const tmp = p.join(dir, state.id + '.tmp')
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flush: true })
  fs.renameSync(tmp, p.join(dir, 'latest.json'))
}
function active(state) {
  if (!state || state.done) return false
  if (state.session && session && state.session !== session) return false
  if (state.suspended) return false
  if (!state.pid) return Date.now() - state.started < 30000
  try {
    process.kill(state.pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}
function cancel(dir, id) {
  const s = read(dir)
  if (s?.id === id && !s.done && !active(s)) {
    finish(dir, s, 'Görev durduruldu.')
    return
  }
  if (s?.id === id && active(s))
    fs.writeFileSync(p.join(dir, id + '.cancel'), '', { mode: 0o600 })
}
async function launch(storage, job, resumeId) {
  const dir = location(storage, job.root)
  if (!job.key || typeof job.key !== 'string')
    throw Error('OpenRouter anahtarı gerekli.')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = p.join(dir, 'launch')
  const existing = fs.statSync(lock, { throwIfNoEntry: false })
  if (existing && Date.now() - existing.mtimeMs > 60000 && !active(read(dir))) {
    try {
      fs.rmdirSync(lock)
    } catch {}
  }
  try {
    fs.mkdirSync(lock)
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('Görev başlatılıyor.')
    throw e
  }
  try {
    const prev = read(dir)
    if (active(prev)) throw Error('Projede çalışan bir arka plan görevi var.')
    if (!resumeId && prev?.capsule && !prev.done)
      throw Error('Bekleyen görev var. Önce devam ettir veya durdur.')
    if (resumeId && (!prev || prev.id !== resumeId || prev.done))
      throw Error('Görev değişti.')
    const state = resumeId
      ? prev
      : {
          id: crypto.randomUUID(),
          started: Date.now(),
          events: [],
          done: false,
        }
    const { key, ...payload } = job
    let data
    if (job.persist) {
      data = resumeId
        ? unseal(key, state.id, dir, state.capsule)
        : {
            job: payload,
            id: state.id,
            restarts: 0,
            calls: 0,
            cost: 0,
            used: 0,
            checkpoint: {},
          }
      if (resumeId) {
        data.restarts++
        state.cost = data.cost
      }
      state.capsule = seal(key, state.id, dir, data)
      fs.writeFileSync(p.join(dir, 'pending'), state.id, {
        mode: 0o600,
        flush: true,
      })
    }
    delete state.status
    state.suspended = false
    state.session = session
    state.pid = null
    state.restarts = data?.restarts || 0
    save(dir, state)
    const child = spawn(
      p.join(runtime, 'bin/node'),
      [p.join(__dirname, 'background.js')],
      {
        cwd: runtime,
        detached: true,
        stdio: ['pipe', 'ignore', 'ignore'],
        env: {
          PATH: process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin',
          HOME: process.env.HOME,
          LANG: process.env.LANG || 'en_US.UTF-8',
          TMPDIR: process.env.TMPDIR,
        },
      },
    )
    try {
      await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.stdin.on('error', reject)
        child.once('spawn', () => {
          try {
            state.pid = child.pid
            save(dir, state)
            child.stdin.end(
              JSON.stringify({ ...job, dir, id: state.id, data }),
              (error) => (error ? reject(error) : resolve()),
            )
          } catch (e) {
            child.stdin.destroy()
            reject(e)
          }
        })
      })
      child.unref()
      return { dir, id: state.id, pid: state.pid }
    } catch (e) {
      finish(dir, state, 'Başlatılamadı.')
      throw e
    }
  } finally {
    fs.rmdirSync(lock)
  }
}
function follow(dir, send) {
  let id,
    offset = 0,
    timer,
    stopped = false
  function stop() {
    clearInterval(timer)
    stopped = true
  }
  function tick() {
    try {
      const s = read(dir)
      if (!s) {
        stop()
        send({ busy: false, backgroundDone: true, status: 'Kayıt kaldırıldı.' })
        return
      }
      if (s.id !== id) {
        id = s.id
        offset = 0
        send({ background: id, busy: !s.done, started: s.started })
      }
      for (; offset < s.events.length; offset++) {
        const { time, ...msg } = s.events[offset]
        send(msg)
      }
      if (s.done || !active(s)) {
        send({
          busy: false,
          backgroundDone: true,
          status: s.status || 'Arka plan süreci beklenmedik şekilde durdu.',
        })
        stop()
      }
    } catch (e) {
      stop()
      send({
        busy: false,
        backgroundDone: true,
        status: 'Görev kaydı okunamadı.',
      })
    }
  }
  tick()
  if (!stopped) timer = setInterval(tick, 550)
  return stop
}
function applyFiles(root, changes) {
  const { check } = require('./agent')
  const files = changes.map((c) => {
    check(root, c.rel, c.old)
    const dest = p.join(root, c.rel)
    return { ...c, dest }
  })
  for (const c of files) {
    check(root, c.rel, c.old)
    fs.mkdirSync(p.dirname(c.dest), { recursive: true })
    const tmp = p.join(p.dirname(c.dest), '.yahux-' + crypto.randomUUID())
    try {
      const mode =
        c.old === undefined ? 0o644 : fs.statSync(c.dest).mode & 0o777
      fs.writeFileSync(tmp, c.src, { mode, flag: 'wx' })
      check(root, c.rel, c.old)
      if (c.old === undefined) fs.linkSync(tmp, c.dest)
      else fs.renameSync(tmp, c.dest)
    } finally {
      fs.rmSync(tmp, { force: true })
    }
  }
  return true
}
async function work({
  dir,
  id,
  key,
  root,
  task,
  config,
  args,
  steps,
  costLimit = 0.35,
  data,
}) {
  const { agent, terminal } = require('./agent')
  const state = read(dir)
  if (state?.id !== id || state.pid !== process.pid || state.done) return
  process.umask(0o022)
  const ac = new AbortController(),
    signal = ac.signal
  const stopFile = p.join(dir, id + '.cancel')
  const timer = setInterval(() => {
    if (fs.existsSync(stopFile)) ac.abort()
  }, 250)
  const left = 30 * 60 * 1000 - (data?.used || 0)
  const deadline = setTimeout(() => ac.abort(), Math.max(1, left))
  let clock = Date.now(),
    interrupted = false
  const suspend = () => {
    interrupted = true
    ac.abort()
  }
  if (data) {
    process.once('SIGTERM', suspend)
    process.once('SIGHUP', suspend)
  }
  const commit = () => {
    if (data) {
      data.used += Math.max(0, Date.now() - clock)
      clock = Date.now()
      data.cost = state.cost || 0
      state.capsule = seal(key, id, dir, data)
    }
    save(dir, state)
  }
  function manifest(folder) {
    return Object.fromEntries(
      [...require('./agent').scan(folder)].map(([file, src]) => [
        file,
        crypto.createHash('sha256').update(src).digest('hex'),
      ]),
    )
  }
  const checkpoint = (cp) => {
    if (!data) return
    if (!steps) data.manifest = manifest(root)
    data.checkpoint = JSON.parse(JSON.stringify(cp))
    state.phase = cp.phase
    commit()
  }
  const clean = (s) =>
    s.replaceAll(key, '[anahtar]').replace(/sk-or-[\w-]+/g, '[anahtar]')
  const emit = (m) => {
    state.events.push(
      JSON.parse(
        JSON.stringify({ time: Date.now(), ...m }, (k, v) =>
          typeof v === 'string' ? clean(v) : v,
        ),
      ),
    )
    if (typeof m.cost === 'number') state.cost = (state.cost || 0) + m.cost
    commit()
  }
  const request = async (url, opts) => {
    if ((state.cost ?? 0) >= costLimit)
      throw Error('Bildirilen harcama sınırına ulaşıldı.')
    if (url !== 'https://openrouter.ai/api/v1/chat/completions')
      throw Error('Geçersiz adres.')
    if (data) {
      if (data.calls >= 24) throw Error('24 çağrı sınırına ulaşıldı.')
      data.calls++
      commit()
    }
    let r
    for (let i = 0; ; i++) {
      try {
        r = await fetch(url, opts)
        break
      } catch (e) {
        if (
          !data?.restarts ||
          i >= 5 ||
          opts.signal.aborted ||
          !['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN'].includes(
            e.cause?.code,
          )
        )
          throw e
        emit({ status: 'Ağ bekleniyor…' })
        await require('node:timers/promises').setTimeout(5000, undefined, {
          signal: opts.signal,
        })
      }
    }
    if (!r.ok) return r
    const response = await r.json()
    emit({
      modelCall: response.model || JSON.parse(opts.body).model,
      finish: response.choices?.[0]?.finish_reason,
      http: r.status,
    })
    return { ok: true, json: async () => response }
  }
  try {
    if (fs.existsSync(stopFile) || left <= 0) {
      ac.abort()
      signal.throwIfAborted()
    }
    if (data?.restarts && data.manifest) {
      const current = manifest(root)
      const applying = new Set(
        (data.checkpoint.phase === 'apply' ? data.checkpoint.changes : []).map(
          (c) => c.rel,
        ),
      )
      for (const rel of new Set([
        ...Object.keys(current),
        ...Object.keys(data.manifest),
      ])) {
        if (!applying.has(rel) && current[rel] !== data.manifest[rel])
          throw Error('Proje dışarıdan değişti. Otomatik devam durdu: ' + rel)
      }
    }
    if (data?.restarts)
      emit({
        status: 'Görev kaldığı aşamadan devam ediyor.',
        log: 'Devam · ' + (state.phase || 'başlangıç') + ' · ' + data.restarts,
        resumed: true,
      })
    else
      emit({
        label: 'Arka plan görevi',
        model: p.basename(root),
        answer: task.request,
        status: 'Arka planda çalışıyor',
      })
    if (steps) {
      await require('./engine').run(
        steps,
        task,
        key,
        signal,
        emit,
        request,
        data?.checkpoint.prior,
        checkpoint,
      )
      state.status = 'Tamamlandı.'
      return
    }
    state.status = await agent({
      root,
      task,
      config,
      key,
      request,
      signal,
      emit,
      testFirst: task.testFirst,
      resume: { ...data?.checkpoint, calls: data?.calls || 0 },
      checkpoint,
      apply: async (changes, attempt, replay) => {
        signal.throwIfAborted()
        const todo = replay
          ? changes.filter((c) => {
              try {
                require('./agent').check(root, c.rel, c.src)
                return false
              } catch {
                return true
              }
            })
          : changes
        applyFiles(root, todo)
        emit({
          label: 'Kaydedildi',
          model: 'YahuX',
          answer: changes.map((c) => c.rel).join('\n'),
        })
        return true
      },
      test: async (round) => {
        emit({ status: 'Arka planda test · ' + round, log: args.join(' ') })
        const result = await terminal(root, args, signal, () => {})
        emit({
          label: 'Test ' + round,
          model: 'Çıkış kodu ' + result.code,
          answer: result.output || '(çıktı yok)',
          exitCode: result.code,
        })
        return result
      },
    })
  } catch (e) {
    state.status = signal.aborted
      ? 'Görev durduruldu.'
      : clean(e.message || 'Görev başarısız.')
  } finally {
    clearInterval(timer)
    clearTimeout(deadline)
    if (interrupted && !fs.existsSync(stopFile)) {
      state.suspended = true
      state.status = 'Oturum açıldığında devam edecek.'
      state.pid = null
      commit()
    } else finish(dir, state, state.status)
  }
}
if (require.main === module) {
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (s) => {
    input += s
  })
  process.stdin.on('end', async () => {
    try {
      const job = JSON.parse(input)
      input = ''
      await work(job)
    } catch {
      process.exitCode = 1
    }
  })
}
module.exports = {
  recover,
  pending,
  location,
  read,
  active,
  launch,
  cancel,
  follow,
  applyFiles,
}
