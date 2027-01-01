import { DB, List, Mode, Task, guessMode, now, uid, INBOX_ID } from './model'

/* ---------- CSV ---------- */

/** RFC 4180 parser: uvozovky, zdvojené uvozovky, víceřádková pole. */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const s = text.replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

/** "2026-11-28T09:00:00+0000" → ISO, které umí i Safari. */
export function normalizeDate(v: string | null | undefined): string | undefined {
  if (!v) return undefined
  const fixed = v.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
  const d = new Date(fixed)
  return isNaN(d.getTime()) ? undefined : d.toISOString()
}

export interface ImportResult { added: number; updated: number; lists: number }

/* ---------- TickTick záloha (CSV) ---------- */

const TT_PRIORITY: Record<string, number> = { '0': 0, '1': 1, '3': 2, '5': 3 }

export function importTickTick(db: DB, csv: string): ImportResult {
  const rows = parseCSV(csv)
  const headerIdx = rows.findIndex(r => r.includes('Title') && r.includes('List Name'))
  if (headerIdx < 0) throw new Error('Soubor nevypadá jako záloha z TickTicku (chybí sloupce Title a List Name).')
  const h = rows[headerIdx]
  const col = (r: string[], name: string) => { const i = h.indexOf(name); return i >= 0 ? (r[i] ?? '') : '' }

  const res: ImportResult = { added: 0, updated: 0, lists: 0 }
  const byExt = new Map(db.tasks.filter(t => t.externalId).map(t => [t.externalId!, t]))
  const ttIdToLocal = new Map<string, string>()
  const pendingParents: [Task, string][] = []

  for (const r of rows.slice(headerIdx + 1)) {
    if (r.length < 3) continue
    const title = col(r, 'Title').trim()
    if (!title) continue
    const status = col(r, 'Status')
    if (status === '2') continue // archivované
    const listName = col(r, 'List Name').trim() || 'Inbox'
    const list = ensureList(db, listName, 'ticktick', res)

    const ttId = col(r, 'taskId')
    const ext = ttId ? `ticktick:${ttId}` : undefined
    const isAllDay = col(r, 'Is All Day').toLowerCase() === 'true'
    const due = normalizeDate(col(r, 'Due Date')) ?? normalizeDate(col(r, 'Start Date'))
    let content = col(r, 'Content')
    const kind = col(r, 'Kind').toUpperCase()

    const done = status === '1'
    const fields: Partial<Task> = {
      title,
      due,
      hasTime: !!due && !isAllDay,
      priority: TT_PRIORITY[col(r, 'Priority')] ?? 0,
      tags: col(r, 'Tags').split(',').map(t => t.trim()).filter(Boolean),
      listId: list.id,
      repeat: col(r, 'Repeat') || undefined,
      done,
      doneAt: done ? normalizeDate(col(r, 'Completed Time')) ?? now() : undefined,
    }

    // Kontrolní seznam: řádky s ▫ (nehotovo) a ▪ (hotovo) se stanou podúkoly.
    const checklist: { title: string; done: boolean }[] = []
    if (kind === 'CHECKLIST' || /[▫▪]/.test(content)) {
      const rest: string[] = []
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^\s*([▫▪])\s*(.*)$/)
        if (m) checklist.push({ title: m[2], done: m[1] === '▪' })
        else rest.push(line)
      }
      content = rest.join('\n').trim()
    }
    fields.notes = content

    let task = ext ? byExt.get(ext) : undefined
    if (task) {
      Object.assign(task, fields, { updatedAt: now() })
      res.updated++
    } else {
      task = newTask({ ...fields, source: 'ticktick', externalId: ext, origin: 'TickTick' })
      db.tasks.push(task)
      if (ext) byExt.set(ext, task)
      res.added++
    }
    if (ttId) ttIdToLocal.set(ttId, task.id)
    const parentTT = col(r, 'parentId')
    if (parentTT) pendingParents.push([task, parentTT])

    checklist.forEach((c, i) => {
      const cext = `${ext ?? task!.id}:check:${i}`
      const existing = byExt.get(cext)
      if (existing) { existing.title = c.title; existing.done = c.done; existing.updatedAt = now(); return }
      const sub = newTask({ title: c.title, done: c.done, listId: list.id, parentId: task!.id, order: i, source: 'ticktick', externalId: cext })
      db.tasks.push(sub); byExt.set(cext, sub); res.added++
    })
  }
  for (const [t, p] of pendingParents) {
    const pid = ttIdToLocal.get(p)
    if (pid) t.parentId = pid
  }
  return res
}

/* ---------- Úkoly ze zakázek a od Clauda/Gemini (JSON formát v1) ---------- */

export interface FeedFile {
  aplikace: string
  verze_formatu?: number
  vygenerovano?: string
  ukoly: FeedTask[]
}
export interface FeedTask {
  id: string
  zakazka_id?: string
  zakazka_nazev?: string
  typ?: string
  nazev: string
  popis?: string
  termin?: string | null
  priorita?: number
  stav?: 'otevreno' | 'hotovo' | 'smazano' | string
  zodpovida?: string
  odkaz?: string
  zmeneno?: string
  /** osobni | pracovni | oboje (výchozí pracovni, u pošty oboje) */
  rezim?: string
  /** název seznamu, když úkol nepatří k zakázce */
  seznam?: string
}

const REZIM: Record<string, Mode> = { osobni: 'personal', pracovni: 'work', oboje: 'both' }
export const isMailApp = (app: string) => /mail|post[aey]|pošt|hledani-v-/i.test(app)

export function importFeed(db: DB, json: string, fileName = ''): ImportResult & { app: string } {
  let data: FeedFile
  try { data = JSON.parse(json) } catch { throw new Error(`${fileName || 'Soubor'}: neplatný JSON.`) }
  if (!data || !Array.isArray(data.ukoly)) throw new Error(`${fileName || 'Soubor'}: chybí pole "ukoly".`)
  const app = data.aplikace || fileName.replace(/^ukoly-|\.json$/g, '') || 'zdroj'
  const res = { added: 0, updated: 0, lists: 0, app }
  const byExt = new Map(db.tasks.filter(t => t.externalId).map(t => [t.externalId!, t]))
  const seen = new Set<string>()

  for (const f of data.ukoly) {
    if (!f || !f.id || !f.nazev) continue
    const ext = `feed:${app}:${f.id}`
    seen.add(ext)
    const listName = f.zakazka_nazev?.trim() || f.seznam?.trim() || feedFallbackListName(app)
    const listExt = `feed:${app}:${f.zakazka_id || (f.seznam?.trim() ? 'seznam:' + f.seznam.trim() : '_ostatni')}`
    const taskMode = REZIM[String(f.rezim ?? '').toLowerCase()]
    // seznam, který už v Úkolníčku je (např. "Osobní" → "🏡OSOBNÍ"), má přednost před novým
    const own = (!f.zakazka_id && f.seznam?.trim() ? findOwnList(db, f.seznam) : undefined)
      // zakázka z jiného zdroje (např. Claude z reMarkablu): stejná zakázka = stejný seznam, ne duplicitní
      ?? (f.zakazka_id || f.zakazka_nazev?.trim() ? findJobList(db, listExt, f.zakazka_id, f.zakazka_nazev) : undefined)
    const list = own ?? ensureList(db, listName, 'feed', res, listExt, isMailApp(app) || isAssistantApp(app) ? 'both' : f.zakazka_id ? 'work' : (taskMode ?? 'work'))
    const termin = f.termin ? String(f.termin) : ''
    const hasTime = /T\d{2}:\d{2}/.test(termin)
    const due = termin ? (hasTime ? normalizeDate(termin) : localDateIso(termin)) : undefined
    const remoteDone = f.stav === 'hotovo'
    const fields: Partial<Task> = {
      title: f.nazev,
      notes: f.popis ?? '',
      due,
      hasTime,
      priority: Math.max(0, Math.min(3, Number(f.priorita ?? 0) || 0)),
      listId: list.id,
      link: f.odkaz || undefined,
      assignee: f.zodpovida || undefined,
      origin: app,
      ...(list.mode === 'both' && taskMode ? { mode: taskMode } : {}),
      deleted: f.stav === 'smazano' ? true : undefined,
    }
    const t = byExt.get(ext)
    if (t) {
      // Odškrtnutí v Úkolníčku má přednost, dokud ho zdroj nepotvrdí.
      const before = JSON.stringify(t)
      const keepLocalDone = t.done && !remoteDone
      // úprava v Úkolníčku novější než soubor (např. přesun do jiného seznamu) se nepřepíše
      const stamp = f.zmeneno || data.vygenerovano
      const localNewer = !!stamp && t.updatedAt > stamp
      if (!localNewer) Object.assign(t, fields)
      else if (f.stav === 'smazano') t.deleted = true
      if (remoteDone && !t.done) { t.done = true; t.doneAt = now() }
      if (!keepLocalDone && !remoteDone && t.done && t.doneAt && f.zmeneno && f.zmeneno > t.doneAt) { t.done = false; t.doneAt = undefined }
      // čas změny posunout jen při skutečné změně, jinak by každý soubor z MATRIXu „změnil“ všechny úkoly
      if (JSON.stringify(t) !== before) { t.updatedAt = now(); res.updated++ }
    } else {
      if (f.stav === 'smazano') continue
      // id odvozené ze zdroje: když stejný soubor naimportují dvě zařízení dřív, než se potkají v cloudu, vznikne jeden úkol, ne dva
      const nt = newTask({ ...fields, id: stableId(ext), done: remoteDone, doneAt: remoteDone ? now() : undefined, source: 'feed', externalId: ext })
      db.tasks.push(nt); byExt.set(ext, nt); res.added++
    }
  }
  return res
}

/** Soubor hotovo-<aplikace>.json se seznamem úkolů odškrtnutých v Úkolníčku. */
export function buildDoneFile(db: DB, app: string): string {
  const prefix = `feed:${app}:`
  const hotovo = db.tasks
    .filter(t => t.externalId?.startsWith(prefix) && t.done)
    .map(t => ({ id: t.externalId!.slice(prefix.length), hotovo_v: t.doneAt ?? now() }))
  return JSON.stringify({ aplikace: app, verze_formatu: 1, vygenerovano: now(), hotovo }, null, 2)
}

export function feedApps(db: DB): string[] {
  const s = new Set<string>()
  for (const t of db.tasks) if (t.externalId?.startsWith('feed:')) s.add(t.externalId.split(':')[1])
  return [...s].sort()
}

/** Claude, Gemini a jiní asistenti: jeden společný seznam pro oba režimy, režim nese úkol. */
export const isAssistantApp = (app: string) => /claude|gemini|chat/i.test(app)

const listKey = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/** Vlastní (ne zdrojový) seznam podle názvu, bez ohledu na emoji, velikost písmen a diakritiku. */
export function findOwnList(db: DB, name: string): List | undefined {
  const k = listKey(name)
  if (!k) return undefined
  if (k === 'inbox') return db.lists.find(l => l.id === INBOX_ID)
  const cands = db.lists.filter(l => !l.deleted && !l.externalId?.startsWith('feed:') && listKey(l.name) === k)
  // seznamy napojené na Google Tasks / To Do až nakonec (zdrojové úkoly se do služby neposílají)
  return cands.find(l => l.source !== 'gtasks' && l.source !== 'mstodo') ?? cands[0]
}

/** Seznam zakázky, který už založil jiný zdroj: podle id zakázky (…:z2), jinak podle názvu bez ohledu na diakritiku. */
export function findJobList(db: DB, listExt: string, id?: string, name?: string): List | undefined {
  if (db.lists.some(l => l.externalId === listExt)) return undefined
  const jobs = db.lists.filter(l => !l.deleted && l.externalId?.startsWith('feed:') && !l.externalId.includes(':seznam:') && !l.externalId.endsWith(':_ostatni'))
  if (id) { const byId = jobs.find(l => l.externalId!.endsWith(':' + id)); if (byId) return byId }
  const k = name ? listKey(name) : ''
  return k ? jobs.find(l => listKey(l.name) === k) : undefined
}

function feedFallbackListName(app: string) {
  if (/claude/i.test(app)) return 'Od Clauda'
  if (/gemini/i.test(app)) return 'Od Gemini'
  if (isMailApp(app)) return 'Z pošty'
  return `${app} (ostatní)`
}

function localDateIso(ymd: string): string | undefined {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return normalizeDate(ymd)
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toISOString()
}

/* ---------- pomocníci ---------- */

/** Stálé id podle klíče zdroje (stejné na všech zařízeních), 53bitový otisk cyrb53. */
export function stableId(key: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 'x' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const PALETTE = ['#2F5FD0', '#0E7C66', '#B45309', '#7A4FD6', '#C2410C', '#0F6CBD', '#9D174D', '#4B4FC4']

function ensureList(db: DB, name: string, source: List['source'], res: { lists: number }, externalId?: string, mode?: Mode): List {
  if (/^inbox$/i.test(name) && !externalId) return db.lists.find(l => l.id === INBOX_ID)!
  const found = externalId
    ? db.lists.find(l => l.externalId === externalId)
    : db.lists.find(l => !l.deleted && l.name.toLowerCase() === name.toLowerCase() && !l.externalId?.startsWith('feed:'))
  if (found) {
    if (externalId && found.name !== name) found.name = name
    // zdroj (zakázka) posílá nové úkoly do seznamu, který byl smazán: seznam se vrátí, aby úkoly nezmizely
    if (found.deleted) { found.deleted = false; found.updatedAt = now(); res.lists++ }
    return found
  }
  const list: List = {
    id: externalId?.startsWith('feed:') ? stableId(externalId) : uid(), name, color: PALETTE[db.lists.length % PALETTE.length],
    mode: mode ?? guessMode(name), source, externalId, order: db.lists.length, updatedAt: now(),
  }
  db.lists.push(list); res.lists++
  return list
}

export function newTask(p: Partial<Task>): Task {
  const t = now()
  return {
    id: uid(), title: '', notes: '', hasTime: false, priority: 0, done: false, tags: [],
    listId: INBOX_ID, order: Date.now(), createdAt: t, updatedAt: t, source: 'local',
    ...p,
  } as Task
}

/* ---------- TickTick přes konektor (soubor import-ticktick.json na Google Drive) ---------- */

export interface TickTickJson {
  format: 'ticktick-v1'
  lists: { id: string; name: string; mode: Mode }[]
  tasks: { id: string; list: string; title: string; notes?: string; due?: string | null; allDay?: boolean; priority?: number; tags?: string[]; repeat?: string | null; items?: { title: string; done: boolean }[] }[]
}

/** Jednorázový převod z TickTicku. Opakovaný import nic nezdvojí a nepřepíše úkoly, které jsi mezitím v Úkolníčku změnil. */
export function importTickTickJson(db: DB, json: string): ImportResult {
  const data = JSON.parse(json) as TickTickJson
  if (data.format !== 'ticktick-v1') throw new Error('import-ticktick.json: neznámý formát.')
  const res: ImportResult = { added: 0, updated: 0, lists: 0 }
  const listIds = new Map<string, string>()
  for (const l of data.lists) {
    if (l.id === 'inbox') { listIds.set(l.id, INBOX_ID); continue }
    const ext = 'ticktick-list:' + l.id
    let list = db.lists.find(x => x.externalId === ext) ?? db.lists.find(x => !x.deleted && x.name.toLowerCase() === l.name.toLowerCase() && !x.externalId)
    if (list?.deleted) { listIds.set(l.id, INBOX_ID); continue } // seznam v Úkolníčku smazaný
    if (!list) {
      list = { id: uid(), name: l.name, color: PALETTE[db.lists.length % PALETTE.length], mode: l.mode, source: 'ticktick', externalId: ext, order: db.lists.length, updatedAt: now() }
      db.lists.push(list); res.lists++
    }
    listIds.set(l.id, list.id)
  }
  const byExt = new Map(db.tasks.filter(t => t.externalId).map(t => [t.externalId!, t]))
  for (const x of data.tasks) {
    const ext = 'ticktick:' + x.id
    if (byExt.has(ext)) continue // už převedeno, necháme beze změny
    const due = x.due ? (x.allDay ? localDateIso(x.due) : normalizeDate(x.due)) : undefined
    const task = newTask({
      title: x.title, notes: x.notes ?? '', due, hasTime: !!due && !x.allDay,
      priority: TT_PRIORITY[String(x.priority ?? 0)] ?? 0, tags: x.tags ?? [], repeat: x.repeat ?? undefined,
      listId: listIds.get(x.list) ?? INBOX_ID, source: 'ticktick', externalId: ext, origin: 'TickTick',
    })
    db.tasks.push(task); byExt.set(ext, task); res.added++
    ;(x.items ?? []).forEach((it, i) => {
      db.tasks.push(newTask({ title: it.title, done: it.done, doneAt: it.done ? now() : undefined, listId: task.listId, parentId: task.id, order: i, source: 'ticktick', externalId: `${ext}:check:${i}` }))
    })
  }
  return res
}
