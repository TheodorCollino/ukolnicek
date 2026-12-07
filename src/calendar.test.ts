import { describe, expect, it } from 'vitest'
import { fromGoogle, shiftDays, toGoogle } from './calendar'

const own = { id: 'me@gmail.com', name: 'Já', color: '#123', writable: true, primary: true }
const outlook = { id: 'abc@import.calendar.google.com', name: 'Outlook', color: '#456', writable: false }

describe('Google Kalendář – zápis', () => {
  it('celodenní událost posílá data, konec je den po', () => {
    const b = toGoogle({ title: ' Dovolená ', allDay: true, start: new Date(2026, 11, 7), end: new Date(2026, 11, 9) }, 'Europe/Prague')
    expect(b.summary).toBe('Dovolená')
    expect(b.start).toEqual({ date: '2026-12-07', dateTime: null })
    expect(b.end).toEqual({ date: '2026-12-09', dateTime: null })
  })
  it('celodenní bez konce trvá jeden den', () => {
    const b = toGoogle({ title: 'x', allDay: true, start: new Date(2026, 11, 7), end: new Date(2026, 11, 7) })
    expect(b.end.date).toBe('2026-12-08')
  })
  it('událost s časem posílá dateTime a časové pásmo', () => {
    const s = new Date(2026, 11, 7, 9, 30), e = new Date(2026, 11, 7, 10, 30)
    const b = toGoogle({ title: 'Kontrolní den', allDay: false, start: s, end: e, location: 'Letná' }, 'Europe/Prague')
    expect(b.start).toEqual({ dateTime: s.toISOString(), date: null, timeZone: 'Europe/Prague' })
    expect(b.location).toBe('Letná')
  })
  it('přesun o dny zachová čas a délku', () => {
    const d = shiftDays({ title: 'a', allDay: false, start: new Date(2026, 11, 7, 9).toISOString(), end: new Date(2026, 11, 7, 11).toISOString() }, 3)
    expect(d.start.getDate()).toBe(10); expect(d.start.getHours()).toBe(9); expect(d.end.getHours()).toBe(11)
  })
  it('odebíraný kalendář z Outlooku je jen pro čtení', () => {
    const g = { id: 'e1', summary: 'Porada', start: { dateTime: '2026-12-07T09:00:00+01:00' }, end: { dateTime: '2026-12-07T10:00:00+01:00' } }
    expect(fromGoogle(outlook, g).writable).toBe(false)
    expect(fromGoogle(own, g).writable).toBe(true)
    expect(fromGoogle(own, g).gid).toBe('e1')
  })
  it('cizí pozvánka a narozeniny jen pro čtení', () => {
    const base = { id: 'e2', start: { date: '2026-12-07' }, end: { date: '2026-12-08' } }
    expect(fromGoogle(own, { ...base, organizer: { email: 'x@y.cz' } }).writable).toBe(false)
    expect(fromGoogle(own, { ...base, eventType: 'birthday' }).writable).toBe(false)
    expect(fromGoogle(own, { ...base, recurringEventId: 'r' }).recurring).toBe(true)
  })
})
