// Installed under a root-owned directory. Only fixed commands run in the broker.
const fs = require('node:fs'),
  net = require('node:net'),
  path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const [mode, id] = process.argv.slice(2)
if (!/^[a-f0-9]{32}$/.test(id)) throw Error('id')
const base = __dirname + '/jobs/' + id,
  socket = '/run/yahux-' + id + '.sock',
  unit = 'yahux-' + id
const env = [
  '-p',
  'DynamicUser=yes',
  '-p',
  'ProtectHome=yes',
  '-p',
  'PrivateTmp=yes',
  '-p',
  'PrivateDevices=yes',
  '-p',
  'ProtectProc=invisible',
  '-p',
  'NoNewPrivileges=yes',
  '-p',
  'MemoryMax=650M',
  '-p',
  'MemorySwapMax=0',
  '-p',
  'CPUQuota=100%',
  '-p',
  'TasksMax=80',
  '-p',
  'LimitCORE=0',
  '-p',
  'ProtectSystem=strict',
  '-p',
  'CapabilityBoundingSet=',
  '-p',
  'RestrictNamespaces=yes',
  '-p',
  'ProtectKernelTunables=yes',
]
const args = ['--quiet', '--collect', '--wait', '--pipe', ...env]

function save(data) {
  fs.writeFileSync(base + '/tmp', JSON.stringify(data), { mode: 0o600 })
  fs.renameSync(base + '/tmp', base + '/state')
  if (fs.existsSync(__dirname + '/jobs/dashboard/history')) {
    try {
      require('./dashboard/summary.cjs').record(id, data)
    } catch {
      /* optional telemetry */
    }
  }
}
async function read(s) {
  let buf = ''
  s.setEncoding('utf8')
  for await (const c of s) {
    buf += c
    if (buf.length > 80000000) throw Error('limit')
  }
  return buf
}
function project(files) {
  const root = fs.mkdtempSync('/tmp/yahux-project-')
  for (const [rel, src] of files) {
    if (!require('./agent').safe(rel)) throw Error('path')
    const f = path.join(root, rel)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, src, { flag: 'wx' })
  }
  process.chdir(root)
  return root
}
async function main() {
  if(mode==='mobile'){
   const input=await read(process.stdin)
   if(input.length>2048)throw Error('limit')
   const result=require('./dashboard/mobile.cjs').rpc(JSON.parse(input))
   process.stdout.write(JSON.stringify(result))
   return
  }
  if (mode === 'submit') {
    if (process.argv[4] !== 'isolated') {
      const run = spawnSync(
        '/usr/bin/systemd-run',
        [
          '--quiet',
          '--collect',
          '--wait',
          '--pipe',
          '-p',
          'MemorySwapMax=0',
          '-p',
          'LimitCORE=0',
          '-p',
          'RuntimeMaxSec=50',
          '/usr/bin/node',
          __filename,
          'submit',
          id,
          'isolated',
        ],
        { stdio: 'inherit' },
      )
      process.exitCode = run.status ?? 1
      return
    }
    process.umask(0o077)
    const input = await read(process.stdin)
    JSON.parse(input)
    fs.mkdirSync(base, { mode: 0o700 })
    save({ status: 'Başlatılıyor' })
    const timer = setTimeout(() => process.exit(2), 20000)
    const server = net.createServer((c) => {
      server.close()
      c.end(input.trim())
      c.once('data', () => {
        clearTimeout(timer)
        console.log(id)
      })
    })
    server.listen(socket, () => {
      const r = spawnSync('/usr/bin/systemd-run', [
        '--quiet',
        '--collect',
        '--unit=' + unit,
        '-p',
        'RuntimeMaxSec=1850',
        '-p',
        'LimitCORE=0',
        '-p',
        'MemoryMax=256M',
        '-p',
        'MemorySwapMax=0',
        '/usr/bin/node',
        __filename,
        'broker',
        id,
      ])
      if (r.status !== 0) process.exit(3)
    })
  } else if (mode === 'status') {
    if (!fs.existsSync(base + '/state')) return console.log('null')
    const state = JSON.parse(fs.readFileSync(base + '/state'))
    if (
      !state.done &&
      Date.now() - fs.statSync(base + '/state').mtimeMs > 30000 &&
      spawnSync('systemctl', ['is-active', '--quiet', unit]).status !== 0
    )
      save({ done: true, error: 'Sunucudaki görev durdu.' })
    process.stdout.write(fs.readFileSync(base + '/state'))
  } else if (mode === 'clean') {
    if (JSON.parse(fs.readFileSync(base + '/state')).done)
      fs.rmSync(base, { recursive: true })
  } else if (mode === 'broker') {
    const c = net.connect({ path: socket, allowHalfOpen: true })
    const input = await new Promise((resolve, reject) => {
      let text = ''
      c.setEncoding('utf8')
      c.on('data', (d) => (text += d))
      c.on('end', () => resolve(text))
      c.on('error', reject)
    })
    c.end('ok')
    const payload = JSON.parse(input)
    const pkg = new Map(payload.files).get('package.json')
    let archive = Buffer.alloc(0),
      installation
    if (pkg || payload.lock) {
      save({ status: 'npm ci · paketler kuruluyor' })
      const started = Date.now()
      const install = spawnSync(
        '/usr/bin/systemd-run',
        [
          ...args,
          '-p',
          'RuntimeMaxSec=180',
          '/usr/bin/node',
          __filename,
          'install',
          id,
        ],
        {
          input: JSON.stringify({ pkg, lock: payload.lock }),
          timeout: 190000,
          maxBuffer: 32000000,
        },
      )
      if (install.status !== 0) {
        save({
          done: true,
          error:
            'npm ci başarısız. Kilit dosyasını, paketleri ve npm erişimini denetle.',
        })
        return
      }
      archive = install.stdout
      if (archive.length)
        installation = {
          command: 'npm ci --ignore-scripts',
          bytes: archive.length,
          started,
          finished: Date.now(),
          packages: Object.keys(JSON.parse(payload.lock).packages).length - 1,
        }
    }
    delete payload.lock
    const w = spawn(
      '/usr/bin/systemd-run',
      [
        ...args,
        '-p',
        'RuntimeMaxSec=1800',
        __dirname + '/bin/node',
        __filename,
        'worker',
        id,
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    )
    w.stdin.on('error', () => {})
    w.stdin.write(JSON.stringify(payload) + '\n')
    let done = false
    for await (const line of require('node:readline').createInterface({
      input: w.stdout,
    })) {
      const msg = JSON.parse(line)
      if (msg.files) {
        const t = spawnSync(
          '/usr/bin/systemd-run',
          [
            ...args,
            '-p',
            'PrivateNetwork=yes',
            '-p',
            'RestrictAddressFamilies=AF_UNIX',
            '-p',
            'RuntimeMaxSec=120',
            '/usr/bin/node',
            __filename,
            'test',
            id,
          ],
          {
            input: Buffer.concat([
              Buffer.from(JSON.stringify(msg.files) + '\n'),
              archive,
            ]),
            encoding: 'utf8',
            maxBuffer: 1000000,
            timeout: 130000,
          },
        )
        const output = ((t.stdout || '') + (t.stderr || '')).slice(-6000)
        w.stdin.write(
          JSON.stringify({ code: t.status, output, timed: !!t.error }) + '\n',
        )
      } else {
        save({ ...msg, installation })
        if (msg.done) {
          done = true
          w.stdin.end()
          break
        }
      }
    }
    if (!done) save({ done: true, error: 'Bulut çalışanı durdu.' })
  } else if (mode === 'install') {
    const { pkg, lock } = JSON.parse(await read(process.stdin))
    const manifest = require('./npm-cloud').manifest(pkg, lock)
    if (!manifest || !manifest.count) return
    const root = fs.mkdtempSync('/tmp/yahux-npm-')
    fs.writeFileSync(root + '/package.json', JSON.stringify(manifest.pkg))
    fs.writeFileSync(root + '/package-lock.json', manifest.raw)
    const ci = spawnSync(
      '/usr/bin/npm',
      [
        'ci',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--no-update-notifier',
        '--fetch-retries=1',
        '--registry=https://registry.npmjs.org',
      ],
      {
        cwd: root,
        env: { PATH: '/usr/bin:/bin', HOME: root },
        stdio: 'ignore',
      },
    )
    if (ci.status !== 0) throw Error('npm')
    const packed = spawnSync('/usr/bin/tar', ['-czf', '-', 'node_modules'], {
      cwd: root,
      stdio: ['ignore', 'inherit', 'ignore'],
    })
    if (packed.status !== 0) throw Error('tar')
  } else if (mode === 'test') {
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    const buf = Buffer.concat(chunks),
      boundary = buf.indexOf(10)
    const root = project(JSON.parse(buf.subarray(0, boundary).toString()))
    if (buf.length > boundary + 1) {
      const unpack = spawnSync(
        '/usr/bin/tar',
        ['-xzf', '-', '--no-same-owner'],
        { cwd: root, input: buf.subarray(boundary + 1) },
      )
      if (unpack.status !== 0) throw Error('dependencies')
    }
    const r = spawnSync('/usr/bin/node', ['--test'], {
      cwd: root,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    process.exitCode = r.status ?? 1
  } else if (mode === 'worker') {
    const lines = require('node:readline').createInterface({
      input: process.stdin,
    })
    const iterator = lines[Symbol.asyncIterator]()
    const next = async () => JSON.parse((await iterator.next()).value)
    const { files, key, config, task, verify } = await next(),
      root = project(files)
    const { agent, scan, outcome } = require('./agent')
    const state = {
      started: Date.now(),
      calls: [],
      tests: [],
      cost: 0,
      events: [],
    }
    const send = (obj) => console.log(JSON.stringify(obj))
    let passed = false
    try {
      if (verify) {
        require('./background').applyFiles(
          root,
          verify.map(([rel, src]) => ({
            rel,
            src,
            old: new Map(files).get(rel),
          })),
        )
        send({ files: [...scan(root)] })
        const test = await next()
        state.tests.push(test)
        state.reason = outcome(test)
        passed = state.reason === 'Test komutu başarılı.'
      } else
        state.reason = await agent({
          root,
          task,
          key,
          config,
          signal: AbortSignal.timeout(1780000),
          testFirst: task.testFirst,
          request: async (url, opts) => {
            if (state.cost >= 0.35) throw Error('Bütçe sınırı')
            const r = await fetch(url, opts)
            state.calls.push([
              JSON.parse(opts.body).model,
              r.status,
              Date.now(),
            ])
            return r
          },
          emit: (e) => {
            if (Number.isFinite(e.cost)) {
              state.cost += e.cost
              const call = state.calls.at(-1)
              if (call) call[3] = e.cost
            }
            if (e.status)
              state.events.push([Date.now(), e.status.slice(0, 180)])
            if (e.status) state.status = e.status
            send(state)
          },
          apply: (changes) => require('./background').applyFiles(root, changes),
          test: async () => {
            state.status = 'Testler çalışıyor'
            state.events.push([Date.now(), state.status])
            send(state)
            send({ files: [...scan(root)] })
            const result = await next()
            state.tests.push(result)
            passed = outcome(result) === 'Test komutu başarılı.'
            state.status = passed ? 'Testler geçti' : 'Test başarısız'
            state.events.push([Date.now(), state.status])
            send(state)
            return result
          },
        })
      const before = new Map(files)
      if (passed && state.reason === 'Test komutu başarılı.')
        state.patch = [...scan(root)].filter(
          ([rel, src]) => before.get(rel) !== src,
        )
    } catch (e) {
      state.error = String(e.message)
        .replaceAll(key || '\0', '***')
        .slice(0, 300)
    }
    send({ ...state, done: true, finished: Date.now() })
    lines.close()
    process.stdin.destroy()
  }
}
main().catch(() => {
  if (mode === 'worker') process.stdin.destroy()
  if (mode === 'broker') save({ done: true, error: 'Sunucu işlemi başarısız.' })
  process.exitCode = 1
})
