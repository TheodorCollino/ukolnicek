import { Mode } from './model'
import { googleFetch } from './drive'
import { GoogleLoginNeeded } from './googleauth'
import { getPref, setPref } from './store'

/*
 * Google Kalendář oběma směry. Události se čtou ze všech zapnutých kalendářů
 * (i z odebíraných, např. z Outlook.com) a do kalendářů, kam má uživatel právo zápisu,
 * se z Úkolníčku zapisuje: vytvoření, úprava, přesun i smazání jde rovnou do Googlu.
 * Odebírané kalendáře (ICS z Outlooku) jsou jen pro čtení.
 */

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'
/** Zápis událostí. Starší přihlášení ho nemají, proto se o něj žádá zvlášť (pref „cal-write“). */
export const CALENDAR_WRITE_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const CAL = 'https://www.googleapis.com/calendar/v3'

export interface CalInfo { id: string; name: string; color: string; writable?: boolean; primary?: boolean }
export interface CalEvent {
  id: string; calId: string; title: string
  start: string; end: string; allDay: boolean
  location?: string; link?: string; color: string
  /** id události v Googlu (bez id kalendáře) */
  gid?: string
  description?: string
  /** výskyt opakované události */
  recurring?: boolean
  /** jde upravit z Úkolníčku */
  writable?: boolean
}
export interface CalData { calendars: CalInfo[]; events: CalEvent[]; fetchedAt: string; from?: string; to?: string }

/** Údaje události, jak je vyplní uživatel. U celodenní je end první den PO události (jako v Googlu). */
export interface EventDraft { title: string; allDay: boolean; start: Date; end: Date; location?: string; description?: string }

/** "2026-11-28" → místní půlnoc */
const localDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toISOString() }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const canWriteCalendar = () => getPref<boolean>('cal-write', false)

/** Převod události z Google Calendar API. */
export function fromGoogle(c: CalInfo, e: any): CalEvent {
  const allDay = !!e.start?.date
  const foreign = e.organizer && !e.organizer.self && !e.guestsCanModify
  const special = ['birthday', 'fromGmail', 'workingLocation'].includes(e.eventType)
  return {
    id: c.id + ':' + e.id, calId: c.id, gid: e.id, title: e.summary || '(bez názvu)',
    start: allDay ? localDay(e.start.date) : e.start.dateTime,
    end: allDay ? localDay(e.end.date) : e.end.dateTime,
    allDay, location: e.location, link: e.htmlLink, color: c.color, description: e.description,
    recurring: !!e.recurringEventId, writable: !!c.writable && !foreign && !special && !e.locked,
  }
}

/** Tělo požadavku pro Google Calendar API. */
export function toGoogle(d: EventDraft, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const when = (x: Date) => d.allDay ? { date: ymd(x), dateTime: null } : { dateTime: x.toISOString(), date: null, timeZone }
  let end = d.end
  if (d.allDay && end <= d.start) { end = new Date(d.start); end.setDate(end.getDate() + 1) }
  if (!d.allDay && end <= d.start) end = new Date(d.start.getTime() + 3600_000)
  return {
    summary: d.title.trim() || '(bez názvu)',
    start: when(d.start), end: when(end),
    location: d.location?.trim() || '', description: d.description?.trim() || '',
  }
}

/** Posun události o celé dny (čas i délka zůstanou). */
export function shiftDays(e: { allDay: boolean; start: string; end: string; title: string; location?: string; description?: string }, days: number): EventDraft {
  const s = new Date(e.start), en = new Date(e.end)
  s.setDate(s.getDate() + days); en.setDate(en.getDate() + days)
  return { title: e.title, allDay: e.allDay, start: s, end: en, location: e.location, description: e.description }
}

/** Načte události v rozsahu [from, to). Bez rozsahu: týden zpět až dva měsíce dopředu. */
export async function fetchCalendar(rangeFrom?: Date, rangeTo?: Date): Promise<CalData> {
  const cl = await (await googleFetch(`${CAL}/users/me/calendarList?maxResults=100`, {}, 'Kalendář')).json()
  const calendars: CalInfo[] = (cl.items ?? [])
    .filter((c: any) => c.selected !== false && !c.hidden)
    .map((c: any) => ({
      id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor || '#1A73E8',
      writable: c.accessRole === 'owner' || c.accessRole === 'writer', primary: !!c.primary,
    }))
  const from = rangeFrom ? new Date(rangeFrom) : new Date(); from.setHours(0, 0, 0, 0)
  if (!rangeFrom) from.setDate(from.getDate() - 7)
  const to = rangeTo ? new Date(rangeTo) : new Date(from.getTime() + 70 * 864e5)
  const events: CalEvent[] = []
  for (const c of calendars) {
    try {
      const q = `timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=250`
      const j = await (await googleFetch(`${CAL}/calendars/${encodeURIComponent(c.id)}/events?${q}`, {}, 'Kalendář')).json()
      for (const e of j.items ?? []) if (e.status !== 'cancelled') events.push(fromGoogle(c, e))
    } catch (e) { if (e instanceof GoogleLoginNeeded) throw e /* jinak kalendář bez přístupu přeskočit */ }
  }
  const data = { calendars, events, fetchedAt: new Date().toISOString(), from: from.toISOString(), to: to.toISOString() }
  setPref('cal-cache', data)
  return data
}

export const cachedCalendar = () => getPref<CalData | null>('cal-cache', null)
export const calModes = () => getPref<Record<string, Mode>>('cal-modes', {})
export const setCalMode = (id: string, m: Mode) => setPref('cal-modes', { ...calModes(), [id]: m })

/** Kalendář pro nové události: zvolený v nastavení, jinak hlavní (primární). */
export function defaultCalendar(cals: CalInfo[]): CalInfo | undefined {
  const w = cals.filter(c => c.writable)
  const id = getPref<string>('cal-default', '')
  return w.find(c => c.id === id) ?? w.find(c => c.primary) ?? w[0]
}
export const setDefaultCalendar = (id: string) => setPref('cal-default', id)

const evUrl = (calId: string, gid = '') => `${CAL}/calendars/${encodeURIComponent(calId)}/events${gid ? '/' + encodeURIComponent(gid) : ''}`
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const calOf = (calId: string) => cachedCalendar()?.calendars.find(c => c.id === calId) ?? { id: calId, name: '', color: '#1A73E8', writable: true }

export async function createEvent(calId: string, d: EventDraft): Promise<CalEvent> {
  const r = await googleFetch(evUrl(calId), json('POST', toGoogle(d)), 'Kalendář')
  return fromGoogle(calOf(calId), await r.json())
}

/** Úprava (i přesun do jiného kalendáře). U opakované se mění jen tento výskyt. */
export async function updateEvent(ev: CalEvent, d: EventDraft, toCalId = ev.calId): Promise<CalEvent> {
  if (!ev.gid) throw new Error('Událost nejde upravit.')
  let calId = ev.calId
  if (toCalId !== calId) {
    await googleFetch(`${evUrl(calId, ev.gid)}/move?destination=${encodeURIComponent(toCalId)}`, { method: 'POST' }, 'Kalendář')
    calId = toCalId
  }
  const r = await googleFetch(evUrl(calId, ev.gid), json('PATCH', toGoogle(d)), 'Kalendář')
  return fromGoogle(calOf(calId), await r.json())
}

export async function deleteEvent(ev: CalEvent): Promise<void> {
  if (!ev.gid) throw new Error('Událost nejde smazat.')
  try { await googleFetch(evUrl(ev.calId, ev.gid), { method: 'DELETE' }, 'Kalendář') }
  catch (e) { if (!/ 410 | 404 /.test((e as Error).message)) throw e /* už smazaná */ }
}

/** Události jednoho dne (vícedenní se ukážou v každém dni, kterého se týkají). */
export function eventsOnDay(evs: CalEvent[], day: Date): CalEvent[] {
  const a = new Date(day); a.setHours(0, 0, 0, 0)
  const b = new Date(a); b.setDate(b.getDate() + 1)
  return evs
    .filter(e => new Date(e.start) < b && new Date(e.end) > a)
    .sort((x, y) => (x.allDay === y.allDay ? x.start.localeCompare(y.start) : x.allDay ? -1 : 1))
}
