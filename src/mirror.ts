import { DB, List, MODE_LABEL, Task, taskMode } from './model'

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
}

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
    list?.name, time && 'v ' + time, t.origin, t.tags.length ? t.tags.map(x => '#' + x).join(' ') : '',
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
  const lists = db.lists.filter(l => l.source !== 'gtasks')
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
