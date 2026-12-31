import { useSyncExternalStore } from 'react'
import { DB, List, Note, Task, emptyDB, now, uid, INBOX_ID } from './model'
import { newTask } from './importers'
import { nextOccurrence, spawnRepeats, ymd } from './repeat'

const KEY = 'ukolnicek-db-v1'
type Listener = () => void

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const db = JSON.parse(raw) as DB
      if (!db.lists.some(l => l.id === INBOX_ID)) db.lists.unshift(emptyDB().lists[0])
      if (!Array.isArray(db.notes)) db.notes = []
      return db
    }
  } catch { /* prázdné nebo nedostupné úložiště */ }
  return emptyDB()
}

let db: DB = load()
const listeners = new Set<Listener>()
let saveTimer: ReturnType<typeof setTimeout> | undefined

let quiet = 0
function commit() {
  // dokončené opakované úkoly (tady, v Google Tasks i na jiném zařízení) dostanou další výskyt
  const spawned = spawnRepeats(db) > 0
  db = { ...db, lists: [...db.lists], tasks: [...db.tasks], notes: [...(db.notes ?? [])] }
  const notify = quiet === 0 || spawned
  listeners.forEach(l => l())
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* plné úložiště */ }
    if (notify) onChange?.()
    saved.forEach(f => f())
  }, 150)
}

/** Volá se po každém uložení, i po změnách ze synchronizace (cloud si sám pozná, co je nové). */
const saved = new Set<() => void>()
export function onSaved(fn: () => void) { saved.add(fn); return () => { saved.delete(fn) } }

/** Volá se po každé uložené změně (synchronizace s Google Drive). */
let onChange: (() => void) | undefined
export function setOnChange(fn: () => void) { onChange = fn }

export function getDB() { return db }
export function replaceDB(next: DB) { db = next; commit() }

/** Změny ze synchronizace: uloží se, ale nespustí další synchronizaci. */
export function syncWrite(fn: () => void) { quiet++; try { fn() } finally { quiet-- } }

export function useDB(): DB {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => db)
}

/** Změna databáze uvnitř funkce, pak uložení. */
export function mutate(fn: (d: DB) => void) { fn(db); commit() }

/** úkol s podúkoly smazat / obnovit */
function setFamily(id: string, deleted: boolean) {
  mutate(d => { d.tasks = d.tasks.map(x => x.id === id || x.parentId === id ? { ...x, deleted, updatedAt: now() } : x) })
}

export const actions = {
  addTask(p: Partial<Task>) {
    const t = newTask(p)
    mutate(d => { d.tasks.push(t) })
    return t
  },
  updateTask(id: string, p: Partial<Task>) {
    mutate(d => {
      const i = d.tasks.findIndex(t => t.id === id)
      if (i >= 0) d.tasks[i] = { ...d.tasks[i], ...p, updatedAt: now() }
    })
  },
  /** Odškrtnout / vrátit. `at` = čas odškrtnutí, když vzniklo jinde (Asistent). */
  toggle(id: string, at?: string) {
    const t = db.tasks.find(t => t.id === id)
    if (!t) return
    const wasDone = t.done
    if (wasDone && t.repeat && !t.parentId) {
      // vrácení odškrtnutí: nedotčený další výskyt zmizí (nové odškrtnutí ho zase vrátí)
      const occ = nextOccurrence(t)
      const next = occ && db.tasks.find(x => x.id === occ.id)
      if (next && !next.done && !next.deleted && next.title === t.title && next.due && ymd(new Date(next.due)) === ymd(occ.due)) setFamily(next.id, true)
    }
    actions.updateTask(id, { done: !wasDone, doneAt: !wasDone ? at ?? now() : undefined })
    if (!wasDone && t.repeat && !t.parentId) {
      const occ = nextOccurrence(db.tasks.find(x => x.id === id)!)
      if (occ && db.tasks.find(x => x.id === occ.id)?.deleted) setFamily(occ.id, false)
    }
  },
  deleteTask(id: string) {
    mutate(d => {
      const ids = new Set([id, ...d.tasks.filter(t => t.parentId === id).map(t => t.id)])
      d.tasks = d.tasks.map(t => ids.has(t.id) ? { ...t, deleted: true, updatedAt: now() } : t)
    })
  },
  addList(p: Partial<List>) {
    const l: List = { id: crypto.randomUUID(), name: 'Nový seznam', color: '#2F5FD0', mode: 'personal', source: 'local', order: db.lists.length, updatedAt: now(), ...p }
    mutate(d => { d.lists.push(l) })
    return l
  },
  updateList(id: string, p: Partial<List>) {
    mutate(d => {
      const i = d.lists.findIndex(l => l.id === id)
      if (i >= 0) d.lists[i] = { ...d.lists[i], ...p, updatedAt: now() }
    })
  },
  addNote(p: Partial<Note>) {
    const t = now()
    const n: Note = { id: uid(), title: '', body: '', mode: 'both', tags: [], source: 'local', createdAt: t, updatedAt: t, date: new Date().toLocaleDateString('sv-SE'), ...p }
    mutate(d => { (d.notes ??= []).push(n) })
    return n
  },
  updateNote(id: string, p: Partial<Note>) {
    mutate(d => {
      const arr = d.notes ?? []
      const i = arr.findIndex(n => n.id === id)
      if (i >= 0) arr[i] = { ...arr[i], ...p, updatedAt: now() }
    })
  },
  deleteList(id: string) {
    if (id === INBOX_ID) return
    const mid = db.lists.find(l => l.id === id)?.mirrorId
    if (mid) setPref('mirror-trash', [...getPref<string[]>('mirror-trash', []), mid])
    mutate(d => {
      // náhrobek místo odebrání: jinak by seznam vrátil cloud nebo další synchronizace s Google Tasks
      d.lists = d.lists.map(l => l.id === id ? { ...l, deleted: true, updatedAt: now() } : l)
      d.tasks = d.tasks.map(t => t.listId === id ? { ...t, listId: INBOX_ID, updatedAt: now() } : t)
    })
  },
}

/* ---------- drobná nastavení jen pro toto zařízení ---------- */

export function getPref<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem('ukolnicek-pref-' + key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
export function setPref(key: string, v: unknown) {
  try { localStorage.setItem('ukolnicek-pref-' + key, JSON.stringify(v)) } catch { /* ignore */ }
}
