import { describe, expect, it } from 'vitest'
import { buildStateFile, changePatch, parseChanges, parseTicks, planTicks, taskIdFromHash } from './asistent'
import { emptyDB } from './model'
import { newTask } from './importers'
import { actions, getDB, replaceDB } from './store'

const T = '2026-12-31T10:00:00.000Z', old = '2026-12-30T10:00:00.000Z'
const task = (p: object) => newTask({ updatedAt: old, ...p })

describe('stav pro Asistenta', () => {
  it('jen nedokončené úkoly, podúkoly uvnitř, celodenní termín jako místní datum', () => {
    const db = emptyDB()
    db.tasks.push(
      task({ id: 'a', title: 'A', due: new Date(2027, 0, 2).toISOString(), priority: 3, notes: 'x'.repeat(5000) }),
      task({ id: 'a1', title: 'pod', parentId: 'a', done: true }),
      task({ id: 'b', title: 'B', done: true }), task({ id: 'c', title: 'C', deleted: true }),
      task({ id: 'd', title: 'D', due: T, hasTime: true, repeat: 'RRULE:FREQ=DAILY' }))
    const j = JSON.parse(buildStateFile(db))
    expect(j.ukoly.map((u: any) => u.id)).toEqual(['a', 'd'])
    expect(j.ukoly[0]).toMatchObject({ termin: '2027-01-02', priorita: 3, seznam: 'Inbox', podukoly: [{ nazev: 'pod', hotovo: true }] })
    expect(j.ukoly[0].popis.length).toBe(2000)
    expect(j.ukoly[1]).toMatchObject({ termin: T, opakovani: true })
  })
})

describe('odškrtnutí z Asistenta', () => {
  it('čte soubor, budoucí a chybný čas nahradí současným', () => {
    const today = new Date(T)
    const r = parseTicks(JSON.stringify({ hotovo: [{ id: 'a', hotovo_v: '2026-12-31T10:00:00+01:00' }, { id: 'b', hotovo_v: '2030-01-01' }, { id: 'c' }, { id: 5 }, null] }), 'x', today)
    expect(r).toEqual([{ id: 'a', at: '2026-12-31T09:00:00.000Z' }, { id: 'b', at: T }, { id: 'c', at: T }])
    expect(() => parseTicks('{')).toThrow('neplatný JSON')
    expect(() => parseTicks('null')).toThrow('hotovo')
  })
  it('novější změnu nepřepíše, neznámý úkol počká, hotový přeskočí', () => {
    const db = emptyDB(), today = new Date(T), at = '2026-12-31T09:00:00.000Z'
    db.tasks.push(task({ id: 'a' }), task({ id: 'n', updatedAt: T }), task({ id: 'h', done: true }), task({ id: 's', deleted: true }))
    const r = planTicks(db, ['a', 'n', 'h', 's'].map(id => ({ id, at })), today)
    expect(r.apply.map(k => k.id)).toEqual(['a'])
    expect(r.newer.map(t => t.id)).toEqual(['n'])
    expect(r.wait).toBe(false)
    expect(planTicks(db, [{ id: '?', at }], today).wait).toBe(true)
    expect(planTicks(db, [{ id: '?', at: '2026-10-01T00:00:00.000Z' }], today).wait).toBe(false)
  })
  it('opakovaný úkol dostane další termín a druhé odškrtnutí nic nezmění', () => {
    const db = emptyDB(), at = new Date(Date.now() - 60e3).toISOString()
    const due = new Date(); due.setHours(0, 0, 0, 0)
    db.tasks.push(task({ id: 'r', title: 'R', due: due.toISOString(), repeat: 'RRULE:FREQ=DAILY', updatedAt: old < at ? old : at }))
    replaceDB(db)
    const run = () => planTicks(getDB(), [{ id: 'r', at }]).apply.forEach(k => actions.toggle(k.id, k.at))
    run(); run()
    const r = getDB().tasks
    expect(r.find(t => t.id === 'r')).toMatchObject({ done: true, doneAt: at })
    expect(r.filter(t => !t.done).length).toBe(1)
    expect(r.length).toBe(2)
  })
})

describe('změny z Asistenta', () => {
  it('čte termín jako místní den, neplatné hodnoty vynechá', () => {
    const today = new Date(T), c = parseChanges(JSON.stringify({ zmeny: [
      { id: 'a', zmeneno: old, termin: '2027-02-01', priorita: 9, poznamka: ' Odloženo ' }, { id: 'b', termin: null, priorita: 1 }, { id: 'c', termin: 'nesmysl' }, { id: 'd', termin: T }, {}] }), 'x', today)
    expect(c[0]).toEqual({ id: 'a', at: old, due: new Date(2027, 1, 1).toISOString(), hasTime: false, note: 'Odloženo' })
    expect(c[1]).toEqual({ id: 'b', at: T, due: null, priority: 1 })
    expect(c[2]).toEqual({ id: 'c', at: T })
    expect(c[3]).toMatchObject({ due: T, hasTime: true })
    expect(() => parseChanges('{}', 'zmeny-x.json')).toThrow('zmeny')
  })
  it('přepíše jen to, co ve změně je, poznámku připíše před stávající', () => {
    const t = task({ id: 'a', notes: 'původní', due: T, hasTime: true, priority: 2 })
    expect(changePatch(t, { id: 'a', at: T, note: 'nová' })).toEqual({ notes: 'nová\n\npůvodní' })
    expect(changePatch(t, { id: 'a', at: T, due: null })).toEqual({ due: undefined, hasTime: false })
  })
})

it('odkaz na úkol', () => {
  expect(taskIdFromHash('#ukol=' + encodeURIComponent('gt:a/b@2027-01-01'))).toBe('gt:a/b@2027-01-01')
  expect(taskIdFromHash('#code=1&state=2')).toBeNull()
  expect(taskIdFromHash('')).toBeNull()
})
