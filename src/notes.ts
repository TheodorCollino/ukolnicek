import { DB, Mode, Note, NoteAttachment, Task, inMode, now } from './model'
import { fold } from './views'

/*
 * Poznámky: přepisy ručně psaných poznámek (reMarkable → Obsidian → Claude) a vlastní poznámky.
 * Claude je zapisuje do složky Ukolnicek na Google Drive jako soubory poznamky-<zdroj>[-cokoli].json.
 * Konektor Google Drive umí soubory jen zakládat, proto oprava = nový soubor se stejným id poznámky
 * a novějším "zmeneno". Úkolníček poznámky jen čte, nic do souborů nezapisuje.
 */

export interface NotesFile {
  aplikace: string
  verze_formatu?: number
  vygenerovano?: string
  poznamky: NoteFeedItem[]
}
export interface NoteFeedItem {
  id: string
  nazev: string
  /** den, kdy poznámka vznikla (YYYY-MM-DD) */
  datum?: string
  /** text v Markdownu (jako v Obsidianu) */
  text?: string
  /** odkud přepis je, např. "reMarkable" */
  zdroj?: string
  /** osobni | pracovni | oboje (výchozí oboje) */
  rezim?: string
  stitky?: string[]
  /** odkaz zpět, např. obsidian://open?vault=…&file=… */
  odkaz?: string
  /** aktivni | archiv | smazano */
  stav?: string
  /** id úkolů, které Claude z poznámky vytáhl (stejná id jako v ukoly-*.json) */
  ukoly?: string[]
  /** původní stránka: PDF nebo obrázek nahraný do složky Ukolnicek */
  prilohy?: { soubor?: string; drive_id?: string; nazev?: string }[]
  zmeneno?: string
}

export function parseAttachments(p: NoteFeedItem['prilohy']): NoteAttachment[] | undefined {
  if (!Array.isArray(p)) return undefined
  const out = p.filter(a => a && (a.soubor || a.drive_id)).map(a => ({
    ...(a.soubor ? { name: String(a.soubor) } : {}), ...(a.drive_id ? { driveId: String(a.drive_id) } : {}), ...(a.nazev ? { title: String(a.nazev) } : {}),
  }))
  return out.length ? out : undefined
}

/** Druh přílohy podle přípony: obrázek se ukáže rovnou, PDF v prohlížeči PDF. */
export function attachmentKind(a: NoteAttachment, mime = ''): 'image' | 'pdf' | 'other' {
  const n = (a.name ?? '').toLowerCase()
  if (/^image\//.test(mime) || /\.(png|jpe?g|webp|gif|svg)$/.test(n)) return 'image'
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  return 'other'
}

const REZIM: Record<string, Mode> = { osobni: 'personal', 'osobní': 'personal', pracovni: 'work', 'pracovní': 'work', oboje: 'both', oba: 'both' }

export const isNotesFile = (name: string) => /^poznamky-.*\.json$/i.test(name)

/** Načte soubor poznamky-*.json do dat. Id poznámky je odvozené ze zdroje, takže všechna zařízení vytvoří stejný záznam. */
export function importNotes(db: DB, json: string, fileName = ''): { added: number; updated: number; app: string } {
  let data: NotesFile
  try { data = JSON.parse(json) } catch { throw new Error(`${fileName || 'Soubor'}: neplatný JSON.`) }
  if (!data || !Array.isArray(data.poznamky)) throw new Error(`${fileName || 'Soubor'}: chybí pole "poznamky".`)
  const app = (data.aplikace || fileName.replace(/^poznamky-|\.json$/gi, '') || 'zdroj').trim()
  const res = { added: 0, updated: 0, app }
  if (!db.notes) db.notes = []
  const byId = new Map(db.notes.map(n => [n.id, n]))
  for (const f of data.poznamky) {
    if (!f || !f.id || !(f.nazev || f.text || f.prilohy?.length)) continue
    const id = `note:${app}:${f.id}`
    const stamp = f.zmeneno || data.vygenerovano || now()
    const fields: Partial<Note> = {
      title: (f.nazev || firstLine(f.text ?? '') || (f.datum ? `Poznámka ${f.datum.slice(0, 10).split('-').reverse().map(Number).join('. ')}` : 'Poznámka')).trim(),
      body: f.text ?? '',
      date: /^\d{4}-\d{2}-\d{2}/.test(f.datum ?? '') ? f.datum!.slice(0, 10) : undefined,
      mode: REZIM[String(f.rezim ?? '').toLowerCase()] ?? 'both',
      tags: Array.isArray(f.stitky) ? f.stitky.map(String) : [],
      origin: f.zdroj || undefined,
      app,
      link: f.odkaz || undefined,
      taskRefs: Array.isArray(f.ukoly) && f.ukoly.length ? f.ukoly.map(String) : undefined,
      attachments: parseAttachments(f.prilohy),
      archived: f.stav === 'archiv' ? true : undefined,
      deleted: f.stav === 'smazano' ? true : undefined,
    }
    const cur = byId.get(id)
    if (!cur) {
      if (f.stav === 'smazano') continue
      const n: Note = { id, title: '', body: '', mode: 'both', tags: [], source: 'feed', createdAt: stamp, ...fields, updatedAt: stamp, syncedAt: stamp }
      db.notes.push(n); byId.set(id, n); res.added++
      continue
    }
    // starší nebo stejná verze ze souboru: nic
    if (cur.syncedAt && stamp <= cur.syncedAt) continue
    // poznámka upravená v Úkolníčku má přednost (smazání ve zdroji ale platí)
    const editedHere = cur.updatedAt !== cur.syncedAt
    if (editedHere) {
      if (f.stav === 'smazano') { cur.deleted = true; cur.updatedAt = now() }
      // přílohy v Úkolníčku upravit nejde, nová stránka ze zdroje se proto doplní vždy
      if (fields.attachments && JSON.stringify(fields.attachments) !== JSON.stringify(cur.attachments)) { cur.attachments = fields.attachments; cur.updatedAt = now() }
      // novější text ze zdroje nabídnout k převzetí
      if (fields.body !== cur.body || fields.title !== cur.title) { cur.incoming = { title: fields.title!, body: fields.body!, at: stamp }; cur.updatedAt = now() }
      cur.syncedAt = stamp
      continue
    }
    const keepArchive = cur.archived && f.stav !== 'aktivni'
    Object.assign(cur, fields)
    delete cur.incoming
    if (keepArchive) cur.archived = true
    cur.updatedAt = stamp; cur.syncedAt = stamp
    res.updated++
  }
  return res
}

function firstLine(s: string) { return s.replace(/^---[\s\S]*?\n---\n/, '').split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '' }

/** Poznámky pro daný režim: aktivní a archiv, nejnovější nahoře. */
export function noteSections(db: DB, mode: Mode): { active: Note[]; archived: Note[] } {
  const all = (db.notes ?? []).filter(n => !n.deleted && inMode(n.mode, mode)).sort(byNewest)
  return { active: all.filter(n => !n.archived), archived: all.filter(n => n.archived) }
}
const noteDay = (n: Note) => n.date ?? n.createdAt.slice(0, 10)
export const byNewest = (a: Note, b: Note) => noteDay(b).localeCompare(noteDay(a)) || b.createdAt.localeCompare(a.createdAt)

export function searchNotes(db: DB, mode: Mode, q: string): Note[] {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return (db.notes ?? []).filter(n => !n.deleted && inMode(n.mode, mode)).filter(n => {
    const hay = fold([n.title, n.body, n.origin ?? '', n.tags.join(' ')].join(' '))
    return words.every(w => hay.includes(w))
  }).sort(byNewest)
}

/** Úkoly, které Claude z poznámky vytáhl (podle id v souborech ukoly-*.json). */
export function noteTasks(db: DB, n: Note): Task[] {
  if (!n.taskRefs?.length) return []
  const refs = new Set(n.taskRefs)
  return db.tasks.filter(t => !t.deleted && t.externalId?.startsWith('feed:') && refs.has(t.externalId.split(':').slice(2).join(':')))
}

/** Náhled pod názvem: první řádky textu bez značek Markdownu. */
export function preview(body: string, max = 140): string {
  const s = body.replace(/^---[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(#+|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s*/gm, '')
    .replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, a, b) => b || a).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_=`~]+/g, '').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max).replace(/\s\S*$/, '') + '…' : s
}

/** Přepne zaškrtávací políčko "- [ ]" na daném řádku textu. */
export function toggleCheckbox(body: string, line: number): string {
  const lines = body.split('\n')
  const l = lines[line]
  if (l === undefined) return body
  lines[line] = l.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, c, b) => a + (c === ' ' ? 'x' : ' ') + b)
  return lines.join('\n')
}

/* ---------- Markdown → bloky (bez HTML, vykreslí React) ---------- */

export type Inline = { t: 'text' | 'b' | 'i' | 'code' | 'mark' | 's'; v: string } | { t: 'a'; v: string; href: string }
export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'hr' }
  | { t: 'code'; v: string }
  | { t: 'list'; ordered: boolean; items: { c: Inline[]; check?: boolean; line: number; indent: number }[] }

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  // vlastnosti Obsidianu (YAML na začátku) se nezobrazují
  if (lines[0]?.trim() === '---') { const end = lines.indexOf('---', 1); if (end > 0) i = end + 1 }
  let para: string[] = []
  const flush = () => { if (para.length) { out.push({ t: 'p', c: parseInline(para.join('\n')) }); para = [] } }
  for (; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*```/.test(l)) {
      flush()
      const code: string[] = []
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i])
      out.push({ t: 'code', v: code.join('\n') }); continue
    }
    if (!l.trim()) { flush(); continue }
    const h = /^(#{1,6})\s+(.*)$/.exec(l)
    if (h) { flush(); out.push({ t: 'h', level: h[1].length, c: parseInline(h[2].replace(/\s+#+\s*$/, '')) }); continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push({ t: 'hr' }); continue }
    if (/^\s*>/.test(l)) {
      flush()
      const q: string[] = []
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, '').replace(/^\[![^\]]*\][+-]?\s*/, ''))
      i--
      out.push({ t: 'quote', c: parseInline(q.join('\n')) }); continue
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l)
    if (li) {
      flush()
      const ordered = /\d/.test(li[2])
      const items: { c: Inline[]; check?: boolean; line: number; indent: number }[] = []
      for (; i < lines.length; i++) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
        if (!m) {
          // pokračování položky na dalším řádku
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1].c.push({ t: 'text', v: ' ' }, ...parseInline(lines[i].trim())); continue }
          break
        }
        const cb = /^\[([ xX])\]\s*(.*)$/.exec(m[3])
        const indent = Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2))
        // jiný druh seznamu na stejné úrovni začíná nový seznam
        if (items.length && !indent && /\d/.test(m[2]) !== ordered) break
        items.push(cb ? { c: parseInline(cb[2]), check: cb[1] !== ' ', line: i, indent } : { c: parseInline(m[3]), line: i, indent })
      }
      i--
      out.push({ t: 'list', ordered, items }); continue
    }
    para.push(l)
  }
  flush()
  return out
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(~~[^~]+~~)|(==[^=]+==)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(!?\[\[[^\]]+\]\])|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)<>]+|obsidian:\/\/[^\s)<>]+)/

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let rest = s
  while (rest) {
    const m = INLINE.exec(rest)
    if (!m) { push(out, { t: 'text', v: rest }); break }
    if (m.index) push(out, { t: 'text', v: rest.slice(0, m.index) })
    const x = m[0]
    if (m[1]) out.push({ t: 'code', v: x.slice(1, -1) })
    else if (m[2]) out.push({ t: 'b', v: x.slice(2, -2) })
    else if (m[3]) out.push({ t: 's', v: x.slice(2, -2) })
    else if (m[4]) out.push({ t: 'mark', v: x.slice(2, -2) })
    else if (m[5]) out.push({ t: 'i', v: x.slice(1, -1) })
    else if (m[6]) { const [a, b] = x.replace(/^!?\[\[|\]\]$/g, '').split('|'); push(out, { t: 'text', v: (b || a).replace(/#\^?/, ' › ') }) }
    else if (m[7]) { const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(x)!; push(out, safe(mm[2]) ? { t: 'a', v: mm[1], href: mm[2] } : { t: 'text', v: mm[1] }) }
    else if (m[8]) { const url = x.replace(/[.,;:!?]+$/, ''); out.push({ t: 'a', v: url, href: url }); rest = rest.slice(m.index + url.length); continue }
    rest = rest.slice(m.index + x.length)
  }
  return out
}
const safe = (href: string) => /^(https?:|mailto:|obsidian:)/i.test(href)
function push(out: Inline[], x: Inline) {
  const last = out[out.length - 1]
  if (last && last.t === 'text' && x.t === 'text') last.v += x.v; else out.push(x)
}
