import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const d: Record<string, string> = {}
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => d[k] ?? null, setItem: (k: string, v: string) => { d[k] = v } } })
  return { fresh: false, sync: vi.fn(async () => {}) }
})
vi.mock('./googleauth', () => ({ GoogleLoginNeeded: class extends Error {}, dropToken() {}, requestToken: async () => 't' }))
vi.mock('./cloud', () => ({ cloudActive: () => true, cloudFresh: () => h.fresh, onCloudState: () => () => {} }))
vi.mock('./services', () => ({ syncServices: h.sync, servicesConnected: () => false, pushGoogleTasksNow: async () => [] }))

import { syncNow } from './drive'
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
})
