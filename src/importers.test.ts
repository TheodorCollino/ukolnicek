import { emptyDB } from './model'
import { importTickTick, importFeed, buildDoneFile, parseCSV, normalizeDate, newTask } from './importers'

const TT = `"Date: 2026-11-28+0000"
"Version: 7.1"
"Status:
0 Normal
1 Completed
2 Archived"
"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"
"","🏡OSOBNÍ","Zaplatit internet","TEXT","domov","Poznámka, s čárkou","N","","2026-11-27T23:00:00+0000","","","5","0","2026-11-01T10:00:00+0000","","1","Europe/Prague","true","false","","","list","a1",""
"","💼Kancelář","Připravit KD","CHECKLIST","","▫Fotky
▪Zápis","Y","","2026-12-01T09:00:00+0000","","","3","0","2026-11-01T10:00:00+0000","","2","Europe/Prague","false","false","","","list","a2",""
"","Inbox","Hotová věc","TEXT","","","N","","","","","0","1","2026-11-01T10:00:00+0000","2026-11-20T10:00:00+0000","3","Europe/Prague","false","false","","","list","a3",""
"","Inbox","Archiv","TEXT","","","N","","","","","0","2","2026-11-01T10:00:00+0000","","4","Europe/Prague","false","false","","","list","a4",""
`

test('CSV parser zvládne uvozovky a víceřádková pole', () => {
  const r = parseCSV('a,"b ""x""","c\nd"\n1,2,3')
  expect(r).toEqual([['a', 'b "x"', 'c\nd'], ['1', '2', '3']])
})

test('datum s +0000', () => {
  expect(normalizeDate('2026-12-01T09:00:00+0000')).toBe('2026-12-01T09:00:00.000Z')
})

test('import zálohy z TickTicku', () => {
  const db = emptyDB()
  const r = importTickTick(db, TT)
  expect(r.lists).toBe(2)
  const top = db.tasks.filter(t => !t.parentId)
  expect(top.map(t => t.title)).toEqual(['Zaplatit internet', 'Připravit KD', 'Hotová věc'])
  const pay = top[0]
  expect(pay.priority).toBe(3)
  expect(pay.hasTime).toBe(false)
  expect(pay.tags).toEqual(['domov'])
  expect(pay.notes).toBe('Poznámka, s čárkou')
  expect(db.lists.find(l => l.id === pay.listId)!.mode).toBe('personal')
  const kd = top[1]
  expect(db.lists.find(l => l.id === kd.listId)!.mode).toBe('work')
  const subs = db.tasks.filter(t => t.parentId === kd.id)
  expect(subs.map(s => [s.title, s.done])).toEqual([['Fotky', false], ['Zápis', true]])
  expect(top[2].done).toBe(true)
  // opakovaný import nic nezdvojí
  const again = importTickTick(db, TT)
  expect(again.added).toBe(0)
  expect(db.tasks.length).toBe(5)
})

test('import úkolů ze zakázek a soubor hotovo', () => {
  const db = emptyDB()
  const feed = JSON.stringify({
    aplikace: 'work-zakazky', verze_formatu: 1,
    ukoly: [
      { id: 'z-z27', zakazka_id: 'z27', zakazka_nazev: 'Tesco Praha 9', typ: 'workflow', nazev: 'Nacenit JP', termin: '2026-12-02', priorita: 2, stav: 'otevreno', odkaz: 'https://example.com' },
      { id: 't-t1', zakazka_id: '', zakazka_nazev: '', typ: 'jiny', nazev: 'PNHB konstrukce', termin: null, stav: 'otevreno' },
      { id: 't-t2', nazev: 'Smazaný', stav: 'smazano' },
    ],
  })
  const r = importFeed(db, feed)
  expect(r.added).toBe(2)
  expect(db.lists.map(l => l.name)).toContain('Tesco Praha 9')
  expect(db.lists.map(l => l.name)).toContain('work-zakazky (ostatní)')
  const t = db.tasks.find(t => t.title === 'Nacenit JP')!
  expect(new Date(t.due!).getDate()).toBe(2)
  t.done = true; t.doneAt = '2026-11-28T10:00:00.000Z'
  // nový import stejného souboru odškrtnutí nezruší
  importFeed(db, feed)
  expect(db.tasks.find(t => t.title === 'Nacenit JP')!.done).toBe(true)
  const done = JSON.parse(buildDoneFile(db, 'work-zakazky'))
  expect(done.hotovo).toEqual([{ id: 'z-z27', hotovo_v: '2026-11-28T10:00:00.000Z' }])
})

import { emptyDB as _empty } from './model'
import { visibleTasks } from './views'
it('úkol v Inboxu se ukáže jen ve svém režimu a ve Vše', () => {
  const db = _empty()
  db.tasks.push(newTask({ title: 'osobní', mode: 'personal' }), newTask({ title: 'pracovní', mode: 'work' }))
  expect(visibleTasks(db, 'personal').map(t => t.title)).toEqual(['osobní'])
  expect(visibleTasks(db, 'work').map(t => t.title)).toEqual(['pracovní'])
  expect(visibleTasks(db, 'both')).toHaveLength(2)
})

import { importTickTickJson } from './importers'
it('převede úkoly z TickTicku (JSON z konektoru) bez duplicit', () => {
  const db = _empty()
  const j = JSON.stringify({ format: 'ticktick-v1', lists: [{ id: 'p1', name: '🏡OSOBNÍ', mode: 'personal' }, { id: 'inbox', name: 'Inbox', mode: 'both' }],
    tasks: [{ id: 'a', list: 'p1', title: 'Nákupy', due: '2026-12-22', allDay: true, priority: 5, items: [{ title: 'mléko', done: false }] },
            { id: 'b', list: 'inbox', title: 'Schůzka', due: '2026-12-10T09:00:00+01:00', allDay: false }] })
  expect(importTickTickJson(db, j)).toMatchObject({ added: 2, lists: 1 })
  const a = db.tasks.find(t => t.title === 'Nákupy')!
  expect(a.priority).toBe(3); expect(db.lists.find(l => l.id === a.listId)!.mode).toBe('personal')
  expect(db.tasks.filter(t => t.parentId === a.id)).toHaveLength(1)
  expect(db.tasks.find(t => t.title === 'Schůzka')!.listId).toBe('inbox')
  expect(importTickTickJson(db, j).added).toBe(0)
})

it('úkol z chatu: vlastní seznam podle názvu, režim, čas a ochrana místních úprav', () => {
  const db = _empty()
  importTickTickJson(db, JSON.stringify({ format: 'ticktick-v1', lists: [{ id: 'p1', name: '🏡OSOBNÍ', mode: 'personal' }], tasks: [] }))
  const osobni = db.lists.find(l => l.name === '🏡OSOBNÍ')!
  const file = (ukoly: object[], vygenerovano = '2026-11-29T10:00:00.000Z') => JSON.stringify({ aplikace: 'claude', verze_formatu: 1, vygenerovano, ukoly })
  importFeed(db, file([{ id: 'c1', nazev: 'Koupit dárek', termin: '2026-12-05T17:30', seznam: 'Osobní', rezim: 'osobni' }]), 'ukoly-claude-c1.json')
  const a = db.tasks.find(t => t.title === 'Koupit dárek')!
  expect(a.listId).toBe(osobni.id)
  expect(a.hasTime).toBe(true)
  expect(new Date(a.due!).getHours()).toBe(17)
  expect(db.lists.filter(l => l.externalId?.startsWith('feed:'))).toHaveLength(0)

  // bez seznamu: "Od Clauda" pro oba režimy, režim nese úkol
  importFeed(db, file([{ id: 'c2', nazev: 'Zavolat Novákovi', rezim: 'pracovni' }]), 'ukoly-claude-c2.json')
  importFeed(db, file([{ id: 'c3', nazev: 'Vyzvednout boty', rezim: 'osobni' }]), 'ukoly-claude-c3.json')
  const od = db.lists.find(l => l.name === 'Od Clauda')!
  expect(od.mode).toBe('both')
  expect(db.tasks.find(t => t.title === 'Zavolat Novákovi')!.mode).toBe('work')
  expect(db.tasks.find(t => t.title === 'Vyzvednout boty')!.mode).toBe('personal')

  // přesun v Úkolníčku po vzniku souboru: nový import (např. na jiném zařízení) ho nevrátí
  const b = db.tasks.find(t => t.title === 'Zavolat Novákovi')!
  b.listId = osobni.id; b.updatedAt = '2026-11-29T11:00:00.000Z'
  importFeed(db, file([{ id: 'c2', nazev: 'Zavolat Novákovi', rezim: 'pracovni' }]), 'ukoly-claude-c2.json')
  expect(b.listId).toBe(osobni.id)
  expect(JSON.parse(buildDoneFile(db, 'claude')).aplikace).toBe('claude')
})

test('stejný soubor z MATRIXu podruhé nic nezmění a nepřepíše přesun do jiného seznamu', () => {
  const db = emptyDB()
  const feed = JSON.stringify({ aplikace: 'work-zakazky', verze_formatu: 1, vygenerovano: '2026-11-30T05:00:00Z',
    ukoly: [{ id: 't-1', nazev: 'Úkol', stav: 'otevreno', zmeneno: '2026-11-29T10:00:00Z' }] })
  importFeed(db, feed, 'ukoly-work-zakazky.json')
  const t = db.tasks[0]
  db.lists.push({ ...db.lists[0], id: 'jiny', name: 'Jiný' })
  t.listId = 'jiny'; t.updatedAt = '2026-11-30T06:00:00Z'
  const again = JSON.stringify({ ...JSON.parse(feed), vygenerovano: '2026-11-30T07:00:00Z' })
  const r = importFeed(db, again, 'ukoly-work-zakazky.json')
  expect(r.updated).toBe(0)
  expect(t.listId).toBe('jiny')
  expect(t.updatedAt).toBe('2026-11-30T06:00:00Z')
})

it('úkol od Clauda k zakázce jde do existujícího seznamu zakázky', () => {
  const db = _empty()
  importFeed(db, JSON.stringify({ aplikace: 'work-zakazky', ukoly: [{ id: 'z-z2', zakazka_id: 'z2', zakazka_nazev: 'Satalická PILA', nazev: 'Satalická PILA – na tobě' }] }), 'ukoly-work-zakazky.json')
  const pila = db.lists.find(l => l.name === 'Satalická PILA')!
  importFeed(db, JSON.stringify({ aplikace: 'claude', ukoly: [
    { id: 'rm1', zakazka_id: 'z2', zakazka_nazev: 'Satalická PILA', nazev: 'Doplnit terasy', rezim: 'pracovni' },
    { id: 'rm2', zakazka_nazev: 'Satalicka pila', nazev: 'Hydrofobní nátěr', rezim: 'pracovni' },
  ] }), 'ukoly-claude-remarkable.json')
  expect(db.tasks.find(t => t.title === 'Doplnit terasy')!.listId).toBe(pila.id)
  expect(db.tasks.find(t => t.title === 'Hydrofobní nátěr')!.listId).toBe(pila.id)
  expect(db.lists.filter(l => l.name.toLowerCase().includes('pila'))).toHaveLength(1)
})

test('dvě zařízení naimportují stejný soubor nezávisle: po sloučení jeden úkol a jeden seznam', async () => {
  const { mergeDB } = await import('./drive')
  const feed = JSON.stringify({ aplikace: 'vdl-kd', verze_formatu: 1, ukoly: [
    { id: 'kd-B-053', zakazka_id: 'vdl', zakazka_nazev: 'Resort Letná (VDL)', nazev: 'Teploty PCI', stav: 'otevreno', zmeneno: '2026-12-06T19:00:00Z' },
  ] })
  const a = emptyDB(), b = emptyDB()
  importFeed(a, feed, 'ukoly-vdl-kd.json')
  importFeed(b, feed, 'ukoly-vdl-kd.json')
  expect(a.tasks[0].id).toBe(b.tasks[0].id)
  const m = mergeDB(a, b)
  expect(m.tasks.filter(t => t.externalId === 'feed:vdl-kd:kd-B-053')).toHaveLength(1)
  expect(m.lists.filter(l => l.externalId === 'feed:vdl-kd:vdl')).toHaveLength(1)
})
