import { describe, expect, it } from 'vitest'
import { describeRule, nextAfter, nextOccurrence, parseRule, spawnRepeats, ymd } from './repeat'
import { parseQuickAdd } from './parser'
import { emptyDB, Task } from './model'
import { newTask } from './importers'

const d = (s: string) => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd) }
const next = (rule: string, from: string) => { const n = nextAfter(parseRule(rule)!, d(from)); return n && ymd(n) }

describe('pravidla', () => {
  it('denně, týdně, s intervalem', () => {
    expect(next('RRULE:FREQ=DAILY', '2026-12-03')).toBe('2026-12-04')
    expect(next('RRULE:FREQ=DAILY;INTERVAL=3', '2026-12-30')).toBe('2027-01-02')
    expect(next('RRULE:FREQ=WEEKLY', '2026-12-03')).toBe('2026-12-10')
  })
  it('týdně ve vybrané dny', () => {
    // 3. 12. 2026 je čtvrtek
    expect(next('RRULE:FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-03')).toBe('2026-12-07')
    expect(next('RRULE:FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-07')).toBe('2026-12-10')
    expect(next('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', '2026-12-07')).toBe('2026-12-21')
    expect(next('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '2026-12-04')).toBe('2026-12-07')
  })
  it('měsíčně a ročně (TickTick zápis)', () => {
    expect(next('RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=17', '2026-12-03')).toBe('2026-12-17')
    expect(next('RRULE:FREQ=MONTHLY;BYMONTHDAY=17', '2026-12-17')).toBe('2027-01-17')
    expect(next('RRULE:FREQ=MONTHLY;BYMONTHDAY=31', '2027-01-31')).toBe('2027-02-28')
    expect(next('RRULE:FREQ=MONTHLY;BYMONTHDAY=-1', '2027-02-28')).toBe('2027-03-31')
    expect(next('RRULE:FREQ=MONTHLY;BYDAY=-1FR', '2026-12-03')).toBe('2026-12-25')
    expect(next('RRULE:FREQ=MONTHLY;BYDAY=1MO', '2026-12-25')).toBe('2027-01-04')
    expect(next('RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=18', '2026-12-18')).toBe('2027-12-18')
    expect(next('RRULE:FREQ=MONTHLY;UNTIL=20261231;INTERVAL=1;BYMONTHDAY=1', '2026-12-01')).toBeUndefined()
  })
  it('popis', () => {
    expect(describeRule('RRULE:FREQ=WEEKLY;BYDAY=TH,MO')).toBe('Každý týden v po, čt')
    expect(describeRule('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Každý pracovní den')
    expect(describeRule('RRULE:FREQ=DAILY;INTERVAL=2')).toBe('Každé 2 dny')
    expect(describeRule('RRULE:FREQ=WEEKLY;INTERVAL=6')).toBe('Každých 6 týdnů')
    expect(describeRule('RRULE:FREQ=MONTHLY;BYMONTHDAY=15', true)).toBe('Každý měsíc 15. od dokončení')
    expect(describeRule('RRULE:FREQ=MONTHLY;BYDAY=-1FR')).toBe('Každý měsíc, poslední pátek')
  })
})

describe('další výskyt', () => {
  const task = (p: Partial<Task>) => newTask({ id: 'a', title: 'Zalít kytky', ...p })
  it('od termínu, prošlé výskyty přeskočí', () => {
    const t = task({ due: d('2026-11-20').toISOString(), repeat: 'RRULE:FREQ=WEEKLY', done: true, doneAt: d('2026-12-03').toISOString() })
    const o = nextOccurrence(t, d('2026-12-03'))!
    expect(ymd(o.due)).toBe('2026-12-04')
    expect(o.id).toBe('a@2026-11-27')
  })
  it('od dokončení', () => {
    const t = task({ due: d('2026-11-20').toISOString(), repeat: 'RRULE:FREQ=DAILY;INTERVAL=3', repeatFrom: 'done', done: true, doneAt: d('2026-12-03').toISOString() })
    expect(ymd(nextOccurrence(t, d('2026-12-03'))!.due)).toBe('2026-12-06')
  })
  it('počet výskytů se odečítá', () => {
    const t = task({ due: d('2026-12-03').toISOString(), repeat: 'RRULE:FREQ=DAILY;COUNT=2', done: true, doneAt: d('2026-12-03').toISOString() })
    const o = nextOccurrence(t, d('2026-12-03'))!
    expect(o.repeat).toBe('RRULE:FREQ=DAILY;COUNT=1')
    expect(nextOccurrence({ ...t, repeat: o.repeat }, d('2026-12-03'))).toBeNull()
  })
  it('založí další výskyt jen jednou, i s podúkoly', () => {
    const db = emptyDB()
    const t = task({ due: d('2026-12-03').toISOString(), repeat: 'RRULE:FREQ=DAILY', done: true, doneAt: d('2026-12-03').toISOString(), mirrorId: 'g1', mirrorList: 'L' })
    db.tasks.push(t, newTask({ id: 's', title: 'Hnojivo', parentId: 'a', done: true }))
    expect(spawnRepeats(db, d('2026-12-03'))).toBe(1)
    expect(spawnRepeats(db, d('2026-12-03'))).toBe(0)
    const n = db.tasks.find(x => x.id === 'a@2026-12-04')!
    expect(n.done).toBe(false)
    expect(n.mirrorId).toBeUndefined()
    expect(n.seriesId).toBe('a')
    expect(db.tasks.find(x => x.parentId === n.id)?.done).toBe(false)
  })
})

describe('rychlé zadání', () => {
  const now = new Date(2026, 11, 3, 10) // čtvrtek
  it('rozpozná opakování', () => {
    const p = parseQuickAdd('Vynést koš každé pondělí a čtvrtek v 7', now)
    expect(p.title).toBe('Vynést koš')
    expect(p.repeat).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,TH')
    expect(ymd(p.due!)).toBe('2026-12-03')
    expect(p.hasTime).toBe(true)
    expect(parseQuickAdd('Cvičit denně', now).repeat).toBe('RRULE:FREQ=DAILY')
    expect(parseQuickAdd('Report každý pracovní den', now).repeat).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')
    expect(parseQuickAdd('Nájem každého 15.', now).repeat).toBe('RRULE:FREQ=MONTHLY;BYMONTHDAY=15')
    expect(ymd(parseQuickAdd('Nájem každého 15.', now).due!)).toBe('2026-12-15')
    expect(parseQuickAdd('Filtr každé 2 týdny', now).repeat).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2')
    expect(parseQuickAdd('Porada každý druhý týden', now).repeat).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2')
    expect(parseQuickAdd('STK ročně', now).repeat).toBe('RRULE:FREQ=YEARLY')
    expect(parseQuickAdd('Faktura do pátku', now).repeat).toBeUndefined()
    const s = parseQuickAdd('Úklid každou sobotu', now)
    expect(s.title).toBe('Úklid'); expect(ymd(s.due!)).toBe('2026-12-05')
  })
})
