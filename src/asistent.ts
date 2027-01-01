import { DB, Mode, Task, now, taskMode } from './model'
import { describeRule, firstOnOrAfter, formatRule, parseRule } from './repeat'
import { actions, getDB } from './store'

/*
 * Výměna s aplikací Asistent přes složku Ukolnicek na Google Drive:
 *   ukolnicek-stav.json             nedokončené úkoly (zapisuje Úkolníček, Asistent jen čte)
 *   odskrtnuto-<zdroj>-<cokoli>.json úkoly odškrtnuté jinde (zakládá Asistent, Úkolníček je převezme a uklidí)
 *   zmeny-<zdroj>-<cokoli>.json     úpravy úkolu: vše, co jde měnit v jeho detailu (stejný postup jako odškrtnutí)
 */

export const STATE_FILE = 'ukolnicek-stav.json'
export const STATE_PATTERN = /^ukolnicek-stav\.json$/
export const TICK_PATTERN = /^odskrtnuto-.*\.json$/i
export const CHANGE_PATTERN = /^zmeny-.*\.json$/i
const MAX_NOTES = 2000
const MAX_TITLE = 500, MAX_BODY = 50_000
/** Co Úkolníček umí ze zmeny-*.json převzít; Asistent podle toho nabízí úpravy. 2 = celý detail úkolu. */
export const CHANGE_LEVEL = 2
const MODE_CS: Record<Mode, string> = { personal: 'osobni', work: 'pracovni', both: 'oboje' }
/** jak dlouho čekat na úkol, který toto zařízení ještě nezná */
const WAIT = 30 * 864e5

const pad = (n: number) => String(n).padStart(2, '0')
const localYmd = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

export function buildStateFile(db: DB): string {
  const lists = new Map(db.lists.filter(l => !l.deleted).map(l => [l.id, l]))
  const kids = new Map<string, Task[]>()
  for (const t of db.tasks) if (t.parentId && !t.deleted) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t])
  const ukoly = db.tasks.filter(t => !t.deleted && !t.done && !t.parentId).map(t => {
    const list = lists.get(t.listId)
    const sub = (kids.get(t.id) ?? []).sort((a, b) => a.order - b.order)
    return {
      id: t.id,
      nazev: t.title,
      popis: t.notes ? t.notes.slice(0, MAX_NOTES) : undefined,
      popis_zkracen: (t.notes?.length ?? 0) > MAX_NOTES || undefined,
      termin: t.due ? (t.hasTime ? t.due : localYmd(t.due)) : undefined,
      priorita: t.priority || undefined,
      seznam: list?.name,
      seznam_id: t.listId,
      rezim: MODE_CS[taskMode(t, list?.mode)],
      stitky: t.tags.length ? t.tags : undefined,
      opakovani: t.repeat ? true : undefined,
      pravidlo: t.repeat,
      pravidlo_popis: describeRule(t.repeat, t.repeatFrom === 'done') || undefined,
      opakovat_od: t.repeatFrom === 'done' ? 'dokonceni' : undefined,
      bez_opakovani: t.source === 'feed' || undefined,
      odkaz: t.link,
      zodpovida: t.assignee,
      podukoly: sub.length ? sub.map(s => ({ id: s.id, nazev: s.title, hotovo: s.done })) : undefined,
    }
  })
  const seznamy = [...lists.values()].sort((a, b) => a.order - b.order).map(l => ({ id: l.id, nazev: l.name, rezim: MODE_CS[l.mode] }))
  return JSON.stringify({ aplikace: 'ukolnicek', verze_formatu: 1, zmeny_uroven: CHANGE_LEVEL, vygenerovano: now(), seznamy, ukoly })
}

export interface Tick { id: string; at: string }

/** Úprava podúkolu: známé `id` = upravit, neznámé `id` s názvem = založit. */
export interface SubChange { id: string; title?: string; done?: boolean; remove?: boolean }

/**
 * Změna úkolu: vynechané pole zůstává, `due: null` termín zruší, `note` se připíše na začátek poznámek,
 * `notes` je nahradí celé, `repeat: null` zruší opakování, `remove` úkol smaže.
 */
export interface Change extends Tick {
  due?: string | null; hasTime?: boolean; priority?: number; note?: string
  title?: string; notes?: string; listId?: string; mode?: Mode
  repeat?: string | null; repeatFrom?: 'due' | 'done'; subs?: SubChange[]; remove?: boolean
}

function rows(text: string, key: string, fileName: string): any[] {
  let j: any
  try { j = JSON.parse(text) } catch { throw new Error(`${fileName || 'Soubor'}: neplatný JSON.`) }
  if (!Array.isArray(j?.[key])) throw new Error(`${fileName || 'Soubor'}: chybí pole "${key}".`)
  return j[key].filter((h: any) => typeof h?.id === 'string' && h.id)
}
const past = (iso: unknown, today: Date) => { const ms = Date.parse(String(iso)); return new Date(ms <= today.getTime() ? ms : today.getTime()).toISOString() }

/** Přečte soubor odskrtnuto-*.json; čas v budoucnosti nebo nečitelný se nahradí současným. */
export function parseTicks(text: string, fileName = '', today = new Date()): Tick[] {
  return rows(text, 'hotovo', fileName).map(h => ({ id: h.id, at: past(h.hotovo_v, today) }))
}

/** Přečte soubor zmeny-*.json; neplatné hodnoty vynechá. */
export function parseChanges(text: string, fileName = '', today = new Date()): Change[] {
  return rows(text, 'zmeny', fileName).map(h => {
    const c: Change = { id: h.id, at: past(h.zmeneno, today) }
    if (h.termin === null) c.due = null
    else if (typeof h.termin === 'string') {
      const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(h.termin)
      const d = day ? new Date(+day[1], +day[2] - 1, +day[3]) : new Date(h.termin)
      if (!isNaN(d.getTime())) { c.due = d.toISOString(); c.hasTime = !day }
    }
    if ([0, 1, 2, 3].includes(h.priorita)) c.priority = h.priorita
    if (typeof h.poznamka === 'string' && h.poznamka.trim()) c.note = h.poznamka.trim().slice(0, MAX_NOTES)
    if (typeof h.nazev === 'string' && h.nazev.trim()) c.title = h.nazev.trim().slice(0, MAX_TITLE)
    if (typeof h.popis === 'string') c.notes = h.popis.slice(0, MAX_BODY)
    if (typeof h.seznam_id === 'string' && h.seznam_id) c.listId = h.seznam_id
    const mode = (Object.keys(MODE_CS) as Mode[]).find(m => MODE_CS[m] === h.rezim)
    if (mode) c.mode = mode
    if (h.pravidlo === null) c.repeat = null
    else if (typeof h.pravidlo === 'string') { const r = parseRule(h.pravidlo); if (r) c.repeat = formatRule(r) }
    if (h.opakovat_od === 'terminu' || h.opakovat_od === 'dokonceni') c.repeatFrom = h.opakovat_od === 'dokonceni' ? 'done' : 'due'
    if (Array.isArray(h.podukoly)) {
      const subs = h.podukoly.filter((s: any) => typeof s?.id === 'string' && s.id).map((s: any) => {
        const o: SubChange = { id: s.id }
        if (typeof s.nazev === 'string' && s.nazev.trim()) o.title = s.nazev.trim().slice(0, MAX_TITLE)
        if (typeof s.hotovo === 'boolean') o.done = s.hotovo
        if (s.smazat === true) o.remove = true
        return o
      })
      if (subs.length) c.subs = subs
    }
    if (h.smazat === true) c.remove = true
    return c
  })
}

/** Co se má u úkolu přepsat (`lists` = seznamy, do kterých jde úkol přesunout). */
export function changePatch(t: Task, c: Change, lists: DB['lists'] = [], today = new Date()): Partial<Task> {
  const p: Partial<Task> = {}
  if (c.due === null) { p.due = undefined; p.hasTime = false }
  else if (c.due) { p.due = c.due; p.hasTime = !!c.hasTime }
  if (c.priority !== undefined) p.priority = c.priority
  if (c.title) p.title = c.title
  const notes = c.notes ?? t.notes
  if (c.notes !== undefined) p.notes = notes
  if (c.note) p.notes = c.note + (notes ? '\n\n' + notes : '')
  if (c.listId && lists.some(l => l.id === c.listId && !l.deleted)) p.listId = c.listId
  // vlastní režim má úkol jen v seznamu pro oba režimy
  if (c.mode && (lists.find(l => l.id === (p.listId ?? t.listId))?.mode ?? 'both') === 'both') p.mode = c.mode
  if (t.source !== 'feed' && !t.parentId) {
    if (c.repeat === null) { p.repeat = undefined; p.repeatFrom = undefined }
    else {
      if (c.repeat) p.repeat = c.repeat
      if (c.repeatFrom && (c.repeat ?? t.repeat)) p.repeatFrom = c.repeatFrom === 'done' ? 'done' : undefined
      // opakovaný úkol potřebuje termín, stejně jako při volbě opakování v detailu
      if (c.repeat && !('due' in p ? p.due : t.due)) { p.due = firstOnOrAfter(c.repeat, today)?.toISOString(); p.hasTime = false }
    }
  }
  return p
}

/** Provede změnu z Asistenta stejnými kroky, jako by ji uživatel udělal v detailu úkolu. */
export function applyChange(c: Change) {
  const find = (id: string) => getDB().tasks.find(t => t.id === id)
  const t = find(c.id)
  if (!t || t.done || t.deleted) return false
  if (c.remove) { actions.deleteTask(t.id); return true }
  const patch = changePatch(t, c, getDB().lists)
  if (Object.keys(patch).length || !c.subs) actions.updateTask(t.id, patch)
  for (const s of c.subs ?? []) {
    const sub = find(s.id)
    if (!sub) {
      if (s.title && !s.remove) actions.addTask({
        id: s.id, title: s.title, listId: patch.listId ?? t.listId, parentId: t.id,
        order: getDB().tasks.filter(x => x.parentId === t.id && !x.deleted).length,
        ...(s.done ? { done: true, doneAt: c.at } : {}),
      })
      continue
    }
    if (sub.parentId !== t.id || sub.deleted) continue
    if (s.remove) { actions.deleteTask(sub.id); continue }
    if (s.title && s.title !== sub.title) actions.updateTask(sub.id, { title: s.title })
    if (s.done !== undefined && s.done !== sub.done) actions.toggle(sub.id, c.at)
  }
  return true
}

/**
 * Co s odškrtnutími udělat: `apply` dokončit, `newer` úkol byl po odškrtnutí změněn v Úkolníčku
 * (zůstane, jak je), `wait` = úkol tu zatím není, soubor počká na další synchronizaci.
 */
export function planTicks<T extends Tick>(db: DB, ticks: T[], today = new Date()): { apply: T[]; newer: Task[]; wait: boolean } {
  const byId = new Map(db.tasks.map(t => [t.id, t]))
  const r = { apply: [] as T[], newer: [] as Task[], wait: false }
  for (const k of ticks) {
    const t = byId.get(k.id)
    if (!t) { if (today.getTime() - Date.parse(k.at) < WAIT) r.wait = true; continue }
    if (t.done || t.deleted) continue
    if (Date.parse(t.updatedAt) > Date.parse(k.at)) r.newer.push(t)
    else r.apply.push(k)
  }
  return r
}

/** Odkaz na úkol: …/ukolnicek/#ukol=<id> */
export function taskIdFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('ukol') || null
}
