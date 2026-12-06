import { DB, Task } from './model'

/*
 * Opakované úkoly podobně jako v TickTicku. Pravidlo se ukládá jako RRULE (stejný zápis
 * používá TickTick, takže importované úkoly fungují hned): denně, týdně ve vybrané dny,
 * měsíčně (dne X., n-tý den v týdnu, poslední den), ročně, s vlastním intervalem a koncem.
 *
 * Po dokončení zůstane hotový úkol jako záznam (i v Google Tasks) a vznikne nový úkol
 * s dalším termínem. Id nového výskytu je odvozené z řady a data, takže když dokončení
 * zpracují dvě zařízení najednou (např. odškrtnutí v Google Tasks), vznikne jen jeden.
 */

export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
export interface Rule {
  freq: Freq
  interval: number
  /** týdně: ['MO','WE']; měsíčně: ['2TH'] nebo ['-1FR'] */
  byDay?: string[]
  /** měsíčně/ročně: den v měsíci, -1 = poslední */
  byMonthDay?: number
  /** ročně: měsíc 1–12 */
  byMonth?: number
  /** poslední možný den YYYYMMDD */
  until?: string
  /** zbývající počet výskytů včetně tohoto */
  count?: number
}

export const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
export const WD_SHORT = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so']
const WD_NOM = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota']
const WORKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR']

export function parseRule(s?: string): Rule | null {
  if (!s) return null
  const body = s.replace(/^RRULE:/i, '').trim()
  const kv = new Map(body.split(';').map(p => p.split('=') as [string, string]).filter(([k, v]) => k && v).map(([k, v]) => [k.toUpperCase(), v]))
  const freq = kv.get('FREQ')?.toUpperCase() as Freq
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null
  const r: Rule = { freq, interval: Math.max(1, Number(kv.get('INTERVAL')) || 1) }
  const bd = kv.get('BYDAY')?.toUpperCase().split(',').filter(x => /^-?\d?[A-Z]{2}$/.test(x) && WD.includes(x.slice(-2)))
  if (bd?.length) r.byDay = bd
  const md = Number(kv.get('BYMONTHDAY')?.split(',')[0])
  if (md && md >= -1 && md <= 31) r.byMonthDay = md
  const bm = Number(kv.get('BYMONTH')?.split(',')[0])
  if (bm >= 1 && bm <= 12) r.byMonth = bm
  const until = kv.get('UNTIL')?.match(/^(\d{8})/)?.[1]
  if (until) r.until = until
  const count = Number(kv.get('COUNT'))
  if (count > 0) r.count = count
  return r
}

export function formatRule(r: Rule): string {
  const p = ['FREQ=' + r.freq]
  if (r.interval > 1) p.push('INTERVAL=' + r.interval)
  if (r.byDay?.length) p.push('BYDAY=' + r.byDay.join(','))
  if (r.byMonth) p.push('BYMONTH=' + r.byMonth)
  if (r.byMonthDay) p.push('BYMONTHDAY=' + r.byMonthDay)
  if (r.until) p.push('UNTIL=' + r.until)
  if (r.count) p.push('COUNT=' + r.count)
  return 'RRULE:' + p.join(';')
}

/* ---------- popis pro člověka ---------- */

const UNIT: Record<Freq, [string, string, string]> = {
  DAILY: ['den', 'dny', 'dní'], WEEKLY: ['týden', 'týdny', 'týdnů'], MONTHLY: ['měsíc', 'měsíce', 'měsíců'], YEARLY: ['rok', 'roky', 'let'],
}
const plural = (n: number, f: [string, string, string]) => (n === 1 ? f[0] : n < 5 ? f[1] : f[2])

export function describeRule(s?: string, fromDone?: boolean): string {
  const r = parseRule(s)
  if (!r) return ''
  let out: string
  if (r.freq === 'WEEKLY' && r.interval === 1 && r.byDay?.length === 5 && WORKDAYS.every(d => r.byDay!.includes(d))) out = 'Každý pracovní den'
  else {
    const n = r.interval
    out = n === 1
      ? ({ DAILY: 'Každý den', WEEKLY: 'Každý týden', MONTHLY: 'Každý měsíc', YEARLY: 'Každý rok' } as const)[r.freq]
      : `Každ${n < 5 ? 'é' : 'ých'} ${n} ${plural(n, UNIT[r.freq])}`
    if (r.freq === 'WEEKLY' && r.byDay?.length) out += ' v ' + sortDays(r.byDay).map(d => WD_SHORT[WD.indexOf(d)]).join(', ')
    if (r.freq === 'MONTHLY') {
      const nth = r.byDay?.[0]?.match(/^(-?\d)([A-Z]{2})$/)
      if (nth) out += ', ' + (Number(nth[1]) === -1 ? 'poslední' : nth[1] + '.') + ' ' + WD_NOM[WD.indexOf(nth[2])]
      else if (r.byMonthDay === -1) out += ' poslední den'
      else if (r.byMonthDay) out += ' ' + r.byMonthDay + '.'
    }
    if (r.freq === 'YEARLY' && r.byMonth && r.byMonthDay) out += ` ${r.byMonthDay}. ${r.byMonth}.`
  }
  if (fromDone) out += ' od dokončení'
  if (r.until) out += `, do ${Number(r.until.slice(6, 8))}. ${Number(r.until.slice(4, 6))}. ${r.until.slice(0, 4)}`
  if (r.count) out += `, ještě ${r.count}×`
  return out
}

const sortDays = (ds: string[]) => [...ds].sort((a, b) => ((WD.indexOf(a) + 6) % 7) - ((WD.indexOf(b) + 6) % 7))

/* ---------- výpočet dalšího termínu ---------- */

const sod = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
const withTime = (y: number, m: number, d: number, t: Date) => new Date(y, m, d, t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds())
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** n-tý (1..5, -1 poslední) den v týdnu v měsíci, nebo null */
function nthWeekday(y: number, m: number, n: number, wd: number): number | null {
  if (n > 0) {
    const first = (wd - new Date(y, m, 1).getDay() + 7) % 7 + 1
    const d = first + (n - 1) * 7
    return d <= daysIn(y, m) ? d : null
  }
  const last = daysIn(y, m)
  return last - ((new Date(y, m, last).getDay() - wd + 7) % 7)
}

function monthDays(r: Rule, y: number, m: number, base: Date): number[] {
  const nth = r.byDay?.map(x => x.match(/^(-?\d)([A-Z]{2})$/)).filter(Boolean) as RegExpMatchArray[] | undefined
  if (nth?.length) return nth.map(x => nthWeekday(y, m, Number(x[1]), WD.indexOf(x[2]))).filter((d): d is number => d !== null).sort((a, b) => a - b)
  const want = r.byMonthDay ?? base.getDate()
  // 31. v kratším měsíci = poslední den (praktičtější než měsíc přeskočit)
  return [want === -1 ? daysIn(y, m) : Math.min(want, daysIn(y, m))]
}

/** První výskyt podle pravidla, který je po `base`. Čas dne zůstává z `base`. */
export function nextAfter(r: Rule, base: Date): Date | undefined {
  let next: Date | undefined
  if (r.freq === 'DAILY') next = withTime(base.getFullYear(), base.getMonth(), base.getDate() + r.interval, base)
  else if (r.freq === 'WEEKLY') {
    const days = r.byDay?.filter(d => d.length === 2)
    if (!days?.length) next = withTime(base.getFullYear(), base.getMonth(), base.getDate() + 7 * r.interval, base)
    else {
      const set = new Set(days.map(d => WD.indexOf(d)))
      const monday = sod(base); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
      for (let i = 1; i <= 7 * r.interval + 7; i++) {
        const d = withTime(base.getFullYear(), base.getMonth(), base.getDate() + i, base)
        const week = Math.floor(Math.round((sod(d).getTime() - monday.getTime()) / 864e5) / 7)
        if (set.has(d.getDay()) && week % r.interval === 0) { next = d; break }
      }
    }
  } else if (r.freq === 'MONTHLY') {
    for (let k = 0; k < 120 && !next; k++) {
      const y = base.getFullYear(), m = base.getMonth() + k * r.interval
      const yy = new Date(y, m, 1).getFullYear(), mm = new Date(y, m, 1).getMonth()
      for (const d of monthDays(r, yy, mm, base)) {
        const c = withTime(yy, mm, d, base)
        if (c > base) { next = c; break }
      }
    }
  } else {
    const m = (r.byMonth ?? base.getMonth() + 1) - 1
    const want = r.byMonthDay ?? base.getDate()
    for (let k = 0; k < 10 && !next; k++) {
      const y = base.getFullYear() + k * r.interval
      const c = withTime(y, m, want === -1 ? daysIn(y, m) : Math.min(want, daysIn(y, m)), base)
      if (c > base) next = c
    }
  }
  if (next && r.until && ymd(next).replace(/-/g, '') > r.until) return undefined
  return next
}

/** První termín pro nový opakovaný úkol: dnes, nebo nejbližší den, který pravidlu odpovídá. */
export function firstOnOrAfter(s: string, from: Date): Date | undefined {
  const r = parseRule(s)
  if (!r) return undefined
  const fixedDay = r.byDay?.length || (r.freq === 'MONTHLY' && r.byMonthDay) || (r.freq === 'YEARLY' && r.byMonth)
  if (!fixedDay) return sod(from)
  const yesterday = sod(from); yesterday.setDate(yesterday.getDate() - 1)
  return nextAfter({ ...r, interval: 1, until: undefined }, yesterday)
}

export interface Occurrence { id: string; due: Date; repeat: string }

/**
 * Další výskyt po dokončení úkolu. Počítá se od termínu (nebo od dokončení, když to úkol
 * chce nebo nemá termín). Prošlé výskyty se přeskočí, nový termín je nejdřív dnes.
 */
export function nextOccurrence(t: Task, today = new Date()): Occurrence | null {
  const r = parseRule(t.repeat)
  if (!r || !t.doneAt || (r.count !== undefined && r.count <= 1)) return null
  const done = new Date(t.doneAt)
  const due = t.due ? new Date(t.due) : undefined
  let base: Date
  if (t.repeatFrom === 'done' || !due) {
    base = due && t.hasTime ? withTime(done.getFullYear(), done.getMonth(), done.getDate(), due) : sod(done)
  } else base = due
  const first = nextAfter(r, base)
  if (!first) return null
  let next = first
  for (let i = 0; i < 1000 && sod(next) < sod(today); i++) {
    const n = nextAfter(r, next)
    if (!n) break
    next = n
  }
  const series = t.seriesId ?? t.id
  return { id: `${series}@${ymd(first)}`, due: next, repeat: formatRule(r.count ? { ...r, count: r.count - 1 } : r) }
}

const RECENT = 30 * 864e5

/**
 * Ke každému nedávno dokončenému opakovanému úkolu založí další výskyt (i s podúkoly),
 * pokud ještě neexistuje. Volá se po každé změně dat, takže zachytí odškrtnutí
 * v aplikaci, v Google Tasks i na jiném zařízení. Vrací počet nových úkolů.
 */
export function spawnRepeats(db: DB, today = new Date()): number {
  const nowIso = today.toISOString()
  let ids: Set<string> | undefined
  let added = 0
  for (const t of [...db.tasks]) {
    if (!t.done || !t.repeat || t.deleted || t.parentId || !t.doneAt || t.source === 'feed') continue
    if (today.getTime() - new Date(t.doneAt).getTime() > RECENT) continue
    const occ = nextOccurrence(t, today)
    if (!occ) continue
    ids ??= new Set(db.tasks.map(x => x.id))
    if (ids.has(occ.id)) continue
    const nt: Task = {
      id: occ.id, title: t.title, notes: t.notes, due: occ.due.toISOString(), hasTime: t.hasTime, priority: t.priority,
      done: false, tags: [...t.tags], listId: t.listId, order: t.order, createdAt: nowIso, updatedAt: nowIso, source: 'local',
      repeat: occ.repeat, seriesId: t.seriesId ?? t.id,
      ...(t.repeatFrom ? { repeatFrom: t.repeatFrom } : {}),
      ...(t.mode ? { mode: t.mode } : {}), ...(t.link ? { link: t.link } : {}), ...(t.origin ? { origin: t.origin } : {}),
      ...(t.assignee ? { assignee: t.assignee } : {}),
    }
    db.tasks.push(nt); ids.add(nt.id); added++
    for (const s of db.tasks.filter(x => x.parentId === t.id && !x.deleted)) {
      const sid = `${nt.id}/${s.id}`
      if (ids.has(sid)) continue
      db.tasks.push({ ...s, id: sid, parentId: nt.id, done: false, doneAt: undefined, createdAt: nowIso, updatedAt: nowIso, source: 'local',
        externalId: undefined, mirrorId: undefined, mirrorList: undefined, mirroredAt: undefined, syncedAt: undefined })
      ids.add(sid)
    }
  }
  return added
}
