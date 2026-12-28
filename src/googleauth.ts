import { cloudState, onCloudState } from './cloud'
import { GOOGLE_CLIENT_ID } from './config'
import { getPref, setPref } from './store'

/*
 * Přístup ke Google službám (Disk, Tasks, Kalendář, Gmail) bez vlastního serveru.
 * Google dává prohlížeči přístup jen na hodinu. Aby se kvůli tomu neotvíralo okno „Vyberte účet“:
 *   1. přístup se pamatuje v zařízení, takže přežije zavření a obnovení aplikace,
 *   2. po vypršení se obnoví potichu ve skrytém rámu (prompt=none, public/google.html),
 *   3. okno Googlu se otevře jen po kliknutí uživatele, s předvyplněným účtem.
 * Tiché obnovení potřebuje v Google Cloud u OAuth klienta povolenou adresu přesměrování
 * (viz README) a prohlížeč, který rámu Googlu pustí cookies (Chrome ano, Safari ne).
 * Kde to nejde, aplikace ukáže tlačítko „Obnovit propojení“.
 */

export interface StoredToken { value: string; exp: number; scope: string; asked: string }

const TOKEN = 'google-token', EMAIL = 'google-email'
const SILENT_TIMEOUT = 10_000
/** po neúspěšném tichém obnovení chvíli nezkoušet znovu (jedna synchronizace volá Google mnohokrát) */
const SILENT_PAUSE = 60_000

/** Dá se uložený přístup použít? Práva, o která jsme už žádali, neřešíme znovu, i když je uživatel nepovolil. */
export function usable(t: StoredToken | null, want: string, now = Date.now()): boolean {
  if (!t?.value || t.exp <= now + 60_000) return false
  const have = new Set((t.scope + ' ' + t.asked).split(' '))
  return want.split(' ').filter(Boolean).every(s => have.has(s))
}

export function silentUrl(want: string, state: string, redirect: string, email: string): string {
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'token', scope: want,
    include_granted_scopes: 'true', prompt: 'none', state,
  })
  if (email) q.set('login_hint', email)
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q
}

/** Přístup vypršel a potichu obnovit nejde: musí kliknout uživatel. */
export class GoogleLoginNeeded extends Error {
  constructor() { super('Propojení s Googlem vypršelo. Klikni na „Obnovit propojení“.') }
}

let needed = false
const listeners = new Set<() => void>()
const setNeeded = (v: boolean) => { if (needed !== v) { needed = v; listeners.forEach(f => f()) } }
export const googleLoginNeeded = () => needed
export function onGoogleLogin(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }

const stored = () => getPref<StoredToken | null>(TOKEN, null)
function save(r: any, asked: string): string {
  setPref(TOKEN, { value: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000, scope: String(r.scope || ''), asked } satisfies StoredToken)
  setPref('drive-connected', true)
  pausedUntil = 0
  setNeeded(false)
  return r.access_token
}
/** Google přístup odmítl (odvolaný nebo vypršelý dřív). */
export function dropToken(value: string) { if (stored()?.value === value) setPref(TOKEN, null) }
/** Odhlášení: příště se Google zeptá, který účet použít. */
export function forgetGoogle() { setPref(TOKEN, null); setPref(EMAIL, '') }

function account(): string {
  const user = cloudState().user ?? ''
  return getPref<string>(EMAIL, '') || (user.includes('@') ? user : '')
}
/** Po startu Firebase chvíli zjišťuje, kdo je přihlášený. Bez účtu by Google tiché obnovení odmítl. */
function accountReady(): Promise<void> {
  const known = () => !!account() || cloudState().user !== null || cloudState().status !== 'connecting'
  if (known()) return Promise.resolve()
  return new Promise(res => {
    const end = () => { clearTimeout(t); off(); res() }
    const off = onCloudState(() => { if (known()) end() })
    const t = setTimeout(end, 5000)
  })
}
/** Zapamatuje si účet zvolený v okně Googlu, ať se na něj příště neptá. */
async function rememberAccount(token: string) {
  try {
    const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: `Bearer ${token}` } })
    const email = r.ok ? (await r.json()).user?.emailAddress : ''
    if (email && stored()?.value === token) setPref(EMAIL, email)
  } catch { /* příště se zeptá znovu */ }
}

/* ---------- tiché obnovení ---------- */

let pausedUntil = 0
let silent: Promise<string> | null = null

function silentToken(want: string): Promise<string> {
  if (silent) return silent
  if (Date.now() < pausedUntil) return Promise.reject(new GoogleLoginNeeded())
  silent = accountReady().then(() => runFrame(want)).then(r => save(r, want)).catch(() => {
    if (!navigator.onLine) throw new Error('Bez připojení k internetu.')
    pausedUntil = Date.now() + SILENT_PAUSE
    setNeeded(true)
    // okno se pak otevře hned po kliknutí (Safari ho po čekání zablokuje)
    loadGis().catch(() => {})
    throw new GoogleLoginNeeded()
  }).finally(() => { silent = null })
  return silent
}

function runFrame(want: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const state = crypto.randomUUID()
    const frame = document.createElement('iframe')
    frame.hidden = true
    const end = () => { clearTimeout(timer); removeEventListener('message', onMsg); frame.remove() }
    const fail = (why: string) => { end(); reject(new Error(why)) }
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || typeof e.data?.googleAuth !== 'string') return
      const r = Object.fromEntries(new URLSearchParams(e.data.googleAuth))
      if (r.state !== state) return
      if (!r.access_token) return fail(r.error || 'bez přístupu')
      end(); resolve(r)
    }
    const timer = setTimeout(() => fail('timeout'), SILENT_TIMEOUT)
    addEventListener('message', onMsg)
    // naše stránka se ozve ještě před událostí load; když mlčí, Google ukázal chybu
    frame.onload = () => setTimeout(() => fail('odmítnuto'), 500)
    frame.src = silentUrl(want, state, new URL('google.html', document.baseURI).href, account())
    document.body.append(frame)
  })
}

/* ---------- okno Googlu (jen po kliknutí) ---------- */

declare global {
  interface Window { google?: any }
}

let gis: Promise<void> | null = null
function loadGis(): Promise<void> {
  gis ??= new Promise<void>((res, rej) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.onload = () => res(); s.onerror = () => { gis = null; rej(new Error('Nepodařilo se načíst přihlášení Google.')) }
    document.head.appendChild(s)
  })
  return gis
}

async function popupToken(want: string): Promise<string> {
  await loadGis()
  const hint = account()
  const token = await new Promise<string>((resolve, reject) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: want,
      include_granted_scopes: true,
      ...(hint ? { login_hint: hint } : {}),
      callback: (r: any) => r.error ? reject(new Error(r.error_description || r.error)) : resolve(save(r, want)),
      error_callback: (e: any) => reject(new Error(e?.message || 'Přihlášení se nepovedlo.')),
      // prázdné = souhlas chce Google jen poprvé nebo pro nová práva
    }).requestAccessToken({ prompt: '' })
  })
  rememberAccount(token)
  return token
}

/** Přístup pro dané rozsahy. Okno Googlu se smí otevřít jen s interactive (po kliknutí uživatele). */
export async function requestToken(want: string, interactive: boolean): Promise<string> {
  const t = stored()
  if (usable(t, want)) { setNeeded(false); return t!.value }
  return interactive ? popupToken(want) : silentToken(want)
}
