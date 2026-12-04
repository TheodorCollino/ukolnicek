import { firstOnOrAfter, formatRule, Rule, WD } from './repeat'
/**
 * Rozpozná z českého textu termín, čas, prioritu a štítky.
 * "Zavolat účetní zítra v 9", "Faktura Enesa do 5. 12. !3 #fakturace", "Porada v pondělí v 8:30".
 */
export interface Parsed {
  title: string
  due?: Date
  hasTime: boolean
  priority: number
  tags: string[]
  /** pravidlo opakování (RRULE), např. z „každé pondělí“ */
  repeat?: string
}

const WEEKDAYS: [string, number][] = [
  ['pondělí', 1], ['pondělka', 1], ['úterý', 2], ['úterka', 2], ['středu', 3], ['středa', 3], ['středy', 3],
  ['čtvrtek', 4], ['čtvrtka', 4], ['pátek', 5], ['pátku', 5], ['sobotu', 6], ['sobota', 6], ['soboty', 6],
  ['neděli', 0], ['neděle', 0],
]

/** "na dnešek", "do zítřka", "dnes" … předložka se odebere s výrazem */
const PREP = '(?:(?:na|do|pro|k|ke|od|v|ve)\\s+)?'
const RELATIVE: [string, number][] = [
  ['pozítří', 2], ['pozítřka', 2], ['pozítřek', 2],
  ['zítra', 1], ['zítřek', 1], ['zítřka', 1], ['zejtra', 1],
  ['dnes', 0], ['dneska', 0], ['dnešek', 0], ['dneška', 0], ['dnešní\\s+den', 0], ['hned', 0],
]

// Hranice slova, která funguje i s diakritikou.
const B = '(?:^|\\s)'
const E = '(?=\\s|$)'

function startOfDay(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x }

export function parseQuickAdd(input: string, now = new Date()): Parsed {
  let text = input
  const tags: string[] = []
  let priority = 0
  let day: Date | undefined
  let hour: number | undefined
  let minute = 0
  const today = startOfDay(now)

  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = text.match(re)
    if (m) text = text.replace(re, ' ')
    return m
  }

  // štítky
  text = text.replace(new RegExp(B + '#([\\p{L}\\p{N}_-]+)', 'gu'), (_, t) => { tags.push(t); return ' ' })

  // priorita !1..!3
  let m = take(new RegExp(B + '!([0-3])' + E, 'u'))
  if (m) priority = Number(m[1])

  // opakování (dřív než dny v týdnu: „každé pondělí“)
  const repeat = takeRepeat(take)

  // čas
  m = take(new RegExp(B + '(?:v|ve)\\s+(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s?(?:h|hod|hodin))?' + E, 'iu'))
  if (!m) m = take(new RegExp(B + '(?:na|od|do)\\s+(\\d{1,2})(?::(\\d{2})|\\s?(?:h|hod|hodin))' + E, 'iu'))
  if (!m) m = take(new RegExp(B + '(\\d{1,2}):(\\d{2})' + E, 'u'))
  if (!m) m = take(new RegExp(B + '(\\d{1,2})\\s?(?:h|hod)' + E, 'u'))
  if (m && Number(m[1]) < 24) { hour = Number(m[1]); minute = Number(m[2] ?? 0) }
  // části dne, když chybí přesný čas
  for (const [w, h] of [['ráno', 8], ['dopoledne', 10], ['v\\s+poledne', 12], ['odpoledne', 14], ['večer', 18]] as const) {
    if (take(new RegExp(B + w + E, 'iu')) && hour === undefined) { hour = h; minute = 0; break }
  }

  // relativní dny
  for (const [w, off] of RELATIVE) {
    if (take(new RegExp(B + PREP + w + E, 'iu'))) { day = addDays(today, off); break }
  }

  // za 3 dny / za týden / za 2 týdny
  if (!day) {
    m = take(new RegExp(B + 'za\\s+(\\d+|týden|měsíc)\\s*(dny|dní|den|týdny|týdnů|týden)?' + E, 'iu'))
    if (m) {
      const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1
      const unit = (m[2] || m[1]).toLowerCase()
      day = unit.startsWith('měsíc') ? new Date(today.getFullYear(), today.getMonth() + 1, today.getDate())
        : addDays(today, unit.startsWith('týd') ? n * 7 : n)
    }
  }

  // do konce týdne (pátek) / do konce měsíce
  if (!day && take(new RegExp(B + '(?:do\\s+)?konce\\s+týdne' + E, 'iu'))) {
    day = addDays(today, (5 - today.getDay() + 7) % 7)
  }
  if (!day && take(new RegExp(B + '(?:do\\s+)?konce\\s+měsíce' + E, 'iu'))) {
    day = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  }

  // příští týden = pondělí
  if (!day && take(new RegExp(B + PREP + 'příští\\s+týden' + E, 'iu'))) {
    const diff = ((8 - today.getDay()) % 7) || 7
    day = addDays(today, diff)
  }

  // dny v týdnu (v pátek, na pátek, do pátku, příští pátek)
  if (!day) {
    for (const [name, wd] of WEEKDAYS) {
      const mm = take(new RegExp(B + PREP + '(?:příští\\s+)?' + name + E, 'iu'))
      if (mm) {
        const diff = ((wd - today.getDay() + 7) % 7) || 7
        day = addDays(today, diff)
        break
      }
    }
  }

  // datum 5. 12. / 5.12. / 5. 12. 2027
  if (!day) {
    m = take(new RegExp(B + '(?:do\\s+)?(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?:\\s?(\\d{4}))?' + E, 'iu'))
    if (m) {
      let year = m[3] ? Number(m[3]) : today.getFullYear()
      let d = new Date(year, Number(m[2]) - 1, Number(m[1]))
      if (!m[3] && d < today) d = new Date(++year, Number(m[2]) - 1, Number(m[1]))
      day = d
    }
  }

  if (repeat && !day) day = firstOnOrAfter(repeat, today)
  if (hour !== undefined && !day) day = today
  let due: Date | undefined
  if (day) {
    due = new Date(day)
    if (hour !== undefined) due.setHours(hour, minute, 0, 0)
  }

  return { title: text.replace(/\s+/g, ' ').trim(), due, hasTime: hour !== undefined, priority, tags, ...(repeat ? { repeat } : {}) }
}

/* ---------- opakování ---------- */

const DAY_FORMS: [string, number][] = [
  ['pondělí', 1], ['po', 1], ['úterý', 2], ['út', 2], ['středu', 3], ['středa', 3], ['st', 3], ['čtvrtek', 4], ['čt', 4],
  ['pátek', 5], ['pá', 5], ['sobotu', 6], ['sobota', 6], ['so', 6], ['neděli', 0], ['neděle', 0], ['ne', 0],
]
const DAY_RE = DAY_FORMS.map(d => d[0]).join('|')
const NUM: Record<string, number> = { druhý: 2, druhé: 2, druhou: 2, třetí: 3, čtvrtý: 4, čtvrté: 4, čtvrtou: 4 }
const UNIT_RE = '(den|dny|dní|dnů|týden|týdny|týdnů|měsíc|měsíce|měsíců|rok|roky|roků|let)'
const unitFreq = (u: string): Rule['freq'] => /^d/.test(u) ? 'DAILY' : /^t/.test(u) ? 'WEEKLY' : /^m/.test(u) ? 'MONTHLY' : 'YEARLY'

/** „denně“, „každý pracovní den“, „každé pondělí a čtvrtek“, „každé 2 týdny“, „každého 15.“, „ročně“ … */
function takeRepeat(take: (re: RegExp) => RegExpMatchArray | null): string | undefined {
  const K = '(?:každý|každé|každou|každého|každých)\\s+'
  let m: RegExpMatchArray | null
  if (take(new RegExp(B + K + '(?:pracovní|všední)\\s+den' + E, 'iu'))) return formatRule({ freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] })
  m = take(new RegExp(B + K + '((?:' + DAY_RE + ')(?:\\s*(?:,|a|i)\\s*(?:' + DAY_RE + '))*)' + E, 'iu'))
  if (m) {
    const days = [...new Set(m[1].toLowerCase().split(/\s*(?:,|\sa\s|\si\s)\s*/).map(w => DAY_FORMS.find(d => d[0] === w.trim())?.[1]).filter((d): d is number => d !== undefined))]
    if (days.length) return formatRule({ freq: 'WEEKLY', interval: 1, byDay: days.map(d => WD[d]) })
  }
  m = take(new RegExp(B + '(?:každého|každý\\s+měsíc)\\s+(\\d{1,2})\\.' + E, 'iu'))
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) return formatRule({ freq: 'MONTHLY', interval: 1, byMonthDay: Number(m[1]) })
  m = take(new RegExp(B + K + '(?:(\\d{1,2})\\.?|(druhý|druhé|druhou|třetí|čtvrtý|čtvrté|čtvrtou))\\s+' + UNIT_RE + E, 'iu'))
  if (m) {
    const n = m[1] ? Number(m[1]) : NUM[m[2].toLowerCase()]
    if (n >= 1 && n <= 365) return formatRule({ freq: unitFreq(m[3].toLowerCase()), interval: n })
  }
  m = take(new RegExp(B + '(?:(denně|každodenně)|(týdně)|(měsíčně)|(ročně)|' + K + '(den|týden|měsíc|rok))' + E, 'iu'))
  if (m) {
    const freq: Rule['freq'] = m[1] ? 'DAILY' : m[2] ? 'WEEKLY' : m[3] ? 'MONTHLY' : m[4] ? 'YEARLY' : unitFreq(m[5].toLowerCase())
    return formatRule({ freq, interval: 1 })
  }
  return undefined
}
