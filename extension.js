const v = require('vscode'),
  fs = require('node:fs'),
  crypto = require('node:crypto')
const { roles, stages, run } = require('./engine')
const win = v.window,
  secret = 'yahux.openrouter'
const bg = require('./background')
function activate(ctx) {
  const storage = ctx.globalStorageUri.fsPath
  let observed, unsubscribe
  function detach() {
    unsubscribe?.()
    unsubscribe = undefined
    observed = undefined
  }
  function watch(dir) {
    detach()
    const state = bg.read(dir)
    if (!state) return
    if (bg.active(state)) observed = { dir, id: state.id }
    unsubscribe = bg.follow(dir, (msg) => {
      if (msg.background && msg.busy) observed = { dir, id: msg.background }
      if (msg.backgroundDone) observed = undefined
      send(msg)
    })
  }
  function restore() {
    if (!v.workspace.isTrusted) return
    const candidates = (v.workspace.workspaceFolders || [])
      .filter((f) => f.uri.scheme === 'file' && fs.existsSync(f.uri.fsPath))
      .map((f) => bg.location(storage, f.uri.fsPath))
      .map((dir) => ({ dir, state: bg.read(dir) }))
      .filter((x) => x.state)
    candidates.sort(
      (a, b) =>
        Number(bg.active(b.state)) - Number(bg.active(a.state)) ||
        b.state.started - a.state.started,
    )
    if (candidates.length) watch(candidates[0].dir)
  }
  const cloud = require('./cloud')
  const mobile = require('./mobile')
  let checking = false,
    lastWarning = ''
  async function sync() {
    if (checking) return
    checking = true
    try {
      for (const source of [cloud, mobile])
        await source.poll(
          storage,
          (message, failed) => {
            if (failed && lastWarning === message) return
            if (failed) lastWarning = message
            if (failed) win.showWarningMessage(message)
            else win.showInformationMessage(message)
            send({ status: message })
          },
          (root) =>
            v.workspace.textDocuments.some(
              (d) => d.isDirty && d.uri.fsPath.startsWith(root + '/'),
            ),
        )
    } finally {
      checking = false
    }
  }
  cmdCloud()
  function cmdCloud() {
    ctx.subscriptions.push(
      v.commands.registerCommand('yahux.syncCloud', async () => {
        await sync()
        const folder = require('node:path').join(storage, 'cloud')
        if (fs.existsSync(folder))
          return v.commands.executeCommand('revealFileInOS', v.Uri.file(folder))
        win.showInformationMessage('YahuX bulut görevi bulunamadı.')
      }),
    )
    ctx.subscriptions.push(
      v.commands.registerCommand('yahux.linkMobile', async () => {
        try {
          if (!v.workspace.isTrusted) throw Error('Güvenilir bir proje aç.')
          const folders = v.workspace.workspaceFolders || []
          const target =
            folders.length === 1
              ? folders[0]
              : await win.showWorkspaceFolderPick()
          if (!target || target.uri.scheme !== 'file') return
          const root = fs.realpathSync(target.uri.fsPath)
          const host = cloud.validateHost(
            v.workspace.getConfiguration('yahux').get('sshHost'),
          )
          const project = await win.showQuickPick(
            await mobile.request(host, { action: 'list' }),
            { title: 'YahuX · Panel projesini seç' },
          )
          if (!project) return
          const yes = await win.showWarningMessage(
            'Mobil görevler bu klasöre otomatik yazılsın mı?',
            {
              modal: true,
              detail:
                host +
                ' · ' +
                project +
                ' → ' +
                root +
                '\nTestlerden geçen yeni sürümler VDS’de birikir. VS Code açıldığında eşitlenir. Yerel değişiklik varsa eşitleme durur.',
            },
            'Eşleştir',
          )
          if (!yes) return
          await mobile.pair(storage, root, host, project)
          win.showInformationMessage('Mobil eşitleme etkin · ' + project)
        } catch (e) {
          win.showErrorMessage(e.message)
        }
      }),
      v.commands.registerCommand('yahux.unlinkMobile', async () => {
        const choices = mobile
          .links(storage)
          .map((l) => ({ label: l.project, description: l.root, root: l.root }))
        if (!choices.length)
          return win.showInformationMessage('Eşleşmiş mobil proje yok.')
        const selected = await win.showQuickPick(choices, {
          title: 'Yerel otomatik eşitlemeyi durdur',
        })
        if (selected) {
          mobile.unlink(storage, selected.root)
          win.showInformationMessage('Mobil eşitleme durdu.')
        }
      }),
      v.commands.registerCommand('yahux.syncMobile', async () => {
        await sync()
        const folder = require('node:path').join(storage, 'mobile')
        if (fs.existsSync(folder))
          return v.commands.executeCommand('revealFileInOS', v.Uri.file(folder))
        win.showInformationMessage('Önce panel projesini eşleştir.')
      }),
    )
    if (ctx.extensionMode === v.ExtensionMode.Production) {
      const tick = () =>
        sync().catch(() =>
          win.showWarningMessage('YahuX bulut kayıtları okunamadı.'),
        )
      const timer = setInterval(tick, 30000)
      ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
      setTimeout(tick, 1000)
    }
  }
  async function launch(job) {
    if (job.cloud) return cloud.submit(storage, job, job.files)
    const h = await bg.launch(storage, { ...job, persist: true })
    if (panel) watch(h.dir)
    return h
  }

  let panel,
    selection = '',
    running,
    decision
  const send = (m) => panel?.webview.postMessage(m)
  const cmd = (id, fn) =>
    ctx.subscriptions.push(v.commands.registerCommand('yahux.' + id, fn))
  async function key() {
    const k = await win.showInputBox({
      title: 'YahuX · OpenRouter API anahtarı',
      password: true,
      ignoreFocusOut: true,
    })
    if (k?.trim()) {
      await ctx.secrets.store(secret, k.trim())
      send({ status: 'Anahtar kaydedildi.' })
      return k.trim()
    }
  }
  async function wake() {
    if (!bg.pending(storage).length) return
    const jobs = await bg.recover(storage, await ctx.secrets.get(secret))
    if (jobs.some((j) => j.error))
      win.showWarningMessage(
        'YahuX bekleyen göreve bağlanamadı. Anahtarı ve proje klasörünü kontrol et.',
      )
    if (jobs.some((j) => j.pid)) {
      if (panel && !running) restore()
      win.showInformationMessage(
        'YahuX arka plan görevine kaldığı aşamadan devam ediyor.',
      )
    }
  }
  cmd('resume', wake)
  if (ctx.extensionMode === v.ExtensionMode.Production)
    wake().catch(() =>
      win.showWarningMessage('YahuX görev kayıtları açılamadı.'),
    )
  cmd('open', () => v.commands.executeCommand('yahux.studio.focus'))
  cmd('key', key)
  cmd('stopBackground', async () => {
    const jobs = (v.workspace.workspaceFolders || [])
      .filter((f) => f.uri.scheme === 'file' && fs.existsSync(f.uri.fsPath))
      .map((f) => ({ label: f.name, dir: bg.location(storage, f.uri.fsPath) }))
      .map((x) => ({ ...x, state: bg.read(x.dir) }))
      .filter((x) => bg.active(x.state) || x.state?.capsule)
    if (!jobs.length)
      return win.showInformationMessage('Çalışan YahuX arka plan görevi yok.')
    const job = jobs.length === 1 ? jobs[0] : await win.showQuickPick(jobs)
    if (job) bg.cancel(job.dir, job.state.id)
  })
  cmd('clearBackground', async () => {
    const folders = v.workspace.workspaceFolders || []
    const folder =
      folders.length === 1 ? folders[0] : await win.showWorkspaceFolderPick()
    if (!folder || folder.uri.scheme !== 'file') return
    const dir = bg.location(storage, folder.uri.fsPath)
    const state = bg.read(dir)
    if (!state)
      return win.showInformationMessage('Bu klasörde görev kaydı yok.')
    if (bg.active(state))
      return win.showWarningMessage('Önce çalışan görevi durdur.')
    const ok = await win.showWarningMessage(
      'Son arka plan görevinin yerel kaydı silinsin mi?',
      { modal: true },
      'Kaydı sil',
    )
    if (ok && bg.read(dir)?.id === state.id && !bg.active(bg.read(dir))) {
      fs.rmSync(require('node:path').join(dir, 'pending'), { force: true })
      fs.unlinkSync(require('node:path').join(dir, 'latest.json'))
    }
  })
  cmd('remove', async () => {
    await ctx.secrets.delete(secret)
    send({ status: 'Anahtar silindi.' })
  })
  function attach() {
    if (running) return
    const e = win.activeTextEditor
    if (!e || e.selection.isEmpty)
      return win.showWarningMessage('Önce editörde kod seç.')
    const src = e.document.getText(e.selection)
    if (src.length > 32000)
      return win.showWarningMessage('En fazla 32.000 karakter seç.')
    selection = src
    send({ selection })
  }
  cmd('attach', async () => {
    attach()
    await v.commands.executeCommand('yahux.studio.focus')
  })
  function review(info) {
    const signal = running.signal,
      token = crypto.randomUUID()
    signal.throwIfAborted()
    return new Promise((resolve) => {
      const cancel = () => finish(false)
      function finish(value) {
        decision = undefined
        signal.removeEventListener('abort', cancel)
        send({ review: null })
        resolve(value)
      }
      decision = { token, finish }
      signal.addEventListener('abort', cancel, { once: true })
      send({
        review: { ...info, token },
        status: 'Düzenleyicide farkı incele.',
      })
    })
  }
  async function handle(m) {
    if (m.type === 'decision' && decision && m.token === decision.token)
      return decision.finish(m.accept === true)

    if (m.type === 'clipboard') {
      await v.env.clipboard.writeText(m.text)
      return send({ status: 'Kopyalandı.' })
    }
    if (m.type === 'permissions')
      return win.showInformationMessage('YahuX izinleri', {
        modal: true,
        detail:
          'Ajan ve test modlarında her görev için adım adım onay veya otomatik uygulama seçebilirsin. Arka plan modu VS Code kapandıktan sonra da devam eder. Otomatik mod proje dosyalarını değiştirir ve yerel testleri çalıştırır. Sohbet ve Atölye yalnızca görev metnini ve eklediğin bağlamı kullanır. Başlat ve Derle VS Code komutlarıdır.',
      })
    if (m.type === 'explore' && !running) {
      const folders = v.workspace.workspaceFolders || []
      const folder =
        folders.length === 1 ? folders[0] : await win.showWorkspaceFolderPick()
      if (!folder || folder.uri.scheme !== 'file')
        return send({ status: 'Yerel bir proje klasörü aç.' })
      const files = require('./agent').scan(folder.uri.fsPath)
      const index = [...files.keys()].join('\n').slice(0, 23000)
      const docs = ['README.md', 'package.json']
        .map((file) =>
          files.has(file) ? file + '\n' + files.get(file).slice(0, 4000) : '',
        )
        .join('\n')
      selection = ('Proje dosyaları\n' + index + '\n' + docs).slice(0, 32000)
      return send({
        selection,
        status:
          'Dosya listesi ve varsa README ile package.json eklendi. Göndermeden önce bağlamı kontrol et.',
      })
    }
    if (m.type === 'settings')
      return v.commands.executeCommand(
        'workbench.action.openSettings',
        '@ext:yahux-local.yahux',
      )
    if (m.type === 'build')
      return v.commands.executeCommand('workbench.action.tasks.build')
    if (m.type === 'start')
      return v.commands.executeCommand('workbench.action.debug.start')
    if (m.type === 'ready') {
      await send({
        selection,
        project: v.workspace.name || 'Klasör açılmadı',
        models: Object.fromEntries(
          Object.keys(roles).map((id) => [
            id,
            stages(
              id,
              '',
              v.workspace.getConfiguration('yahux').get('models', {}),
            )[0].model,
          ]),
        ),
        roles: Object.entries(roles).map(([k, a]) => [k, a[0]]),
      })
      return restore()
    }
    if (m.type === 'key') return key()
    if (m.type === 'attach') return attach()
    if (m.type === 'clear') {
      selection = ''
      return send({ selection })
    }
    if (m.type === 'cancel')
      return observed ? bg.cancel(observed.dir, observed.id) : running?.abort()
    if (
      m.type !== 'run' ||
      running ||
      observed ||
      typeof m.q !== 'string' ||
      !m.q.trim() ||
      m.q.length > 8000
    )
      return
    const ctrl = (running = new AbortController()),
      src =
        typeof m.context === 'string' ? m.context.slice(0, 32000) : selection
    send({ busy: true })
    try {
      const steps = ['agent', 'repair'].includes(m.mode)
        ? null
        : stages(
            m.mode,
            m.q,
            v.workspace.getConfiguration('yahux').get('models'),
          )
      const k = (await ctx.secrets.get(secret)) || (await key())
      if (!k || ctrl.signal.aborted) return send({ status: 'İptal edildi.' })
      if (!steps) {
        const status = await require('./studio')(
          { request: m.q, code: src, testFirst: m.mode === 'repair' },
          k,
          ctrl.signal,
          send,
          review,
          win,
          undefined,
          m.expert,
          launch,
        )
        if (!observed) return send({ status })
        return
      }
      const folders = v.workspace.workspaceFolders || []
      const allowTextBg =
        v.workspace.isTrusted &&
        folders.length === 1 &&
        folders[0].uri.scheme === 'file'
      const opt = 'Arka planda sürdür'
      const summary = steps.map((x) => x.label + ' · ' + x.model).join('\n')
      const ok = await win.showInformationMessage(
        'OpenRouter üzerinden ' +
          steps.length +
          ' ücretli model çağrısı yapılsın mı?',
        {
          modal: true,
          detail:
            summary +
            '\n\nGörev ve ' +
            src.length +
            ' karakter seçili kod gönderilir.' +
            (steps.length > 1 ? ' Her aşama önceki yanıtları da alır.' : '') +
            (allowTextBg
              ? ' Arka planda görev yerel olarak kaydedilir ve oturum açıldığında devam eder. Yarım kalan istek yeniden ücretlenebilir.'
              : ''),
        },
        'Gönder',
        ...(allowTextBg ? [opt] : []),
      )
      if (!ok) return send({ status: 'İptal edildi.' })
      ctrl.signal.throwIfAborted()
      if (ok === opt && allowTextBg) {
        await launch({
          key: k,
          steps,
          root: fs.realpathSync(folders[0].uri.fsPath),
          task: { request: m.q, code: src },
        })
        return
      }
      send({ start: true })
      await run(steps, { request: m.q, code: src }, k, ctrl.signal, send)
      send({ status: 'Tamamlandı.' })
    } catch (e) {
      send({
        status: ctrl.signal.aborted
          ? 'Durduruldu.'
          : e.message.replaceAll(
              (await ctx.secrets.get(secret)) || '\x00',
              '***',
            ),
      })
    } finally {
      running = undefined
      if (!observed) send({ busy: false })
    }
  }
  ctx.subscriptions.push(
    win.registerWebviewViewProvider(
      'yahux.studio',
      {
        resolveWebviewView(view) {
          panel = view
          view.onDidDispose(() => {
            detach()
            running?.abort()
            panel = undefined
            selection = ''
          })
          view.webview.options = { enableScripts: true, localResourceRoots: [] }
          view.webview.onDidReceiveMessage((m) =>
            handle(m).catch(() => send({ status: 'İşlem başarısız oldu.' })),
          )
          view.webview.html = fs
            .readFileSync(ctx.asAbsolutePath('panel.html'), 'utf8')
            .replaceAll('NONCE', crypto.randomBytes(18).toString('hex'))
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    {
      dispose: () => {
        detach()
        running?.abort()
      },
    },
  )
}
module.exports = { activate }
