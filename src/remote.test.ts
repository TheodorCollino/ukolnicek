import { describe, expect, it } from 'vitest'
import { emptyDB, Task } from './model'
import { newTask } from './importers'
import { Provider, RemoteTask, syncProvider } from './remote'

function fake() {
  const store: Record<string, RemoteTask[]> = { L1: [{ id: 'a', title: 'Od Gemini', notes: '', done: false, updated: '2026-11-28T08:00:00.000Z', due: new Date(2026, 10, 30).toISOString() }] }
  let n = 0
  const calls: string[] = []
  const p: Provider = {
    key: 'gtasks', label: 'Google Tasks',
    lists: async () => [{ id: 'L1', name: 'Moje úkoly' }],
    tasks: async id => store[id].map(x => ({ ...x })),
    create: async (id, t: Task) => { const r = { id: 'n' + ++n, title: t.title, notes: t.notes, done: t.done, updated: new Date().toISOString(), due: t.due }; store[id].push(r); calls.push('create'); return r },
    update: async (id, rid, t) => { const r = store[id].find(x => x.id === rid)!; Object.assign(r, { title: t.title, done: t.done, updated: new Date().toISOString() }); calls.push('update') },
    remove: async (id, rid) => { store[id] = store[id].filter(x => x.id !== rid); calls.push('remove') },
  }
  return { p, store, calls }
}

describe('synchronizace se službou', () => {
  it('načte úkoly, pošle odškrtnutí a nový úkol, nic nezdvojí', async () => {
    const { p, store, calls } = fake()
    const db = emptyDB()
    const r1 = await syncProvider(db, p, 'personal')
    expect(r1).toMatchObject({ added: 1, lists: 1 })
    const t = db.tasks[0]
    expect(t.title).toBe('Od Gemini')
    expect(db.lists.find(l => l.id === t.listId)!.mode).toBe('personal')

    // odškrtnutí v Úkolníčku + nový úkol v tomto seznamu
    await new Promise(r => setTimeout(r, 5))
    Object.assign(t, { done: true, doneAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    db.tasks.push(newTask({ title: 'Nový z Úkolníčku', listId: t.listId }))
    await syncProvider(db, p, 'personal')
    expect(calls).toEqual(['update', 'create'])
    expect(store.L1.find(x => x.id === 'a')!.done).toBe(true)

    // třetí běh: beze změn
    calls.length = 0
    const r3 = await syncProvider(db, p, 'personal')
    expect(calls).toEqual([])
    expect(r3.added).toBe(0)
    expect(db.tasks.filter(x => !x.deleted)).toHaveLength(2)
  })

  it('převezme změnu ze služby a smazání', async () => {
    const { p, store } = fake()
    const db = emptyDB()
    await syncProvider(db, p, 'personal')
    store.L1[0] = { ...store.L1[0], title: 'Přejmenováno', updated: new Date(Date.now() + 1000).toISOString() }
    await syncProvider(db, p, 'personal')
    expect(db.tasks[0].title).toBe('Přejmenováno')
    store.L1 = []
    await syncProvider(db, p, 'personal')
    expect(db.tasks[0].deleted).toBe(true)
  })

  it('když služba odškrtnutí nepřijme, nahlásí to a úkol v Úkolníčku zůstane hotový', async () => {
    const { p, store } = fake()
    p.update = async (id, rid) => { const r = store[id].find(x => x.id === rid)!; r.updated = new Date().toISOString(); return { ...r } }
    const db = emptyDB()
    await syncProvider(db, p, 'personal')
    await new Promise(r => setTimeout(r, 5))
    Object.assign(db.tasks[0], { done: true, doneAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    const r = await syncProvider(db, p, 'personal')
    expect(r.failed).toEqual(['Od Gemini'])
    await new Promise(r => setTimeout(r, 5))
    await syncProvider(db, p, 'personal')
    expect(db.tasks[0].done).toBe(true)
  })
})

import { cleanSubject } from './gmail'
it('čistí předmět přeposlaného e-mailu', () => {
  expect(cleanSubject('FW: Re: Kontrolní den Bytový dům')).toBe('Kontrolní den Bytový dům')
  expect(cleanSubject('PŘ: Faktura')).toBe('Faktura')
  expect(cleanSubject('')).toBe('(bez předmětu)')
})

import { importFeed, buildDoneFile } from './importers'
it('úkol z Hledání v poště: seznam „Z pošty“, režim podle pole rezim, hotovo zpět', () => {
  const db = emptyDB()
  const feed = (id: string, rezim?: string) => JSON.stringify({ aplikace: 'mailsearch', verze_formatu: 1, ukoly: [{ id, nazev: 'Odpovědět Novákovi', termin: '2026-12-02', odkaz: 'https://mail.google.com/x', rezim }] })
  importFeed(db, feed('m1', 'osobni'), 'ukoly-mailsearch-m1.json')
  importFeed(db, feed('m2'), 'ukoly-mailsearch-m2.json')
  const list = db.lists.find(l => l.name === 'Z pošty')!
  expect(list.mode).toBe('both')
  const [a, b] = db.tasks.filter(t => t.listId === list.id)
  expect(a.mode).toBe('personal')
  expect(b.mode).toBeUndefined()
  a.done = true; a.doneAt = '2026-11-29T12:00:00.000Z'
  expect(JSON.parse(buildDoneFile(db, 'mailsearch')).hotovo).toEqual([{ id: 'm1', hotovo_v: '2026-11-29T12:00:00.000Z' }])
})

it('úkol ze stránky Hledání v poště (aplikace hledani-v-poste) jde do „Z pošty“ jako společný', () => {
  const db = emptyDB()
  importFeed(db, JSON.stringify({ aplikace: 'hledani-v-poste', ukoly: [{ id: 'mx', zakazka_id: 'posta', zakazka_nazev: 'Z pošty', nazev: 'Zaplatit fakturu', termin: '' }] }), 'ukoly-hledani-v-poste-2026-11-29-mx.json')
  expect(db.lists.find(l => l.name === 'Z pošty')!.mode).toBe('both')
})

describe('seznam smazaný v Úkolníčku', () => {
  // stejný postup jako actions.deleteList: náhrobek, úkoly do Inboxu
  function deleteLocally(db: ReturnType<typeof emptyDB>, id: string) {
    const stamp = new Date(Date.now() + 1).toISOString()
    db.lists = db.lists.map(l => l.id === id ? { ...l, deleted: true, updatedAt: stamp } : l)
    db.tasks = db.tasks.map(t => t.listId === id ? { ...t, listId: 'inbox', updatedAt: stamp } : t)
  }

  it('smaže se i v Google Tasks a další synchronizace ho nevrátí', async () => {
    const { p, store, calls } = fake()
    const lists = [{ id: 'L1', name: 'Mobile List' }]
    p.lists = async () => lists.map(l => ({ ...l }))
    p.removeList = async id => { lists.splice(lists.findIndex(l => l.id === id), 1); delete store[id]; calls.push('removeList') }
    const db = emptyDB()
    await syncProvider(db, p, 'personal')
    const lid = db.tasks[0].listId
    // mezitím v Google přibyl nový úkol, který Úkolníček ještě nezná
    store.L1.push({ id: 'b', title: 'Nový z telefonu', notes: '', done: false, updated: new Date().toISOString() })
    deleteLocally(db, lid)

    await syncProvider(db, p, 'personal')
    expect(calls).toEqual(['removeList'])
    expect(lists).toEqual([])
    expect(db.lists.find(l => l.id === lid)!.deleted).toBe(true)
    // nic se neztratilo: oba úkoly jsou v Inboxu a už nejsou vázané na Google
    const inbox = db.tasks.filter(t => t.listId === 'inbox' && !t.deleted)
    expect(inbox.map(t => t.title).sort()).toEqual(['Nový z telefonu', 'Od Gemini'])
    expect(inbox.every(t => !t.externalId && t.source === 'local')).toBe(true)

    calls.length = 0
    const r = await syncProvider(db, p, 'personal')
    expect(r).toMatchObject({ added: 0, lists: 0 })
    expect(calls).toEqual([])
    expect(db.lists.filter(l => !l.deleted).map(l => l.id)).toEqual(['inbox'])
  })

  it('výchozí seznam, který Google smazat nedovolí, zůstane skrytý a jeho úkoly jdou do Inboxu', async () => {
    const { p, store, calls } = fake()
    p.removeList = async () => { calls.push('removeList'); throw new Error('400 Invalid Value') }
    const db = emptyDB()
    await syncProvider(db, p, 'personal')
    const lid = db.tasks[0].listId
    deleteLocally(db, lid)
    await syncProvider(db, p, 'personal')
    expect(calls).toEqual(['removeList', 'remove'])
    expect(store.L1).toEqual([])
    expect(db.lists.find(l => l.id === lid)!.deleted).toBe(true)

    // nový úkol od Gemini do výchozího seznamu se objeví v Inboxu, seznam se nevrátí
    store.L1.push({ id: 'c', title: 'Další od Gemini', notes: '', done: false, updated: new Date().toISOString() })
    await syncProvider(db, p, 'personal')
    expect(db.lists.find(l => l.id === lid)!.deleted).toBe(true)
    expect(db.tasks.filter(t => t.listId === 'inbox' && !t.deleted).map(t => t.title)).toContain('Další od Gemini')
    expect(store.L1).toEqual([])
  })
})
