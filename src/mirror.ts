import { DB, INBOX_ID, List, MODE_LABEL, Task, taskMode } from './model'
import { newTask } from './importers'
import { describeRule } from './repeat'

/*
 * Zrcadlo do Google Tasks, aby úkoly našlo i Gemini v telefonu.
 * Každý seznam Úkolníčku (kromě těch, které už z Google Tasks pocházejí) má v Google Tasks
 * svůj seznam „Úkolníček · <název>“. Zrcadlo je jen jednosměrné: změny dělané přímo
 * v těchto seznamech se do Úkolníčku nevracejí a při další změně úkolu se přepíšou.
 * Vazby (mirrorId) jsou uložené v datech, takže je sdílí Mac, iPhone i iPad.
 */

export const MIRROR_PREFIX = 'Úkolníček · '
const MAX_OPS = 120 // na jeden běh; zbytek se dorovná příště
const OLD_DONE_DAYS = 30

export interface MirrorApi {
  lists(): Promise<{ id: string; title: string }[]>
  createList(title: string): Promise<string>
  renameList(id: string, title: string): Promise<void>
  deleteList(id: string): Promise<void>
  createTask(listId: string, body: object): Promise<string>
  updateTask(listId: string, id: string, body: object): Promise<void>
  deleteTask(listId: string, id: string): Promise<void>
  /** úkoly v seznamu včetně hotových (pro změny udělané přímo v Google Tasks) */
  listTasks?(listId: string): Promise<MirrorTask[]>
}
export interface MirrorTask { id: string; title: string; notes?: string; status: string; due?: string; updated: string; completed?: string; parent?: string }

const isoDay = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function mirrorBody(t: Task, db: DB) {
  const list = db.lists.find(l => l.id === t.listId)
  const mode = taskMode(t, list?.mode)
  const time = t.due && t.hasTime ? new Date(t.due).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' }) : ''
  const info = [
    mode === 'both' ? 'Osobní i pracovní' : MODE_LABEL[mode],
    list?.name, time && 'v ' + time, t.repeat && !t.done ? '🔁 ' + describeRule(t.repeat, t.repeatFrom === 'done') : '', t.origin, t.tags.length ? t.tags.map(x => '#' + x).join(' ') : '',
  ].filter(Boolean).join(' · ')
  return {
    title: t.title,
    notes: [t.notes, info, t.link].filter(Boolean).join('\n'),
    due: t.due ? isoDay(t.due) + 'T00:00:00.000Z' : null,
    status: t.done ? 'completed' : 'needsAction',
    ...(t.done ? {} : { completed: null }),
  }
}

/**
 * Název zrcadlového seznamu pro každý seznam Úkolníčku. Seznamy z jedné jiné aplikace
 * (např. každá zakázka zvlášť) se slévají do jednoho seznamu, aby v Google Tasks
 * nevznikal seznam pro každý úkol. Název zakázky zůstává v poznámce úkolu.
 */
export function mirrorTitles(lists: List[]): Map<string, string> {
  const app = (l: List) => l.source === 'feed' ? (l.externalId?.split(':')[1] ?? '') : ''
  const perApp = new Map<string, number>()
  for (const l of lists) { const a = app(l); if (a) perApp.set(a, (perApp.get(a) ?? 0) + 1) }
  return new Map(lists.map(l => {
    const a = app(l)
    const name = a && perApp.get(a)! > 1 ? (/zakazk/i.test(a) ? 'Zakázky' : a) : l.name
    return [l.id, MIRROR_PREFIX + name]
  }))
}

const wanted = (t: Task) => !t.parentId && !t.deleted &&
  !(t.done && t.doneAt && Date.now() - new Date(t.doneAt).getTime() > OLD_DONE_DAYS * 864e5)

/** Jeden běh zrcadla nad kopií dat. Vrací počet změn v Google Tasks. */
export async function mirrorToGoogle(db: DB, api: MirrorApi, trash: string[] = []): Promise<number> {
  let ops = 0
  const remote = new Map((await api.lists()).map(l => [l.id, l.title]))
  // seznamy smazané v Úkolníčku
  for (const id of trash) if (remote.has(id)) { await api.deleteList(id); remote.delete(id); ops++ }
  const lists = db.lists.filter(l => l.source !== 'gtasks' && !l.deleted)
  const titles = mirrorTitles(lists)
  const byTitle = new Map<string, List[]>()
  for (const l of lists) { const t = titles.get(l.id)!; byTitle.set(t, [...(byTitle.get(t) ?? []), l]) }
  // existující seznam se stejným názvem se převezme (jiné zařízení ho už mohlo založit)
  const remoteByTitle = new Map<string, string>()
  for (const [id, title] of remote) if (!remoteByTitle.has(title)) remoteByTitle.set(title, id)
  const used = new Set<string>()

  for (const [title, ls] of byTitle) {
    if (ops >= MAX_OPS) break
    const own = ls.map(l => l.mirrorId).filter((m): m is string => !!m && remote.has(m))
    let id = own.find(m => remote.get(m) === title) ?? remoteByTitle.get(title) ?? own[0]
    if (!id) {
      if (!db.tasks.some(t => ls.some(l => l.id === t.listId) && wanted(t))) continue
      id = await api.createList(title); ops++
      remote.set(id, title)
    } else if (remote.get(id) !== title && remote.get(id)!.startsWith(MIRROR_PREFIX)) {
      // přejmenovat jen náš název; když si ho uživatel v Google přejmenoval po svém, nechat
      await api.renameList(id, title); ops++; remote.set(id, title)
    }
    used.add(id)
    for (const l of ls) if (l.mirrorId !== id) l.mirrorId = id
  }

  // nadbytečné zrcadlové seznamy (duplicity, staré seznamy pro jednotlivé zakázky) smazat
  if (ops < MAX_OPS) {
    for (const [id, title] of [...remote]) {
      if (!title.startsWith(MIRROR_PREFIX) || used.has(id)) continue
      await api.deleteList(id); remote.delete(id); ops++
      if (ops >= MAX_OPS) break
    }
  }

  const listMirror = new Map(lists.filter(l => l.mirrorId && remote.has(l.mirrorId)).map(l => [l.id, l.mirrorId!]))
  if (api.listTasks) pullChanges(db, await readMirror(api, [...used]), byTitle)
  for (const t of db.tasks) {
    if (ops >= MAX_OPS) break
    const target = listMirror.get(t.listId)
    const want = wanted(t) && !!target
    if (t.mirrorId && t.mirrorList && (!want || t.mirrorList !== target)) {
      // smazaný, přesunutý nebo už nezrcadlený úkol
      if (remote.has(t.mirrorList)) { try { await api.deleteTask(t.mirrorList, t.mirrorId) } catch { /* už neexistuje */ } ops++ }
      t.mirrorId = undefined; t.mirrorList = undefined; t.mirroredAt = undefined
    }
    if (!want) continue
    if (!t.mirrorId) {
      t.mirrorId = await api.createTask(target!, mirrorBody(t, db)); ops++
      t.mirrorList = target; t.mirroredAt = t.updatedAt
    } else if ((t.mirroredAt ?? '') < t.updatedAt) {
      try { await api.updateTask(target!, t.mirrorId, mirrorBody(t, db)) }
      catch { t.mirrorId = await api.createTask(target!, mirrorBody(t, db)) } // v Google smazán: založit znovu
      ops++
      t.mirroredAt = t.updatedAt
    }
  }

  return ops
}

const MIRROR_INFO = /^(Osobní i pracovní|Osobní|Pracovní)( · |$)/m

/**
 * Zrcadlový seznam, který se v Google Tasks přejmenoval (bez „Úkolníček · “), by se
 * synchronizací načetl zpátky jako běžný seznam a všechny úkoly by byly dvakrát.
 * Takové seznamy se poznají podle id zrcadla nebo podle poznámek, které zrcadlo píše.
 * Vrací id seznamů v Google Tasks, které se mají dál přeskakovat; v datech je uklidí.
 */
export function dropMirrorCopies(db: DB, now = new Date().toISOString()): string[] {
  const ids = new Set<string>()
  for (const l of db.lists) if (l.mirrorId) ids.add(l.mirrorId)
  for (const t of db.tasks) if (t.mirrorList) ids.add(t.mirrorList)
  const dropped: string[] = []
  for (const l of [...db.lists]) {
    if (l.source !== 'gtasks' || !l.externalId) continue
    const gid = l.externalId.slice('gtasks:'.length)
    const tasks = db.tasks.filter(t => t.listId === l.id && !t.deleted)
    const copied = tasks.filter(t => MIRROR_INFO.test(t.notes || '')).length
    if (!ids.has(gid) && !(tasks.length >= 2 && copied / tasks.length >= 0.6)) continue
    dropped.push(gid)
    for (const t of db.tasks) if (t.listId === l.id && !t.deleted) { t.deleted = true; t.updatedAt = now; t.syncedAt = now }
    db.lists = db.lists.filter(x => x.id !== l.id)
  }
  return dropped
}

/* ---------- změny udělané přímo v Google Tasks zpátky do Úkolníčku ---------- */

async function readMirror(api: MirrorApi, ids: string[]) {
  const out = new Map<string, MirrorTask[]>()
  for (const id of ids) { try { out.set(id, await api.listTasks!(id)) } catch { /* seznam se nenačetl: tentokrát bez změn */ } }
  return out
}

const ymd = (iso?: string) => (iso ? iso.slice(0, 10) : '')
const localYmd = (iso?: string) => (iso ? isoDay(iso) : '')

/**
 * Odškrtnutí, přejmenování a změna termínu v Google Tasks se převezmou, když jsou novější
 * než změna v Úkolníčku. Smazaný úkol se smaže i v Úkolníčku, nový úkol se do Úkolníčku přidá.
 */
export function pullChanges(db: DB, remote: Map<string, MirrorTask[]>, byTitle: Map<string, List[]>) {
  const stamp = () => new Date().toISOString()
  const known = new Map(db.tasks.filter(t => t.mirrorId).map(t => [t.mirrorId!, t]))
  for (const [listId, items] of remote) {
    const ids = new Set(items.map(r => r.id))
    for (const r of items) {
      const t = known.get(r.id)
      if (t) {
        if (t.deleted || r.updated <= t.updatedAt) continue
        const done = r.status === 'completed'
        const title = r.title ?? ''
        const dueChanged = ymd(r.due) !== localYmd(t.due)
        if (done === t.done && title === t.title && !dueChanged) continue
        t.done = done; t.doneAt = done ? (r.completed ?? stamp()) : undefined
        t.title = title
        if (dueChanged) {
          if (!r.due) { t.due = undefined; t.hasTime = false }
          else {
            const [y, m, d] = ymd(r.due).split('-').map(Number)
            const old = t.due ? new Date(t.due) : null
            const nd = new Date(y, m - 1, d, t.hasTime && old ? old.getHours() : 0, t.hasTime && old ? old.getMinutes() : 0)
            t.due = nd.toISOString()
          }
        }
        t.updatedAt = stamp(); t.mirroredAt = t.updatedAt
        continue
      }
      // nový úkol založený přímo v Google Tasks (třeba přes Gemini); kopie od zrcadla mají v poznámce režim
      if (r.status === 'completed' || r.parent || !r.title?.trim() || MIRROR_INFO.test(r.notes || '')) continue
      const ls = [...byTitle.values()].find(g => g[0]?.mirrorId === listId)
      const target = ls?.find(l => /:_ostatni$/.test(l.externalId ?? '') || /\(ostatní\)/.test(l.name)) ?? ls?.[0]
      const nt = newTask({ title: r.title, notes: r.notes || '', listId: target?.id ?? INBOX_ID, origin: 'Google Tasks' })
      if (r.due) { const [y, m, d] = ymd(r.due).split('-').map(Number); nt.due = new Date(y, m - 1, d).toISOString() }
      nt.mirrorId = r.id; nt.mirrorList = listId; nt.mirroredAt = nt.updatedAt
      db.tasks.push(nt); known.set(r.id, nt)
    }
    // smazané v Google Tasks: smazat i v Úkolníčku
    // (hotové nechat: Google je sám uklízí; při podezřele velkém úbytku nemazat nic, spíš jde o chybu)
    const mirrored = db.tasks.filter(t => t.mirrorList === listId && t.mirrorId && !t.deleted)
    const gone = mirrored.filter(t => !ids.has(t.mirrorId!) && !t.done)
    if (gone.length > 5 && gone.length > mirrored.length * 0.3) continue
    for (const t of gone) {
      t.deleted = true; t.updatedAt = stamp(); t.mirroredAt = t.updatedAt
      t.mirrorId = undefined; t.mirrorList = undefined
    }
  }
}
