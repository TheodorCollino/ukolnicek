import { DB, Task } from './model'
import { CalEvent } from './calendar'

/*
 * Kontrola duplicit. Uživatel chce při duplicitě nechat jen záznam z Googlu:
 *  - dva stejné nedokončené úkoly (stejný název a den termínu): zůstane ten z Google Tasks,
 *    jinak ten ze zakázek (feed, ten by se stejně vrátil), jinak nejstarší,
 *  - úkol se stejným názvem jako událost v Google Kalendáři ve stejných dnech: zůstane událost,
 *  - stejná událost ve dvou kalendářích se v kalendáři ukáže jen jednou.
 */

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const day = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const rank = (t: Task) => (t.source === 'gtasks' ? 0 : t.source === 'feed' ? 1 : 2)

/** Smaže nadbytečné kopie úkolů. Vrací názvy smazaných. */
export function dedupeTasks(db: DB, events: CalEvent[] = [], now = new Date().toISOString()): string[] {
  const removed: string[] = []
  const kill = (t: Task) => {
    t.deleted = true; t.updatedAt = now
    for (const s of db.tasks) if (s.parentId === t.id && !s.deleted) { s.deleted = true; s.updatedAt = now }
    removed.push(t.title)
  }
  const open = db.tasks.filter(t => !t.deleted && !t.done && !t.parentId && norm(t.title))

  // 1) úkol × úkol
  const groups = new Map<string, Task[]>()
  for (const t of open) { const k = norm(t.title) + '|' + day(t.due); groups.set(k, [...(groups.get(k) ?? []), t]) }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    g.sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt))
    for (const t of g.slice(1)) if (t.source !== 'feed' && t.source !== 'gtasks') kill(t)
  }

  // 2) úkol × událost v Google Kalendáři (stejný název, termín úkolu ve dnech události ±1 den)
  const DAY = 864e5
  for (const t of open) {
    if (t.deleted || !t.due || t.source === 'feed' || t.source === 'gtasks') continue
    const n = norm(t.title), due = new Date(t.due).getTime()
    if (events.some(e => norm(e.title) === n && due >= new Date(e.start).getTime() - DAY && due <= new Date(e.end).getTime() + DAY)) kill(t)
  }
  return removed
}

/** Stejná událost ve více kalendářích (třeba vlastní a odebíraný z Outlooku) jen jednou. */
export function dedupeEvents<T extends { title: string; start: string; end: string }>(events: T[]): T[] {
  const seen = new Set<string>()
  return events.filter(e => { const k = norm(e.title) + '|' + e.start + '|' + e.end; if (seen.has(k)) return false; seen.add(k); return true })
}
