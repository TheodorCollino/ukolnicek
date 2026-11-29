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
