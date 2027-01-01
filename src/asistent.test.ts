import { describe, expect, it } from 'vitest'
import { addNew, applyChange, buildNotesFile, buildStateFile, changePatch, parseChanges, parseTicks, planTicks, taskIdFromHash } from './asistent'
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

describe('celý detail úkolu z Asistenta', () => {
  const at = new Date(Date.now() - 60e3).toISOString()
  const run = (z: object) => parseChanges(JSON.stringify({ zmeny: [{ id: 'a', zmeneno: at, ...z }] })).map(applyChange)
  const a = () => getDB().tasks.find(t => t.id === 'a')!
  const reset = (p: object = {}) => {
    const db = emptyDB()
    db.lists.push({ id: 'prace', name: 'Práce', color: '', mode: 'work', source: 'local', order: 1, updatedAt: old }, { id: 'pryc', name: 'Pryč', color: '', mode: 'both', source: 'local', order: 2, deleted: true, updatedAt: old })
    db.tasks.push(task({ id: 'a', title: 'A', notes: 'původní', ...p }), task({ id: 's1', title: 'první', parentId: 'a', order: 0 }), task({ id: 's2', title: 'druhý', parentId: 'a', order: 1 }), task({ id: 'cizi', title: 'cizí' }))
    replaceDB(db)
  }
  it('stav hlásí podporu, seznamy, pravidlo a id podúkolů', () => {
    reset({ repeat: 'RRULE:FREQ=WEEKLY;BYDAY=MO', repeatFrom: 'done', notes: 'x'.repeat(2001) })
    const j = JSON.parse(buildStateFile(getDB()))
    expect(j.zmeny_uroven).toBe(2)
    expect(j.seznamy).toEqual([{ id: 'inbox', nazev: 'Inbox', rezim: 'oboje', skupina: 'Společné' }, { id: 'prace', nazev: 'Práce', rezim: 'pracovni', skupina: 'Pracovní' }])
    expect(j.ukoly[0]).toMatchObject({ seznam_id: 'inbox', popis_zkracen: true, pravidlo: 'RRULE:FREQ=WEEKLY;BYDAY=MO', pravidlo_popis: 'Každý týden v po od dokončení', opakovat_od: 'dokonceni' })
    expect(j.ukoly[0].podukoly.map((s: any) => s.id)).toEqual(['s1', 's2'])
  })
  it('název, popis, seznam, režim; neplatné hodnoty vynechá', () => {
    reset()
    run({ nazev: ' B ', popis: '', rezim: 'osobni' })
    expect(a()).toMatchObject({ title: 'B', notes: '', mode: 'personal', listId: 'inbox' })
    run({ seznam_id: 'prace', rezim: 'oboje' })
    expect(a()).toMatchObject({ listId: 'prace', mode: 'personal' })
    run({ nazev: ' ', seznam_id: 'pryc', rezim: 'x', pravidlo: 'nesmysl', popis: 5 })
    expect(a()).toMatchObject({ title: 'B', listId: 'prace', notes: '' })
    expect(a().repeat).toBeUndefined()
  })
  it('opakování doplní termín, zruší se přes null, úkol ze zdroje ho nemá', () => {
    reset()
    run({ pravidlo: 'FREQ=DAILY', opakovat_od: 'dokonceni' })
    expect(a()).toMatchObject({ repeat: 'RRULE:FREQ=DAILY', repeatFrom: 'done', hasTime: false })
    expect(a().due).toBeTruthy()
    run({ opakovat_od: 'terminu' }); expect(a().repeatFrom).toBeUndefined(); expect(a().repeat).toBeTruthy()
    run({ pravidlo: null }); expect(a().repeat).toBeUndefined(); expect(a().due).toBeTruthy()
    reset({ source: 'feed' }); run({ pravidlo: 'FREQ=DAILY' }); expect(a().repeat).toBeUndefined()
  })
  it('podúkoly: upravit, odškrtnout, smazat, založit jen jednou, cizí úkol nechat', () => {
    reset()
    const z = { podukoly: [{ id: 's1', nazev: 'jinak', hotovo: true }, { id: 's2', smazat: true }, { id: 'novy', nazev: 'nový' }, { id: 'cizi', smazat: true }, { id: 'prazdny' }] }
    run(z); run(z)
    const t = (id: string) => getDB().tasks.find(x => x.id === id)
    expect(t('s1')).toMatchObject({ title: 'jinak', done: true })
    expect(t('s2')!.deleted).toBe(true)
    expect(getDB().tasks.filter(x => x.id === 'novy')).toMatchObject([{ parentId: 'a', title: 'nový', done: false }])
    expect(t('cizi')!.deleted).toBeFalsy(); expect(t('prazdny')).toBeUndefined()
  })
  it('nové úkoly a seznamy založí jednou a jdou hned dál upravovat', () => {
    reset()
    const f = JSON.stringify({ zmeny: [], nove_seznamy: [{ id: 'dum', nazev: 'Dům', rezim: 'osobni' }, { id: 'x' }], nove: [{ id: 'n1', zmeneno: at, nazev: 'Nový', termin: '2027-02-01', priorita: 2, seznam_id: 'dum', stitky: ['stavba', 5], pravidlo: 'FREQ=DAILY' }, { id: 'n2' }] })
    expect(addNew(f)).toBe(2); expect(addNew(f)).toBe(0)
    const t = getDB().tasks.find(t => t.id === 'n1')!
    expect(t).toMatchObject({ title: 'Nový', listId: 'dum', priority: 2, tags: ['stavba'], repeat: 'RRULE:FREQ=DAILY', updatedAt: at, source: 'local' })
    expect(getDB().lists.find(l => l.id === 'dum')).toMatchObject({ name: 'Dům', mode: 'personal' })
    expect(planTicks(getDB(), [{ id: 'n1', at: new Date().toISOString() }]).apply.length).toBe(1)
  })
  it('dokončené za 30 dní a poznámky', () => {
    reset()
    getDB().tasks.push(task({ id: 'h', title: 'H', done: true, doneAt: at }), task({ id: 'stary', done: true, doneAt: '2020-01-01T00:00:00.000Z' }))
    expect(JSON.parse(buildStateFile(getDB())).hotove).toEqual([{ id: 'h', nazev: 'H', hotovo_v: at, seznam_id: 'inbox', rezim: 'oboje' }])
    actions.addNote({ id: 'p', title: 'P', body: 'text' }); actions.addNote({ id: 'q', title: 'Q', deleted: true })
    expect(JSON.parse(buildNotesFile(getDB())).poznamky).toMatchObject([{ id: 'p', nazev: 'P', text: 'text', rezim: 'oboje' }])
  })
  it('smazání vezme i podúkoly', () => {
    reset(); run({ smazat: true })
    expect(getDB().tasks.filter(t => !t.deleted).map(t => t.id)).toEqual(['cizi'])
  })
})

it('odkaz na úkol', () => {
  expect(taskIdFromHash('#ukol=' + encodeURIComponent('gt:a/b@2027-01-01'))).toBe('gt:a/b@2027-01-01')
  expect(taskIdFromHash('#code=1&state=2')).toBeNull()
  expect(taskIdFromHash('')).toBeNull()
})
