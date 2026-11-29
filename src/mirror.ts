import { DB, MODE_LABEL, Task, taskMode } from './model'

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

const wanted = (t: Task) => !t.parentId && !t.deleted &&
  !(t.done && t.doneAt && Date.now() - new Date(t.doneAt).getTime() > OLD_DONE_DAYS * 864e5)

/** Jeden běh zrcadla nad kopií dat. Vrací počet změn v Google Tasks. */
export async function mirrorToGoogle(db: DB, api: MirrorApi, trash: string[] = []): Promise<number> {
  let ops = 0
  const remote = new Map((await api.lists()).map(l => [l.id, l.title]))
  // seznamy smazané v Úkolníčku
  for (const id of trash) if (remote.has(id)) { await api.deleteList(id); remote.delete(id); ops++ }
  const lists = db.lists.filter(l => l.source !== 'gtasks')

  for (const l of lists) {
    if (ops >= MAX_OPS) break
    const title = MIRROR_PREFIX + l.name
    const has = db.tasks.some(t => t.listId === l.id && wanted(t))
    if (!l.mirrorId || !remote.has(l.mirrorId)) {
      if (!has) continue
      l.mirrorId = await api.createList(title); ops++
      remote.set(l.mirrorId, title)
      for (const t of db.tasks) if (t.mirrorList && t.mirrorList !== l.mirrorId && t.listId === l.id) { t.mirrorId = undefined; t.mirrorList = undefined }
    } else if (remote.get(l.mirrorId) !== title) { await api.renameList(l.mirrorId, title); ops++ }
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
