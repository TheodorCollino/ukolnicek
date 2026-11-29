import { expect, it } from 'vitest'
import { emptyDB } from './model'
import { newTask } from './importers'
import { MirrorApi, mirrorToGoogle } from './mirror'

function fakeApi() {
  const lists = new Map<string, { title: string; tasks: Map<string, any> }>()
  let n = 0
  const api: MirrorApi = {
    lists: async () => [...lists].map(([id, l]) => ({ id, title: l.title })),
    createList: async title => { const id = 'L' + ++n; lists.set(id, { title, tasks: new Map() }); return id },
    renameList: async (id, title) => { lists.get(id)!.title = title },
    deleteList: async id => { lists.delete(id) },
    createTask: async (l, b) => { const id = 'T' + ++n; lists.get(l)!.tasks.set(id, b); return id },
    updateTask: async (l, id, b) => { lists.get(l)!.tasks.set(id, b) },
    deleteTask: async (l, id) => { lists.get(l)!.tasks.delete(id) },
  }
  return { api, lists }
}

it('zrcadlí úkoly do Google Tasks bez duplicit a s režimem v poznámce', async () => {
  const { api, lists } = fakeApi()
  const db = emptyDB()
  db.lists.push({ id: 'w', name: 'Zakázka A', color: '', mode: 'work', source: 'feed', order: 1, updatedAt: '' })
  db.tasks.push(newTask({ title: 'Kontrolní den', listId: 'w' }), newTask({ title: 'Nákup', listId: 'inbox', mode: 'personal' }))
  await mirrorToGoogle(db, api)
  expect([...lists.values()].map(l => l.title).sort()).toEqual(['Úkolníček · Inbox', 'Úkolníček · Zakázka A'])
  const all = [...lists.values()].flatMap(l => [...l.tasks.values()])
  expect(all).toHaveLength(2)
  expect(all.find(b => b.title === 'Kontrolní den').notes).toContain('Pracovní')

  expect(await mirrorToGoogle(db, api)).toBe(0) // podruhé nic

  db.tasks[0].deleted = true; db.tasks[0].updatedAt = new Date(Date.now() + 1000).toISOString()
  await mirrorToGoogle(db, api)
  expect([...lists.values()].flatMap(l => [...l.tasks.values()])).toHaveLength(1)
})

it('zakázky z jedné aplikace slije do jednoho seznamu, převezme seznam podle názvu a nadbytečné smaže', async () => {
  const { api, lists } = fakeApi()
  // stav jako u uživatele: seznam pro každou zakázku, některé dvakrát
  const old1 = await api.createList('Úkolníček · Zakázka A')
  await api.createList('Úkolníček · Zakázka A')
  await api.createList('Úkolníček · Zakázka B')
  const inbox = await api.createList('Úkolníček · Inbox')
  await api.createList('Můj vlastní seznam')
  const db = emptyDB()
  db.lists.push({ id: 'a', name: 'Zakázka A', color: '', mode: 'work', source: 'feed', externalId: 'feed:work-zakazky:z1', order: 1, updatedAt: '', mirrorId: old1 })
  db.lists.push({ id: 'b', name: 'Zakázka B', color: '', mode: 'work', source: 'feed', externalId: 'feed:work-zakazky:z2', order: 2, updatedAt: '' })
  db.tasks.push(newTask({ title: 'KD A', listId: 'a' }), newTask({ title: 'KD B', listId: 'b' }), newTask({ title: 'Nákup', listId: 'inbox' }))
  db.tasks[0].mirrorId = 'x'; db.tasks[0].mirrorList = old1
  await mirrorToGoogle(db, api)
  const titles = [...lists.values()].map(l => l.title).sort()
  expect(titles).toEqual(['Můj vlastní seznam', 'Úkolníček · Inbox', 'Úkolníček · Zakázky'])
  expect(db.lists.find(l => l.id === 'inbox')!.mirrorId).toBe(inbox) // převzatý, ne nový
  const z = [...lists.values()].find(l => l.title === 'Úkolníček · Zakázky')!
  expect([...z.tasks.values()].map(t => t.title).sort()).toEqual(['KD A', 'KD B'])
  expect([...z.tasks.values()][0].notes).toContain('Zakázka')
  expect(await mirrorToGoogle(db, api)).toBe(0)
})

import { dropMirrorCopies } from './mirror'
it('přejmenovaný zrcadlový seznam načtený z Google Tasks uklidí a úkoly nezdvojí', () => {
  const db = emptyDB()
  db.lists.push({ id: 'w', name: 'Zakázka A', color: '', mode: 'work', source: 'feed', order: 1, updatedAt: '', mirrorId: 'M1' })
  db.lists.push({ id: 'gtasks:M1', name: 'Zakázky', color: '', mode: 'personal', source: 'gtasks', externalId: 'gtasks:M1', order: 2, updatedAt: '' })
  db.lists.push({ id: 'gtasks:OLD', name: 'TDI', color: '', mode: 'personal', source: 'gtasks', externalId: 'gtasks:OLD', order: 3, updatedAt: '' })
  db.lists.push({ id: 'gtasks:MY', name: 'Moje', color: '', mode: 'personal', source: 'gtasks', externalId: 'gtasks:MY', order: 4, updatedAt: '' })
  db.tasks.push(newTask({ title: 'KD', listId: 'w' }), newTask({ title: 'KD', listId: 'gtasks:M1', notes: 'Pracovní · Zakázka A' }))
  db.tasks.push(newTask({ title: 'a', listId: 'gtasks:OLD', notes: 'Pracovní · TDI' }), newTask({ title: 'b', listId: 'gtasks:OLD', notes: 'x\nOsobní i pracovní · TDI' }))
  db.tasks.push(newTask({ title: 'Koupit mléko', listId: 'gtasks:MY', notes: 'Pracovní den' }), newTask({ title: 'c', listId: 'gtasks:MY' }))
  expect(dropMirrorCopies(db).sort()).toEqual(['M1', 'OLD'])
  expect(db.lists.map(l => l.id)).toEqual(['inbox', 'w', 'gtasks:MY'])
  expect(db.tasks.filter(t => !t.deleted).map(t => t.title)).toEqual(['KD', 'Koupit mléko', 'c'])
})

import { pullChanges } from './mirror'
it('převezme odškrtnutí, přejmenování, nový a smazaný úkol z Google Tasks', () => {
  const db = emptyDB()
  const L = db.lists[0]; L.mirrorId = 'M'
  const old = '2026-11-29T10:00:00.000Z', later = '2026-11-29T12:00:00.000Z'
  const a = newTask({ title: 'A', listId: L.id }); Object.assign(a, { mirrorId: 'a', mirrorList: 'M', updatedAt: old, mirroredAt: old })
  const b = newTask({ title: 'B', listId: L.id }); Object.assign(b, { mirrorId: 'b', mirrorList: 'M', updatedAt: old, mirroredAt: old })
  const c = newTask({ title: 'C', listId: L.id }); Object.assign(c, { mirrorId: 'c', mirrorList: 'M', updatedAt: later, mirroredAt: later })
  db.tasks.push(a, b, c)
  pullChanges(db, new Map([['M', [
    { id: 'a', title: 'A nově', status: 'completed', updated: later, notes: 'Osobní · Inbox' },
    { id: 'c', title: 'C', status: 'completed', updated: old, notes: 'Osobní · Inbox' }, // starší než místní změna
    { id: 'n', title: 'Od Gemini', status: 'needsAction', updated: later },
    { id: 'm', title: 'kopie', status: 'needsAction', updated: later, notes: 'Pracovní · X' },
  ]]]), new Map([['Úkolníček · Inbox', [L]]]))
  expect(a.done).toBe(true); expect(a.title).toBe('A nově')
  expect(b.deleted).toBe(true)
  expect(c.done).toBe(false)
  const n = db.tasks.find(t => t.title === 'Od Gemini')!
  expect(n.listId).toBe(L.id); expect(n.mirrorId).toBe('n')
  expect(db.tasks.some(t => t.title === 'kopie')).toBe(false)
})
