import { initializeApp, FirebaseApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut, User, Auth } from 'firebase/auth'
import {
  Firestore, collection, doc, initializeFirestore, onSnapshot, persistentLocalCache, persistentMultipleTabManager, writeBatch, Unsubscribe,
} from 'firebase/firestore'
import { FIREBASE_CONFIG } from './config'
import { getDB, getPref, onSaved, replaceDB, setPref, syncWrite } from './store'
import { Kind, applyRemote, docId, planPush, stableHash, toDoc } from './cloudsync'
import { getToken } from './drive'
import { forgetGoogle } from './googleauth'

/*
 * Data Úkolníčku ve Firebase (Firestore), přihlášení přes Google.
 * users/<uid>/tasks/<id>, users/<uid>/lists/<id> a users/<uid>/notes/<id>: každý úkol, seznam a poznámka zvlášť,
 * pravidla databáze pustí ke každé části jen přihlášeného majitele.
 * Firestore drží kopii v zařízení, takže aplikace funguje i bez signálu
 * a změny se odešlou, jakmile je připojení zpět.
 */

export type CloudState = { configured: boolean; user: string | null; status: 'off' | 'connecting' | 'offline' | 'sending' | 'ok' | 'error'; error?: string }

let app: FirebaseApp | null = null
let auth: Auth | null = null
let fs: Firestore | null = null
// do zjištění, jestli je zařízení přihlášené, se tváříme jako „připojuji“ (ať neproblikne výzva k přihlášení)
let state: CloudState = { configured: !!FIREBASE_CONFIG, user: null, status: FIREBASE_CONFIG ? 'connecting' : 'off' }
const listeners = new Set<(s: CloudState) => void>()
const set = (p: Partial<CloudState>) => { state = { ...state, ...p }; listeners.forEach(l => l(state)) }
export const cloudState = () => state
export function onCloudState(fn: (s: CloudState) => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
export const cloudActive = () => !!state.user
/** Místní data odpovídají cloudu, takže je bezpečné je předávat dál a dokončovat v nich úkoly z jiných aplikací. */
export const cloudFresh = () => !state.configured || (!!state.user && (state.status === 'ok' || state.status === 'sending'))

function init() {
  if (app || !FIREBASE_CONFIG) return
  app = initializeApp(FIREBASE_CONFIG)
  auth = getAuth(app)
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true })
  onAuthStateChanged(auth, u => { u ? start(u) : stop() })
}

/** Spustí se při startu aplikace: když je zařízení už přihlášené, rovnou se připojí. */
export function initCloud() { init() }

/** Přihlášení přes Google. Použije stejné okno Googlu jako Google Drive, ať se nepřihlašuje dvakrát. */
export async function cloudSignIn(): Promise<void> {
  init()
  if (!auth) throw new Error('Firebase není nastavený.')
  // Okno Firebase se musí otevřít hned po kliknutí (Safari jinak okno zablokuje),
  // proto se k němu přejde až při dalším kliknutí, když přihlášení přes Google Drive nevyjde.
  if (getPref('cloud-popup', false)) { await signInWithPopup(auth, new GoogleAuthProvider()); return }
  const t = await getToken(true)
  try {
    await signInWithCredential(auth, GoogleAuthProvider.credential(null, t))
  } catch (e) {
    setPref('cloud-popup', true)
    throw new Error('Přihlášení do cloudu nevyšlo (' + (e as Error).message + '). Klikni prosím ještě jednou.')
  }
}

export async function cloudSignOut() { forgetGoogle(); if (auth) await signOut(auth) }

/* ---------- synchronizace ---------- */

const KINDS: Kind[] = ['tasks', 'lists', 'notes']
let subs: Unsubscribe[] = []
let uid = ''
/** otisk verze, kterou má cloud (podle id záznamu) */
let known: Record<Kind, Map<string, string>> = { tasks: new Map(), lists: new Map(), notes: new Map() }
/** první načtení z cloudu hotové (z kopie v zařízení, nebo poprvé ze serveru) */
let ready: Record<Kind, boolean> = { tasks: false, lists: false, notes: false }
let pending: Record<Kind, boolean> = { tasks: false, lists: false, notes: false }
let offline: Record<Kind, boolean> = { tasks: true, lists: true, notes: true }
let offSaved: (() => void) | null = null

function start(u: User) {
  stop()
  uid = u.uid
  set({ user: u.email ?? u.displayName ?? 'přihlášen', status: 'connecting', error: undefined })
  // Zařízení, které se s cloudem ještě nikdy nesešlo, musí počkat na server.
  // Jinak by prázdná místní kopie vypadala jako prázdný cloud a staré úkoly by přepsaly novější.
  const firstTime = getPref<string>('cloud-synced-uid', '') !== uid
  for (const kind of KINDS) {
    subs.push(onSnapshot(collection(fs!, 'users', uid, kind), { includeMetadataChanges: true }, snap => {
      const incoming: any[] = []
      for (const ch of snap.docChanges()) {
        if (ch.type === 'removed') { known[kind].delete(ch.doc.data().id); continue }
        const data = ch.doc.data() as any
        if (!data?.id) continue
        known[kind].set(data.id, stableHash(data))
        if (!ch.doc.metadata.hasPendingWrites) incoming.push(data)
      }
      if (incoming.length) {
        const next = applyRemote(getDB(), kind, incoming)
        if (next) syncWrite(() => replaceDB(next))
      }
      pending[kind] = snap.metadata.hasPendingWrites
      offline[kind] = snap.metadata.fromCache
      if (!ready[kind] && (!firstTime || !snap.metadata.fromCache)) ready[kind] = true
      if (KINDS.every(k => ready[k]) && firstTime && KINDS.every(k => !offline[k])) setPref('cloud-synced-uid', uid)
      status()
      push()
    }, e => set({ status: 'error', error: e.message })))
  }
  offSaved = onSaved(push)
}

function stop() {
  subs.forEach(s => s()); subs = []
  offSaved?.(); offSaved = null
  known = { tasks: new Map(), lists: new Map(), notes: new Map() }
  ready = { tasks: false, lists: false, notes: false }
  uid = ''
  set({ user: null, status: 'off' })
}

function status() {
  const off = KINDS.some(k => offline[k])
  if (!KINDS.every(k => ready[k])) return set({ status: 'connecting' })
  if (KINDS.some(k => pending[k])) return set({ status: off ? 'offline' : 'sending' })
  set({ status: off ? 'offline' : 'ok' })
}

/** Pošle do cloudu jen změněné úkoly a seznamy. Bez signálu se zařadí do fronty v zařízení. */
function push() {
  if (!fs || !uid || !KINDS.every(k => ready[k])) return
  const db = getDB()
  const batches: ReturnType<typeof writeBatch>[] = []
  let n = 0
  for (const kind of KINDS) {
    for (const item of planPush((db[kind] ?? []) as { id: string; updatedAt: string }[], known[kind])) {
      if (n % 400 === 0) batches.push(writeBatch(fs))
      const d = toDoc(item)
      batches[batches.length - 1].set(doc(fs, 'users', uid, kind, docId(item.id)), d)
      known[kind].set(item.id, stableHash(d))
      n++
    }
  }
  for (const b of batches) b.commit().catch(e => set({ status: 'error', error: e.message }))
}
