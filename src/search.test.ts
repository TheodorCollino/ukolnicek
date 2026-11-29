import { expect, it } from 'vitest'
import { emptyDB } from './model'
import { newTask } from './importers'
import { searchSections } from './views'

it('hledá bez diakritiky v názvu, poznámce, seznamu a podúkolech', () => {
  const db = emptyDB()
  db.lists.push({ id: 'z', name: 'Resort Letná', color: '', mode: 'work', source: 'local', order: 1, updatedAt: '' })
  const a = newTask({ title: 'Kontrolní den', listId: 'z' })
  const b = newTask({ title: 'Faktura', notes: 'poslat Novákovi', listId: 'inbox' })
  const c = newTask({ title: 'Hotový úkol kontrolni', listId: 'inbox', done: true, doneAt: new Date().toISOString() })
  const p = newTask({ title: 'Nákup', listId: 'inbox' })
  const sub = newTask({ title: 'mléko', listId: 'inbox', parentId: p.id })
  db.tasks.push(a, b, c, p, sub)
  const top = db.tasks.filter(t => !t.parentId)
  const titles = (q: string) => searchSections(db, top, q).flatMap(s => s.tasks.map(t => t.title))
  expect(titles('kontrolni')).toEqual(['Kontrolní den', 'Hotový úkol kontrolni'])
  expect(titles('novak')).toEqual(['Faktura'])
  expect(titles('letna den')).toEqual(['Kontrolní den'])
  expect(titles('MLEKO')).toEqual(['Nákup'])
  expect(titles('  ')).toEqual([])
})
