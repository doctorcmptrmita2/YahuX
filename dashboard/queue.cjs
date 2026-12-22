// Keep prompts and credentials in this process only. History is public to the panel owner.
function queue({ list, save, load, launch, readJob, identify, limit = 8 }) {
  const pending = new Map()
  let launching = false
  const stop = (j, status) =>
    save({
      ...j,
      queued: false,
      done: true,
      ok: false,
      status,
      updated: Date.now(),
      finished: Date.now(),
    })
  function recover() {
    for (const j of list())
      if (j.mobile && j.queued && !j.done && !pending.has(j.id))
        stop(j, 'Sunucu yeniden başladı. Görevi yeniden verin.')
  }
  function add(m) {
    const open = list().filter((j) => j.mobile && !j.done)
    if (open.length >= limit)
      return { error: 'Kuyruk dolu. Bir görev tamamlanınca tekrar deneyin.' }
    const snapshot = load(m.project)
    const previous = open
      .filter((j) => j.project === m.project)
      .sort((a, b) => b.started - a.started)[0]
    if (previous && (!snapshot.epoch || previous.epoch !== snapshot.epoch))
      return { error: 'Ardışık işler için önce projeyi eşleştirin.' }
    const id = identify()
    const started = Math.max(Date.now(), ...open.map((j) => j.started + 1))
    const j = {
      id,
      started,
      updated: started,
      mobile: true,
      project: m.project,
      epoch: snapshot.epoch,
      source: snapshot.digest,
      previous: previous?.id,
      queued: true,
      done: false,
      ok: false,
      title:
        m.checkOnly === true
          ? 'Test çalıştır'
          : m.repair
            ? 'Testleri düzelt'
            : 'Geliştirme görevi',
      status: 'Sırada',
      calls: [],
      events: [],
      tests: [],
      changes: [],
      cost: 0,
    }
    save(j)
    pending.set(id, {
      request: m.request.trim(),
      repair: !!m.repair,
      checkOnly: m.checkOnly === true,
      key: m.checkOnly === true ? undefined : m.key,
    })
    return { id }
  }
  async function tick() {
    if (
      launching ||
      !pending.size ||
      list().some((j) => j.mobile && !j.done && !j.queued)
    )
      return
    const [id, m] = pending.entries().next().value
    const j = readJob(id)
    launching = true
    try {
      if (j.done) return
      const prev = j.previous && readJob(j.previous)
      if (prev && (!prev.ok || prev.syncReady === false))
        return stop(j, 'Önceki görev doğrulanamadı. Zincir durdu.')
      const snapshot = load(j.project)
      if (
        snapshot.epoch !== j.epoch ||
        (prev?.syncReady
          ? snapshot.job !== prev.id
          : snapshot.digest !== (prev?.source || j.source))
      )
        return stop(j, 'Proje değişti. Yeniden gönderin.')
      save({
        ...j,
        queued: false,
        source: snapshot.digest,
        runningAt: Date.now(),
        updated: Date.now(),
        status: 'Sunucuya iletiliyor',
      })
      await launch(id, m, snapshot)
    } catch {
      if (readJob(id).queued) stop(j, 'Proje okunamadı. Görev durdu.')
      // After handoff, only the worker or reconcile may finish the record.
    } finally {
      pending.delete(id)
      launching = false
    }
  }
  return { add, tick, recover }
}
module.exports = { queue }
