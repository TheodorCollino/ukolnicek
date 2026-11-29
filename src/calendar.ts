import { Mode } from './model'
import { googleFetch } from './drive'
import { getPref, setPref } from './store'

/*
 * Kalendář jen pro čtení z Google Calendar. Obsahuje i kalendáře, které si v Google
 * Kalendáři odebíráš (např. publikovaný kalendář z Outlook.com).
 */

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'
const CAL = 'https://www.googleapis.com/calendar/v3'

export interface CalInfo { id: string; name: string; color: string }
export interface CalEvent {
  id: string; calId: string; title: string
  start: string; end: string; allDay: boolean
  location?: string; link?: string; color: string
}
export interface CalData { calendars: CalInfo[]; events: CalEvent[]; fetchedAt: string; from?: string; to?: string }

/** "2026-11-28" → místní půlnoc */
const localDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toISOString() }

/** Načte události v rozsahu [from, to). Bez rozsahu: týden zpět až dva měsíce dopředu. */
export async function fetchCalendar(rangeFrom?: Date, rangeTo?: Date): Promise<CalData> {
  const cl = await (await googleFetch(`${CAL}/users/me/calendarList?maxResults=100`, {}, 'Kalendář')).json()
  const calendars: CalInfo[] = (cl.items ?? [])
    .filter((c: any) => c.selected !== false && !c.hidden)
    .map((c: any) => ({ id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor || '#1A73E8' }))
  const from = rangeFrom ? new Date(rangeFrom) : new Date(); from.setHours(0, 0, 0, 0)
  if (!rangeFrom) from.setDate(from.getDate() - 7)
  const to = rangeTo ? new Date(rangeTo) : new Date(from.getTime() + 70 * 864e5)
  const events: CalEvent[] = []
  for (const c of calendars) {
    try {
      const q = `timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=250`
      const j = await (await googleFetch(`${CAL}/calendars/${encodeURIComponent(c.id)}/events?${q}`, {}, 'Kalendář')).json()
      for (const e of j.items ?? []) {
        if (e.status === 'cancelled') continue
        const allDay = !!e.start?.date
        events.push({
          id: c.id + ':' + e.id, calId: c.id, title: e.summary || '(bez názvu)',
          start: allDay ? localDay(e.start.date) : e.start.dateTime,
          end: allDay ? localDay(e.end.date) : e.end.dateTime,
          allDay, location: e.location, link: e.htmlLink, color: e.colorId ? c.color : c.color,
        })
      }
    } catch { /* kalendář bez přístupu přeskočit */ }
  }
  const data = { calendars, events, fetchedAt: new Date().toISOString(), from: from.toISOString(), to: to.toISOString() }
  setPref('cal-cache', data)
  return data
}

export const cachedCalendar = () => getPref<CalData | null>('cal-cache', null)
export const calModes = () => getPref<Record<string, Mode>>('cal-modes', {})
export const setCalMode = (id: string, m: Mode) => setPref('cal-modes', { ...calModes(), [id]: m })

/** Události jednoho dne (vícedenní se ukážou v každém dni, kterého se týkají). */
export function eventsOnDay(evs: CalEvent[], day: Date): CalEvent[] {
  const a = new Date(day); a.setHours(0, 0, 0, 0)
  const b = new Date(a); b.setDate(b.getDate() + 1)
  return evs
    .filter(e => new Date(e.start) < b && new Date(e.end) > a)
    .sort((x, y) => (x.allDay === y.allDay ? x.start.localeCompare(y.start) : x.allDay ? -1 : 1))
}
