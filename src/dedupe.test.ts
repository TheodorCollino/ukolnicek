import { expect, it } from 'vitest'
import { emptyDB } from './model'
import { newTask } from './importers'
import { dedupeEvents, dedupeTasks } from './dedupe'

it('duplicity: nechá úkol z Google Tasks a událost z Kalendáře', () => {
  const db = emptyDB()
  const due = new Date(2026, 11, 10, 9).toISOString()
  const g = newTask({ title: 'Faktura Novák', due, source: 'gtasks' })
  const t = newTask({ title: 'faktura  novák', due, source: 'ticktick' })
  const other = newTask({ title: 'Faktura Novák', due: new Date(2026, 11, 20).toISOString(), source: 'ticktick' })
  const a1 = newTask({ title: 'Madrid', source: 'ticktick' }), a2 = newTask({ title: 'Madrid', source: 'ticktick' })
  const ev = newTask({ title: 'MCD HODĚJOVICE VALENTA', due: new Date(2026, 11, 18, 23).toISOString(), source: 'ticktick' })
  db.tasks.push(g, t, other, a1, a2, ev)
  const removed = dedupeTasks(db, [{ id: 'e', calId: 'c', title: 'MCD Hodějovice Valenta', start: new Date(2026, 11, 7).toISOString(), end: new Date(2026, 11, 18).toISOString(), allDay: true } as any])
  expect(removed.sort()).toEqual(['MCD HODĚJOVICE VALENTA', 'Madrid', 'faktura  novák'].sort())
  expect(g.deleted).toBeFalsy(); expect(other.deleted).toBeFalsy(); expect(a1.deleted).toBeFalsy()
  expect(dedupeTasks(db)).toEqual([])
})

it('stejná událost ve dvou kalendářích jen jednou', () => {
  const e = { title: 'Stay: Amazing Tacito', start: '2026-12-10', end: '2026-12-14' }
  expect(dedupeEvents([e, { ...e }, { ...e, start: '2026-12-11' }])).toHaveLength(2)
})
