import { Fragment, ReactNode, useEffect, useState } from 'react'
import { DB, MODE_DOT, MODE_LABEL, Mode, Note, NoteAttachment, Task } from './model'
import { actions, getPref, setPref } from './store'
import { Block, Inline, attachmentKind, noteSections, noteTasks, parseMarkdown, preview, toggleCheckbox } from './notes'
import { AttachmentData, loadAttachment } from './drive'

/* ---------------- seznam poznámek ---------------- */

export function NotesScreen({ db, mode, onOpen }: { db: DB; mode: Mode; onOpen: (id: string, edit?: boolean) => void }) {
  const { active, archived } = noteSections(db, mode)
  // archiv je jako dokončené úkoly: ve výchozím stavu sbalený, stav si zařízení pamatuje
  const [open, setOpen] = useState(() => getPref<boolean>('notes-archive-open', false))
  const toggle = () => { setOpen(!open); setPref('notes-archive-open', !open) }
  const create = () => { const n = actions.addNote({ mode: mode === 'both' ? 'both' : mode }); onOpen(n.id, true) }
  return (
    <div className="stack">
      <div className="chips"><button className="primary small" onClick={create}>+ Nová poznámka</button></div>
      {active.length ? <NoteRows notes={active} showMode={mode === 'both'} onOpen={onOpen} />
        : <div className="card empty">Zatím tu nejsou žádné poznámky. Přepisy z reMarkable sem každý večer připraví Claude, vlastní přidáš tlačítkem Nová poznámka.</div>}
      {archived.length > 0 && (
        <section className="section">
          <button className="sectitle grouptoggle muted" onClick={toggle} aria-expanded={open}>
            <span className={'caret' + (open ? ' open' : '')} aria-hidden="true">›</span><span className="grow">Archiv</span><span className="muted">{archived.length}</span>
          </button>
          {open && <NoteRows notes={archived} showMode={mode === 'both'} onOpen={onOpen} />}
        </section>
      )}
    </div>
  )
}

export function NoteRows({ notes, showMode, onOpen }: { notes: Note[]; showMode: boolean; onOpen: (id: string) => void }) {
  return (
    <div className="card">
      {notes.map(n => {
        const p = preview(n.body)
        return (
          <button key={n.id} className="noterow" onClick={() => onOpen(n.id)}>
            <span className={'rowtitle' + (n.title.trim() ? '' : ' untitled')}>{n.title.trim() || '(bez názvu)'}</span>
            {p && <span className="notepreview">{p}</span>}
            <span className="meta">
              <span>{dayLabel(n)}</span>
              {showMode && <span><span className="dot sm" style={{ background: MODE_DOT[n.mode] }} /> {MODE_LABEL[n.mode]}</span>}
              {n.origin && <span className="badge">{n.origin}</span>}
              {!!n.attachments?.length && <span title="Původní stránka">▣ {n.attachments.length === 1 ? 'stránka' : n.attachments.length + (n.attachments.length < 5 ? ' stránky' : ' stránek')}</span>}
              {n.tags.slice(0, 3).map(t => <span key={t}>#{t}</span>)}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function dayLabel(n: Note) {
  const d = n.date ?? n.createdAt.slice(0, 10)
  const [y, m, dd] = d.split('-').map(Number)
  const date = new Date(y, m - 1, dd)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = Math.round((today.getTime() - date.getTime()) / 86400000)
  if (diff === 0) return 'Dnes'
  if (diff === 1) return 'Včera'
  const opts: Intl.DateTimeFormatOptions = diff > 0 && diff < 7 ? { weekday: 'long', day: 'numeric', month: 'numeric' } : { day: 'numeric', month: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' }
  const s = date.toLocaleDateString('cs-CZ', opts)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/* ---------------- jedna poznámka ---------------- */

export function NoteView({ note, db, startEdit, onBack, renderTask }: { note: Note; db: DB; startEdit: boolean; onBack: () => void; renderTask: (t: Task) => ReactNode }) {
  const [edit, setEdit] = useState(startEdit)
  const [sure, setSure] = useState(false)
  useEffect(() => { setEdit(startEdit); setSure(false) }, [note.id, startEdit])
  const tasks = noteTasks(db, note)
  const up = (p: Partial<Note>) => actions.updateNote(note.id, p)
  return (
    <div className="stack noteview">
      <div className="chips notebar">
        <button className="back" onClick={onBack}>‹ Poznámky</button>
        <span style={{ flex: 1 }} />
        <button className={edit ? 'primary small' : 'ghost small'} onClick={() => setEdit(!edit)}>{edit ? 'Hotovo' : 'Upravit'}</button>
      </div>

      {note.incoming && (
        <div className="card pad incoming">
          <span>Ve zdroji je novější přepis ({new Date(note.incoming.at).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}). Tvoje úpravy v Úkolníčku jsem nepřepsal.</span>
          <span className="chips">
            <button className="primary small" onClick={() => up({ title: note.incoming!.title, body: note.incoming!.body, incoming: undefined })}>Převzít novou verzi</button>
            <button className="small" onClick={() => up({ incoming: undefined })}>Nechat moji</button>
          </span>
        </div>
      )}

      {edit ? (
        <>
          <input className="notetitle" value={note.title} placeholder="Název" autoFocus={!note.title} onChange={e => up({ title: e.target.value })} aria-label="Název poznámky" />
          <div className="card fields">
            <label className="field"><span>Datum</span><input type="date" value={note.date ?? ''} onChange={e => up({ date: e.target.value || undefined })} /></label>
            <label className="field"><span>Režim</span>
              <select value={note.mode} onChange={e => up({ mode: e.target.value as Mode })}>
                <option value="personal">Osobní</option><option value="work">Pracovní</option><option value="both">Oba režimy</option>
              </select>
            </label>
            <label className="field"><span>Štítky</span><input value={note.tags.join(' ')} placeholder="porada stavba" onChange={e => up({ tags: e.target.value.split(/[\s,]+/).map(t => t.replace(/^#/, '')).filter(Boolean) })} /></label>
          </div>
          <textarea className="card notes notebody" rows={16} value={note.body} placeholder={'Text poznámky (Markdown: # nadpis, - odrážka, - [ ] úkol, **tučně**)'} onChange={e => up({ body: e.target.value })} aria-label="Text poznámky" />
        </>
      ) : (
        <>
          <div className="meta notemeta">
            <span>{dayLabel(note)}</span>
            <span><span className="dot sm" style={{ background: MODE_DOT[note.mode] }} /> {MODE_LABEL[note.mode]}</span>
            {note.origin && <span className="badge">{note.origin}</span>}
            {note.tags.map(t => <span key={t}>#{t}</span>)}
          </div>
          {!!note.attachments?.length && <Originals list={note.attachments} />}
          {note.body.trim() ? (
            <article className="card markdown"><Markdown src={note.body} onToggle={line => up({ body: toggleCheckbox(note.body, line) })} /></article>
          ) : !note.attachments?.length && <article className="card markdown"><p className="muted">Poznámka je prázdná.</p></article>}
        </>
      )}

      {tasks.length > 0 && (
        <>
          <div className="sectitle"><span>Úkoly z poznámky</span><span className="muted">{tasks.length}</span></div>
          <div className="card">
            {tasks.map(renderTask)}
          </div>
        </>
      )}

      {note.link && <a className="linkbtn" href={note.link} target="_blank" rel="noreferrer">{note.link.startsWith('obsidian:') ? 'Otevřít v Obsidianu ↗' : 'Otevřít zdroj ↗'}</a>}
      {note.source === 'feed' && !note.incoming && note.updatedAt !== note.syncedAt && <p className="muted small-text">Poznámku jsi upravil v Úkolníčku, novější přepis od Clauda ji proto nepřepíše.</p>}
      <div className="chips">
        <button className="small" onClick={() => { up({ archived: !note.archived }); if (!note.archived) onBack() }}>{note.archived ? 'Vrátit z archivu' : 'Archivovat'}</button>
        {sure
          ? <button className="danger small" onClick={() => { up({ deleted: true }); onBack() }}>Opravdu smazat?</button>
          : <button className="danger small" onClick={() => setSure(true)}>Smazat poznámku</button>}
      </div>
    </div>
  )
}

/* ---------------- původní stránka (PDF / obrázek z Google Drive) ---------------- */

function Originals({ list }: { list: NoteAttachment[] }) {
  const [open, setOpen] = useState(() => getPref<boolean>('notes-originals-open', true))
  const toggle = () => { setOpen(!open); setPref('notes-originals-open', !open) }
  return (
    <section className="section">
      <button className="sectitle grouptoggle" onClick={toggle} aria-expanded={open}>
        <span className={'caret' + (open ? ' open' : '')} aria-hidden="true">›</span><span className="grow">Původní stránka</span><span className="muted">{list.length}</span>
      </button>
      {open && list.map((a, i) => <Original key={(a.driveId ?? a.name ?? '') + i} a={a} />)}
    </section>
  )
}

function Original({ a }: { a: NoteAttachment }) {
  const [d, setD] = useState<AttachmentData | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { let on = true; setD(null); setErr(''); loadAttachment(a).then(x => on && setD(x), e => on && setErr((e as Error).message)); return () => { on = false } }, [a.driveId, a.name])
  const kind = attachmentKind(a, d?.mime)
  return (
    <figure className="card original">
      {a.title && <figcaption>{a.title}</figcaption>}
      {err ? <p className="muted pad-s">{err}</p>
        : !d ? <p className="muted pad-s">Načítám původní stránku…</p>
        : kind === 'image' ? <a href={d.url} target="_blank" rel="noreferrer"><img src={d.url} alt={a.title || 'Původní stránka'} /></a>
        : kind === 'pdf' ? <iframe src={d.url} title={a.title || 'Původní stránka'} />
        : <p className="muted pad-s">Tento druh souboru tu zobrazit neumím.</p>}
      {d && (
        <div className="chips pad-s">
          <a className="linkbtn" href={d.url} target="_blank" rel="noreferrer">Otevřít celou stránku ↗</a>
          <a className="linkbtn" href={d.webLink} target="_blank" rel="noreferrer">Na Google Drive ↗</a>
        </div>
      )}
    </figure>
  )
}

/* ---------------- Markdown ---------------- */

export function Markdown({ src, onToggle }: { src: string; onToggle?: (line: number) => void }) {
  return <>{parseMarkdown(src).map((b, i) => <BlockView key={i} b={b} onToggle={onToggle} />)}</>
}

function BlockView({ b, onToggle }: { b: Block; onToggle?: (line: number) => void }) {
  switch (b.t) {
    case 'h': { const H = (`h${Math.min(6, b.level + 1)}`) as 'h2'; return <H>{inl(b.c)}</H> }
    case 'p': return <p>{inl(b.c)}</p>
    case 'quote': return <blockquote>{inl(b.c)}</blockquote>
    case 'hr': return <hr />
    case 'code': return <pre><code>{b.v}</code></pre>
    case 'list': {
      const L = b.ordered ? 'ol' : 'ul'
      return (
        <L className={b.items.some(it => it.check !== undefined) ? 'checks' : undefined}>
          {b.items.map(it => (
            <li key={it.line} style={it.indent ? { marginLeft: it.indent * 18 } : undefined} className={it.check ? 'checked' : undefined}>
              {it.check !== undefined && <input type="checkbox" checked={it.check} onChange={() => onToggle?.(it.line)} disabled={!onToggle} />}
              <span>{inl(it.c)}</span>
            </li>
          ))}
        </L>
      )
    }
  }
}

function inl(c: Inline[]): ReactNode {
  return c.map((x, i) => {
    switch (x.t) {
      case 'text': return <Fragment key={i}>{lines(x.v)}</Fragment>
      case 'b': return <strong key={i}>{x.v}</strong>
      case 'i': return <em key={i}>{x.v}</em>
      case 's': return <s key={i}>{x.v}</s>
      case 'mark': return <mark key={i}>{x.v}</mark>
      case 'code': return <code key={i}>{x.v}</code>
      case 'a': return <a key={i} href={x.href} target="_blank" rel="noreferrer">{x.v}</a>
    }
  })
}
const lines = (s: string) => s.split('\n').map((l, i) => i ? <Fragment key={i}><br />{l}</Fragment> : l)
