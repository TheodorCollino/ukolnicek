export type Mode = 'personal' | 'work' | 'both'
export type Source = 'local' | 'ticktick' | 'feed' | 'gtasks' | 'mstodo' | 'gmail'

export interface List {
  id: string
  name: string
  color: string
  mode: Mode
  source: Source
  /** např. "feed:work-zakazky:z27" nebo "ticktick:<id>" */
  externalId?: string
  order: number
  isInbox?: boolean
  updatedAt: string
}

export interface Task {
  id: string
  title: string
  notes: string
  /** ISO datum a čas termínu */
  due?: string
  hasTime: boolean
  /** 0 žádná, 1 nízká, 2 střední, 3 vysoká */
  priority: number
  done: boolean
  doneAt?: string
  tags: string[]
  listId: string
  parentId?: string
  order: number
  createdAt: string
  updatedAt: string
  source: Source
  externalId?: string
  /** odkaz zpět do aplikace, odkud úkol přišel */
  link?: string
  /** název zdroje pro zobrazení (např. "work-zakazky", "Claude", "Gemini") */
  origin?: string
  assignee?: string
  repeat?: string
  deleted?: boolean
  /** režim úkolu v seznamu pro oba režimy (Inbox); jinak platí režim seznamu */
  mode?: Mode
  /** updatedAt v okamžiku poslední shody se vzdálenou službou (Google Tasks, To Do) */
  syncedAt?: string
}

export interface DB {
  version: 1
  lists: List[]
  tasks: Task[]
}

export const now = () => new Date().toISOString()
export const uid = () =>
  (globalThis.crypto && 'randomUUID' in globalThis.crypto)
    ? globalThis.crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)

export const INBOX_ID = 'inbox'

export function emptyDB(): DB {
  return {
    version: 1,
    lists: [{ id: INBOX_ID, name: 'Inbox', color: '#5F6670', mode: 'both', source: 'local', order: -1, isInbox: true, updatedAt: now() }],
    tasks: [],
  }
}

/** Skutečný režim úkolu: podle seznamu, u společného seznamu podle úkolu. */
export function taskMode(t: Task, listMode: Mode | undefined): Mode {
  const lm = listMode ?? 'both'
  return lm === 'both' ? (t.mode ?? 'both') : lm
}

export function inMode(mode: Mode, current: Mode) {
  return mode === 'both' || current === 'both' || mode === current
}

/** Výchozí režim podle názvu seznamu (dá se pak změnit). */
export function guessMode(name: string): Mode {
  const n = name.toLowerCase()
  if (n === 'inbox') return 'both'
  if (/osobn|domácnost|nákup|rodina|zdrav/.test(n)) return 'personal'
  return 'work'
}

export const PRIORITY_COLORS = ['#8A9099', '#2F5FD0', '#E37400', '#D93025']
export const PRIORITY_LABELS = ['Žádná', 'Nízká', 'Střední', 'Vysoká']
export const MODE_ACCENT: Record<Mode, string> = { personal: '#2F5FD0', work: '#0E7C66', both: '#2F5FD0' }
export const MODE_LABEL: Record<Mode, string> = { personal: 'Osobní', work: 'Pracovní', both: 'Oba režimy' }
