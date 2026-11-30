import { DB, List, Task } from './model'

/*
 * Čistá logika synchronizace s cloudem (Firebase), bez knihovny Firebase, aby šla testovat.
 * Každý úkol a seznam je v cloudu samostatný záznam. U každého si pamatujeme otisk verze,
 * kterou cloud má. Posílá se jen to, co se od té verze změnilo.
 */

export type Kind = 'tasks' | 'lists'
type Item = { id: string; updatedAt: string }

/** Otisk obsahu nezávislý na pořadí klíčů; prázdné hodnoty (undefined) se nepočítají, cloud je neukládá. */
export function stableHash(v: unknown): string {
  const s = stable(v)
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36) + '-' + s.length
}
function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(x => x === undefined ? 'null' : stable(x)).join(',') + ']'
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v as object).filter(k => (v as any)[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + stable((v as any)[k])).join(',') + '}'
  }
  return JSON.stringify(v ?? null)
}

/** Id záznamu v cloudu: lomítko a speciální názvy Firestore nepřijme. */
export const docId = (id: string) => encodeURIComponent(id).replace(/\./g, '%2E')

/** Vazby na Google Tasks se nemění s updatedAt, při slučování se nesmí ztratit. */
function keepMirror<T>(win: T, other: T | undefined): T {
  const w = win as any, o = other as any
  if (!o) return win
  if (!w.mirrorId && o.mirrorId) return { ...w, mirrorId: o.mirrorId, ...(o.mirrorList ? { mirrorList: o.mirrorList, mirroredAt: o.mirroredAt } : {}) }
  if (w.mirrorId && o.mirrorId === w.mirrorId && (o.mirroredAt ?? '') > (w.mirroredAt ?? '')) return { ...w, mirroredAt: o.mirroredAt }
  return win
}

/** Vyhraje novější změna; při shodě času zůstane místní verze (doplněná o vazby z cloudu). */
export function pickNewer<T extends Item>(local: T | undefined, remote: T): T {
  if (!local) return remote
  return remote.updatedAt > local.updatedAt ? keepMirror(remote, local) : keepMirror(local, remote)
}

/**
 * Zapracuje záznamy z cloudu do místních dat. Vrací nová data, nebo null, když se nic nezměnilo.
 */
export function applyRemote(db: DB, kind: Kind, remote: Item[]): DB | null {
  if (!remote.length) return null
  const arr = (db[kind] as Item[]).slice()
  const index = new Map(arr.map((x, i) => [x.id, i]))
  let changed = false
  for (const r of remote) {
    const i = index.get(r.id)
    const cur = i === undefined ? undefined : arr[i]
    const next = pickNewer(cur, r)
    if (cur && stableHash(next) === stableHash(cur)) continue
    if (i === undefined) { index.set(r.id, arr.length); arr.push(next) } else arr[i] = next
    changed = true
  }
  if (!changed) return null
  return kind === 'tasks' ? { ...db, tasks: arr as Task[] } : { ...db, lists: arr as List[] }
}

/** Co poslat do cloudu: místní záznamy, jejichž otisk se liší od verze v cloudu. */
export function planPush<T extends Item>(items: T[], known: Map<string, string>): T[] {
  return items.filter(x => known.get(x.id) !== stableHash(x))
}

/** Záznam pro Firestore: bez undefined (Firestore je nepřijme). */
export function toDoc<T extends object>(x: T): T {
  return JSON.parse(JSON.stringify(x))
}
