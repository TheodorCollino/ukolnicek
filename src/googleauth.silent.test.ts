import { expect, it, vi } from 'vitest'
let st: any = { user: null, status: 'connecting' }; const ls = new Set<any>()
vi.mock('./cloud', () => ({ cloudState: () => st, onCloudState: (f: any) => { ls.add(f); return () => ls.delete(f) } }))
it('čeká na účet', async () => {
  const src: string[] = []; const h: any = {}
  Object.assign(globalThis, { addEventListener: (_: string, f: any) => { h.m = f }, removeEventListener() {}, location: { origin: 'o' }, localStorage: { d: {} as any, getItem(k: string) { return this.d[k] ?? null }, setItem(k: string, v: string) { this.d[k] = v } },
    document: { baseURI: 'https://a.cz/', body: { append(f: any) { src.push(f.src); const q = new URL(f.src).searchParams; h.m({ origin: 'o', source: f.contentWindow, data: { googleAuth: 'access_token=T&state=' + q.get('state') } }) } }, createElement: () => ({ contentWindow: {}, remove() {} }) } })
  const { requestToken } = await import('./googleauth')
  const p = requestToken('x', false); await new Promise(r => setTimeout(r, 50)); expect(src.length).toBe(0)
  st = { user: 'me@x.cz', status: 'connecting' }; ls.forEach(f => f(st))
  expect(await p).toBe('T'); expect(src[0]).toContain('login_hint=me%40x.cz')
})
