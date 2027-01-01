import { useEffect, useState } from 'react'
import { DB, List, Note, Task } from './model'
import { actions, getDB, getPref, mutate, replaceDB, setOnChange, setPref, syncWrite } from './store'
import { buildDoneFile, feedApps, importFeed, importTickTickJson } from './importers'
import { splitFeeds } from './feeds'
import { importNotes } from './notes'
import { GOOGLE_CLIENT_ID } from './config'
import { GoogleLoginNeeded, dropToken, googleLoginNeeded, requestToken } from './googleauth'
import { CONTACTS_FILE, CONTACTS_SCOPE, ContactsRun, buildContactsFile, contactsDue, contactsError, fetchContacts } from './contacts'
import { dedupeTasks } from './dedupe'
import { cachedCalendar } from './calendar'
import { pushGoogleTasksNow, servicesConnected, syncServices } from './services'
import { cloudActive, cloudFresh, onCloudState } from './cloud'
import { CHANGE_PATTERN, NOTES_FILE, STATE_FILE, STATE_PATTERN, TICK_PATTERN, addNew, applyChange, buildNotesFile, buildStateFile, parseChanges, parseTicks, planTicks } from './asistent'

/*
 * Synchronizace přes Google Drive, bez vlastního serveru.
 * Složka "Ukolnicek" v Mém disku:
 *   ukolnicek-data.json   data aplikace před přechodem na Firebase (s Firebase se už jen čte)
 *   ukoly-<zdroj>.json    úkoly od jiných aplikací, Clauda nebo Gemini (jen čteme)
 *   hotovo-<zdroj>.json   úkoly odškrtnuté v Úkolníčku (jen zapisujeme)
 *   ukolnicek-stav.json   nedokončené úkoly pro Asistenta (jen zapisujeme)
 *   ukolnicek-kontakty.json  kontakty z Googlu pro Asistenta (jen zapisujeme, když je uživatel připojí)
 *   odskrtnuto-….json     úkoly odškrtnuté v Asistentovi (převezmeme a uklidíme)
 *   zmeny-….json          úpravy úkolů z Asistenta (převezmeme a uklidíme)
 *   ukolnicek-poznamky.json poznámky pro Asistenta ke čtení (jen zapisujeme)
 *   poznamky-<zdroj>….json poznámky (přepisy z reMarkable od Clauda, jen čteme)
 */

const FOLDER = 'Ukolnicek'
const DATA_FILE = 'ukolnicek-data.json'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
export const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks'
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const scopes = () => DRIVE_SCOPE + (getPref('gtasks-connected', false) ? ' ' + TASKS_SCOPE : '') + (getPref('gmail-connected', false) ? ' ' + GMAIL_SCOPE : '') + (getPref('cal-connected', false) ? ' https://www.googleapis.com/auth/calendar.readonly' : '') + (getPref('cal-write', false) ? ' https://www.googleapis.com/auth/calendar.events' : '') + (getPref('contacts-connected', false) ? ' ' + CONTACTS_SCOPE : '')
const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'

/** Sloučí dvě verze dat: u každého úkolu a seznamu vyhrává novější změna. */
/** Vazby na zrcadlo v Google Tasks se nemění s updatedAt, proto se při slučování nesmí ztratit (jinak vznikají duplicity). */
function keepMirror<T>(win: T, other: T | undefined): T {
  const w = win as any, o = other as any
  if (!o) return win
  if (!w.mirrorId && o.mirrorId) return { ...w, mirrorId: o.mirrorId, ...(o.mirrorList ? { mirrorList: o.mirrorList, mirroredAt: o.mirroredAt } : {}) }
  if (w.mirrorId && o.mirrorId === w.mirrorId && (o.mirroredAt ?? '') > (w.mirroredAt ?? '')) return { ...w, mirroredAt: o.mirroredAt }
  return win
}

export function mergeDB(a: DB, b: DB): DB {
  const pick = <T extends { id: string; updatedAt: string }>(x: T[], y: T[]) => {
    const m = new Map<string, T>()
    for (const it of [...x, ...y]) {
      const cur = m.get(it.id)
      if (!cur || it.updatedAt > cur.updatedAt) m.set(it.id, keepMirror(it, cur))
      else m.set(it.id, keepMirror(cur, it))
    }
    return [...m.values()]
  }
  return { version: 1, lists: pick<List>(a.lists, b.lists), tasks: pick<Task>(a.tasks, b.tasks), notes: pick<Note>(a.notes ?? [], b.notes ?? []) }
}

/* ---------- přístup ke Googlu (viz googleauth.ts) ---------- */

export const getToken = (interactive: boolean, extraScope = '') => requestToken((scopes() + ' ' + extraScope).trim(), interactive)

export async function googleFetch(url: string, init: RequestInit = {}, what = 'Google Drive') {
  const send = async () => {
    const t = await getToken(false)
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${t}`, ...(init.headers || {}) } })
    if (r.status === 401) dropToken(t)
    return r
  }
  let r = await send()
  if (r.status === 401) r = await send()
  if (!r.ok) throw new Error(`${what}: ${r.status} ${(await r.text()).slice(0, 300)}`)
  return r
}
const api = (path: string, init: RequestInit = {}, base = API) => googleFetch(base + path, init)

async function findFolder(): Promise<string> {
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false`)
  const j = await (await api(`/files?q=${q}&fields=files(id)`)).json()
  if (j.files?.length) return j.files[0].id
  const created = await (await api('/files?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
  })).json()
  return created.id
}

type DriveFile = { id: string; name: string; modifiedTime: string }
async function listFolder(folderId: string): Promise<DriveFile[]> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`)
  const out: DriveFile[] = []
  let page = ''
  // úkoly z chatu jsou po jednom souboru, složka tak může mít stovky souborů
  do {
    const j = await (await api(`/files?q=${q}&fields=nextPageToken,files(id,name,modifiedTime)&pageSize=1000${page ? '&pageToken=' + encodeURIComponent(page) : ''}`)).json()
    out.push(...(j.files ?? []))
    page = j.nextPageToken ?? ''
  } while (page)
  return out
}

const trash = async (id: string) => {
  try { await api(`/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }) } catch { /* nevadí, příště znovu */ }
}

const download = async (id: string) => (await api(`/files/${id}?alt=media`)).text()

/** Nahraje soubor a vrátí jeho nový čas změny na Disku. */
async function upload(folderId: string, name: string, existingId: string | undefined, text: string): Promise<string> {
  const blob = new Blob([text], { type: 'application/json' })
  if (existingId) {
    const r = await api(`/files/${existingId}?uploadType=media&fields=modifiedTime`, { method: 'PATCH', body: blob, headers: { 'Content-Type': 'application/json' } }, UPLOAD)
    return (await r.json()).modifiedTime ?? ''
  }
  const meta = { name, parents: [folderId], mimeType: 'application/json' }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
  form.append('file', blob)
  const r = await api('/files?uploadType=multipart&fields=modifiedTime', { method: 'POST', body: form }, UPLOAD)
  return (await r.json()).modifiedTime ?? ''
}

/** Krátký otisk obsahu: stejný otisk = není co nahrávat. */
export function contentHash(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36) + '-' + text.length
}
/** Soubor hotovo-* bez času vygenerování, ať se nenahrává jen kvůli němu. */
export const doneFileKey = (text: string) => contentHash(text.replace(/"vygenerovano":\s*"[^"]*",?/, ''))

async function folderAndFiles(): Promise<{ folderId: string; files: DriveFile[] }> {
  const cached = getPref<string>('drive-folder', '')
  if (cached) {
    try { return { folderId: cached, files: await listFolder(cached) } } catch (e) { if (e instanceof GoogleLoginNeeded) throw e /* jinak složka mezitím zmizela */ }
  }
  const folderId = await findFolder()
  setPref('drive-folder', folderId)
  return { folderId, files: await listFolder(folderId) }
}

/* ---------- jeden běh synchronizace ---------- */

let running: Promise<string> | null = null

/** Proč se poslední výměna s Diskem nepovedla (Asistent pak nemá aktuální úkoly). Vypršelé přihlášení má vlastní výzvu. */
let syncError = ''
const errorListeners = new Set<() => void>()
const setSyncError = (v: string) => { if (syncError !== v) { syncError = v; errorListeners.forEach(f => f()) } }
export const lastSyncError = () => syncError
export function onSyncError(fn: () => void) { errorListeners.add(fn); return () => { errorListeners.delete(fn) } }

export function syncNow(): Promise<string> {
  if (!running) running = doSync().then(r => { setSyncError(''); return r }, e => {
    setSyncError(e instanceof GoogleLoginNeeded || !navigator.onLine ? '' : (e as Error).message)
    throw e
  }).finally(() => { running = null })
  return running
}

async function doSync(): Promise<string> {
  const notes: string[] = []
  const drive = !!GOOGLE_CLIENT_ID && getPref('drive-connected', false)
  let folderId = '', remote: DriveFile | undefined, byName = new Map<string, DriveFile>()
  // co na Disku leží (otisk obsahu podle názvu souboru), ať se nenahrává beze změny
  const sent = getPref<Record<string, string>>('drive-sent', {})

  // soubory s odškrtnutími z Asistenta, které se po uložení stavu uklidí
  const processed: string[] = []
  let states: DriveFile[] = []

  if (drive) {
    const ff = await folderAndFiles()
    folderId = ff.folderId
    const files = ff.files
    byName = new Map(files.map(f => [f.name, f]))

    // 1) data aplikace: sloučit s Google Drive (stahovat jen, když je na Disku jiná verze, než jsme tam dali)
    remote = byName.get(DATA_FILE)
    if (remote && remote.modifiedTime !== getPref('data-seen', '')) {
      const text = await download(remote.id)
      sent[DATA_FILE] = contentHash(text)
      syncWrite(() => replaceDB(mergeDB(getDB(), JSON.parse(text) as DB)))
      setPref('data-seen', remote.modifiedTime)
    }

    // 1b) odškrtnutí z Asistenta: před ostatními zdroji, aby jejich úpravy nevypadaly jako novější změna v Úkolníčku
    states = files.filter(f => STATE_PATTERN.test(f.name)).sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime))
    if (cloudFresh()) {
      // nejdřív všechno naplánovat proti nezměněným datům, pak provést podle času (jinak by první úprava zahodila další)
      const steps: { at: string; run: () => void }[] = []
      let ticked = 0, changed = 0
      const newer = new Set<string>()
      // nové úkoly a seznamy hned, aby se na ně mohly navázat úpravy z dalších souborů
      const inbox: { f: DriveFile; tick: boolean; text: string }[] = []
      let added = 0
      for (const f of files) {
        const tick = TICK_PATTERN.test(f.name)
        if (!tick && !CHANGE_PATTERN.test(f.name)) continue
        try {
          const text = await download(f.id)
          if (!tick) syncWrite(() => { added += addNew(text, f.name) })
          inbox.push({ f, tick, text })
        } catch (e) { notes.push(e instanceof SyntaxError ? `${f.name}: neplatný JSON.` : (e as Error).message) }
      }
      for (const { f, tick, text } of inbox) {
        try {
          const plan = tick ? planTicks(getDB(), parseTicks(text, f.name)) : planTicks(getDB(), parseChanges(text, f.name))
          for (const k of plan.apply) steps.push({ at: k.at, run: () => {
            const t = getDB().tasks.find(t => t.id === k.id)
            if (!t || t.done) return
            if (tick) { actions.toggle(k.id, k.at); ticked++ } else if (applyChange(k)) changed++
          } })
          for (const t of plan.newer) newer.add(t.title)
          if (!plan.wait) processed.push(f.id)
        } catch (e) { notes.push((e as Error).message) }
      }
      syncWrite(() => steps.sort((a, b) => a.at.localeCompare(b.at)).forEach(s => s.run()))
      if (ticked) notes.push(`Asistent: dokončeno ${ticked}`)
      if (added) notes.push(`Asistent: přidáno ${added}`)
      if (changed) notes.push(`Asistent: upraveno ${changed}`)
      for (const t of newer) notes.push(`Asistent: „${t}“ zůstává beze změny, mezitím byl upraven v Úkolníčku.`)
    }

    // 2) úkoly od ostatních zdrojů
    const seen = getPref<Record<string, string>>('feed-seen', {})
    const feeds = splitFeeds(files)
    // starší kopie stejného souboru (MATRIX nahrává pokaždé novou) do koše
    for (const f of feeds.old) {
      try { await api(`/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }) } catch { /* nevadí, příště znovu */ }
    }
    for (const f of feeds.keep) {
      if (seen[f.name] === f.modifiedTime) continue
      try {
        const text = await download(f.id)
        let r = { added: 0, updated: 0, app: '' } as { added: number; updated: number; app: string }
        syncWrite(() => mutate(d => { r = importFeed(d, text, f.name) as typeof r }))
        seen[f.name] = f.modifiedTime
        if (r.added) notes.push(`${r.app}: ${r.added} nových úkolů`)
      } catch (e) { notes.push((e as Error).message) }
    }
    // poznámky (přepisy z reMarkable přes Obsidian, zapisuje Claude)
    const nf = splitFeeds(files, /^poznamky-.*\.json$/i)
    for (const f of nf.old) {
      try { await api(`/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }) } catch { /* příště znovu */ }
    }
    for (const f of nf.keep) {
      if (seen[f.name] === f.modifiedTime) continue
      try {
        const text = await download(f.id)
        let r = { added: 0, updated: 0, app: '' }
        syncWrite(() => mutate(d => { r = importNotes(d, text, f.name) }))
        seen[f.name] = f.modifiedTime
        if (r.added) notes.push(`Poznámky: ${r.added} nových`)
      } catch (e) { notes.push((e as Error).message) }
    }
    // jednorázový převod z TickTicku (soubor připravil Claude přes konektor)
    const tt = byName.get('import-ticktick.json')
    if (tt && seen[tt.name] !== tt.modifiedTime) {
      try {
        const text = await download(tt.id)
        let r = { added: 0, updated: 0, lists: 0 }
        syncWrite(() => mutate(d => { r = importTickTickJson(d, text) }))
        seen[tt.name] = tt.modifiedTime
        if (r.added) notes.push(`TickTick: převedeno ${r.added} úkolů`)
      } catch (e) { notes.push((e as Error).message) }
    }
    setPref('feed-seen', seen)
  }

  // 3) Google Tasks a Outlook (Microsoft To Do)
  await syncServices(notes)

  // 3b) duplicitní úkoly: nechat ten z Googlu (Google Tasks, Google Kalendář)
  {
    let removed: string[] = []
    syncWrite(() => mutate(d => { removed = dedupeTasks(d, cachedCalendar()?.events ?? []) }))
    if (removed.length) notes.push(`Odstraněné duplicity: ${removed.length} (${removed.slice(0, 3).join(', ')}${removed.length > 3 ? '…' : ''})`)
  }

  // 4) uložit data a soubory hotovo-*
  if (drive) {
    const db = getDB()
    const data = JSON.stringify(db), dh = contentHash(data)
    // s Firebase jsou data aplikace v cloudu, soubor na Disku zůstává jen jako poslední stav před přechodem
    if (!cloudActive() && (!remote || sent[DATA_FILE] !== dh)) {
      const mt = await upload(folderId, DATA_FILE, remote?.id, data)
      sent[DATA_FILE] = dh
      if (mt) setPref('data-seen', mt)
    }
    for (const app of feedApps(db)) {
      const name = `hotovo-${app}.json`, text = buildDoneFile(db, app), key = doneFileKey(text)
      const ex = byName.get(name)
      if (ex && sent[name] === key) continue
      await upload(folderId, name, ex?.id, text)
      sent[name] = key
    }
    // stav pro Asistenta: při změně, jinak nejvýš jednou za 15 minut (aby bylo vidět, že je aktuální)
    if (cloudFresh()) {
      const text = buildStateFile(db), key = doneFileKey(text), cur = states[0]
      const last = getPref<{ key: string; mt: string }>('stav-sent', { key: '', mt: '' })
      if (!cur || last.key !== key || last.mt !== cur.modifiedTime || Date.now() - Date.parse(cur.modifiedTime) > 15 * 60e3) {
        setPref('stav-sent', { key, mt: await upload(folderId, STATE_FILE, cur?.id, text) })
      }
      const nt = buildNotesFile(db), nk = doneFileKey(nt)
      if (sent[NOTES_FILE] !== nk || !byName.get(NOTES_FILE)) { await upload(folderId, NOTES_FILE, byName.get(NOTES_FILE)?.id, nt); sent[NOTES_FILE] = nk }
      for (const f of states.slice(1)) await trash(f.id)
      for (const id of processed) await trash(id)
    }
    // kontakty z Googlu pro Asistenta: chyba nesmí zastavit výměnu úkolů
    if (getPref('contacts-connected', false) && contactsDue(getPref<ContactsRun | null>('contacts-run', null))) {
      let ok = false
      try {
        const text = buildContactsFile(await fetchContacts()), key = doneFileKey(text), ex = byName.get(CONTACTS_FILE)
        if (!ex || sent[CONTACTS_FILE] !== key) { await upload(folderId, CONTACTS_FILE, ex?.id, text); sent[CONTACTS_FILE] = key }
        ok = true
      } catch (e) { notes.push(contactsError(e)) }
      setPref('contacts-run', { at: Date.now(), ok } satisfies ContactsRun)
    }
    setPref('drive-sent', sent)
  }
  setPref('last-sync', new Date().toISOString())
  return notes.length ? notes.join('\n') : 'Synchronizováno.'
}

/** Připojení z tlačítka: přihlášení, první synchronizace a zapnutí automatiky. */
export async function connectDrive(): Promise<string> {
  await getToken(true)
  const r = await syncNow()
  startAutoSync(() => {})
  return r
}

/* ---------- průběžné přebírání změn z Asistenta ---------- */

const EXCHANGE_EVERY = 10_000
/** soubory, které už jedna synchronizace viděla (třeba čekají na neznámý úkol); znovu je zkusí až běžná synchronizace */
const tried = new Set<string>()

/** Jeden levný dotaz na nové soubory od Asistenta; celá synchronizace se spustí, jen když nějaký přibyl. */
export async function checkExchange(): Promise<boolean> {
  const folder = getPref<string>('drive-folder', '')
  if (running || !folder || !GOOGLE_CLIENT_ID || !getPref('drive-connected', false) || !navigator.onLine || googleLoginNeeded() || !cloudFresh()) return false
  const since = new Date(Date.now() - 864e5).toISOString()
  const q = `'${folder}' in parents and trashed=false and modifiedTime > '${since}' and (name contains 'odskrtnuto-' or name contains 'zmeny-' or name contains 'ukoly-claude-asistent-')`
  const files: DriveFile[] = (await (await api(`/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&pageSize=1000`)).json()).files ?? []
  const seen = getPref<Record<string, string>>('feed-seen', {})
  const fresh = files.filter(f => !tried.has(f.id) && (TICK_PATTERN.test(f.name) || CHANGE_PATTERN.test(f.name) || (/^ukoly-claude-asistent-.*\.json$/.test(f.name) && seen[f.name] !== f.modifiedTime)))
  // mezitím mohla začít jiná synchronizace, která tyto soubory ještě neviděla
  if (!fresh.length || running) return false
  await syncNow()
  fresh.forEach(f => tried.add(f.id))
  return true
}

/** Časovač ve workeru běží i v okně na pozadí, kde prohlížeč běžné časovače zpomaluje. */
function every(ms: number, fn: () => void) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }))
    const w = new Worker(url)
    w.onmessage = fn
    w.onerror = () => { w.terminate(); setInterval(fn, ms) }
  } catch { setInterval(fn, ms) }
}

/* ---------- automatika a karta v Nastavení ---------- */

let started = false
export function startAutoSync(onStatus: (s: string) => void) {
  if (started || !((GOOGLE_CLIENT_ID && getPref('drive-connected', false)) || servicesConnected())) return
  started = true
  const tick = () => { if (document.visibilityState === 'visible') syncNow().then(onStatus).catch(e => onStatus('Chyba: ' + e.message)) }
  let t: ReturnType<typeof setTimeout> | undefined
  let q: ReturnType<typeof setTimeout> | undefined
  setOnChange(() => {
    clearTimeout(t); t = setTimeout(tick, 4000)
    // odškrtnutí úkolu z Google Tasks poslat hned, ne až s celou synchronizací
    clearTimeout(q); q = setTimeout(() => { pushGoogleTasksNow().then(n => { if (n.length) onStatus(n.join('\n')) }) }, 700)
  })
  // Celá synchronizace běží při otevření, při návratu do aplikace a po každé změně (viz výše).
  // Mezi tím se jen levně hlídá, jestli Asistent nezaložil soubor se změnou.
  document.addEventListener('visibilitychange', tick)
  // výměna s Asistentem čeká na čerstvá data z cloudu: jakmile po otevření dorazí, synchronizovat ještě jednou
  if (!cloudFresh()) {
    const off = onCloudState(() => { if (cloudFresh()) { off(); (running ?? Promise.resolve()).catch(() => {}).then(tick) } })
  }
  let checking = false
  const look = () => checkExchange().then(ran => { if (ran) onStatus('Změny z Asistenta převzaty.') })
  every(EXCHANGE_EVERY, () => {
    if (checking) return
    checking = true
    // víc otevřených oken: hlídá vždy jen jedno
    Promise.resolve(navigator.locks ? navigator.locks.request('vymena-asistent', { ifAvailable: true }, l => l ? look() : undefined) : look())
      .catch(() => { /* chybu synchronizace ukáže výzva nahoře, výpadek dotazu se zkusí příště */ }).finally(() => { checking = false })
  })
  tick()
}

export function DriveSync({ onMessage }: { onMessage: (s: string) => void }) {
  const [status, setStatus] = useState('')
  const connected = getPref('drive-connected', false)
  const last = getPref<string | null>('last-sync', null)
  useEffect(() => { startAutoSync(setStatus) }, [])

  if (!GOOGLE_CLIENT_ID) {
    return (
      <section className="card pad">
        <h3>Synchronizace přes Google Drive</h3>
        <p className="muted">Zatím není nastavená, takže data zůstávají jen v tomto prohlížeči. Zapne se po registraci aplikace v Google Cloud.</p>
      </section>
    )
  }
  const connect = async () => {
    try {
      await getToken(true)
      setStatus('Připojeno, synchronizuji…')
      const r = await syncNow(); setStatus(r); onMessage(r)
      startAutoSync(setStatus)
    } catch (e) { setStatus('Chyba: ' + (e as Error).message) }
  }
  return (
    <section className="card pad">
      <h3>Synchronizace přes Google Drive</h3>
      <p className="muted">Data jsou ve složce Ukolnicek na tvém Google Drive. Tam si je čtou i Mac, iPhone a iPad.</p>
      <div className="chips">
        <button className="primary small" onClick={connect}>{connected ? 'Synchronizovat teď' : 'Připojit Google Drive'}</button>
        {last && <span className="muted">Naposledy {new Date(last).toLocaleString('cs-CZ')}</span>}
      </div>
      {status && <p className="muted" role="status">{status}</p>}
    </section>
  )
}

/* ---------- přílohy poznámek (původní stránky z reMarkablu) ---------- */

export type AttachmentData = { url: string; mime: string; webLink: string }
const attCache = new Map<string, Promise<AttachmentData>>()

/** Stáhne přílohu poznámky ze složky Ukolnicek (podle id, nebo podle názvu souboru). */
export function loadAttachment(a: { name?: string; driveId?: string }): Promise<AttachmentData> {
  const key = a.driveId || 'name:' + a.name
  let p = attCache.get(key)
  if (!p) {
    p = (async () => {
      if (!getPref('drive-connected', false)) throw new Error('Pro zobrazení původní stránky připoj v Nastavení Google Drive.')
      let id = a.driveId
      if (!id) {
        const folder = getPref<string>('drive-folder', '') || await findFolder()
        const q = encodeURIComponent(`name='${(a.name ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and '${folder}' in parents and trashed=false`)
        const j = await (await api(`/files?q=${q}&orderBy=modifiedTime desc&fields=files(id)`)).json()
        id = j.files?.[0]?.id
        if (!id) throw new Error(`Soubor ${a.name} ve složce Ukolnicek zatím není.`)
      }
      const blob = await (await api(`/files/${id}?alt=media`)).blob()
      return { url: URL.createObjectURL(blob), mime: blob.type, webLink: `https://drive.google.com/file/d/${id}/view` }
    })()
    p.catch(() => attCache.delete(key))
    attCache.set(key, p)
  }
  return p
}
