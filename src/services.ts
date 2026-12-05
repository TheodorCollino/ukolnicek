import { DB, Task } from './model'
import { Provider, RemoteTask, dateOnlyToIso, isoToDateOnly, syncProvider } from './remote'
import { getDB, getPref, mutate, replaceDB, setPref, syncWrite } from './store'
import { googleFetch } from './drive'
import { msFetch, msConnected } from './microsoft'
import { syncMail } from './gmail'
import { MIRROR_PREFIX, MirrorApi, MirrorTask, dropMirrorCopies, mirrorToGoogle } from './mirror'

/* ---------- Google Tasks (sem zapisuje i Gemini) ---------- */

const GT = 'https://tasks.googleapis.com/tasks/v1'
const gt = (path: string, init?: RequestInit) => googleFetch(GT + path, init, 'Google Tasks')

function gtBody(t: Task) {
  return JSON.stringify({
    title: t.title, notes: t.notes || '',
    due: t.due ? isoToDateOnly(t.due) + 'T00:00:00.000Z' : null,
    status: t.done ? 'completed' : 'needsAction',
    ...(t.done ? {} : { completed: null }),
  })
}
const gtTask = (x: any): RemoteTask => ({
  id: x.id, title: x.title || '', notes: x.notes || '',
  due: x.due ? dateOnlyToIso(x.due) : undefined,
  done: x.status === 'completed', doneAt: x.completed, updated: x.updated,
})

export const googleTasks: Provider = {
  key: 'gtasks', label: 'Google Tasks',
  async lists() {
    const j = await (await gt('/users/@me/lists?maxResults=100')).json()
    // zrcadlové seznamy pro Gemini se zpátky nenačítají, ani když je někdo v Google přejmenuje
    const skip = new Set([...getPref<string[]>('gtasks-ignore', []), ...getDB().lists.map(l => l.mirrorId).filter(Boolean)])
    return (j.items ?? []).filter((l: any) => !String(l.title).startsWith(MIRROR_PREFIX) && !skip.has(l.id)).map((l: any) => ({ id: l.id, name: l.title }))
  },
  async tasks(listId) {
    const out: RemoteTask[] = []
    let page = ''
    do {
      const j = await (await gt(`/lists/${listId}/tasks?showCompleted=true&showHidden=true&maxResults=100${page ? '&pageToken=' + page : ''}`)).json()
      for (const x of j.items ?? []) if (!x.deleted) out.push(gtTask(x))
      page = j.nextPageToken ?? ''
    } while (page)
    return out
  },
  async create(listId, t) {
    return gtTask(await (await gt(`/lists/${listId}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: gtBody(t) })).json())
  },
  async update(listId, id, t) {
    return gtTask(await (await gt(`/lists/${listId}/tasks/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: gtBody(t) })).json())
  },
  async remove(listId, id) { await gt(`/lists/${listId}/tasks/${id}`, { method: 'DELETE' }) },
  async removeList(listId) { await gt(`/users/@me/lists/${listId}`, { method: 'DELETE' }) },
}

const json = { 'Content-Type': 'application/json' }
const mirrorApi: MirrorApi = {
  async lists() {
    const out: { id: string; title: string }[] = []
    let page = ''
    do {
      const j = await (await gt(`/users/@me/lists?maxResults=100${page ? '&pageToken=' + page : ''}`)).json()
      for (const l of j.items ?? []) out.push({ id: l.id, title: l.title })
      page = j.nextPageToken ?? ''
    } while (page)
    return out
  },
  async createList(title) { return (await (await gt('/users/@me/lists', { method: 'POST', headers: json, body: JSON.stringify({ title }) })).json()).id },
  async renameList(id, title) { await gt(`/users/@me/lists/${id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ title }) }) },
  async deleteList(id) { await gt(`/users/@me/lists/${id}`, { method: 'DELETE' }) },
  async createTask(listId, body) { return (await (await gt(`/lists/${listId}/tasks`, { method: 'POST', headers: json, body: JSON.stringify(body) })).json()).id },
  async updateTask(listId, id, body) { await gt(`/lists/${listId}/tasks/${id}`, { method: 'PATCH', headers: json, body: JSON.stringify(body) }) },
  async deleteTask(listId, id) { await gt(`/lists/${listId}/tasks/${id}`, { method: 'DELETE' }) },
  async listTasks(listId) {
    const out: MirrorTask[] = []
    let page = ''
    do {
      const j = await (await gt(`/lists/${listId}/tasks?showCompleted=true&showHidden=true&maxResults=100${page ? '&pageToken=' + page : ''}`)).json()
      for (const x of j.items ?? []) if (!x.deleted) out.push(x)
      page = j.nextPageToken ?? ''
    } while (page)
    return out
  },
}

/** Zrcadlo běží jen se sdílenými daty (Google Drive), jinak by zařízení s prázdnými daty zakládalo duplicity. */
export const mirrorOn = () => getPref('gtasks-connected', false) && getPref('drive-connected', false) && getPref('gtasks-mirror', true)

/* ---------- Microsoft To Do (Outlook.com) ---------- */

const IMP_TO_P: Record<string, number> = { low: 1, normal: 0, high: 3 }
const P_TO_IMP = ['normal', 'low', 'high', 'high']

function msBody(t: Task) {
  return JSON.stringify({
    title: t.title,
    body: { content: t.notes || '', contentType: 'text' },
    importance: P_TO_IMP[t.priority] ?? 'normal',
    status: t.done ? 'completed' : 'notStarted',
    dueDateTime: t.due ? { dateTime: isoToDateOnly(t.due) + 'T00:00:00', timeZone: 'UTC' } : null,
  })
}
const stripHtml = (s: string) => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
const msTask = (x: any): RemoteTask => ({
  id: x.id, title: x.title || '',
  notes: x.body?.contentType === 'html' ? stripHtml(x.body?.content || '') : (x.body?.content || '').trim(),
  due: x.dueDateTime?.dateTime ? dateOnlyToIso(x.dueDateTime.dateTime) : undefined,
  done: x.status === 'completed',
  doneAt: x.completedDateTime?.dateTime ? new Date(x.completedDateTime.dateTime + 'Z').toISOString() : undefined,
  priority: IMP_TO_P[x.importance] ?? 0,
  updated: x.lastModifiedDateTime,
})
const G = 'https://graph.microsoft.com/v1.0/me/todo'

export const microsoftTodo: Provider = {
  key: 'mstodo', label: 'Microsoft To Do',
  normPriority: p => IMP_TO_P[P_TO_IMP[p] ?? 'normal'],
  async lists() {
    const j = await (await msFetch(G + '/lists')).json()
    return (j.value ?? []).map((l: any) => ({ id: l.id, name: l.wellknownListName === 'defaultList' && /^tasks$/i.test(l.displayName) ? 'Úkoly (Outlook)' : l.displayName }))
  },
  async tasks(listId) {
    const out: RemoteTask[] = []
    let url: string | undefined = `${G}/lists/${listId}/tasks?$top=100`
    while (url) {
      const j: any = await (await msFetch(url)).json()
      for (const x of j.value ?? []) out.push(msTask(x))
      url = j['@odata.nextLink']
    }
    return out
  },
  async create(listId, t) {
    return msTask(await (await msFetch(`${G}/lists/${listId}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: msBody(t) })).json())
  },
  async update(listId, id, t) {
    await msFetch(`${G}/lists/${listId}/tasks/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: msBody(t) })
  },
  async remove(listId, id) { await msFetch(`${G}/lists/${listId}/tasks/${id}`, { method: 'DELETE' }) },
  async removeList(listId) { await msFetch(`${G}/lists/${listId}`, { method: 'DELETE' }) },
}

/* ---------- rychlé odeslání změn do Google Tasks ---------- */

/**
 * Odškrtnutí nebo úprava úkolu z Google Tasks se pošle hned (do pár sekund),
 * ne až s celou synchronizací. Úspěšně odeslané úkoly se označí jako synchronizované.
 */
let quickRunning = false
export async function pushGoogleTasksNow(): Promise<string[]> {
  const notes: string[] = []
  if (quickRunning || !getPref('gtasks-connected', false)) return notes
  quickRunning = true
  try {
    const pending = getDB().tasks.filter(t => t.source === 'gtasks' && t.externalId && !t.deleted && !t.parentId && t.updatedAt > (t.syncedAt ?? ''))
    for (const t of pending) {
      const [, listId, id] = t.externalId!.split(':')
      if (!listId || !id) continue
      const r = await googleTasks.update(listId, id, t)
      if (r && r.done !== t.done) { notes.push(`Google Tasks nepřijal změnu úkolu „${t.title || 'bez názvu'}“.`); continue }
      syncWrite(() => mutate(d => { const x = d.tasks.find(y => y.id === t.id); if (x && x.updatedAt === t.updatedAt) x.syncedAt = x.updatedAt }))
    }
  } catch (e) { notes.push((e as Error).message) }
  finally { quickRunning = false }
  return notes
}

/* ---------- spuštění ---------- */

export function servicesConnected() {
  return getPref('gtasks-connected', false) || getPref('gmail-connected', false) || msConnected()
}

export async function syncServices(notes: string[]) {
  if (getPref('gmail-connected', false)) {
    try {
      const work: DB = structuredClone(getDB())
      const n = await syncMail(work)
      if (n) { syncWrite(() => replaceDB(applySynced(getDB(), work))); notes.push(`E-mail: ${n} nových úkolů`) }
    } catch (e) { notes.push((e as Error).message) }
  }
  const run: [Provider, boolean][] = [[googleTasks, getPref('gtasks-connected', false)], [microsoftTodo, msConnected()]]
  for (const [p, on] of run) {
    if (!on) continue
    try {
      const work: DB = structuredClone(getDB())
      const r = await syncProvider(work, p, 'personal')
      const merged = applySynced(getDB(), work)
      if (p.key === 'gtasks') {
        const dropped = dropMirrorCopies(merged)
        if (dropped.length) { setPref('gtasks-ignore', [...new Set([...getPref<string[]>('gtasks-ignore', []), ...dropped])]); r.added = 0 }
      }
      syncWrite(() => replaceDB(merged))
      if (r.added) notes.push(`${p.label}: ${r.added} nových úkolů`)
      for (const f of r.failed) notes.push(`${p.label} nepřijal změnu úkolu „${f || 'bez názvu'}“.`)
    } catch (e) { notes.push((e as Error).message) }
  }
  await runMirror(notes)
}

async function runMirror(notes: string[]) {
  if (!mirrorOn()) return
  try {
    const work: DB = structuredClone(getDB())
    const trash = getPref<string[]>('mirror-trash', [])
    const n = await mirrorToGoogle(work, mirrorApi, trash)
    setPref('mirror-trash', [])
    if (n) syncWrite(() => replaceDB(applySynced(getDB(), work)))
  } catch (e) { notes.push('Zrcadlo pro Gemini: ' + (e as Error).message) }
}

/** Převezme výsledek synchronizace, ale nepřepíše, co uživatel mezitím změnil. */
export function applySynced(live: DB, work: DB): DB {
  const pick = <T extends { id: string; updatedAt: string }>(a: T[], b: T[]) => {
    const m = new Map(a.map(x => [x.id, x]))
    for (const y of b) {
      const x = m.get(y.id)
      if (!x || y.updatedAt > x.updatedAt || (y.updatedAt === x.updatedAt)) m.set(y.id, y)
      else if ((y as any).mirrorId && !(x as any).mirrorId) m.set(y.id, { ...x, mirrorId: (y as any).mirrorId, mirrorList: (y as any).mirrorList, mirroredAt: (y as any).mirroredAt })
    }
    return [...m.values()]
  }
  return { version: 1, lists: pick(live.lists, work.lists), tasks: pick(live.tasks, work.tasks) }
}
