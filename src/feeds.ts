/**
 * Soubory ukoly-<zdroj>.json: MATRIX při každé synchronizaci nahraje novou kopii
 * (konektor Google Drive neumí přepsat obsah existujícího souboru).
 * Platí vždy ta nejnovější, starší kopie se stejným názvem se uklidí.
 */
export type FeedFile = { id: string; name: string; modifiedTime: string }

export function splitFeeds<T extends FeedFile>(files: T[], pattern = /^ukoly-.*\.json$/): { keep: T[]; old: T[] } {
  const newest = new Map<string, T>()
  const old: T[] = []
  for (const f of files.filter(f => pattern.test(f.name))) {
    const cur = newest.get(f.name)
    if (!cur) { newest.set(f.name, f); continue }
    if (f.modifiedTime > cur.modifiedTime) { old.push(cur); newest.set(f.name, f) }
    else old.push(f)
  }
  return { keep: [...newest.values()], old }
}
