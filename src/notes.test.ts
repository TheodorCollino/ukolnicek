import { expect, it } from 'vitest'
import { emptyDB } from './model'
import { newTask } from './importers'
import { attachmentKind, importNotes, noteSections, noteTasks, parseInline, parseMarkdown, preview, searchNotes, toggleCheckbox } from './notes'
import { mergeDB } from './drive'
import { applyRemote } from './cloudsync'

const file = (over: object = {}, zmeneno = '2026-12-04T21:00:00+01:00') => JSON.stringify({
  aplikace: 'claude', verze_formatu: 1, vygenerovano: zmeneno,
  poznamky: [{ id: 'rm-2026-12-04-porada', nazev: 'Porada Tesco', datum: '2026-12-04', text: '# Porada\n- [ ] objednat jeřáb\n- hotovo', zdroj: 'reMarkable', rezim: 'pracovni', stitky: ['porada'], zmeneno, ukoly: ['t1'], ...over }],
})

it('načte poznámky se stejným id na všech zařízeních a neduplikuje', () => {
  const a = emptyDB(), b = emptyDB()
  expect(importNotes(a, file(), 'poznamky-claude-2026-12-04.json').added).toBe(1)
  importNotes(b, file())
  expect(a.notes).toEqual(b.notes)
  expect(importNotes(a, file()).added).toBe(0)
  expect(a.notes![0]).toMatchObject({ id: 'note:claude:rm-2026-12-04-porada', mode: 'work', origin: 'reMarkable', date: '2026-12-04' })
})

it('novější přepis přepíše poznámku, ale ne tu upravenou v Úkolníčku', () => {
  const db = emptyDB()
  importNotes(db, file())
  importNotes(db, file({ text: 'nový text' }, '2026-12-05T08:00:00+01:00'))
  expect(db.notes![0].body).toBe('nový text')
  db.notes![0].body = 'moje úprava'; db.notes![0].updatedAt = '2026-12-05T09:00:00Z'
  importNotes(db, file({ text: 'ještě novější' }, '2026-12-05T10:00:00+01:00'))
  expect(db.notes![0].body).toBe('moje úprava')
  importNotes(db, file({ stav: 'smazano' }, '2026-12-06T10:00:00+01:00'))
  expect(db.notes![0].deleted).toBe(true)
})

it('archiv, režim, hledání a navázané úkoly', () => {
  const db = emptyDB()
  importNotes(db, file())
  importNotes(db, JSON.stringify({ aplikace: 'claude', poznamky: [{ id: 'x', nazev: 'Nákup domů', text: 'mléko', rezim: 'osobni', stav: 'archiv', datum: '2026-12-01' }] }))
  expect(noteSections(db, 'work').active.map(n => n.title)).toEqual(['Porada Tesco'])
  expect(noteSections(db, 'personal').archived.map(n => n.title)).toEqual(['Nákup domů'])
  expect(noteSections(db, 'both').active.length + noteSections(db, 'both').archived.length).toBe(2)
  expect(searchNotes(db, 'both', 'jerab').map(n => n.title)).toEqual(['Porada Tesco'])
  db.tasks.push(newTask({ title: 'Objednat jeřáb', listId: 'inbox', source: 'feed', externalId: 'feed:claude:t1' }))
  expect(noteTasks(db, db.notes![0]).map(t => t.title)).toEqual(['Objednat jeřáb'])
})

it('vadný soubor ohlásí chybu', () => {
  expect(() => importNotes(emptyDB(), '{', 'poznamky-x.json')).toThrow(/neplatný JSON/)
  expect(() => importNotes(emptyDB(), '{"ukoly":[]}', 'poznamky-x.json')).toThrow(/poznamky/)
})

it('Markdown: nadpisy, odrážky, zaškrtávátka, citace, kód, vlastnosti Obsidianu', () => {
  const md = '---\ntags: x\n---\n# Nadpis\nText **tučně** a [[Stránka|odkaz]]\n\n- [ ] úkol\n- [x] hotovo\n  - vnořené\n1. první\n> citace\n```\nkód\n```\n---'
  const b = parseMarkdown(md)
  expect(b.map(x => x.t)).toEqual(['h', 'p', 'list', 'list', 'quote', 'code', 'hr'])
  const l = b[2] as Extract<typeof b[number], { t: 'list' }>
  expect(l.items.map(i => [i.check, i.indent, i.line])).toEqual([[false, 0, 6], [true, 0, 7], [undefined, 1, 8]])
  expect(toggleCheckbox(md, 6).split("\n")[6]).toBe('- [x] úkol')
  expect(parseInline('viz https://a.cz/x. a [ok](javascript:alert(1))')).toEqual([
    { t: 'text', v: 'viz ' }, { t: 'a', v: 'https://a.cz/x', href: 'https://a.cz/x' }, { t: 'text', v: '. a ok)' },
  ])
  expect(preview('# Porada\n- [ ] objednat **jeřáb**')).toBe('Porada objednat jeřáb')
})

it('poznámky se slučují na Disku i v cloudu', () => {
  const a = emptyDB(), b = emptyDB()
  importNotes(a, file())
  expect(mergeDB(b, a).notes!.length).toBe(1)
  expect(applyRemote(b, 'notes', a.notes!)!.notes!.length).toBe(1)
})

it('původní stránka z reMarkablu a novější přepis u upravené poznámky', () => {
  const db = emptyDB()
  importNotes(db, file({ prilohy: [{ soubor: 'kd-tesco-2026-12-04.pdf', nazev: 'Strana 1' }, { drive_id: 'abc' }, {}] }))
  expect(db.notes![0].attachments).toEqual([{ name: 'kd-tesco-2026-12-04.pdf', title: 'Strana 1' }, { driveId: 'abc' }])
  expect(attachmentKind(db.notes![0].attachments![0])).toBe('pdf')
  expect(attachmentKind({ name: 'a.PNG' })).toBe('image')
  db.notes![0].body = 'moje'; db.notes![0].updatedAt = '2026-12-05T09:00:00Z'
  importNotes(db, file({ text: 'přibyl text', prilohy: [{ soubor: 'kd-v2.pdf' }] }, '2026-12-05T22:00:00+01:00'))
  expect(db.notes![0].body).toBe('moje')
  expect(db.notes![0].incoming).toMatchObject({ body: 'přibyl text' })
  expect(db.notes![0].attachments).toEqual([{ name: 'kd-v2.pdf' }])
  // bez úprav v Úkolníčku se poznámka prostě aktualizuje
  const b = emptyDB()
  importNotes(b, file())
  importNotes(b, file({ text: 'přibyl text' }, '2026-12-05T22:00:00+01:00'))
  expect(b.notes![0].body).toBe('přibyl text')
  expect(b.notes![0].incoming).toBeUndefined()
})
