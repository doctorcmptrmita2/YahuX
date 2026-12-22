const v = require('vscode'),
  p = require('node:path'),
  fs = require('node:fs')
const { agent, terminal, detect, check } = require('./agent')
const win = v.window,
  ws = v.workspace
async function studio(
  task,
  key,
  signal,
  emit,
  review,
  ui = win,
  request,
  expert,
  launch,
) {
  const folders = ws.workspaceFolders || []
  const folder =
    folders.length === 1 ? folders[0] : await win.showWorkspaceFolderPick()
  if (!folder || folder.uri.scheme !== 'file' || !ws.isTrusted)
    throw Error('Güvenilir yerel proje klasörü aç.')
  const root = fs.realpathSync(folder.uri.fsPath),
    cfg = ws.getConfiguration('yahux')
  const dirty = () =>
    ws.textDocuments.some(
      (d) =>
        d.isDirty &&
        ws.getWorkspaceFolder(d.uri)?.uri.toString() === folder.uri.toString(),
    )
  if (dirty()) throw Error('Projedeki açık değişiklikleri önce kaydet.')
  let args = cfg.get('testCommand', [])
  if (!args.length) args = detect(root)
  const title = JSON.stringify(args)
  const opt = 'Otomatik uygula ve test et'
  const detached = 'Arka planda sürdür'
  const ok = await ui.showWarningMessage(
    'Harness bu projede çalışsın mı?',
    {
      modal: true,
      detail:
        root +
        '\nGörev, seçili kod, kaynak dosyası adları ve modellerin okuduğu içerikler OpenRouter sağlayıcılarına gönderilir. Gizli bilgiler içeren projelerde kullanma. En çok 24 ücretli istek ve 3 düzeltme turu. Arka planda sürdür seçeneği VS Code kapalıyken de otomatik çalışır. Mac’te yeniden oturum açınca kendiliğinden devam eder. Kesilen aşama ve test tekrarlanabilir. Görev kaydı yerel olarak saklanır. 30 dakika sonunda veya bildirilen toplam 0,35 USD’ye ulaşınca yeni çağrılar durur. Otomatik mod bu görev boyunca dosyaları onay sormadan kaydeder ve modelin değiştirdiği kodu kendi kullanıcı yetkilerinle çalıştırır. Yalnızca güvendiğin projelerde kullan. Test çıktısının son 6000 karakteri modellere gider. Komut\n' +
        title,
    },
    'Her adımda sor',
    opt,
    ...(launch ? [detached, 'Bulutta sürdür'] : []),
  )
  if (!ok) throw Error('İptal edildi.')
  signal.throwIfAborted()
  if (ok === 'Bulutta sürdür') {
    const host = require('./cloud').validateHost(cfg.get('sshHost'))
    const files = [...require('./agent').scan(root)]
    if (!files.some(([rel]) => /\.test\.[cm]?js$|(^|\/)test\//.test(rel)))
      throw Error(
        'Bulut için node --test ile çalışan bir test dosyası gerekli.',
      )
    const npm = require('./npm-cloud'),
      lock = npm.lock(root)
    npm.manifest(new Map(files).get('package.json'), lock)
    const confirm = await ui.showWarningMessage(
      host + ' üzerinde ücretli görev başlatılsın mı?',
      {
        modal: true,
        detail:
          'Görev, seçili kod, aşağıdaki kaynaklar ve OpenRouter anahtarı SSH ile sunucuya aktarılır. Anahtar görev süresince bellekte tutulur. Sunucu yöneticileri erişebilir. .gitignore uygulanmaz. Gizli veri gönderme. Varsa package-lock.json gönderilir. npm ci --ignore-scripts ile paketler bir kez kurulur. Sunucuda yalnızca node --test çalışır. Başarılı sonuçlar yerel dosyalara otomatik yazılır. Çakışmada sonuç ayrı saklanır. Görev 30 dakika ile sınırlıdır.\n' +
          files.map(([rel]) => rel).join('\n'),
      },
      'Buluta gönder',
    )
    if (!confirm) throw Error('İptal edildi.')
    signal.throwIfAborted()
    if (dirty()) throw Error('Kaydedilmemiş değişiklik var.')
    const id = await launch({
      root,
      task,
      config: cfg.get('models', {}),
      key,
      files,
      lock,
      host,
      cloud: true,
    })
    return 'Bulut görevi teslim alındı · ' + id
  }
  const auto = ok === opt
  if (ok !== detached) emit({ start: true })
  async function apply(changes) {
    const docs = new Map(),
      scheme = 'yahux-preview'
    const provider = ws.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: (u) => docs.get(u.toString()),
    })
    try {
      if (!auto)
        for (const [i, c] of changes.entries()) {
          signal.throwIfAborted()
          const uri = (side) =>
            v.Uri.from({
              scheme,
              path: '/' + i + '/' + side + '/' + c.rel,
              query: String(Date.now()),
            })
          const a = uri('önce'),
            b = uri('sonra')
          docs.set(a.toString(), c.old ?? '')
          docs.set(b.toString(), c.src)
          await v.commands.executeCommand(
            'vscode.diff',
            a,
            b,
            'YahuX · ' + c.rel,
            { preview: true },
          )
          const choice = await review({
            rel: c.rel,
            index: i + 1,
            count: changes.length,
          })
          if (!choice) return false
        }
      signal.throwIfAborted()
      if (dirty()) throw Error('Kaydedilmemiş değişiklik var.')
      const edits = new v.WorkspaceEdit(),
        uris = []
      for (const c of changes) {
        check(root, c.rel, c.old)
        const uri = v.Uri.file(p.join(root, c.rel))
        uris.push(uri)
        if (c.old === undefined) {
          edits.createFile(uri, { overwrite: false })
          edits.insert(uri, new v.Position(0, 0), c.src)
        } else {
          const doc = await ws.openTextDocument(uri)
          if (doc.isDirty) throw Error('Dosya değişti.')
          edits.replace(
            uri,
            new v.Range(
              new v.Position(0, 0),
              doc.positionAt(doc.getText().length),
            ),
            c.src,
          )
        }
      }
      signal.throwIfAborted()
      for (const c of changes) check(root, c.rel, c.old)
      if (!(await ws.applyEdit(edits)))
        throw Error('VS Code düzenlemeyi uygulayamadı.')
      for (const u of uris) {
        const doc = await ws.openTextDocument(u)
        if (doc.isDirty && !(await doc.save()))
          throw Error('Kaydedilemedi: ' + u.fsPath)
      }
      emit({
        label: 'Dosyalar',
        model: 'VS Code',
        answer: changes.map((c) => c.rel).join('\n'),
      })
      return true
    } finally {
      provider.dispose()
    }
  }
  async function test(round) {
    if (dirty()) throw Error('Kaydedilmemiş değişiklik var.')
    signal.throwIfAborted()
    emit({ log: 'Test · ' + (round === 0 ? 'Başlangıç' : round + '. tur') })
    const yes =
      auto ||
      (await ui.showWarningMessage(
        'Testi terminalde çalıştır?',
        {
          modal: true,
          detail:
            root +
            '\n' +
            title +
            '\nProje betikleri bilgisayarında çalışır. Son 6000 karakter planlama, düzeltme ve inceleme modellerine gönderilir.',
        },
        'Çalıştır',
      ))
    if (!yes) {
      emit({ label: 'Terminal', model: 'Test', answer: 'Test atlandı.' })
      return { skipped: true }
    }
    signal.throwIfAborted()
    const write = new v.EventEmitter(),
      close = new v.EventEmitter(),
      ctrl = new AbortController()
    const abort = AbortSignal.any([signal, ctrl.signal])
    let buffer = '',
      ready = false
    function print(s) {
      const t = s.replaceAll('\n', '\r\n')
      if (ready) write.fire(t)
      else buffer += t
    }
    const t = win.createTerminal({
      name: 'YahuX · Test',
      pty: {
        onDidWrite: write.event,
        onDidClose: close.event,
        open() {
          ready = true
          write.fire(buffer)
        },
        close() {
          ctrl.abort()
        },
        handleInput(s) {
          if (s.includes('\x03')) ctrl.abort()
        },
      },
    })
    t.show(true)
    print(title + '\n')
    emit({ status: 'Test çalışıyor · ' + title })
    let result
    try {
      result = await terminal(root, args, abort, print)
    } catch (e) {
      print('\n' + e.message + '\n')
      if (signal.aborted) throw e
      result = { code: null, output: e.message }
    }
    const label = result.timed ? 'Süre doldu' : 'Çıkış kodu ' + result.code
    print('\n' + label + '\n')
    emit({
      label: 'Terminal',
      model: label,
      answer: result.output || '(çıktı yok)',
    })
    return result
  }
  const config = { ...cfg.get('models', {}) }
  if (
    [
      'code',
      'refactor',
      'debug',
      'test',
      'review',
      'explain',
      'plan',
      'qwen',
    ].includes(expert)
  )
    config.code = require('./engine').stages(expert, '', config)[0].model
  if (ok === detached && launch) {
    if (dirty()) throw Error('Kaydedilmemiş değişiklik var.')
    signal.throwIfAborted()
    await launch({ root, task, config, key, args })
    return 'Arka planda çalışıyor.'
  }
  return agent({
    testFirst: task.testFirst,
    root,
    task,
    key,
    request,
    config,
    signal,
    emit,
    apply,
    test,
  })
}
module.exports = studio
