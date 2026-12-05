import { applyRemote, docId, planPush, stableHash, toDoc } from './cloudsync'
import { emptyDB, Task } from './model'

const task = (id: string, updatedAt: string, p: Partial<Task> = {}): Task => ({
  id, title: id, notes: '', hasTime: false, priority: 0, done: false, tags: [], listId: 'inbox', order: 0,
  createdAt: '2026-11-01T00:00:00Z', updatedAt, source: 'local', ...p,
})

describe('cloudsync', () => {
  it('otisk nezávisí na pořadí klíčů ani na undefined', () => {
    expect(stableHash({ a: 1, b: 'x', c: undefined })).toBe(stableHash({ b: 'x', a: 1 }))
    expect(stableHash({ a: 1 })).not.toBe(stableHash({ a: 2 }))
  })

  it('novější verze z cloudu přepíše místní, starší ne', () => {
    const db = { ...emptyDB(), tasks: [task('a', '2026-11-30T10:00:00Z'), task('b', '2026-11-30T10:00:00Z')] }
    const next = applyRemote(db, 'tasks', [task('a', '2026-11-30T11:00:00Z', { done: true }), task('b', '2026-11-30T09:00:00Z', { title: 'staré' }), task('c', '2026-11-30T09:00:00Z')])!
    expect(next.tasks.find(t => t.id === 'a')!.done).toBe(true)
    expect(next.tasks.find(t => t.id === 'b')!.title).toBe('b')
    expect(next.tasks.map(t => t.id)).toEqual(['a', 'b', 'c'])
  })

  it('stejná data z cloudu nic nemění', () => {
    const db = { ...emptyDB(), tasks: [task('a', '2026-11-30T10:00:00Z')] }
    expect(applyRemote(db, 'tasks', [toDoc(task('a', '2026-11-30T10:00:00Z'))])).toBeNull()
  })

  it('posílá jen změněné záznamy', () => {
    const a = task('a', '1'), b = task('b', '1')
    const known = new Map([['a', stableHash(toDoc(a))], ['b', stableHash(toDoc(b))]])
    expect(planPush([a, b], known)).toEqual([])
    const b2 = { ...b, done: true }
    expect(planPush([a, b2, task('c', '1')], known).map(x => x.id)).toEqual(['b', 'c'])
  })

  it('vazbu na Google Tasks neztratí', () => {
    const db = { ...emptyDB(), tasks: [task('a', '2026-11-30T10:00:00Z', { mirrorId: 'g1', mirrorList: 'L', mirroredAt: 'x' })] }
    const next = applyRemote(db, 'tasks', [task('a', '2026-11-30T11:00:00Z', { title: 'nové' })])!
    expect(next.tasks[0]).toMatchObject({ title: 'nové', mirrorId: 'g1' })
  })

  it('id použitelné jako název záznamu', () => {
    expect(docId('feed:work/z1')).not.toContain('/')
    expect(docId('..')).not.toBe('..')
  })
})

describe('smazaný seznam v cloudu', () => {
  it('náhrobek je novější, starší verze z cloudu ho nevrátí', async () => {
    const { applyRemote } = await import('./cloudsync')
    const { emptyDB } = await import('./model')
    const db = emptyDB()
    db.lists.push({ id: 'gtasks:L1', name: 'Mobile List', color: '#000', mode: 'personal', source: 'gtasks', order: 1, deleted: true, updatedAt: '2026-12-05T10:00:00.000Z' })
    const old = { ...db.lists[1], deleted: undefined, updatedAt: '2026-12-04T10:00:00.000Z' }
    expect(applyRemote(db, 'lists', [old])).toBeNull()
  })
})
