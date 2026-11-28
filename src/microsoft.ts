import type { PublicClientApplication, AccountInfo } from '@azure/msal-browser'
import { MS_CLIENT_ID } from './config'
import { getPref, setPref } from './store'

/*
 * Přihlášení k osobnímu účtu Microsoft (Outlook.com) přes MSAL, bez serveru.
 * Stránka aplikace slouží zároveň jako návratová adresa z přihlášení.
 */

const SCOPES = ['Tasks.ReadWrite']
let pca: PublicClientApplication | null = null
let ready: Promise<PublicClientApplication> | null = null

export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '')

/** Je tahle stránka jen návrat z přihlášení Microsoftu? Pak ji obslouží most MSAL. */
export function isMsAuthReturn(): boolean {
  const p = new URLSearchParams(location.hash.slice(1) || location.search.slice(1))
  return !!MS_CLIENT_ID && p.has('state') && (p.has('code') || p.has('error')) && !p.has('scope')
}
export async function handleMsAuthReturn() {
  const { broadcastResponseToMainFrame } = await import('@azure/msal-browser/redirect-bridge')
  await broadcastResponseToMainFrame()
}

function client(): Promise<PublicClientApplication> {
  if (!ready) ready = (async () => {
    const { PublicClientApplication } = await import('@azure/msal-browser')
    pca = new PublicClientApplication({
      auth: { clientId: MS_CLIENT_ID, authority: 'https://login.microsoftonline.com/consumers', redirectUri: redirectUri() },
      cache: { cacheLocation: 'localStorage' },
    })
    await pca.initialize()
    const r = await pca.handleRedirectPromise()
    if (r?.account) { pca.setActiveAccount(r.account); setPref('ms-connected', true) }
    return pca
  })()
  return ready
}

const account = (c: PublicClientApplication): AccountInfo | null => c.getActiveAccount() ?? c.getAllAccounts()[0] ?? null

export const msConnected = () => !!MS_CLIENT_ID && getPref('ms-connected', false)

export async function msConnect() {
  const c = await client()
  try {
    const r = await c.loginPopup({ scopes: SCOPES, prompt: 'select_account' })
    c.setActiveAccount(r.account); setPref('ms-connected', true)
  } catch (e: any) {
    // vyskakovací okno zablokované (např. aplikace z plochy iPhonu): přihlásit přesměrováním
    if (/popup|block/i.test(String(e?.errorCode ?? e?.message))) { await c.loginRedirect({ scopes: SCOPES }); return }
    throw e
  }
}

export async function msDisconnect() {
  setPref('ms-connected', false)
  const c = await client()
  await c.clearCache()
}

async function msToken(): Promise<string> {
  const c = await client()
  const acc = account(c)
  if (!acc) throw new Error('Outlook: je potřeba se znovu přihlásit v Nastavení.')
  try {
    return (await c.acquireTokenSilent({ scopes: SCOPES, account: acc })).accessToken
  } catch {
    throw new Error('Outlook: přihlášení vypršelo, v Nastavení klikni na „Přihlásit znovu“.')
  }
}

export async function msFetch(url: string, init: RequestInit = {}) {
  const t = await msToken()
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${t}`, ...(init.headers || {}) } })
  if (!r.ok) throw new Error(`Outlook: ${r.status} ${(await r.text()).slice(0, 300)}`)
  return r
}

export const msAccountName = async () => { const c = await client(); return account(c)?.username ?? '' }
export const msInit = () => { if (MS_CLIENT_ID) client().catch(() => {}) }
