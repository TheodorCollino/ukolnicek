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
  /** id zrcadlového seznamu v Google Tasks (pro Gemini) */
  mirrorId?: string
  /** vlastní skupina (složka) v postranním panelu */
  group?: string
  /**
   * Smazaný seznam zůstává v datech jako „náhrobek“, aby ho synchronizace (cloud, jiné zařízení,
   * Google Tasks) nevrátila zpátky. V aplikaci se nezobrazuje.
   */
  deleted?: boolean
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
  /** pravidlo opakování ve tvaru RRULE (jako TickTick), viz repeat.ts */
  repeat?: string
  /** 'done' = další termín se počítá od dokončení, jinak od termínu */
  repeatFrom?: 'due' | 'done'
  /** id prvního úkolu opakované řady (další výskyty mají id <řada>@<datum>) */
  seriesId?: string
  deleted?: boolean
  /** režim úkolu v seznamu pro oba režimy (Inbox); jinak platí režim seznamu */
  mode?: Mode
  /** zrcadlo v Google Tasks: id úkolu, id seznamu a updatedAt v době zápisu */
  mirrorId?: string
  mirrorList?: string
  mirroredAt?: string
  /** updatedAt v okamžiku poslední shody se vzdálenou službou (Google Tasks, To Do) */
  syncedAt?: string
}

export interface NoteAttachment {
  /** název souboru ve složce Ukolnicek */
  name?: string
  /** id souboru na Google Drive (když je známé) */
  driveId?: string
  /** popisek, např. "Strana 1" */
  title?: string
}

export interface Note {
  id: string
  title: string
  /** text v Markdownu */
  body: string
  /** den, kdy poznámka vznikla (YYYY-MM-DD) */
  date?: string
  mode: Mode
  tags: string[]
  source: 'local' | 'feed'
  /** odkud přepis je (např. "reMarkable") */
  origin?: string
  /** soubor poznamky-<app>… na Google Drive */
  app?: string
  link?: string
  /** id úkolů vytažených z poznámky (jako v ukoly-*.json) */
  taskRefs?: string[]
  /** původní stránky (PDF nebo obrázek) ve složce Ukolnicek na Google Drive */
  attachments?: NoteAttachment[]
  /** novější přepis ze zdroje, který čeká, protože poznámka byla upravená v Úkolníčku */
  incoming?: { title: string; body: string; at: string }
  archived?: boolean
  deleted?: boolean
  createdAt: string
  updatedAt: string
  /** updatedAt v okamžiku posledního načtení ze souboru; jiná hodnota = upraveno v Úkolníčku */
  syncedAt?: string
}

export interface DB {
  version: 1
  lists: List[]
  tasks: Task[]
  notes?: Note[]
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
    notes: [],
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

/** Barvy jsou v styles.css (proměnné), tady jen odkazy na ně, aby seděly i v tmavém režimu. */
export const PRIORITY_COLORS = ['var(--p0)', 'var(--p1)', 'var(--p2)', 'var(--p3)']
export const PRIORITY_LABELS = ['Žádná', 'Nízká', 'Střední', 'Vysoká']
/** Zvýraznění v aplikaci je ve všech režimech stejné (tmavě modrá podle PhotoVaN); režim ukazují jen tečky. */
export const MODE_ACCENT: Record<Mode, string> = { personal: 'var(--brand)', work: 'var(--brand)', both: 'var(--brand)' }
/** Barva tečky seznamu, kalendáře, štítku: vždy podle režimu. */
export const MODE_DOT: Record<Mode, string> = { personal: 'var(--personal)', work: 'var(--work)', both: 'var(--shared)' }
export const MODE_LABEL: Record<Mode, string> = { personal: 'Osobní', work: 'Pracovní', both: 'Oba režimy' }
