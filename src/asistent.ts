import { DB, Task, now, taskMode } from './model'

/*
 * Výměna s aplikací Asistent přes složku Ukolnicek na Google Drive:
 *   ukolnicek-stav.json             nedokončené úkoly (zapisuje Úkolníček, Asistent jen čte)
 *   odskrtnuto-<zdroj>-<cokoli>.json úkoly odškrtnuté jinde (zakládá Asistent, Úkolníček je převezme a uklidí)
 */

export const STATE_FILE = 'ukolnicek-stav.json'
export const STATE_PATTERN = /^ukolnicek-stav\.json$/
export const TICK_PATTERN = /^odskrtnuto-.*\.json$/i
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

/** Přečte soubor odskrtnuto-*.json; čas v budoucnosti nebo nečitelný se nahradí současným. */
export function parseTicks(text: string, fileName = '', today = new Date()): Tick[] {
  let j: any
  try { j = JSON.parse(text) } catch { throw new Error(`${fileName || 'Soubor'}: neplatný JSON.`) }
  if (!Array.isArray(j?.hotovo)) throw new Error(`${fileName || 'Soubor'}: chybí pole "hotovo".`)
  return j.hotovo.filter((h: any) => typeof h?.id === 'string' && h.id).map((h: any) => {
    const ms = Date.parse(h.hotovo_v)
    return { id: h.id, at: new Date(ms <= today.getTime() ? ms : today.getTime()).toISOString() }
  })
}

/**
 * Co s odškrtnutími udělat: `apply` dokončit, `newer` úkol byl po odškrtnutí změněn v Úkolníčku
 * (zůstane, jak je), `wait` = úkol tu zatím není, soubor počká na další synchronizaci.
 */
export function planTicks(db: DB, ticks: Tick[], today = new Date()): { apply: Tick[]; newer: Task[]; wait: boolean } {
  const byId = new Map(db.tasks.map(t => [t.id, t]))
  const r = { apply: [] as Tick[], newer: [] as Task[], wait: false }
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
