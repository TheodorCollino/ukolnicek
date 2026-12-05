import { DB, INBOX_ID, List, Mode, Task, now } from './model'
import { newTask } from './importers'

/*
 * Obousměrná synchronizace s úkolovou službou (Google Tasks, Microsoft To Do).
 * Každý seznam ve službě = jeden seznam v Úkolníčku (externalId "<služba>:<idSeznamu>"),
 * každý úkol má externalId "<služba>:<idSeznamu>:<idÚkolu>".
 * U změn v obou místech vyhrává novější. Podúkoly se nepřenášejí.
 */

export interface RemoteList { id: string; name: string }
export interface RemoteTask {
  id: string
  title: string
  notes: string
  /** ISO; služby drží jen datum, proto se termíny porovnávají po dnech */
  due?: string
  done: boolean
  doneAt?: string
  /** 0–3, nebo undefined, když služba prioritu nezná */
  priority?: number
  updated: string
}
export interface Provider {
  key: 'gtasks' | 'mstodo'
  label: string
  lists(): Promise<RemoteList[]>
  tasks(listId: string): Promise<RemoteTask[]>
  create(listId: string, t: Task): Promise<RemoteTask>
  /** může vrátit úkol tak, jak ho služba po změně uložila */
  update(listId: string, id: string, t: Task): Promise<RemoteTask | void>
  remove(listId: string, id: string): Promise<void>
  /** smaže celý seznam ve službě; výchozí seznam služba smazat nedovolí (vyhodí chybu) */
  removeList?(listId: string): Promise<void>
  /** jak služba uloží místní prioritu (aby se nepřepisovala tam a zpět) */
  normPriority?(p: number): number
}

export interface SyncResult { added: number; pushed: number; lists: number; failed: string[] }

const day = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** "2026-11-28" (datum ve službě) → místní půlnoc jako ISO */
export function dateOnlyToIso(ymd: string): string | undefined {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toISOString() : undefined
}
/** místní datum úkolu → "2026-11-28" pro službu */
export const isoToDateOnly = day

const OLD_DONE_DAYS = 30

export async function syncProvider(db: DB, p: Provider, mode: Mode): Promise<SyncResult> {
  const res: SyncResult = { added: 0, pushed: 0, lists: 0, failed: [] }
  const pre = p.key + ':'
  const listByExt = new Map(db.lists.filter(l => l.externalId?.startsWith(pre)).map(l => [l.externalId!, l]))
  const remoteLists = await p.lists()

  // úkoly, které se v Úkolníčku přesunuly jinam, než kam patří ve službě
  const listExtOf = new Map(db.lists.map(l => [l.id, l.externalId ?? '']))
  const movedOld = new Set(db.tasks
    .filter(t => t.externalId?.startsWith(pre) && !t.externalId.startsWith(listExtOf.get(t.listId) + ':'))
    .map(t => t.externalId!))

  for (const rl of remoteLists) {
    const lext = pre + rl.id
    let list = listByExt.get(lext)
    if (list?.deleted) { await dropDeletedList(db, p, rl.id, lext, movedOld, res); continue }
    if (!list) {
      list = { id: lext, name: rl.name, color: p.key === 'gtasks' ? '#1A73E8' : '#0F6CBD', mode, source: p.key, externalId: lext, order: db.lists.length, updatedAt: now() } as List
      db.lists.push(list); listByExt.set(lext, list); res.lists++
    } else if (list.name !== rl.name) { list.name = rl.name; list.updatedAt = now() }

    const remote = await p.tasks(rl.id)
    const tpre = lext + ':'
    const byExt = new Map(db.tasks.filter(t => t.externalId?.startsWith(tpre)).map(t => [t.externalId!, t]))
    const remoteIds = new Set<string>()

    for (const r of remote) {
      const ext = tpre + r.id
      remoteIds.add(ext)
      if (movedOld.has(ext)) { await p.remove(rl.id, r.id); res.pushed++; continue }
      const t = byExt.get(ext)
      if (!t) {
        if (r.done && r.doneAt && Date.now() - new Date(r.doneAt).getTime() > OLD_DONE_DAYS * 864e5) continue
        db.tasks.push(newTask({ ...fromRemote(r), id: ext, listId: list.id, source: p.key, externalId: ext, origin: p.label, syncedAt: undefined }))
        const nt = db.tasks[db.tasks.length - 1]; nt.syncedAt = nt.updatedAt
        res.added++
        continue
      }
      const localChanged = t.updatedAt > (t.syncedAt ?? '')
      if (t.deleted) {
        if (localChanged) { await p.remove(rl.id, r.id); res.pushed++ }
        t.syncedAt = t.updatedAt
        continue
      }
      if (!differs(t, r, p)) { t.syncedAt = t.updatedAt; continue }
      if (localChanged && t.updatedAt > r.updated) {
        const saved = await p.update(rl.id, r.id, t); res.pushed++
        // služba změnu nepřijala: nahlásit a nechat místní stav, ať se odškrtnutí nevrátí
        if (saved && saved.done !== t.done) { res.failed.push(t.title); t.updatedAt = new Date(Math.max(Date.now(), new Date(saved.updated).getTime() + 1)).toISOString() }
        else t.syncedAt = t.updatedAt
      } else {
        const f = fromRemote(r)
        if (day(f.due) === day(t.due)) { f.due = t.due; f.hasTime = t.hasTime }
        if (f.done && t.done) f.doneAt = t.doneAt
        if (r.priority === undefined || (p.normPriority && p.normPriority(t.priority) === r.priority)) delete f.priority
        Object.assign(t, f, { updatedAt: now() })
        t.syncedAt = t.updatedAt
      }
    }

    for (const t of db.tasks) {
      if (t.listId !== list.id || t.parentId) continue
      if (t.externalId?.startsWith(tpre)) {
        // ve službě už není: smazáno tam
        if (!remoteIds.has(t.externalId) && !t.deleted) { t.deleted = true; t.updatedAt = now(); t.syncedAt = t.updatedAt }
        continue
      }
      if (t.deleted || t.externalId?.startsWith('feed:')) continue
      // nový úkol založený v Úkolníčku (nebo sem přesunutý)
      const r = await p.create(rl.id, t)
      t.externalId = tpre + r.id
      t.source = p.key
      t.updatedAt = now(); t.syncedAt = t.updatedAt
      res.pushed++
    }
  }

  // přesunuté do seznamu mimo službu: vazbu zrušit
  for (const t of db.tasks) {
    if (t.externalId && movedOld.has(t.externalId) && !listExtOf.get(t.listId)?.startsWith(pre)) {
      t.externalId = undefined; t.syncedAt = undefined; t.source = 'local'; t.updatedAt = now()
    }
  }
  return res
}

/**
 * Seznam smazaný v Úkolníčku, který ve službě pořád je: smazat ho i tam, aby se při další synchronizaci nevrátil.
 * Úkoly z něj jsou po smazání v Inboxu Úkolníčku; nové nedokončené úkoly, které mezitím přibyly ve službě,
 * se do Inboxu převezmou taky, aby se smazáním seznamu nic neztratilo.
 * Výchozí seznam (Google „Moje úkoly“) smazat nejde: zůstane v Úkolníčku skrytý a jeho úkoly se přestěhují do Inboxu.
 */
async function dropDeletedList(db: DB, p: Provider, listId: string, lext: string, movedOld: Set<string>, res: SyncResult) {
  const tpre = lext + ':'
  const remote = await p.tasks(listId)
  const known = new Set(db.tasks.map(t => t.externalId).filter(Boolean))
  const taken: RemoteTask[] = []
  for (const r of remote) {
    const ext = tpre + r.id
    if (movedOld.has(ext)) { taken.push(r); continue }
    if (known.has(ext) || r.done) continue
    db.tasks.push(newTask({ ...fromRemote(r), listId: INBOX_ID, origin: p.label }))
    res.added++; taken.push(r)
  }
  let removed = false
  if (p.removeList) { try { await p.removeList(listId); removed = true; res.pushed++ } catch { /* výchozí seznam */ } }
  if (!removed) for (const r of taken) { await p.remove(listId, r.id); res.pushed++ }
  // úkoly, které v Úkolníčku zůstaly ve smazaném seznamu (např. z jiného zařízení), do Inboxu
  for (const t of db.tasks) {
    if (t.listId !== lext) continue
    t.listId = INBOX_ID; t.externalId = undefined; t.syncedAt = undefined; t.source = 'local'; t.updatedAt = now()
  }
}

function fromRemote(r: RemoteTask): Partial<Task> {
  return {
    title: r.title, notes: r.notes, due: r.due, hasTime: false, done: r.done,
    doneAt: r.done ? (r.doneAt ?? now()) : undefined,
    ...(r.priority !== undefined ? { priority: r.priority } : {}),
  }
}

function differs(t: Task, r: RemoteTask, p: Provider) {
  if (t.title !== r.title || (t.notes || '') !== (r.notes || '') || t.done !== r.done) return true
  if (day(t.due) !== day(r.due)) return true
  if (r.priority !== undefined && p.normPriority && p.normPriority(t.priority) !== r.priority) return true
  return false
}
