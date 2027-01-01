import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ThemeCard } from './theme'
import { createPortal } from 'react-dom'
import { DB, List, Mode, Task, INBOX_ID, MODE_ACCENT, MODE_DOT, MODE_LABEL, PRIORITY_COLORS, PRIORITY_LABELS, inMode, taskMode } from './model'
import { actions, getPref, setPref, useDB, mutate } from './store'
import { parseQuickAdd } from './parser'
import { describeRule } from './repeat'
import { RepeatField } from './repeatui'
import { Section, dayTitle, dueLabel, listSections, searchSections, sortTasks, todaySections, visibleTasks, weekSections } from './views'
import { buildDoneFile, feedApps, importFeed, importTickTick, isMailApp } from './importers'
import { DriveSync, connectDrive, lastSyncError, onSyncError, startAutoSync, syncNow } from './drive'
import { GOOGLE_CLIENT_ID, MAILSEARCH_URL } from './config'
import { MAIL_LIST_ID } from './gmail'
import { dedupeEvents, norm } from './dedupe'
import { CALENDAR_SCOPE, CALENDAR_WRITE_SCOPE, CalData, CalEvent, CalInfo, EventDraft, cachedCalendar, calModes, canWriteCalendar, createEvent, defaultCalendar, deleteEvent, eventsOnDay, fetchCalendar, setCalMode, setDefaultCalendar, shiftDays, updateEvent } from './calendar'
import { getToken } from './drive'
import { googleLoginNeeded, onGoogleLogin } from './googleauth'
import { Connections } from './connections'
import { CloudCard, signInEverywhere, useCloud } from './cloudui'
import { NoteRows, NoteView, NotesScreen } from './notesui'
import { searchNotes } from './notes'
import { DayInfo } from './dayinfoui'
import { taskIdFromHash } from './asistent'

/** Smazané seznamy (náhrobky) zůstávají v datech kvůli synchronizaci, v aplikaci se nezobrazují. */
let visCache: [DB, DB] | undefined
function visibleDB(db: DB): DB {
  if (!db.lists.some(l => l.deleted)) return db
  if (visCache?.[0] !== db) visCache = [db, { ...db, lists: db.lists.filter(l => !l.deleted) }]
  return visCache[1]
}

type View = { kind: 'today' } | { kind: 'week' } | { kind: 'lists' } | { kind: 'list'; id: string } | { kind: 'settings' } | { kind: 'calendar' } | { kind: 'search' } | { kind: 'notes' } | { kind: 'note'; id: string; edit?: boolean }

export default function App() {
  const db = visibleDB(useDB())
  const [mode, setModeState] = useState<Mode>(() => getPref<Mode>('mode', 'both'))
  const [view, setView] = useState<View>({ kind: 'today' })
  const [openId, setOpenId] = useState<string | null>(() => taskIdFromHash(location.hash))
  // odkaz na konkrétní úkol (#ukol=<id>), např. z Asistenta; v adrese zůstane, dokud se úkol nezavře
  useEffect(() => {
    const h = () => { const id = taskIdFromHash(location.hash); if (id) setOpenId(id) }
    window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h)
  }, [])
  const closeTask = () => { setOpenId(null); if (taskIdFromHash(location.hash)) history.replaceState(null, '', location.pathname + location.search) }
  // výška horní lišty pro připnuté záhlaví v kalendáři
  const topRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = topRef.current; if (!el) return
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--toph', el.offsetHeight + 'px'))
    ro.observe(el); return () => ro.disconnect()
  }, [])
  const [query, setQuery] = useState('')
  const [back, setBack] = useState<View>({ kind: 'today' })
  const search = (q: string) => {
    setQuery(q)
    if (q.trim() && view.kind !== 'search') { setBack(view); setView({ kind: 'search' }) }
    if (!q.trim() && view.kind === 'search') setView(back)
  }
  const go = (v: View) => { setQuery(''); setView(v) }
  const [composer, setComposer] = useState<null | 'text' | 'voice'>(null)
  const [calView, setCalViewState] = useState<CalView>(() => getPref<CalView>('cal-view', 'week'))
  const setCalView = (v: CalView) => { setCalViewState(v); setPref('cal-view', v) }
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(el.tagName))) {
        e.preventDefault(); const box = [...document.querySelectorAll<HTMLInputElement>('input.searchbox')].find(x => x.offsetParent); box?.focus(); box?.select(); return
      }
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) { e.preventDefault(); setComposer('text') } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])
  const setMode = (m: Mode) => { setModeState(m); setPref('mode', m) }
  useEffect(() => { startAutoSync(() => {}) }, [])

  const accent = MODE_ACCENT[mode]
  const tasks = useMemo(() => visibleTasks(db, mode), [db, mode])
  const listsInMode = db.lists.filter(l => inMode(l.mode, mode)).sort((a, b) => a.order - b.order)
  const currentList = view.kind === 'list' ? db.lists.find(l => l.id === view.id) : undefined
  if (view.kind === 'list' && !currentList) setTimeout(() => setView({ kind: 'lists' }))
  const currentNote = view.kind === 'note' ? db.notes?.find(n => n.id === view.id && !n.deleted) : undefined
  if (view.kind === 'note' && !currentNote) setTimeout(() => setView({ kind: 'notes' }))
  const openNote = (id: string, edit?: boolean) => { setBack(view.kind === 'search' ? back : view); go({ kind: 'note', id, edit }) }
  const noteHits = view.kind === 'search' ? searchNotes(db, mode, query) : []

  let title = 'Dnes', sub = cap(new Date().toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' }))
  let sections: Section[] = []
  if (view.kind === 'today') sections = todaySections(tasks)
  if (view.kind === 'week') { title = 'Příštích 7 dní'; sub = 'Všechno naplánované, nejdřív nejbližší'; sections = weekSections(tasks) }
  if (view.kind === 'lists') { title = 'Seznamy'; sub = MODE_LABEL[mode] === 'Oba režimy' ? 'Všechny seznamy' : MODE_LABEL[mode] }
  if (view.kind === 'calendar') { title = 'Kalendář'; sub = 'Události z Google Kalendáře a úkoly s termínem' }
  if (view.kind === 'notes') { title = 'Poznámky'; sub = 'Přepisy z reMarkable a vlastní poznámky' }
  if (currentNote) { title = currentNote.title.trim() || 'Poznámka'; sub = '' }
  if (view.kind === 'settings') { title = 'Nastavení'; sub = 'Import, záloha a synchronizace' }
  if (view.kind === 'search') { title = 'Hledání'; sub = query.trim() ? `„${query.trim()}“ · ${MODE_LABEL[mode] === 'Oba režimy' ? 'všechny úkoly' : MODE_LABEL[mode].toLowerCase() + ' úkoly'}` : ''; sections = searchSections(db, tasks, query) }
  if (currentList) { title = currentList.name; sub = `${MODE_LABEL[currentList.mode]} · ${openCount(db, currentList.id)} nedokončených`; sections = listSections(db, currentList.id, mode) }

  const openTask = openId ? db.tasks.find(t => t.id === openId && !t.deleted) : undefined
  const defaultList = currentList?.id ?? INBOX_ID
  const defaultToday = view.kind === 'today'

  return (
    <div className="app" style={{ ['--accent' as string]: accent }}>
      <aside className="sidebar">
        <div className="brand"><span className="logo-collino" role="img" aria-label="collino" /><span>Úkolníček<small className="appver">v{__VERSION__}</small></span></div>
        <div className="createrow">
          <button className="primary create" onClick={() => setComposer('text')}><span aria-hidden="true">+</span> Vytvořit úkol</button>
          <button className="mic big" onClick={() => setComposer('voice')} aria-label="Vytvořit úkol hlasem"><Icon name="mic" /></button>
        </div>
        <ModeSwitch mode={mode} setMode={m => { setMode(m); if (currentList && !inMode(currentList.mode, m)) setView({ kind: 'today' }) }} />
        <SearchBox value={query} onChange={search} />
        <nav className="nav">
          <NavItem active={view.kind === 'today'} onClick={() => go({ kind: 'today' })} icon="sun" label="Dnes" count={todayCount(tasks)} />
          <NavItem active={view.kind === 'week'} onClick={() => go({ kind: 'week' })} icon="week" label="Příštích 7 dní" />
          <NavItem active={view.kind === 'calendar'} onClick={() => go({ kind: 'calendar' })} icon="cal" label="Kalendář" />
          <NavItem active={view.kind === 'notes' || view.kind === 'note'} onClick={() => go({ kind: 'notes' })} icon="note" label="Poznámky" />
        </nav>
        <hr className="navsep" />
        <ListGroups db={db} lists={listsInMode} activeId={currentList?.id} onOpen={id => go({ kind: 'list', id })} />
        <button className="ghost small" onClick={() => { const l = actions.addList({ mode: mode === 'both' ? 'personal' : mode }); go({ kind: 'list', id: l.id }) }}>+ Nový seznam</button>
        <div className="spacer" />
        <nav className="nav">
          <a className="navitem" href={MAILSEARCH_URL} target="hledani-v-poste"><span className="navemoji" aria-hidden="true">✉︎</span><span className="grow">Hledání v poště</span><span className="muted">↗</span></a>
        </nav>
        <NavItem active={view.kind === 'settings'} onClick={() => go({ kind: 'settings' })} icon="gear" label="Nastavení" />
      </aside>

      <main className={'main' + (view.kind === 'calendar' ? ' cal' : '')}>
        <header className="top" ref={topRef}>
          <div className="topbrand"><span className="logo-collino" role="img" aria-label="collino" /><span>Úkolníček<small className="appver">v{__VERSION__}</small></span><a className="mailswitch" href={MAILSEARCH_URL} target="hledani-v-poste">✉︎ Pošta</a></div>
          <DayInfo />
          <div className="mobile-only"><ModeSwitch mode={mode} setMode={setMode} /></div>
          <div className="mobile-only"><SearchBox value={query} onChange={search} /></div>
          {currentList && <button className="back mobile-only" onClick={() => go({ kind: 'lists' })}>‹ Seznamy</button>}
          <div className="titlerow">
            <h1>{title}</h1>
            {view.kind === 'calendar' && <div id="calnav-slot" className="calnav-slot" />}
            {currentList && <ListMenu list={currentList} db={db} />}
            {view.kind === 'calendar' && <CalSwitch value={calView} onChange={setCalView} />}
          </div>
          <div className="sub">{sub}</div>
        </header>

        <div className={'content' + (view.kind === 'calendar' || sections.some(s => s.side) ? ' wide' : '')}>
          {view.kind !== 'settings' && <ConnectBanner />}
          {view.kind === 'lists' && <ListsScreen db={db} lists={listsInMode} mode={mode} onOpen={id => go({ kind: 'list', id })} />}
          {view.kind === 'settings' && <Settings db={db} />}
          {view.kind === 'notes' && <NotesScreen db={db} mode={mode} onOpen={openNote} />}
          {currentNote && <NoteView note={currentNote} db={db} startEdit={view.kind === 'note' && !!view.edit} onBack={() => go(back.kind === 'note' ? { kind: 'notes' } : back)}
            renderTask={t => <TaskRow key={t.id} t={t} db={db} showList showMode={false} onOpen={setOpenId} active={openId === t.id} />} />}
          {view.kind === 'calendar' && <CalendarView db={db} tasks={tasks} mode={mode} view={calView} onOpen={setOpenId} openId={openId} />}
          {(() => {
            const sec = (s: Section) => <TaskSectionView key={s.id} s={s} db={db} showList={view.kind !== 'list'} showMode={mode === 'both'} onOpen={setOpenId} openId={openId} />
            const side = sections.filter(s => s.side)
            if (!side.length) return sections.map(sec)
            // Později a Bez termínu: na Macu/iPadu vpravo (2/3 : 1/3) jako v Kalendáři, na telefonu pod sebou
            return (
              <div className="splitwrap">
                <div className="splitmain">{sections.filter(s => !s.side).map(sec)}</div>
                <aside className="splitside" aria-label="Později a bez termínu">{side.map(sec)}</aside>
              </div>
            )
          })()}
          {noteHits.length > 0 && (
            <section className="section">
              <div className="sectitle"><span>Poznámky</span><span className="muted">{noteHits.length}</span></div>
              <NoteRows notes={noteHits} showMode={mode === 'both'} onOpen={openNote} />
            </section>
          )}
        </div>
      </main>

      {composer && <Composer db={db} mode={mode} listId={defaultList} defaultToday={defaultToday} voice={composer === 'voice'} onClose={() => setComposer(null)} />}
      {!openTask && !composer && view.kind !== 'notes' && view.kind !== 'note' && (
        <div className="fabs">
          <button className="mic big" onClick={() => setComposer('voice')} aria-label="Vytvořit úkol hlasem"><Icon name="mic" /></button>
          <button className="primary create" onClick={() => setComposer('text')}><span aria-hidden="true">+</span> Vytvořit úkol</button>
        </div>
      )}
      {openTask && <TaskDetail task={openTask} db={db} onClose={closeTask} />}

      <nav className="tabbar">
        <Tab active={view.kind === 'today'} onClick={() => go({ kind: 'today' })} icon="sun" label="Dnes" />
        <Tab active={view.kind === 'week'} onClick={() => go({ kind: 'week' })} icon="week" label="7 dní" />
        <Tab active={view.kind === 'calendar'} onClick={() => go({ kind: 'calendar' })} icon="cal" label="Kalendář" />
        <Tab active={view.kind === 'notes' || view.kind === 'note'} onClick={() => go({ kind: 'notes' })} icon="note" label="Poznámky" />
        <Tab active={view.kind === 'lists' || view.kind === 'list'} onClick={() => go({ kind: 'lists' })} icon="list" label="Seznamy" />
        <Tab active={view.kind === 'settings'} onClick={() => go({ kind: 'settings' })} icon="gear" label="Nastavení" />
      </nav>
    </div>
  )
}

/* ---------------- části rozhraní ---------------- */

function SearchBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  return (
    <label className="search">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="m20 20-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      <input className="searchbox" type="search" placeholder="Hledat úkoly a poznámky" aria-label="Hledat úkoly a poznámky" value={value}
        onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { onChange(''); (e.target as HTMLInputElement).blur() } }} />
      {value && <button type="button" className="searchclear" aria-label="Zrušit hledání" onClick={() => onChange('')}>×</button>}
    </label>
  )
}

function ModeSwitch({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const opts: [Mode, string][] = [['both', 'Vše'], ['personal', 'Osobní'], ['work', 'Pracovní']]
  return (
    <div className="seg" role="group" aria-label="Režim">
      {opts.map(([m, label]) => (
        <button key={m} aria-pressed={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}
>{label}</button>
      ))}
    </div>
  )
}

function NavItem({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: IconName; label: string; count?: number }) {
  return (
    <button className={'navitem' + (active ? ' active' : '')} onClick={onClick}>
      <Icon name={icon} /><span className="grow">{label}</span>{!!count && <span className="count">{count}</span>}
    </button>
  )
}

function Tab({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: IconName; label: string }) {
  return <button className={'tab' + (active ? ' active' : '')} onClick={onClick}><Icon name={icon} /><span>{label}</span></button>
}

function groupLists(all: List[]) {
  const svc = (l: List) => l.source === 'gtasks' || l.source === 'mstodo'
  const custom = new Map<string, List[]>()
  for (const l of all) if (l.group?.trim()) { const g = l.group.trim(); custom.set(g, [...(custom.get(g) ?? []), l]) }
  const lists = all.filter(l => !svc(l) && !l.group?.trim())
  const groups: { title: string; lists: List[] }[] = [
    { title: 'Společné', lists: lists.filter(l => l.mode === 'both') },
    ...[...custom.keys()].sort((a, b) => a.localeCompare(b, 'cs')).map(g => ({ title: g, lists: custom.get(g)! })),
    { title: 'Osobní', lists: lists.filter(l => l.mode === 'personal') },
    { title: 'Pracovní', lists: lists.filter(l => l.mode === 'work' && l.source !== 'feed') },
    { title: 'Zakázky a zdroje', lists: lists.filter(l => l.mode === 'work' && l.source === 'feed') },
    { title: 'Google Tasks (Gemini)', lists: all.filter(l => l.source === 'gtasks' && !l.group?.trim()) },
    { title: 'Outlook', lists: all.filter(l => l.source === 'mstodo' && !l.group?.trim()) },
  ]
  // pojistka: seznam, který nespadl do žádné skupiny (např. bez režimu nebo s neznámým zdrojem), se nesmí ztratit
  const placed = new Set(groups.flatMap(g => g.lists.map(l => l.id)))
  groups.push({ title: 'Ostatní', lists: all.filter(l => !placed.has(l.id)) })
  return groups.filter(g => g.lists.length)
}

/** Sbalené skupiny si pamatuje každé zařízení zvlášť. */
function useCollapsed() {
  const [c, setC] = useState<string[]>(() => getPref<string[]>('collapsed-groups', []))
  const toggle = (g: string) => { const n = c.includes(g) ? c.filter(x => x !== g) : [...c, g]; setC(n); setPref('collapsed-groups', n) }
  return [c, toggle] as const
}

function GroupTitle({ title, count, collapsed, onToggle, className }: { title: string; count: number; collapsed: boolean; onToggle: () => void; className: string }) {
  return (
    <button className={className + ' grouptoggle'} onClick={onToggle} aria-expanded={!collapsed}>
      <span className={'caret' + (collapsed ? '' : ' open')} aria-hidden="true">›</span>
      <span className="grow">{title}</span>
      {collapsed && <span className="count">{count || ''}</span>}
    </button>
  )
}

function ListGroups({ db, lists, activeId, onOpen }: { db: DB; lists: List[]; activeId?: string; onOpen: (id: string) => void }) {
  const [collapsed, toggle] = useCollapsed()
  return (
    <div className="listgroups">
      {groupLists(lists).map(g => {
        const closed = collapsed.includes(g.title)
        return (
          <div key={g.title}>
            <GroupTitle className="grouptitle" title={g.title} collapsed={closed} onToggle={() => toggle(g.title)} count={g.lists.reduce((n, l) => n + openCount(db, l.id), 0)} />
            {!closed && g.lists.map(l => (
              <button key={l.id} className={'navitem' + (activeId === l.id ? ' active' : '')} onClick={() => onOpen(l.id)}>
                <span className="dot" style={{ background: MODE_DOT[l.mode] }} /><span className="grow ellipsis">{l.name}</span>
                <span className="count">{openCount(db, l.id) || ''}</span>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function ListsScreen({ db, lists, mode, onOpen }: { db: DB; lists: List[]; mode: Mode; onOpen: (id: string) => void }) {
  const [collapsed, toggle] = useCollapsed()
  return (
    <div className="stack">
      {groupLists(lists).map(g => {
        const closed = collapsed.includes(g.title)
        return (
          <section key={g.title}>
            <GroupTitle className="sectitle muted" title={g.title} collapsed={closed} onToggle={() => toggle(g.title)} count={g.lists.reduce((n, l) => n + openCount(db, l.id), 0)} />
            {!closed && (
              <div className="card">
                {g.lists.map(l => (
                  <button key={l.id} className="listrow" onClick={() => onOpen(l.id)}>
                    <span className="dot" style={{ background: MODE_DOT[l.mode] }} /><span className="grow ellipsis">{l.name}</span>
                    <span className="count">{openCount(db, l.id) || ''}</span><span className="chev">›</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )
      })}
      <button className="ghost" onClick={() => { const l = actions.addList({ mode: mode === 'both' ? 'personal' : mode }); onOpen(l.id) }}>+ Nový seznam</button>
      <p className="muted small-text">Seznamy seskupíš tak, že v seznamu klikneš na Upravit a vyplníš Skupinu. Skupinu sbalíš klepnutím na její název.</p>
    </div>
  )
}

function ListMenu({ list, db }: { list: List; db: DB }) {
  const [open, setOpen] = useState(false)
  const groups = [...new Set(db.lists.map(l => l.group?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'cs'))
  return (
    <div className="listmenu">
      <button className="ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>Upravit</button>
      {open && (
        <div className="popover card">
          <label>Název<input value={list.name} onChange={e => actions.updateList(list.id, { name: e.target.value })} disabled={list.isInbox} /></label>
          <label>Režim
            <select value={list.mode} onChange={e => actions.updateList(list.id, { mode: e.target.value as Mode })}>
              <option value="personal">Osobní</option><option value="work">Pracovní</option><option value="both">Oba režimy</option>
            </select>
          </label>
          {!list.isInbox && (
            <label>Skupina
              <input list="list-groups" value={list.group ?? ''} placeholder="Bez skupiny (napiš název nové)" onChange={e => actions.updateList(list.id, { group: e.target.value || undefined })} />
              <datalist id="list-groups">{groups.map(g => <option key={g} value={g} />)}</datalist>
            </label>
          )}
          {!list.isInbox && groups.length > 0 && (
            <div className="chips">{groups.filter(g => g !== list.group).map(g => <button key={g} type="button" className="chip" onClick={() => actions.updateList(list.id, { group: g })}>{g}</button>)}
              {list.group && <button type="button" className="chip" onClick={() => actions.updateList(list.id, { group: undefined })}>Vyjmout ze skupiny</button>}</div>
          )}
          {!list.isInbox && <DeleteList list={list} />}
          <button className="small" onClick={() => setOpen(false)}>Hotovo</button>
        </div>
      )}
    </div>
  )
}

function DeleteList({ list }: { list: List }) {
  const [sure, setSure] = useState(false)
  const svc = list.source === 'gtasks' ? ' Seznam se smaže i v Google Tasks.' : list.source === 'mstodo' ? ' Seznam se smaže i v Microsoft To Do.' : ''
  return sure
    ? <button className="danger small" onClick={() => actions.deleteList(list.id)}>Opravdu smazat? Úkoly se přesunou do Inboxu.{svc}</button>
    : <button className="danger small" onClick={() => setSure(true)}>Smazat seznam</button>
}

function QuickAdd({ db, mode, listId, defaultToday, autoFocus, startVoice, onDone }: { db: DB; mode: Mode; listId: string; defaultToday: boolean; autoFocus?: boolean; startVoice?: boolean; onDone?: () => void }) {
  const [text, setText] = useState('')
  const [listening, setListening] = useState(false)
  const [hint, setHint] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const recRef = useRef<any>(null)
  const parsed = parseQuickAdd(text)
  const list = db.lists.find(l => l.id === listId)
  const shared = !list || list.mode === 'both'
  const [taskMode, setTaskMode] = useState<Mode>(mode === 'both' ? 'personal' : mode)
  useEffect(() => { if (mode !== 'both') setTaskMode(mode) }, [mode])
  const submit = () => {
    if (!parsed.title) return
    let due = parsed.due
    if (!due && defaultToday) { due = new Date(); due.setHours(0, 0, 0, 0) }
    actions.addTask({ title: parsed.title, due: due?.toISOString(), hasTime: parsed.hasTime, priority: parsed.priority, tags: parsed.tags, ...(parsed.repeat ? { repeat: parsed.repeat } : {}), listId, ...(shared ? { mode: taskMode } : {}) })
    setText('')
    onDone?.()
  }
  const listen = () => {
    if (listening) { recRef.current?.stop(); return }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) {
      setHint('Tady hlasové zadání nejde. Klepni do pole a použij mikrofon na klávesnici.')
      inputRef.current?.focus(); return
    }
    try {
      const rec = new SR()
      rec.lang = 'cs-CZ'; rec.interimResults = true; rec.continuous = false
      rec.onresult = (e: any) => setText(Array.from(e.results).map((r: any) => r[0].transcript).join(' '))
      rec.onerror = (e: any) => { setHint(e.error === 'not-allowed' ? 'Povol mikrofon pro tuto stránku v nastavení Safari.' : 'Hlas se nepodařilo rozpoznat, zkus to znovu.'); setListening(false) }
      rec.onend = () => setListening(false)
      recRef.current = rec; setHint(''); setListening(true); rec.start()
    } catch { setHint('Hlasové zadání se nepodařilo spustit.'); setListening(false) }
  }
  useEffect(() => { if (autoFocus && !startVoice) inputRef.current?.focus() }, [autoFocus, startVoice])
  useEffect(() => { if (startVoice) listen() }, [])
  useEffect(() => () => recRef.current?.abort?.(), [])
  return (
    <form className="quickadd card" onSubmit={e => { e.preventDefault(); submit() }}>
      <span className="plus">+</span>
      <input ref={inputRef} id="quick-add" aria-label="Nový úkol" placeholder={listening ? 'Poslouchám…' : 'Nový úkol, třeba „Zavolat zítra v 9“'} value={text} onChange={e => setText(e.target.value)} enterKeyHint="done" />
      <button type="button" className={'mic' + (listening ? ' on' : '')} onClick={listen} aria-label={listening ? 'Zastavit diktování' : 'Zadat hlasem'} aria-pressed={listening}><Icon name="mic" /></button>
      {(text || hint) && (
        <div className="chips">
          {parsed.due && <span className="chip">{dueLabel({ due: parsed.due.toISOString(), hasTime: parsed.hasTime, done: false } as Task)?.text}</span>}
          {text && !parsed.due && defaultToday && <span className="chip">Dnes</span>}
          {parsed.repeat && <span className="chip"><Icon name="repeat" small />{describeRule(parsed.repeat)}</span>}
          {parsed.priority > 0 && <span className="chip" style={{ color: PRIORITY_COLORS[parsed.priority] }}>{PRIORITY_LABELS[parsed.priority]} priorita</span>}
          {parsed.tags.map(t => <span key={t} className="chip">#{t}</span>)}
          {text && <span className="chip muted">{list?.name}</span>}
          {text && shared && (['personal', 'work'] as Mode[]).map(m => (
            <button key={m} type="button" className={'chip' + (taskMode === m ? ' on' : '')} aria-pressed={taskMode === m} onClick={() => setTaskMode(m)}>{MODE_LABEL[m]}</button>
          ))}
          {text && <button type="submit" className="primary small">Přidat</button>}
          {hint && <span className="hint">{hint}</span>}
        </div>
      )}
    </form>
  )
}

function Composer(props: { db: DB; mode: Mode; listId: string; defaultToday: boolean; voice: boolean; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [props.onClose])
  return (
    <div className="sheet-wrap" onClick={e => { if (e.target === e.currentTarget) props.onClose() }}>
      <div className="sheet" role="dialog" aria-label="Vytvořit úkol">
        <div className="sheethead"><h3>Vytvořit úkol</h3><button className="ghost small" onClick={props.onClose}>Zavřít</button></div>
        <QuickAdd db={props.db} mode={props.mode} listId={props.listId} defaultToday={props.defaultToday} autoFocus startVoice={props.voice} onDone={props.onClose} />
        <p className="muted small-text">Datum a čas se poznají z textu: „zítra v 9“, „ve středu“, „do 5. 12.“, priorita „!3“, štítek „#stavba“.</p>
      </div>
    </div>
  )
}

function TaskSectionView({ s, db, showList, showMode, onOpen, openId }: { s: Section; db: DB; showList: boolean; showMode: boolean; onOpen: (id: string) => void; openId: string | null }) {
  // každou pojmenovanou sekci jde sbalit; dokončené jsou ve výchozím stavu sbalené, stav si zařízení pamatuje
  const foldable = !!s.title && s.tasks.length > 0
  const key = s.id === 'done' ? 'done-open' : 'open-' + s.id
  const [open, setOpen] = useState(() => getPref<boolean>(key, s.id !== 'done'))
  const toggle = () => { setOpen(!open); setPref(key, !open) }
  if (foldable) return (
    <section className="section">
      <button className={'sectitle grouptoggle ' + (s.tone ?? '')} onClick={toggle} aria-expanded={open}>
        <span className={'caret' + (open ? ' open' : '')} aria-hidden="true">›</span><span className="grow">{s.title}</span><span className="muted">{s.tasks.length}</span>
      </button>
      {open && (
        <div className="card">
          {s.tasks.map(t => <TaskRow key={t.id} t={t} db={db} showList={showList} showMode={showMode} onOpen={onOpen} active={openId === t.id} />)}
        </div>
      )}
    </section>
  )
  return (
    <section className="section">
      {s.title && <div className={'sectitle ' + (s.tone ?? '')}><span>{s.title}</span><span className="muted">{s.tasks.length || ''}</span></div>}
      {s.tasks.length > 0 ? (
        <div className="card">
          {s.tasks.map(t => <TaskRow key={t.id} t={t} db={db} showList={showList} showMode={showMode} onOpen={onOpen} active={openId === t.id} />)}
        </div>
      ) : s.empty ? <div className="card empty">{s.empty}</div> : null}
    </section>
  )
}

function TaskRow({ t, db, showList, showMode, onOpen, active }: { t: Task; db: DB; showList: boolean; showMode: boolean; onOpen: (id: string) => void; active: boolean }) {
  const list = db.lists.find(l => l.id === t.listId)
  const due = dueLabel(t)
  const subs = db.tasks.filter(s => s.parentId === t.id && !s.deleted)
  return (
    <div className={'row' + (t.done ? ' done' : '') + (active ? ' active' : '')}>
      <Check done={t.done} priority={t.priority} onClick={() => actions.toggle(t.id)} label={t.title} />
      <button className="rowmain" onClick={() => onOpen(t.id)}>
        <span className={'rowtitle' + (t.title.trim() ? '' : ' untitled')}>{t.title.trim() || '(bez názvu)'}</span>
        <span className="meta">
          {due && <span className={'due ' + due.tone}>{due.text}</span>}
          {t.repeat && <span className="rep" title={describeRule(t.repeat, t.repeatFrom === 'done')} aria-label={'Opakuje se: ' + describeRule(t.repeat)}><Icon name="repeat" small /></span>}
          {showList && list && <span className="ellipsis">{showMode && <span className="dot sm" style={{ background: MODE_DOT[list.mode] }} title={MODE_LABEL[list.mode]} />}{list.name}</span>}
          {subs.length > 0 && <span>{subs.filter(s => s.done).length}/{subs.length}</span>}
          {t.notes && <span aria-label="má poznámku">✎</span>}
          {t.origin && t.source !== 'local' && t.source !== 'ticktick' && <span className="badge">{t.origin}</span>}
        </span>
      </button>
    </div>
  )
}

function Check({ done, priority, onClick, label }: { done: boolean; priority: number; onClick: () => void; label: string }) {
  return (
    <button className={'check' + (done ? ' on' : '')} onClick={onClick} aria-label={(done ? 'Označit jako nehotové: ' : 'Hotovo: ') + label}>
      <span style={done ? undefined : { borderColor: PRIORITY_COLORS[priority] }}>{done && <Icon name="tick" />}</span>
    </button>
  )
}

function TaskDetail({ task, db, onClose }: { task: Task; db: DB; onClose: () => void }) {
  const subs = db.tasks.filter(s => s.parentId === task.id && !s.deleted).sort((a, b) => a.order - b.order)
  const [newSub, setNewSub] = useState('')
  const due = task.due ? new Date(task.due) : undefined
  const dateVal = due ? toDateInput(due) : ''
  const timeVal = due && task.hasTime ? due.toTimeString().slice(0, 5) : ''
  const setDue = (date: string, time: string) => {
    if (!date) return actions.updateTask(task.id, { due: undefined, hasTime: false })
    const [y, m, d] = date.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    if (time) { const [hh, mm] = time.split(':').map(Number); dt.setHours(hh, mm) }
    actions.updateTask(task.id, { due: dt.toISOString(), hasTime: !!time })
  }
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [task.id])
  // změny se ukládají průběžně; Uložit je potvrdí, hned odešle na Google a zavře detail
  const [saving, setSaving] = useState(false)
  const save = async () => {
    (document.activeElement as HTMLElement | null)?.blur?.()
    setSaving(true)
    try { await Promise.race([syncNow(), new Promise(r => setTimeout(r, 6000))]) } catch { /* data jsou uložená v zařízení, odešlou se při další synchronizaci */ }
    setSaving(false); onClose()
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  return (
    <div className="detail-wrap" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="detail" ref={ref} tabIndex={-1} role="dialog" aria-label="Detail úkolu">
        <div className="detailbar">
          <button className="back" onClick={onClose}>‹ Zpět</button>
          {task.origin && <span className="badge">{task.origin}</span>}
          <button className="primary savebtn" onClick={save} disabled={saving}>{saving ? 'Ukládám…' : 'Uložit'}</button>
        </div>
        <div className="detailtitle">
          <Check done={task.done} priority={task.priority} onClick={() => actions.toggle(task.id)} label={task.title} />
          <textarea className="titleinput" rows={1} value={task.title} onChange={e => actions.updateTask(task.id, { title: e.target.value })} aria-label="Název úkolu" />
        </div>
        <div className="card fields">
          <label className="field"><span>Termín</span>
            <span className="inline"><input type="date" value={dateVal} onChange={e => setDue(e.target.value, timeVal)} />
              <input type="time" value={timeVal} onChange={e => setDue(dateVal || toDateInput(new Date()), e.target.value)} aria-label="Čas" /></span>
          </label>
          {task.source !== 'feed' && !task.parentId && <RepeatField task={task} />}
          <label className="field"><span>Priorita</span>
            <select value={task.priority} onChange={e => actions.updateTask(task.id, { priority: Number(e.target.value) })}>
              {PRIORITY_LABELS.map((l, i) => <option key={i} value={i}>{l}</option>)}
            </select>
          </label>
          {(db.lists.find(l => l.id === task.listId)?.mode ?? 'both') === 'both' && (
            <label className="field"><span>Režim</span>
              <select value={task.mode ?? 'both'} onChange={e => actions.updateTask(task.id, { mode: e.target.value as Mode })}>
                <option value="personal">Osobní</option><option value="work">Pracovní</option><option value="both">Oba režimy</option>
              </select>
            </label>
          )}
          <label className="field"><span>Seznam</span>
            <select value={task.listId} onChange={e => actions.updateTask(task.id, { listId: e.target.value })}>
              {[...db.lists].sort((a, b) => a.order - b.order).map(l => <option key={l.id} value={l.id}>{l.name} ({MODE_LABEL[l.mode]})</option>)}
            </select>
          </label>
          {task.assignee && <div className="field"><span>Odpovídá</span><span className="muted">{task.assignee}</span></div>}
          {task.tags.length > 0 && <div className="field"><span>Štítky</span><span className="muted">{task.tags.map(t => '#' + t).join(' ')}</span></div>}
        </div>

        <div className="sectitle">Podúkoly</div>
        <div className="card">
          {subs.map(s => (
            <div key={s.id} className={'row' + (s.done ? ' done' : '')}>
              <Check done={s.done} priority={0} onClick={() => actions.toggle(s.id)} label={s.title} />
              <input className="subinput" value={s.title} onChange={e => actions.updateTask(s.id, { title: e.target.value })} aria-label="Podúkol" />
              <button className="ghost small" onClick={() => actions.deleteTask(s.id)} aria-label={'Smazat ' + s.title}>×</button>
            </div>
          ))}
          <form className="row" onSubmit={e => { e.preventDefault(); if (newSub.trim()) { actions.addTask({ title: newSub.trim(), listId: task.listId, parentId: task.id, order: subs.length }); setNewSub('') } }}>
            <span className="plus">+</span>
            <input className="subinput" placeholder="Přidat podúkol" value={newSub} onChange={e => setNewSub(e.target.value)} />
          </form>
        </div>

        <div className="sectitle">Poznámka</div>
        <textarea className="card notes" rows={5} value={task.notes} onChange={e => actions.updateTask(task.id, { notes: e.target.value })} placeholder="Poznámka" />

        {task.link && <a className="linkbtn" href={task.link} target="_blank" rel="noreferrer">Otevřít v aplikaci zdroje ↗</a>}
        {(task.listId === MAIL_LIST_ID || isMailApp(task.origin ?? '')) && <a className="linkbtn" href={MAILSEARCH_URL + '#q=' + encodeURIComponent(task.title)} target="hledani-v-poste">Dohledat v Hledání v poště ↗</a>}
        <button className="primary savebig" onClick={save} disabled={saving}>{saving ? 'Ukládám…' : 'Uložit'}</button>
        <button className="danger" onClick={() => { actions.deleteTask(task.id); onClose() }}>Smazat úkol</button>
      </div>
    </div>
  )
}

function Settings({ db }: { db: DB }) {
  const [msg, setMsg] = useState<string>('')
  const run = async (files: FileList | null, fn: (text: string, name: string) => string) => {
    if (!files?.length) return
    const out: string[] = []
    for (const f of Array.from(files)) {
      try { out.push(fn(await f.text(), f.name)) } catch (e) { out.push((e as Error).message) }
    }
    setMsg(out.join('\n'))
  }
  const apps = feedApps(db)
  return (
    <div className="stack settings">
      <ThemeCard />
      <CloudCard />
      <DriveSync onMessage={setMsg} />
      <Connections onMessage={setMsg} />

      <section className="card pad">
        <h3>Import zálohy z TickTicku</h3>
        <p className="muted">V TickTicku otevři Nastavení, Účet a Vytvořit zálohu. Vzniklý soubor CSV vyber tady. Opakovaný import nic nezdvojí.</p>
        <input type="file" accept=".csv,text/csv" onChange={e => run(e.target.files, text => {
          let r = { added: 0, updated: 0, lists: 0 }
          mutate(d => { r = importTickTick(d, text) })
          return `TickTick: přidáno ${r.added} úkolů, aktualizováno ${r.updated}, nových seznamů ${r.lists}.`
        })} />
      </section>

      <section className="card pad">
        <h3>Úkoly ze zakázek, od Clauda a Gemini</h3>
        <p className="muted">Soubory <code>ukoly-*.json</code> ze složky Ukolnicek na Google Drive. Po připojení Google Drive se načítají samy, do té doby je můžeš vybrat ručně.</p>
        <input type="file" accept=".json,application/json" multiple onChange={e => run(e.target.files, (text, name) => {
          let r = { added: 0, updated: 0, lists: 0, app: '' }
          mutate(d => { r = importFeed(d, text, name) })
          return `${r.app}: přidáno ${r.added}, aktualizováno ${r.updated}.`
        })} />
        {apps.length > 0 && <>
          <p className="muted">Odškrtnuté úkoly zpět do aplikací (soubor ulož do stejné složky):</p>
          <div className="chips">{apps.map(a => <button key={a} className="small" onClick={() => download(`hotovo-${a}.json`, buildDoneFile(db, a))}>hotovo-{a}.json</button>)}</div>
        </>}
      </section>

      <section className="card pad">
        <h3>Záloha</h3>
        <p className="muted">{db.tasks.filter(t => !t.deleted).length} úkolů v {db.lists.length} seznamech.</p>
        <div className="chips">
          <button className="small" onClick={() => download(`ukolnicek-zaloha-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(db, null, 1))}>Stáhnout zálohu</button>
        </div>
      </section>

      {msg && <pre className="card pad msg" role="status">{msg}</pre>}

      <section className="card about">
        <img src="./logo.svg" alt="" width={56} height={56} style={{ borderRadius: 14 }} />
        <h3>Úkolníček</h3>
        <span className="muted">Vyvíjí</span>
        <div className="collino" role="img" aria-label="collino" />
        <span className="muted small-text">Verze {new Date(__BUILD__).toLocaleString('cs-CZ')}</span>
      </section>
    </div>
  )
}

type CalView = 'week' | 'month' | 'gantt'
const CAL_VIEWS: [CalView, string][] = [['week', 'Týden'], ['month', 'Měsíc'], ['gantt', 'Gantt']]

function CalSwitch({ value, onChange }: { value: CalView; onChange: (v: CalView) => void }) {
  return (
    <div className="seg calswitch" role="group" aria-label="Zobrazení kalendáře">
      {CAL_VIEWS.map(([v, l]) => <button key={v} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

interface CalItem { key: string; calId?: string; title: string; start: Date; end: Date; allDay: boolean; color: string; time?: string; link?: string; task?: Task; sub?: string; ev?: CalEvent }

const DAY = 864e5
const sod = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const monday = (d: Date) => addDays(sod(d), -((d.getDay() + 6) % 7))
const sameDay = (a: Date, b: Date) => toDateInput(a) === toDateInput(b)
const WD = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne']

/** Posun o období gestem: vodorovný posun na trackpadu nebo přejetí prstem. */
function useSwipe(prev: () => void, next: () => void) {
  const acc = useRef(0), lock = useRef(0), touch = useRef<{ x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null), dragged = useRef(false)
  return {
    onMouseDown: (e: React.MouseEvent) => { if (e.button === 0) { drag.current = { x: e.clientX, y: e.clientY }; dragged.current = false } },
    onMouseMove: (e: React.MouseEvent) => {
      const d = drag.current; if (!d) return
      if (Math.abs(e.clientX - d.x) > 8) { dragged.current = true; (e.currentTarget as HTMLElement).classList.add('dragging') }
    },
    onMouseUp: (e: React.MouseEvent) => {
      const d = drag.current; drag.current = null; (e.currentTarget as HTMLElement).classList.remove('dragging')
      if (!d) return
      const dx = e.clientX - d.x, dy = e.clientY - d.y
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)()
    },
    onMouseLeave: (e: React.MouseEvent) => { drag.current = null; (e.currentTarget as HTMLElement).classList.remove('dragging') },
    onClickCapture: (e: React.MouseEvent) => { if (dragged.current) { e.stopPropagation(); e.preventDefault(); dragged.current = false } },
    onWheel: (e: React.WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      const now = Date.now()
      if (now < lock.current) return
      acc.current += e.deltaX
      if (Math.abs(acc.current) > 80) { (acc.current > 0 ? next : prev)(); acc.current = 0; lock.current = now + 600 }
    },
    onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY } },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = touch.current; touch.current = null; if (!s) return
      const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)()
    },
  }
}

function useWideScreen() {
  const q = '(min-width: 900px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => { const m = window.matchMedia(q); const f = () => setWide(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return wide
}

function CalendarView({ db, tasks, mode, view, onOpen, openId }: { db: DB; tasks: Task[]; mode: Mode; view: CalView; onOpen: (id: string) => void; openId: string | null }) {
  const [data, setData] = useState<CalData | null>(() => cachedCalendar())
  const [state, setState] = useState('')
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<string>(() => toDateInput(new Date()))
  const [, force] = useState(0)
  const on = getPref('cal-connected', false)
  const [hideDone, setHideDoneState] = useState(() => getPref<boolean>('cal-hide-done', false))
  const setHideDone = (v: boolean) => { setHideDoneState(v); setPref('cal-hide-done', v) }
  const [drag, setDrag] = useState<{ id: string; d: number } | null>(null)
  const [ganttHiddenCals, setGHC] = useState<string[]>(() => getPref<string[]>('gantt-hidden-cals', []))
  const setGanttHiddenCals = (v: string[]) => { setGHC(v); setPref('gantt-hidden-cals', v) }
  const [ganttHiddenEv, setGHE] = useState<string[]>(() => getPref<string[]>('gantt-hidden-events', []))
  const setGanttHiddenEv = (v: string[]) => { setGHE(v); setPref('gantt-hidden-events', v) }
  const dragMoved = useRef(false)
  useEffect(() => setOffset(0), [view])

  // rozsah podle zobrazení
  const today = sod(new Date())
  let from: Date, days: number
  if (view === 'week') { from = addDays(monday(today), offset * 7); days = 7 }
  else if (view === 'month') { const m = new Date(today.getFullYear(), today.getMonth() + offset, 1); from = monday(m); const last = new Date(m.getFullYear(), m.getMonth() + 1, 0); days = Math.round((addDays(monday(last), 7).getTime() - from.getTime()) / DAY) }
  else { from = addDays(monday(today), offset * 7); days = 42 }
  const to = addDays(from, days)
  const monthRef = new Date(today.getFullYear(), today.getMonth() + offset, 1)

  const load = (f?: Date, t?: Date) => fetchCalendar(f, t).then(d => { setData(d); setState('') }).catch(e => setState('Chyba: ' + e.message))
  useEffect(() => {
    if (!on) return
    const covered = data?.from && data?.to && new Date(data.from) <= from && new Date(data.to) >= to && Date.now() - new Date(data.fetchedAt).getTime() < 10 * 60_000
    if (!covered) load(addDays(from, -7), addDays(to, 35))
  }, [on, from.getTime(), to.getTime()])
  // po obnovení propojení s Googlem načíst kalendář znovu
  const loginNeeded = useSyncExternalStore(onGoogleLogin, googleLoginNeeded)
  const wasNeeded = useRef(loginNeeded)
  useEffect(() => { if (wasNeeded.current && !loginNeeded && on) load(addDays(from, -7), addDays(to, 35)); wasNeeded.current = loginNeeded }, [loginNeeded])
  const connect = async () => {
    try { await getToken(true, CALENDAR_SCOPE + ' ' + CALENDAR_WRITE_SCOPE); setPref('cal-connected', true); setPref('cal-write', true); force(x => x + 1); setState('Načítám…'); await load() }
    catch (e) { setState('Chyba: ' + (e as Error).message) }
  }
  const canWrite = on && canWriteCalendar()
  const allowWrite = async () => {
    try { await getToken(true, CALENDAR_WRITE_SCOPE); setPref('cal-write', true); force(x => x + 1); setState('Načítám…'); await load(addDays(from, -7), addDays(to, 35)) }
    catch (e) { setState('Chyba: ' + (e as Error).message) }
  }

  // zápis do Google Kalendáře: hned se ukáže změna, pak se odešle do Googlu a načte znovu
  const [edit, setEdit] = useState<{ ev?: CalEvent; day?: Date } | null>(null)
  const putLocal = (fn: (evs: CalEvent[]) => CalEvent[]) => setData(d => { if (!d) return d; const nd = { ...d, events: fn(d.events) }; setPref('cal-cache', nd); return nd })
  const reload = () => load(addDays(from, -7), addDays(to, 35))
  const writeEv = async (job: () => Promise<unknown>, okMsg = '') => {
    setState('Ukládám do Google Kalendáře…')
    try { await job(); setState(okMsg); reload() }
    catch (e) { setState('Změnu se nepodařilo uložit do Google Kalendáře: ' + (e as Error).message); reload() }
  }
  const saveEvent = (draft: EventDraft, calId: string, ev?: CalEvent) => {
    const tmp: CalEvent = { id: 'tmp:' + Date.now(), calId, title: draft.title.trim() || '(bez názvu)', start: draft.start.toISOString(), end: draft.end.toISOString(), allDay: draft.allDay, location: draft.location, description: draft.description, color: '#1A73E8', writable: false }
    if (ev) {
      putLocal(evs => evs.map(e => e.id === ev.id ? { ...e, ...tmp, id: e.id, gid: e.gid, link: e.link, writable: true } : e))
      writeEv(() => updateEvent(ev, draft, calId))
    } else {
      putLocal(evs => [...evs, tmp])
      writeEv(() => createEvent(calId, draft))
    }
  }
  const removeEvent = (ev: CalEvent) => { putLocal(evs => evs.filter(e => e.id !== ev.id)); writeEv(() => deleteEvent(ev)) }
  const moveEvent = (ev: CalEvent, days: number) => {
    if (!days || !ev.writable || !canWrite) return
    const d = shiftDays(ev, days)
    putLocal(evs => evs.map(e => e.id === ev.id ? { ...e, start: d.start.toISOString(), end: d.end.toISOString() } : e))
    writeEv(() => updateEvent(ev, d))
  }
  const newEventDay = () => {
    if (view === 'month') { const [y, m, dd] = picked.split('-').map(Number); return new Date(y, m - 1, dd) }
    return today >= from && today < to ? today : from
  }

  const modes = calModes()
  const time = (d: Date) => d.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' })
  const listName = (t: Task) => db.lists.find(l => l.id === t.listId)?.name
  const items: CalItem[] = [
    // při duplicitě (stejná událost v odebíraném i vlastním kalendáři) zůstane ta, kterou jde upravit
    ...dedupeEvents((data?.events ?? []).filter(e => inMode(modes[e.calId] ?? 'both', mode)).sort((a, b) => Number(!!b.writable) - Number(!!a.writable))).map(e => {
      const s = new Date(e.start), en = new Date(e.end)
      return { key: 'e' + e.id, calId: e.calId, title: e.title, start: s, end: en, allDay: e.allDay, color: MODE_DOT[modes[e.calId] ?? 'both'], time: e.allDay ? undefined : time(s), link: e.link, sub: e.location, ev: e }
    }),
    ...tasks.filter(t => t.due && !t.parentId && !(hideDone && t.done)).map(t => {
      const s = new Date(t.due!)
      const lm = db.lists.find(l => l.id === t.listId)?.mode
      return { key: 't' + t.id, title: t.title.trim() || '(bez názvu)', start: s, end: new Date(s.getTime() + 1), allDay: !t.hasTime, color: MODE_DOT[taskMode(t, lm)], time: t.hasTime ? time(s) : undefined, task: t, sub: listName(t) }
    }),
  ]
  const onDay = (d: Date) => {
    const a = sod(d), b = addDays(a, 1)
    return items.filter(x => x.start < b && (x.end > a || (x.task && sameDay(x.start, a))))
      .sort((x, y) => (x.allDay === y.allDay ? x.start.getTime() - y.start.getTime() : x.allDay ? -1 : 1))
  }
  const overdue = tasks.filter(t => !t.done && t.due && new Date(t.due) < today)

  const Box = ({ t, color }: { t: Task; color: string }) => (
    <span role="checkbox" aria-checked={t.done} aria-label={t.done ? 'Označit jako nehotové' : 'Označit jako hotové'} tabIndex={0}
      className={'cbox' + (t.done ? ' on' : '')} style={{ borderColor: color, background: t.done ? color : undefined }}
      onClick={e => { e.stopPropagation(); e.preventDefault(); actions.toggle(t.id) }}
      onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); actions.toggle(t.id) } }}>{t.done ? '✓' : ''}</span>
  )
  const Chip = ({ x }: { x: CalItem }) => x.task
    ? <div className={'calchip task' + (openId === x.task.id ? ' active' : '') + (x.task.done ? ' done' : '')} onClick={() => onOpen(x.task!.id)} role="button" tabIndex={0}><Box t={x.task} color={x.color} />{x.time && <b>{x.time}</b>}<span className="ellipsis">{x.title}</span></div>
    : <div className={'calchip ev' + (x.ev?.writable && canWrite ? '' : ' ro')} role="button" tabIndex={0} style={{ borderLeftColor: x.color }}
        onClick={() => x.ev && setEdit({ ev: x.ev })} onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && x.ev) { e.preventDefault(); setEdit({ ev: x.ev }) } }}
        draggable={!!(x.ev?.writable && canWrite)} onMouseDown={e => { if (x.ev?.writable && canWrite) e.stopPropagation() }}
        onDragStart={e => { e.dataTransfer.setData('text/x-udalost', x.ev!.id); e.dataTransfer.effectAllowed = 'move' }}
        title={x.ev?.writable && canWrite ? x.title + ' (přetažením přesuneš na jiný den)' : x.title}>{x.time ? <b>{x.time}</b> : <b>celý den</b>}<span className="ellipsis">{x.title}</span></div>

  const title = view === 'month'
    ? cap(monthRef.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' }))
    : `${from.getDate()}. ${from.getMonth() + 1}. – ${addDays(to, -1).getDate()}. ${addDays(to, -1).getMonth() + 1}. ${addDays(to, -1).getFullYear()}`

  const swipe = useSwipe(() => setOffset(o => o - 1), () => setOffset(o => o + 1))
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (view === 'gantt' || t.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'ArrowLeft') setOffset(o => o - 1)
      if (e.key === 'ArrowRight') setOffset(o => o + 1)
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [view])
  const wideScreen = useWideScreen()
  const [navSlot, setNavSlot] = useState<HTMLElement | null>(null)
  useEffect(() => { setNavSlot(wideScreen ? document.getElementById('calnav-slot') : null) }, [wideScreen])
  // úkoly bez termínu (sloupec vpravo na velké obrazovce) a jejich přetažení na den
  const noDue = sortTasks(tasks.filter(t => !t.due && !t.done && !t.parentId))
  const setDay = (id: string, d: Date) => actions.updateTask(id, { due: sod(d).toISOString(), hasTime: false })
  const dropOn = (d: Date) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/x-ukol') || e.dataTransfer.types.includes('text/x-udalost')) { e.preventDefault(); (e.currentTarget as HTMLElement).classList.add('dropover') } },
    onDragLeave: (e: React.DragEvent) => (e.currentTarget as HTMLElement).classList.remove('dropover'),
    onDrop: (e: React.DragEvent) => {
      (e.currentTarget as HTMLElement).classList.remove('dropover')
      const id = e.dataTransfer.getData('text/x-ukol'); if (id) { e.preventDefault(); setDay(id, d); return }
      const ev = data?.events.find(x => x.id === e.dataTransfer.getData('text/x-udalost'))
      if (ev) { e.preventDefault(); moveEvent(ev, Math.round((sod(d).getTime() - sod(new Date(ev.start)).getTime()) / DAY)) }
    },
  })
  const dropGantt = {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/x-ukol')) e.preventDefault() },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData('text/x-ukol'); if (!id) return
      const tr = (e.currentTarget as HTMLElement).querySelector('.grow-head .gtrack')?.getBoundingClientRect(); if (!tr) return
      e.preventDefault()
      const i = Math.floor((e.clientX - tr.left) / (tr.width / days))
      setDay(id, addDays(from, Math.max(0, Math.min(days - 1, i))))
    },
  }
  const calnav = (
    <div className="calnav">
      <button className="navbtn" onClick={() => setOffset(offset - 1)} aria-label="Předchozí">‹</button>
      <button className="navbtn today" onClick={() => { setOffset(0); setPicked(toDateInput(new Date())) }}>Dnes</button>
      <button className="navbtn" onClick={() => setOffset(offset + 1)} aria-label="Další">›</button>
      <span className="caltitle">{title}</span>
      {canWrite && <button className="navbtn addev" onClick={() => setEdit({ day: newEventDay() })} title="Nová událost v Google Kalendáři">+ Událost</button>}
      <button className={'navbtn hidedone' + (hideDone ? ' on' : '')} aria-pressed={hideDone} onClick={() => setHideDone(!hideDone)} title="Skrýt dokončené úkoly">{hideDone ? '✓ ' : ''}Skrýt dokončené</button>
    </div>
  )
  return (
    <>
      {!on && (
        <section className="card pad">
          <h3>Připojit Google Kalendář</h3>
          <p className="muted">Události z Google Kalendáře uvidíš tady a můžeš je i vytvářet, upravovat, přesouvat a mazat, změny se hned propíšou do Googlu. Ukáže i kalendáře, které v Google Kalendáři odebíráš, třeba ten z Outlooku (ty jsou jen pro čtení). I bez připojení tu vidíš úkoly s termínem.</p>
          <div className="chips"><button className="primary small" onClick={connect}>Připojit kalendář</button></div>
        </section>
      )}
      {on && !canWrite && (
        <section className="card pad">
          <h3>Upravovat kalendář z Úkolníčku</h3>
          <p className="muted">Úkolníček teď umí události v Google Kalendáři i vytvářet, upravovat, přesouvat a mazat. Aby to šlo, přihlas se ke Googlu znovu a povol úpravy kalendáře.</p>
          <div className="chips"><button className="primary small" onClick={allowWrite}>Povolit úpravy kalendáře</button></div>
        </section>
      )}
      {edit && data && <EventEditor ev={edit.ev} day={edit.day} calendars={data.calendars} canWrite={canWrite} onClose={() => setEdit(null)}
        onSave={(d, calId) => { saveEvent(d, calId, edit.ev); setEdit(null) }} onDelete={() => { if (edit.ev) removeEvent(edit.ev); setEdit(null) }} />}
      {state && <p className="muted" role="status">{state}</p>}

      {navSlot ? createPortal(calnav, navSlot) : calnav}

      <div className={wideScreen ? 'calwrap' : undefined}>
      <div className="calmain">

      {view === 'week' && <>
        {offset === 0 && overdue.length > 0 && <TaskSectionView s={{ id: 'overdue', title: 'Zpožděné úkoly', tone: 'red', tasks: sortTasks(overdue) }} db={db} showList showMode={mode === 'both'} onOpen={onOpen} openId={openId} />}
        <div className="weekgrid" {...swipe}>
          {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map(d => {
            const its = onDay(d)
            return (
              <section key={d.toISOString()} className={'weekday card' + (sameDay(d, today) ? ' istoday' : '')} {...dropOn(d)}>
                <div className="wdhead"><span>{WD[(d.getDay() + 6) % 7]}</span><b>{d.getDate()}. {d.getMonth() + 1}.</b>{canWrite && <button className="wdadd" onClick={() => setEdit({ day: d })} aria-label={`Nová událost ${d.getDate()}. ${d.getMonth() + 1}.`} title="Nová událost">+</button>}</div>
                {its.length ? its.map(x => <Chip key={x.key} x={x} />) : <span className="muted small-text">Volno</span>}
              </section>
            )
          })}
        </div>
      </>}

      {view === 'month' && <>
        <div className="monthgrid card" {...swipe}>
          {WD.map(w => <div key={w} className="mhead">{w}</div>)}
          {Array.from({ length: days }, (_, i) => addDays(from, i)).map(d => {
            const its = onDay(d)
            const key = toDateInput(d)
            return (
              <button key={key} className={'mcell' + (d.getMonth() !== monthRef.getMonth() ? ' other' : '') + (sameDay(d, today) ? ' istoday' : '') + (picked === key ? ' picked' : '')} onClick={() => setPicked(key)} {...dropOn(d)}>
                <span className="mnum">{d.getDate()}</span>
                <span className="mitems">{its.map(x => x.task
                  ? <span key={x.key} className={'mitem task' + (x.task.done ? ' done' : '')}><Box t={x.task} color={x.color} /><span className="ellipsis">{x.title}</span></span>
                  : <span key={x.key} className="mitem ev" style={{ borderLeftColor: x.color, background: `color-mix(in srgb, ${x.color} 14%, transparent)` }}>{x.time && <b>{x.time}</b>}<span className="ellipsis">{x.title}</span></span>)}</span>
                <span className="mdots">{its.slice(0, 4).map(x => <i key={x.key} className={x.task ? 'sq' : ''} style={x.task ? { borderColor: x.color } : { background: x.color }} />)}</span>
                {its.length > 4 && <span className="mmore">+{its.length - 4}</span>}
              </button>
            )
          })}
        </div>
        {(() => {
          const [y, m, dd] = picked.split('-').map(Number)
          const d = new Date(y, m - 1, dd)
          const its = onDay(d)
          return (
            <section className="section">
              <div className="sectitle"><span>{cap(d.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' }))}</span><span className="muted">{its.length || ''}{canWrite && <button className="linkbtn" onClick={() => setEdit({ day: d })}> + Událost</button>}</span></div>
              <div className="card daylist">{its.length ? its.map(x => <Chip key={x.key} x={x} />) : <div className="empty">Volno</div>}</div>
            </section>
          )
        })()}
      </>}

      {view === 'gantt' && (() => {
        const inRange = items.filter(x => x.start < to && (x.end > from || (x.task && x.start >= from)))
        const isHidden = (x: CalItem) => !x.task && (ganttHiddenCals.includes(x.calId ?? '') || ganttHiddenEv.includes(norm(x.title)))
        const rows = inRange.filter(x => !isHidden(x)).sort((a, b) => a.start.getTime() - b.start.getTime())
        const hiddenCount = inRange.length - rows.length
        const pos = (d: Date) => Math.max(0, Math.min(100, (d.getTime() - from.getTime()) / (days * DAY) * 100))
        const todayPos = pos(new Date())
        return (
          <div className="gantt card" {...dropGantt}>
            <div className="gscroll">
              <div className="grow-head">
                <div className="gwhen head">Termín</div>
                <div className="gtrack">
                  {Array.from({ length: days / 7 }, (_, w) => addDays(from, w * 7)).map(w => (
                    <span key={w.toISOString()} className="gweek" style={{ left: pos(w) + '%', width: 100 / (days / 7) + '%' }}>{w.getDate()}. {w.getMonth() + 1}.</span>
                  ))}
                </div>
              </div>
              {rows.length === 0 && <div className="empty">V tomhle období nic není.</div>}
              {rows.map(x => {
                const s = x.task ? sod(x.start) : (x.start < from ? from : x.start)
                const e = x.task ? addDays(sod(x.start), 1) : (x.end > to ? to : (x.allDay ? x.end : new Date(Math.max(x.end.getTime(), s.getTime() + DAY / 2))))
                const left = pos(s), width = Math.max(pos(e) - left, 100 / days)
                const dragId = x.task?.id ?? x.ev?.id
                const movable = !!x.task || !!(x.ev?.writable && canWrite)
                const dd = dragId && drag?.id === dragId ? drag.d : 0
                const startDrag = (ev: React.PointerEvent<HTMLButtonElement>) => {
                  if (ev.pointerType !== 'mouse' || ev.button !== 0 || !movable || !dragId) return
                  if ((ev.target as HTMLElement).closest('.cbox')) return
                  const id = dragId, x0 = ev.clientX
                  const w = ev.currentTarget.getBoundingClientRect().width / days
                  dragMoved.current = false
                  let cur = 0
                  const move = (m: PointerEvent) => {
                    if (Math.abs(m.clientX - x0) > 4) dragMoved.current = true
                    cur = Math.round((m.clientX - x0) / w)
                    if (dragMoved.current) setDrag({ id, d: cur })
                  }
                  const up = () => {
                    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
                    setDrag(null)
                    if (cur !== 0 && x.task) {
                      const nd = new Date(x.task.due!); nd.setDate(nd.getDate() + cur)
                      actions.updateTask(id, { due: nd.toISOString() })
                    } else if (cur !== 0 && x.ev) moveEvent(x.ev, cur)
                  }
                  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
                }
                return (
                  <div key={x.key} className={'grow' + (dd || (drag && drag.id === dragId) ? ' dragrow' : '')}>
                    <div className={'gwhen' + (dd ? ' moving' : '')}>{(() => {
                      const fd = (d: Date) => `${WD[(d.getDay() + 6) % 7].toLowerCase()} ${d.getDate()}. ${d.getMonth() + 1}.`
                      const a = dd ? addDays(x.start, dd) : x.start
                      const lastDay = x.allDay ? addDays(x.end, -1) : x.end
                      const multi = !x.task && !sameDay(x.start, lastDay) && lastDay > x.start
                      return <>{fd(a)}{multi && <> – {fd(lastDay)}</>}{x.time && <b> {x.time}</b>}</>
                    })()}{!x.task && <button className="ghide" title="Skrýt v Ganttu (i opakované se stejným názvem)" aria-label={'Skrýt v Ganttu: ' + x.title} onClick={() => setGanttHiddenEv([...ganttHiddenEv, norm(x.title)])}>×</button>}</div>
                    <div className="gtrack">
                      {Array.from({ length: days / 7 }, (_, w) => <i key={w} className="gline" style={{ left: (w * 100) / (days / 7) + '%' }} />)}
                      {todayPos > 0 && todayPos < 100 && <i className="gtoday" style={{ left: todayPos + '%' }} />}
                      {(() => {
                        const flip = left + width > 70
                        const style = flip ? { right: (100 - left) + '%' } : { left: (left + width) + '%' }
                        const bar = x.task
                          ? <span className="gbox" style={{ left: `calc(${left + width / 2}% - 8px)` }}><Box t={x.task} color={x.color} /></span>
                          : <span className="gbar" style={{ left: left + '%', width: width + '%', background: x.color }} />
                        const nd = dd ? addDays(sod(x.start), dd) : null
                        const evTitle = x.title + (movable ? ' (přetažením změníš termín)' : ' (jen pro čtení)')
                        const label = <span className={'gtext' + (flip ? ' flip' : '') + (x.task?.done ? ' done' : '')} style={style}>{nd && <b className="gnew">→ {nd.getDate()}. {nd.getMonth() + 1}. </b>}{x.title}</span>
                        return x.task
                          ? <button className={'gitem task' + (dd ? ' moving' : '')} style={dd ? { transform: `translateX(${dd * 100 / days}%)` } : undefined}
                              onPointerDown={startDrag}
                              onClick={() => { if (dragMoved.current) { dragMoved.current = false; return } onOpen(x.task!.id) }}
                              title={x.title + ' (přetažením změníš termín)'}>{bar}{label}</button>
                          : <button className={'gitem' + (dd ? ' moving' : '')} style={dd ? { transform: `translateX(${dd * 100 / days}%)` } : undefined}
                              onPointerDown={startDrag}
                              onClick={() => { if (dragMoved.current) { dragMoved.current = false; return } if (x.ev) setEdit({ ev: x.ev }) }}
                              title={evTitle}>{bar}{label}</button>
                      })()}
                    </div>
                  </div>
                )
              })}
            </div>
            {(hiddenCount > 0 || ganttHiddenEv.length > 0) && (
              <div className="gfoot muted">
                {hiddenCount > 0 ? `Skryté události: ${hiddenCount}` : 'Skryté události'}
                {ganttHiddenEv.length > 0 && <button className="linkbtn" onClick={() => setGanttHiddenEv([])}>Zobrazit jednotlivě skryté</button>}
                {ganttHiddenCals.length > 0 && <span> · celé kalendáře se nastavují dole v Kalendáře a režimy</span>}
              </div>
            )}
          </div>
        )
      })()}

      </div>
      {wideScreen && (
        <aside className="nodue card" aria-label="Úkoly bez termínu">
          <div className="nodue-head"><b>Bez termínu</b><span className="muted">{noDue.length}</span></div>
          <p className="muted small-text">Přetáhni úkol na den v kalendáři.</p>
          <div className="nodue-list">
            {noDue.length === 0 && <div className="muted small-text">Všechny úkoly mají termín.</div>}
            {noDue.map(t => (
              <div key={t.id} className={'calchip task' + (openId === t.id ? ' active' : '')} draggable
                onDragStart={e => { e.dataTransfer.setData('text/x-ukol', t.id); e.dataTransfer.effectAllowed = 'move' }}
                onClick={() => onOpen(t.id)} role="button" tabIndex={0} title="Přetáhni na den">
                <Box t={t} color={MODE_DOT[taskMode(t, db.lists.find(l => l.id === t.listId)?.mode)]} /><span className="ellipsis">{t.title.trim() || '(bez názvu)'}</span>
              </div>
            ))}
          </div>
        </aside>
      )}
      </div>

      {on && data && (
        <section className="card pad">
          <h3>Kalendáře a režimy</h3>
          <p className="muted">U každého kalendáře nastav, ve kterém režimu se má ukazovat a jestli se jeho události mají ukazovat v Ganttu. Odebírané kalendáře (třeba z Outlooku) jsou jen pro čtení.</p>
          {canWrite && data.calendars.some(c => c.writable) && (
            <div className="field"><span>Nové události ukládat do</span>
              <select value={defaultCalendar(data.calendars)?.id ?? ''} onChange={e => { setDefaultCalendar(e.target.value); force(x => x + 1) }}>
                {data.calendars.filter(c => c.writable).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          {data.calendars.map(c => (
            <div className="field" key={c.id}><span><span className="dot" style={{ background: MODE_DOT[modes[c.id] ?? 'both'] }} /> {c.name}{c.writable === false && <span className="muted small-text"> · jen pro čtení</span>}</span>
              <span className="calopts"><label className="check"><input type="checkbox" checked={!ganttHiddenCals.includes(c.id)} onChange={e => setGanttHiddenCals(e.target.checked ? ganttHiddenCals.filter(x => x !== c.id) : [...ganttHiddenCals, c.id])} /> V Ganttu</label>
              <select value={modes[c.id] ?? 'both'} onChange={e => { setCalMode(c.id, e.target.value as Mode); force(x => x + 1) }}>
                <option value="both">Oba režimy</option><option value="personal">Osobní</option><option value="work">Pracovní</option>
              </select></span>
            </div>
          ))}
          <p className="muted">Kalendář z Outlook.com: v Outlooku na webu otevři Nastavení → Kalendář → Sdílené kalendáře → Publikovat kalendář a zkopíruj odkaz ICS. V Google Kalendáři na počítači pak zvol Další kalendáře → + → Z adresy URL. Do Úkolníčku se dostane sám.</p>
          <div className="chips"><button className="small" onClick={() => { setState('Načítám…'); load(addDays(from, -7), addDays(to, 35)) }}>Načíst znovu</button></div>
        </section>
      )}
    </>
  )
}

/** Detail události z Google Kalendáře: nová, úprava, smazání. Nezapisovatelné jen ukáže. */
function EventEditor({ ev, day, calendars, canWrite, onSave, onDelete, onClose }: {
  ev?: CalEvent; day?: Date; calendars: CalInfo[]; canWrite: boolean
  onSave: (d: EventDraft, calId: string) => void; onDelete: () => void; onClose: () => void
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const writable = calendars.filter(c => c.writable)
  const cal = ev ? calendars.find(c => c.id === ev.calId) : undefined
  const editable = canWrite && (!ev || !!ev.writable)
  const init = (() => {
    if (ev) {
      const s = new Date(ev.start), e = new Date(ev.end)
      return { s, e: ev.allDay ? addDays(e, -1) : e }
    }
    const s = sod(day ?? new Date())
    const now = new Date()
    s.setHours(sameDay(s, now) ? Math.min(now.getHours() + 1, 23) : 9, 0)
    return { s, e: new Date(s.getTime() + 3600_000) }
  })()
  const hm = (d: Date) => d.toTimeString().slice(0, 5)
  const [title, setTitle] = useState(ev?.title === '(bez názvu)' ? '' : ev?.title ?? '')
  const [calId, setCalId] = useState(ev?.calId ?? defaultCalendar(calendars)?.id ?? '')
  const [allDay, setAllDay] = useState(ev?.allDay ?? false)
  const [sd, setSd] = useState(toDateInput(init.s)), [st, setSt] = useState(hm(init.s))
  const [ed, setEd] = useState(toDateInput(init.e)), [et, setEt] = useState(hm(init.e))
  const [location, setLocation] = useState(ev?.location ?? '')
  const [description, setDescription] = useState(ev?.description ?? '')
  const [sure, setSure] = useState(false)
  const at = (date: string, t: string) => { const [y, m, d] = date.split('-').map(Number); const x = new Date(y, m - 1, d); if (t) { const [hh, mm] = t.split(':').map(Number); x.setHours(hh, mm) } return x }
  // posun začátku posune i konec, aby délka zůstala
  const moveStart = (date: string, t: string) => {
    const old = at(sd, st), nw = at(date, t), diff = nw.getTime() - old.getTime()
    const ne = new Date(at(ed, et).getTime() + diff)
    setSd(date); setSt(t); setEd(toDateInput(ne)); setEt(hm(ne))
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!editable || !calId) return
    const start = at(sd, allDay ? '' : st)
    const end = allDay ? addDays(at(ed, ''), 1) : at(ed, et)
    onSave({ title, allDay, start, end, location, description }, calId)
  }
  const heading = !ev ? 'Nová událost' : editable ? 'Upravit událost' : 'Událost'
  return (
    <div className="sheet-wrap" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <form className="sheet evsheet" role="dialog" aria-label={heading} onSubmit={submit}>
        <div className="sheethead"><h3>{heading}</h3><button type="button" className="ghost small" onClick={onClose}>Zavřít</button></div>
        {!editable && ev && <p className="muted small-text">{!canWrite
          ? 'Úpravy kalendáře zatím nejsou povolené. Povolíš je tlačítkem Povolit úpravy kalendáře nahoře v Kalendáři.'
          : `Jen pro čtení: kalendář ${cal?.name ?? ''} je odebíraný (třeba z Outlooku) nebo událost patří někomu jinému. Změnit ji jde jen tam, odkud pochází.`}</p>}
        {ev?.recurring && editable && <p className="muted small-text">Opakovaná událost: změna i smazání se týká jen tohoto výskytu.</p>}
        <input className="evtitle" value={title} onChange={e => setTitle(e.target.value)} placeholder="Název události" aria-label="Název" autoFocus={!ev} disabled={!editable} />
        <div className="card fields">
          <div className="field"><span>Kalendář</span>
            {editable && writable.length > 0 && !ev?.recurring
              ? <select value={calId} onChange={e => setCalId(e.target.value)}>{writable.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              : <span className="muted">{cal?.name ?? writable.find(c => c.id === calId)?.name ?? ''}</span>}
          </div>
          <div className="field"><span>Celý den</span><input type="checkbox" checked={allDay} onChange={e => setAllDay(e.target.checked)} disabled={!editable} aria-label="Celý den" /></div>
          <div className="field"><span>Začátek</span><span className="evwhen">
            <input type="date" value={sd} onChange={e => e.target.value && moveStart(e.target.value, st)} disabled={!editable} aria-label="Datum začátku" />
            {!allDay && <input type="time" value={st} onChange={e => e.target.value && moveStart(sd, e.target.value)} disabled={!editable} aria-label="Čas začátku" />}
          </span></div>
          <div className="field"><span>Konec</span><span className="evwhen">
            <input type="date" value={ed} min={sd} onChange={e => e.target.value && setEd(e.target.value)} disabled={!editable} aria-label="Datum konce" />
            {!allDay && <input type="time" value={et} onChange={e => e.target.value && setEt(e.target.value)} disabled={!editable} aria-label="Čas konce" />}
          </span></div>
          <div className="field"><span>Místo</span><input value={location} onChange={e => setLocation(e.target.value)} disabled={!editable} aria-label="Místo" /></div>
        </div>
        <textarea className="evnotes" value={description} onChange={e => setDescription(e.target.value)} placeholder="Poznámka" rows={3} disabled={!editable} aria-label="Poznámka" />
        {editable && <button type="submit" className="primary">{ev ? 'Uložit do Google Kalendáře' : 'Vytvořit v Google Kalendáři'}</button>}
        <div className="evfoot">
          {ev?.link && <a className="linkbtn" href={ev.link} target="_blank" rel="noreferrer">Otevřít v Google Kalendáři ↗</a>}
          {ev && editable && (sure
            ? <button type="button" className="danger small" onClick={onDelete}>Opravdu smazat z Google Kalendáře?</button>
            : <button type="button" className="danger small" onClick={() => setSure(true)}>Smazat událost</button>)}
        </div>
      </form>
    </div>
  )
}

/** Přístup ke Googlu vypršel a potichu ho obnovit nešlo. Okno Googlu se otevře až po kliknutí. */
function RenewBanner() {
  const [state, setState] = useState('')
  const go = async () => {
    setState('Obnovuji…')
    try { await getToken(true); await syncNow(); setState('') } catch (e) { setState('Nepovedlo se: ' + (e as Error).message) }
  }
  return (
    <section className="card pad">
      <div className="chips">
        <button className="primary small" onClick={go}>Obnovit propojení</button>
        <span className="muted">Spojení s Googlem vypršelo: Asistent teď nedostává úkoly a čeká i Kalendář a Google Tasks. Úkoly se tady ukládají dál.</span>
      </div>
      {state && <p className="muted" role="status">{state}</p>}
    </section>
  )
}

/** Výměna se složkou na Google Disku selhala z jiného důvodu než kvůli přihlášení. */
function SyncErrorBanner({ error }: { error: string }) {
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); try { await syncNow() } catch { /* důvod zůstává vypsaný */ } finally { setBusy(false) } }
  return (
    <section className="card pad">
      <div className="chips">
        <button className="primary small" onClick={go} disabled={busy}>{busy ? 'Zkouším…' : 'Zkusit znovu'}</button>
        <span className="muted">Výměna s Google Diskem se nepovedla, Asistent nemusí mít aktuální úkoly. Úkoly se tady ukládají dál.</span>
      </div>
      <p className="muted small-text" role="status">{error}</p>
    </section>
  )
}

/** Ikona na ploše iPhonu má vlastní úložiště oddělené od Safari, proto je potřeba se přihlásit i tady. */
function ConnectBanner() {
  const [state, setState] = useState('')
  const cloud = useCloud()
  const needCloud = cloud.configured && !cloud.user && cloud.status === 'off'
  const needDrive = !!GOOGLE_CLIENT_ID && !getPref('drive-connected', false)
  const expired = useSyncExternalStore(onGoogleLogin, googleLoginNeeded)
  const failed = useSyncExternalStore(onSyncError, lastSyncError)
  if (!needCloud && !needDrive) return expired ? <RenewBanner /> : failed ? <SyncErrorBanner error={failed} /> : null
  const go = async () => {
    setState('Přihlašuji…')
    try { await (needCloud ? signInEverywhere() : connectDrive()); setState('') } catch (e) { setState('Nepovedlo se: ' + (e as Error).message) }
  }
  return (
    <section className="card pad">
      <h3>Načti své úkoly</h3>
      <p className="muted">{needCloud
        ? 'Úkolníček teď ukládá úkoly do cloudu, kam vidí jen tvůj účet Google. Přihlas se jednou na každém zařízení (i v ikoně na ploše).'
        : 'Tohle zařízení (nebo ikona na ploše) ještě není připojené ke Google Drive, proto tu nic není. Po připojení se úkoly stáhnou.'}</p>
      <div className="chips"><button className="primary small" onClick={go}>{needCloud ? 'Přihlásit přes Google' : 'Připojit Google Drive'}</button></div>
      {state && <p className="muted" role="status">{state}</p>}
    </section>
  )
}

/* ---------------- pomocníci ---------------- */

function openCount(db: DB, listId: string) { return db.tasks.filter(t => t.listId === listId && !t.done && !t.deleted && !t.parentId).length }
function todayCount(ts: Task[]) {
  const end = new Date(); end.setHours(24, 0, 0, 0)
  return ts.filter(t => !t.done && t.due && new Date(t.due) < end).length
}
function cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1) }
function toDateInput(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function download(name: string, text: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

type IconName = 'sun' | 'week' | 'list' | 'gear' | 'tick' | 'mic' | 'cal' | 'repeat' | 'note'
function Icon({ name, small }: { name: IconName; small?: boolean }) {
  const p = { width: small ? 13 : 20, height: small ? 13 : 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  switch (name) {
    case 'sun': return <svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
    case 'week': return <svg {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M10 14h4l-2 4" /></svg>
    case 'list': return <svg {...p}><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></svg>
    case 'gear': return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
    case 'cal': return <svg {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /><circle cx="8" cy="15" r="1" /><circle cx="12" cy="15" r="1" /><circle cx="16" cy="15" r="1" /></svg>
    case 'note': return <svg {...p}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></svg>
    case 'mic': return <svg {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>
    case 'repeat': return <svg {...p}><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></svg>
    case 'tick': return <svg {...p} width={14} height={14} strokeWidth={3}><path d="M5 12l5 5 9-10" /></svg>
  }
}
