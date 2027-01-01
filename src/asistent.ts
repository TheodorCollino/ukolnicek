import { DB, Task, now, taskMode } from './model'

/*
 * Výměna s aplikací Asistent přes složku Ukolnicek na Google Drive:
 *   ukolnicek-stav.json             nedokončené úkoly (zapisuje Úkolníček, Asistent jen čte)
 *   odskrtnuto-<zdroj>-<cokoli>.json úkoly odškrtnuté jinde (zakládá Asistent, Úkolníček je převezme a uklidí)
 *   zmeny-<zdroj>-<cokoli>.json     změny termínu, priority a poznámky (stejný postup jako odškrtnutí)
 */

export const STATE_FILE = 'ukolnicek-stav.json'
export const STATE_PATTERN = /^ukolnicek-stav\.json$/
export const TICK_PATTERN = /^odskrtnuto-.*\.json$/i
export const CHANGE_PATTERN = /^zmeny-.*\.json$/i
const MAX_NOTES = 2000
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
      termin: t.due ? (t.hasTime ? t.due : localYmd(t.due)) : undefined,
      priorita: t.priority || undefined,
      seznam: list?.name,
      rezim: { personal: 'osobni', work: 'pracovni', both: 'oboje' }[taskMode(t, list?.mode)],
      stitky: t.tags.length ? t.tags : undefined,
      opakovani: t.repeat ? true : undefined,
      odkaz: t.link,
      zodpovida: t.assignee,
      podukoly: sub.length ? sub.map(s => ({ nazev: s.title, hotovo: s.done })) : undefined,
    }
  })
  return JSON.stringify({ aplikace: 'ukolnicek', verze_formatu: 1, vygenerovano: now(), ukoly })
}

export interface Tick { id: string; at: string }

/** Změna úkolu: vynechané pole zůstává, `due: null` termín zruší, `note` se připíše na začátek poznámek. */
export interface Change extends Tick { due?: string | null; hasTime?: boolean; priority?: number; note?: string }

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
    return c
  })
}

/** Co se má u úkolu přepsat. */
export function changePatch(t: Task, c: Change): Partial<Task> {
  const p: Partial<Task> = {}
  if (c.due === null) { p.due = undefined; p.hasTime = false }
  else if (c.due) { p.due = c.due; p.hasTime = !!c.hasTime }
  if (c.priority !== undefined) p.priority = c.priority
  if (c.note) p.notes = c.note + (t.notes ? '\n\n' + t.notes : '')
  return p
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
