const $ = (id) => document.getElementById(id)
const https = location.protocol === 'https:'
let token = '',
  selected = '',
  onlyLive = false,
  timer,
  busy = false
const money = (n) => '$' + Number(n || 0).toFixed(5)
const when = (t) =>
  new Date(t).toLocaleString('tr-TR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const names = {
  deepseek: 'DeepSeek',
  mistralai: 'Mistral',
  anthropic: 'Claude',
  qwen: 'Qwen',
}
const model = (m) => names[m.split('/')[0]] || m
const el = (tag, text, cls = '') => {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
async function api(url, body) {
  const r = await fetch('/api/' + url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(https ? {} : { Authorization: 'Bearer ' + token }),
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(body ? 55000 : 12000),
    redirect: 'error',
  })
  if (https && r.status === 401 && url !== 'login') {
    token = ''
    $('newJob').close()
    $('desk').hidden = true
    $('logout').hidden = true
    $('gate').hidden = false
    $('connection').textContent = 'Özel erişim'
    $('connection').className = ''
    $('loginError').textContent = ''
    return null
  }
  const result = await r.json()
  if (!r.ok) throw Error(result.error || 'Bağlantı kurulamadı.')
  return result
}
function status(j) {
  if (j.queued) return 'Sırada · ' + j.position
  return !j.done ? 'Çalışıyor' : j.ok ? 'Başarılı' : 'Durduruldu'
}
function row(left, right) {
  const n = el('div', '', 'row')
  n.append(el('div', left), el('span', right))
  return n
}
function render({ jobs, projects }) {
  const last = $('project').value
  if (JSON.stringify(projects) !== $('project').dataset.names) {
    $('project').replaceChildren(...projects.map((p) => new Option(p, p)))
    $('project').dataset.names = JSON.stringify(projects)
    if (projects.includes(last)) $('project').value = last
  }
  $('add').disabled = !projects.length
  $('scope').textContent =
    (projects.length ? '' : 'Yeni görev için sunucuya bir proje ekle. ') +
    jobs.length +
    ' kayıt · OpenRouter USD · ' +
    new Date().toLocaleTimeString('tr-TR')
  $('active').textContent = jobs.filter((j) => !j.done).length
  $('passed').textContent = jobs.filter((j) => j.ok).length
  $('count').textContent = jobs.reduce((a, j) => a + j.calls.length, 0)
  $('cost').textContent = money(jobs.reduce((a, j) => a + j.cost, 0))
  const list = jobs.filter((j) => !onlyLive || !j.done)
  const current = list.find((j) => j.id === selected) || list[0]
  const rail = $('jobs'),
    left = rail.scrollLeft
  rail.replaceChildren(
    ...list.map((j) => {
      const b = el('button', '', j === current ? 'job selected' : 'job')
      b.append(
        el('small', status(j), j.ok ? 'ok' : j.done ? 'bad' : 'running'),
        el('b', j.project + ' · ' + j.title),
        el('span', when(j.started) + ' · ' + money(j.cost)),
      )
      b.onclick = () => {
        selected = j.id
        render({ jobs, projects })
      }
      return b
    }),
  )
  rail.scrollLeft = left
  const box = $('detail')
  box.replaceChildren()
  if (!current) {
    box.append(el('p', 'Gösterilecek görev yok.'))
    return
  }
  const j = current
  box.append(
    el('small', j.project + ' / ' + j.id.slice(0, 8)),
    el('h2', j.title),
    el('p', j.queued ? status(j) : j.status || status(j)),
    ...(j.previous ? [row('Önceki görev', j.previous.slice(0, 8))] : []),
  )
  box.append(
    row(
      'Süre',
      Math.max(0, Math.round(((j.finished || Date.now()) - j.started) / 1000)) +
        ' sn',
    ),
    row('Bildirilen ücret', money(j.cost)),
  )
  if (j.packages) box.append(row('npm ci', j.packages + ' paket'))
  if (j.tests.length)
    box.append(
      row(
        'Test turları',
        j.tests.map((t) => (t.code === 0 ? '✓' : '✕')).join('  '),
      ),
    )
  if (j.changes.length)
    box.append(row('Değişen dosyalar', j.changes.length + ' dosya'))
  if (j.syncReady === true)
    box.append(row('Bilgisayara eşitleme', 'İndirmeye hazır'))
  if (j.syncReady === false)
    box.append(row('Otomatik eşitleme', 'İnceleme gerekli'))
  if (j.ok && j.mobile && j.changes.length) {
    const b = el('button', 'Değişiklikleri indir ↓')
    b.onclick = async () => {
      try {
        const data = await api('result/' + j.id)
        const a = el('a', '')
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], {
            type: 'application/json',
          }),
        )
        a.download = j.id + '.json'
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      } catch {
        b.textContent = 'Sonuç alınamadı.'
      }
    }
    box.append(b)
  }
  box.append(el('h3', 'Model kullanımı'))
  const models = new Map()
  for (const [name, http, time, cost] of j.calls) {
    const group = models.get(name) || { count: 0, cost: 0, known: true }
    group.count++
    group.cost += cost || 0
    group.known &&= Number.isFinite(cost)
    models.set(name, group)
  }
  for (const [name, g] of models)
    box.append(
      row(name, g.count + ' çağrı · ' + (g.known ? money(g.cost) : '—')),
    )
  if (!models.size) box.append(el('p', 'İlk model yanıtı bekleniyor.'))
  box.append(el('h3', 'İşlem akışı'))
  const events = j.events.length
    ? j.events
    : j.calls.map(([m, code, t]) => [t, model(m) + ' · HTTP ' + code])
  for (const [t, msg] of events.slice().reverse())
    box.append(row(msg, when(t).split(' ').pop()))
}
async function refresh() {
  if (!token || busy) return
  busy = true
  try {
    const state = await api('jobs')
    if (!token || !state) return
    render(state)
    $('gate').hidden = true
    $('desk').hidden = false
    $('logout').hidden = false
    $('connection').textContent = '● Canlı'
    $('connection').className = 'online'
  } catch (e) {
    $('connection').textContent = 'Bağlantı yok'
    $('connection').className = ''
    if (!$('gate').hidden) {
      $('loginError').textContent = e.message
      token = ''
    }
  } finally {
    busy = false
    clearTimeout(timer)
    if (token) timer = setTimeout(refresh, 3000)
  }
}
if (https) {
  $('token').placeholder = 'Panel parolası'
  $('token').autocomplete = 'current-password'
  $('credential').textContent = 'Parola'
  token = 'session'
  refresh()
}
$('login').onsubmit = async (e) => {
  e.preventDefault()
  const input = $('token').value.trim()
  $('token').value = ''
  try {
    if (https) await api('login', { password: input })
    token = https ? 'session' : input
    await refresh()
  } catch (err) {
    $('loginError').textContent = err.message
  }
}
$('logout').onclick = async () => {
  if (https) {
    try {
      await api('logout', {})
    } catch {
      $('connection').textContent = 'Çıkış başarısız'
      return
    }
  }
  token = ''
  location.reload()
}
for (const id of ['all', 'live'])
  $(id).onclick = () => {
    onlyLive = id === 'live'
    $('live').setAttribute('aria-pressed', String(onlyLive))
    $('all').setAttribute('aria-pressed', String(!onlyLive))
    refresh()
  }
$('add').onclick = () => {
  $('error').textContent = ''
  $('newJob').showModal()
}
$('cancel').onclick = () => $('newJob').close()
$('newJob').onclose = () => {
  $('apiKey').value = ''
}
$('checkOnly').onchange = () => {
  const free = $('checkOnly').checked
  $('modelOptions').hidden = free
  $('request').required = $('apiKey').required = !free
  $('apiKey').value = ''
  $('start').textContent = free
    ? 'Testleri çalıştır →'
    : 'Ücretli görevi başlat →'
}
$('task').onsubmit = async (e) => {
  e.preventDefault()
  if ($('start').disabled) return
  $('start').disabled = true
  const msg = {
    project: $('project').value,
    key: $('apiKey').value.trim(),
    request: $('checkOnly').checked ? 'Test' : $('request').value.trim(),
    checkOnly: $('checkOnly').checked,
    repair: $('repair').checked,
  }
  $('apiKey').value = ''
  try {
    const r = await api('jobs', msg)
    selected = r.id
    $('newJob').close()
    $('request').value = ''
    refresh()
  } catch (err) {
    $('error').textContent = err.message
  } finally {
    $('start').disabled = false
  }
}
