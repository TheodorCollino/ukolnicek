import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const d: Record<string, string> = {}
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => { d[k] = v } } })
  return { fresh: false, sync: vi.fn(async () => {}) }
})
vi.mock('./googleauth', () => ({ GoogleLoginNeeded: class extends Error {}, dropToken() {}, requestToken: async () => 't', googleLoginNeeded: () => false }))
vi.mock('./cloud', () => ({ cloudActive: () => true, cloudFresh: () => h.fresh, onCloudState: () => () => {} }))
vi.mock('./services', () => ({ syncServices: h.sync, servicesConnected: () => false, pushGoogleTasksNow: async () => [] }))

import { checkExchange, lastSyncError, syncNow } from './drive'
import { getDB, mutate, setPref } from './store'
import { newTask } from './importers'

it('celá výměna: převezme odškrtnutí, zapíše stav a uklidí soubor, jen s čerstvými daty', async () => {
  const at = new Date(Date.now() - 60e3).toISOString()
  let n = 0
  const files = new Map<string, { id: string; name: string; modifiedTime: string; text: string; trashed?: boolean }>()
  const put = (name: string, text: string, id = 'f' + ++n) => { files.set(id, { id, name, text, modifiedTime: new Date(Date.now() + n).toISOString() }); return id }
  const tick = put('odskrtnuto-asistent-1.json', JSON.stringify({ hotovo: [{ id: 'a', hotovo_v: at }] }))
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    const id = url.match(/\/files\/([^?]+)/)?.[1]
    if (id && init.method === 'PATCH' && url.includes('/upload/')) { const f = files.get(id)!; f.text = await init.body.text(); f.modifiedTime = new Date(Date.now() + ++n).toISOString(); return Response.json(f) }
    if (id && init.method === 'PATCH') { files.get(id)!.trashed = JSON.parse(init.body).trashed; return Response.json({}) }
    if (id) return new Response(files.get(id)!.text)
    if (init.method === 'POST') return Response.json(files.get(put(JSON.parse(await init.body.get('metadata').text()).name, await init.body.get('file').text())))
    return Response.json({ files: [...files.values()].filter(f => !f.trashed) })
  })
  setPref('drive-connected', true); setPref('drive-folder', 'slozka')
  mutate(d => { d.tasks.push(newTask({ id: 'a', title: 'A', updatedAt: '2020-01-01T00:00:00Z' }), newTask({ id: 'b', title: 'B' })) })
  const state = () => [...files.values()].find(f => f.name === 'ukolnicek-stav.json' && !f.trashed)

  await syncNow()
  expect(getDB().tasks[0].done).toBe(false)
  expect(state()).toBeUndefined()
  expect(files.get(tick)!.trashed).toBeUndefined()

  h.fresh = true
  expect(await syncNow()).toContain('Asistent: dokončeno 1')
  expect(getDB().tasks[0]).toMatchObject({ done: true, doneAt: at })
  expect(JSON.parse(state()!.text).ukoly.map((u: any) => u.id)).toEqual(['b'])
  expect(files.get(tick)!.trashed).toBe(true)

  const before = state()!.modifiedTime
  await syncNow()
  expect(state()!.modifiedTime).toBe(before)

  // dvě změny a odškrtnutí téhož úkolu v jedné dávce: provedou se všechny, v pořadí podle času
  const t1 = new Date(Date.now() - 50e3).toISOString(), t2 = new Date(Date.now() - 40e3).toISOString(), t3 = new Date(Date.now() - 30e3).toISOString()
  mutate(d => { d.tasks.push(newTask({ id: 'c', title: 'C', notes: 'p', updatedAt: '2020-01-01T00:00:00Z' }), newTask({ id: 'd', title: 'D', updatedAt: '2020-01-01T00:00:00Z' })) })
  put('odskrtnuto-asistent-2.json', JSON.stringify({ hotovo: [{ id: 'c', hotovo_v: t3 }] }))
  put('zmeny-asistent-2.json', JSON.stringify({ zmeny: [{ id: 'c', zmeneno: t2, poznamka: 'druhá' }] }))
  put('zmeny-asistent-1.json', JSON.stringify({ zmeny: [{ id: 'c', zmeneno: t1, termin: '2027-02-01', poznamka: 'první' }, { id: 'd', zmeneno: t1, termin: '2027-02-01' }] }))
  const msg = await syncNow()
  expect(msg).toContain('dokončeno 1')
  expect(msg).toContain('upraveno 3')
  expect(getDB().tasks.find(t => t.id === 'c')).toMatchObject({ done: true, notes: 'druhá\n\nprvní\n\np', due: new Date(2027, 1, 1).toISOString() })
  expect(JSON.parse(state()!.text).ukoly.find((u: any) => u.id === 'd').termin).toBe('2027-02-01')
  expect([...files.values()].some(f => /^(zmeny|odskrtnuto)/.test(f.name) && !f.trashed)).toBe(false)
})

it('nepovedená výměna s Diskem se ohlásí a po úspěchu zmizí', async () => {
  const ok = globalThis.fetch
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async () => new Response('plno', { status: 500 }))
  await expect(syncNow()).rejects.toThrow()
  expect(lastSyncError()).toContain('500')
  vi.stubGlobal('fetch', ok)
  await syncNow()
  expect(lastSyncError()).toBe('')
})

it('otevřený Úkolníček převezme nový soubor z Asistenta a jinak celou synchronizaci nespouští', async () => {
  const at = new Date(Date.now() - 10e3).toISOString()
  const mod = new Date().toISOString()
  let files: { id: string; name: string; modifiedTime: string; text: string; trashed?: boolean }[] = []
  vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
    const id = url.match(/\/files\/([^?]+)/)?.[1]
    if (id && init.method === 'PATCH' && !url.includes('/upload/')) { files.find(f => f.id === id)!.trashed = true; return Response.json({}) }
    if (init.method) return Response.json({ modifiedTime: mod })
    if (id) return new Response(files.find(f => f.id === id)!.text)
    return Response.json({ files: files.filter(f => !f.trashed) })
  })
  setPref('drive-folder', 'slozka')
  mutate(d => { d.tasks.push(newTask({ id: 'x', title: 'X', updatedAt: '2020-01-01T00:00:00Z' })) })
  h.sync.mockClear()
  expect(await checkExchange()).toBe(false)
  expect(h.sync).not.toHaveBeenCalled()

  files = [{ id: 'z1', name: 'zmeny-asistent-9.json', modifiedTime: mod, text: JSON.stringify({ zmeny: [{ id: 'x', zmeneno: at, termin: '2027-01-31' }] }) },
    { id: 'u1', name: 'ukoly-claude-asistent-9.json', modifiedTime: mod, text: JSON.stringify({ aplikace: 'claude-asistent', ukoly: [{ id: 'n1', nazev: 'Nový z chatu', seznam: 'Inbox' }] }) }]
  expect(await checkExchange()).toBe(true)
  expect(getDB().tasks.find(t => t.id === 'x')!.due).toBe(new Date(2027, 0, 31).toISOString())
  expect(getDB().tasks.some(t => t.title === 'Nový z chatu')).toBe(true)
  expect(files[0].trashed).toBe(true)

  // úkol, který tu ještě není: soubor zůstane čekat, ale synchronizace se kvůli němu neopakuje dokola
  files.push({ id: 'z2', name: 'zmeny-asistent-10.json', modifiedTime: mod, text: JSON.stringify({ zmeny: [{ id: 'neznamy', zmeneno: at, priorita: 1 }] }) })
  expect(await checkExchange()).toBe(true)
  expect(files[2].trashed).toBeUndefined()
  expect(await checkExchange()).toBe(false)

  h.fresh = false
  files.push({ id: 'z3', name: 'zmeny-asistent-11.json', modifiedTime: mod, text: '{"zmeny":[]}' })
  expect(await checkExchange()).toBe(false)
  h.fresh = true
})
