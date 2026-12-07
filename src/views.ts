import { DB, Mode, Task, inMode, taskMode } from './model'

export interface Section { id: string; title: string; tone?: 'red' | 'muted'; tasks: Task[]; empty?: string; side?: boolean }
/** side: na širokém displeji v pravém sloupci (2/3 : 1/3), na telefonu pod ostatními */

const sod = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const add = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

export function visibleTasks(db: DB, mode: Mode): Task[] {
  const listMode = new Map(db.lists.map(l => [l.id, l.mode]))
  return db.tasks.filter(t => !t.deleted && !t.parentId && inMode(taskMode(t, listMode.get(t.listId)), mode))
}

export function sortTasks(ts: Task[]): Task[] {
  return [...ts].sort((a, b) => {
    if (a.due && b.due && a.due !== b.due) {
      const ad = a.due.slice(0, 10), bd = b.due.slice(0, 10)
      if (ad === bd && a.hasTime !== b.hasTime) return a.hasTime ? -1 : 1
      return a.due < b.due ? -1 : 1
    }
    if (!!a.due !== !!b.due) return a.due ? -1 : 1
    if (a.priority !== b.priority) return b.priority - a.priority
    return a.order - b.order
  })
}

const inDay = (t: Task, start: Date) => !!t.due && new Date(t.due) >= start && new Date(t.due) < add(start, 1)

export function todaySections(ts: Task[], now = new Date()): Section[] {
  const start = sod(now)
  const open = ts.filter(t => !t.done)
  const overdue = open.filter(t => t.due && new Date(t.due) < start)
  const today = open.filter(t => inDay(t, start))
  const done = ts.filter(t => t.done && t.doneAt && new Date(t.doneAt) >= start)
  const s: Section[] = []
  if (overdue.length) s.push({ id: 'overdue', title: 'Zpožděné', tone: 'red', tasks: sortTasks(overdue) })
  s.push({ id: 'today', title: 'Dnes', tasks: sortTasks(today), empty: 'Na dnešek nic nečeká.' })
  if (done.length) s.push({ id: 'done', title: 'Hotovo dnes', tone: 'muted', tasks: done })
  const later = open.filter(t => t.due && new Date(t.due) >= add(start, 1))
  if (later.length) s.push({ id: 'today-later', title: 'Později', tasks: sortTasks(later), side: true })
  const nodate = open.filter(t => !t.due)
  if (nodate.length) s.push({ id: 'today-nodate', title: 'Bez termínu', tone: 'muted', tasks: sortTasks(nodate), side: true })
  return s
}

export function weekSections(ts: Task[], now = new Date()): Section[] {
  const start = sod(now)
  const open = ts.filter(t => !t.done)
  const s: Section[] = []
  const overdue = open.filter(t => t.due && new Date(t.due) < start)
  if (overdue.length) s.push({ id: 'overdue', title: 'Zpožděné', tone: 'red', tasks: sortTasks(overdue) })
  for (let i = 0; i < 7; i++) {
    const d = add(start, i)
    s.push({ id: 'd' + i, title: dayTitle(d, i), tasks: sortTasks(open.filter(t => inDay(t, d))), empty: 'Nic naplánováno' })
  }
  const later = open.filter(t => t.due && new Date(t.due) >= add(start, 7))
  if (later.length) s.push({ id: 'later', title: 'Později', tasks: sortTasks(later), side: true })
  const nodate = open.filter(t => !t.due)
  if (nodate.length) s.push({ id: 'nodate', title: 'Bez termínu', tone: 'muted', tasks: sortTasks(nodate), side: true })
  return s
}

export function listSections(db: DB, listId: string, mode: Mode = 'both'): Section[] {
  const lm = db.lists.find(l => l.id === listId)?.mode
  const ts = db.tasks.filter(t => t.listId === listId && !t.parentId && !t.deleted && inMode(taskMode(t, lm), mode))
  const open = sortTasks(ts.filter(t => !t.done))
  const done = ts.filter(t => t.done).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')).slice(0, 30)
  const s: Section[] = [{ id: 'open', title: '', tasks: open, empty: 'Seznam je prázdný.' }]
  if (done.length) s.push({ id: 'done', title: 'Hotovo', tone: 'muted', tasks: done })
  return s
}

export function dayTitle(d: Date, offset: number) {
  if (offset === 0) return 'Dnes'
  if (offset === 1) return 'Zítra'
  const wd = d.toLocaleDateString('cs-CZ', { weekday: 'long' })
  return wd.charAt(0).toUpperCase() + wd.slice(1) + ' ' + d.getDate() + '. ' + (d.getMonth() + 1) + '.'
}

export function dueLabel(t: Task, now = new Date()): { text: string; tone: 'red' | 'accent' | 'muted' } | null {
  if (!t.due) return null
  const d = new Date(t.due)
  const diff = Math.round((sod(d).getTime() - sod(now).getTime()) / 86400000)
  const time = t.hasTime ? ' ' + d.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' }) : ''
  const tone = diff < 0 && !t.done ? 'red' : diff === 0 ? 'accent' : 'muted'
  let text: string
  if (diff === 0) text = 'Dnes'
  else if (diff === 1) text = 'Zítra'
  else if (diff === -1) text = 'Včera'
  else if (diff > 1 && diff < 7) text = dayTitle(d, diff)
  else text = d.getDate() + '. ' + (d.getMonth() + 1) + '.' + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '')
  return { text: text + time, tone }
}

/** bez diakritiky a velikosti písmen, aby „kontrolni den“ našlo „Kontrolní den“ */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Hledání v názvu, poznámce, štítcích, názvu seznamu a v podúkolech. Všechna slova musí sedět. */
export function searchSections(db: DB, ts: Task[], q: string): Section[] {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const listName = new Map(db.lists.map(l => [l.id, l.name]))
  const subs = new Map<string, string[]>()
  for (const t of db.tasks) if (t.parentId && !t.deleted) subs.set(t.parentId, [...(subs.get(t.parentId) ?? []), t.title])
  const hay = (t: Task) => fold([t.title, t.notes, t.tags.map(x => '#' + x).join(' '), listName.get(t.listId) ?? '', t.origin ?? '', ...(subs.get(t.id) ?? [])].join(' '))
  const hits = ts.filter(t => { const h = hay(t); return words.every(w => h.includes(w)) })
  const open = sortTasks(hits.filter(t => !t.done))
  const done = hits.filter(t => t.done).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''))
  const s: Section[] = [{ id: 'found', title: open.length ? 'Nalezeno' : '', tasks: open, empty: done.length ? 'Nic nedokončeného.' : 'Nic nenalezeno.' }]
  if (done.length) s.push({ id: 'done', title: 'Hotovo', tone: 'muted', tasks: done })
  return s
}
