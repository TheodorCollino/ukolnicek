import { googleFetch } from './drive'
import { getPref, setPref } from './store'

/*
 * Údaje do pravého horního rohu: kdo má dnes svátek (český občanský kalendář),
 * státní a ostatní svátky ČR a narozeniny z Google Kalendáře.
 * Jmeniny podle balíčku namedays-cs (MIT, Roman Ožana), zabudované přímo – bez serveru.
 */

export const NAMEDAYS: Record<string, string> = {
  '01-02': 'Karina',
  '01-03': 'Radmila a Radomil',
  '01-04': 'Diana',
  '01-05': 'Dalimil',
  '01-06': 'Kašpar, Melichar a Baltazar',
  '01-07': 'Vilma',
  '01-08': 'Čestmír',
  '01-09': 'Vladan a Valtr',
  '01-10': 'Břetislav',
  '01-11': 'Bohdana',
  '01-12': 'Pravoslav',
  '01-13': 'Edita',
  '01-14': 'Radovan',
  '01-15': 'Alice',
  '01-16': 'Ctirad',
  '01-17': 'Drahoslav',
  '01-18': 'Vladislav a Vladislava',
  '01-19': 'Doubravka',
  '01-20': 'Ilona a Sebastián',
  '01-21': 'Běla',
  '01-22': 'Slavomír a Slavomíra',
  '01-23': 'Zdeněk',
  '01-24': 'Milena',
  '01-25': 'Miloš',
  '01-26': 'Zora',
  '01-27': 'Ingrid',
  '01-28': 'Otýlie',
  '01-29': 'Zdislava',
  '01-30': 'Robin a Erna',
  '01-31': 'Marika a Spytihněv',
  '02-01': 'Hynek',
  '02-02': 'Nela',
  '02-03': 'Blažej',
  '02-04': 'Jarmila',
  '02-05': 'Dobromila',
  '02-06': 'Vanda',
  '02-07': 'Veronika',
  '02-08': 'Milada',
  '02-09': 'Apolena',
  '02-10': 'Mojmír',
  '02-11': 'Božena',
  '02-12': 'Slavěna a Slávka',
  '02-13': 'Věnceslav a Věnceslava',
  '02-14': 'Valentýn a Valentýna',
  '02-15': 'Jiřina',
  '02-16': 'Ljuba',
  '02-17': 'Miloslava',
  '02-18': 'Gizela',
  '02-19': 'Patrik',
  '02-20': 'Oldřich',
  '02-21': 'Lenka a Eleonora',
  '02-22': 'Petr',
  '02-23': 'Svatopluk',
  '02-24': 'Matěj a Matyáš',
  '02-25': 'Liliana',
  '02-26': 'Dorota',
  '02-27': 'Alexandr',
  '02-28': 'Lumír',
  '02-29': 'Horymír',
  '03-01': 'Bedřich a Bedřiška',
  '03-02': 'Anežka',
  '03-03': 'Kamil a Kunhuta',
  '03-04': 'Stela',
  '03-05': 'Kazimír',
  '03-06': 'Miroslav',
  '03-07': 'Tomáš',
  '03-08': 'Gabriela a Zoltán',
  '03-09': 'Františka',
  '03-10': 'Viktorie',
  '03-11': 'Anděla',
  '03-12': 'Řehoř',
  '03-13': 'Růžena',
  '03-14': 'Rút a Matylda',
  '03-15': 'Ida',
  '03-16': 'Elena a Herbert',
  '03-17': 'Vlastimil a Vlastimila',
  '03-18': 'Eduard',
  '03-19': 'Josef a Josefa',
  '03-20': 'Světlana',
  '03-21': 'Radek',
  '03-22': 'Leona, Leontina a Lea',
  '03-23': 'Ivona',
  '03-24': 'Gabriel',
  '03-25': 'Marián',
  '03-26': 'Emanuel',
  '03-27': 'Dita',
  '03-28': 'Soňa',
  '03-29': 'Taťána',
  '03-30': 'Arnošt a Ernest',
  '03-31': 'Kvido',
  '04-01': 'Hugo',
  '04-02': 'Erika',
  '04-03': 'Richard',
  '04-04': 'Ivana',
  '04-05': 'Miroslava a Mirka',
  '04-06': 'Vendula a Venuše',
  '04-07': 'Heřman a Hermína',
  '04-08': 'Ema',
  '04-09': 'Dušan',
  '04-10': 'Darja',
  '04-11': 'Izabela',
  '04-12': 'Julius',
  '04-13': 'Aleš',
  '04-14': 'Vincenc',
  '04-15': 'Anastázie',
  '04-16': 'Irena a Bernadeta',
  '04-17': 'Rudolf',
  '04-18': 'Valérie',
  '04-19': 'Rostislav',
  '04-20': 'Marcela',
  '04-21': 'Alexandra',
  '04-22': 'Evženie',
  '04-23': 'Vojtěch',
  '04-24': 'Jiří',
  '04-25': 'Marek',
  '04-26': 'Oto',
  '04-27': 'Jaroslav',
  '04-28': 'Vlastislav',
  '04-29': 'Robert',
  '04-30': 'Blahoslav',
  '05-02': 'Zikmund',
  '05-03': 'Alexej a Alex',
  '05-04': 'Květoslav',
  '05-05': 'Klaudie',
  '05-06': 'Radoslav',
  '05-07': 'Stanislav',
  '05-09': 'Ctibor',
  '05-10': 'Blažena',
  '05-11': 'Svatava',
  '05-12': 'Pankrác',
  '05-13': 'Servác',
  '05-14': 'Bonifác',
  '05-15': 'Žofie a Sofie',
  '05-16': 'Přemysl',
  '05-17': 'Aneta',
  '05-18': 'Nataša',
  '05-19': 'Ivo',
  '05-20': 'Zbyšek',
  '05-21': 'Monika',
  '05-22': 'Emil',
  '05-23': 'Vladimír a Vladimíra',
  '05-24': 'Jana a Vanesa',
  '05-25': 'Viola',
  '05-26': 'Filip',
  '05-27': 'Valdemar',
  '05-28': 'Vilém',
  '05-29': 'Maxmilián a Maxim',
  '05-30': 'Ferdinand',
  '05-31': 'Kamila',
  '06-01': 'Laura',
  '06-02': 'Jarmil',
  '06-03': 'Tamara a Kevin',
  '06-04': 'Dalibor',
  '06-05': 'Dobroslav a Dobroslava',
  '06-06': 'Norbert',
  '06-07': 'Iveta a Slavoj',
  '06-08': 'Medard',
  '06-09': 'Stanislava',
  '06-10': 'Gita a Margita',
  '06-11': 'Bruno',
  '06-12': 'Antonie',
  '06-13': 'Antonín',
  '06-14': 'Roland a Herta',
  '06-15': 'Vít',
  '06-16': 'Zbyněk',
  '06-17': 'Adolf',
  '06-18': 'Milan a Milana',
  '06-19': 'Leoš a Leo',
  '06-20': 'Květa a Květuše',
  '06-21': 'Alois a Aloisie',
  '06-22': 'Pavla',
  '06-23': 'Zdeňka',
  '06-24': 'Jan',
  '06-25': 'Ivan',
  '06-26': 'Adriana a Adrian',
  '06-27': 'Ladislav a Ladislava',
  '06-28': 'Lubomír',
  '06-29': 'Petr a Pavel',
  '06-30': 'Šárka',
  '07-01': 'Jaroslava',
  '07-02': 'Patricie',
  '07-03': 'Radomír a Radomíra',
  '07-04': 'Prokop',
  '07-05': 'Cyril a Metoděj',
  '07-07': 'Bohuslava',
  '07-08': 'Nora',
  '07-09': 'Drahoslava a Drahuše',
  '07-10': 'Libuše a Amálie',
  '07-11': 'Olga a Helga',
  '07-12': 'Bořek',
  '07-13': 'Markéta',
  '07-14': 'Karolína',
  '07-15': 'Jindřich',
  '07-16': 'Luboš',
  '07-17': 'Martina',
  '07-18': 'Drahomíra a Drahomír',
  '07-19': 'Čeněk',
  '07-20': 'Ilja',
  '07-21': 'Vítězslav a Vítězslava',
  '07-22': 'Magdaléna a Magda',
  '07-23': 'Libor',
  '07-24': 'Kristýna',
  '07-25': 'Jakub',
  '07-26': 'Anna a Anita',
  '07-27': 'Věroslav',
  '07-28': 'Viktor a Alina',
  '07-29': 'Marta',
  '07-30': 'Bořivoj',
  '07-31': 'Ignác',
  '08-01': 'Oskar',
  '08-02': 'Gustav',
  '08-03': 'Miluše',
  '08-04': 'Dominik a Dominika',
  '08-05': 'Kristián',
  '08-06': 'Oldřiška',
  '08-07': 'Lada',
  '08-08': 'Soběslav',
  '08-09': 'Roman',
  '08-10': 'Vavřinec',
  '08-11': 'Zuzana',
  '08-12': 'Klára',
  '08-13': 'Alena',
  '08-14': 'Alan',
  '08-15': 'Hana',
  '08-16': 'Jáchym',
  '08-17': 'Petra',
  '08-18': 'Helena a Jelena',
  '08-19': 'Ludvík',
  '08-20': 'Bernard',
  '08-21': 'Johana',
  '08-22': 'Bohuslav',
  '08-23': 'Sandra',
  '08-24': 'Bartoloměj',
  '08-25': 'Radim',
  '08-26': 'Luděk',
  '08-27': 'Otakar',
  '08-28': 'Augustýn',
  '08-29': 'Evelína',
  '08-30': 'Vladěna',
  '08-31': 'Pavlína',
  '09-01': 'Linda a Samuel',
  '09-02': 'Adéla',
  '09-03': 'Bronislav a Bronislava',
  '09-04': 'Jindřiška a Rozálie',
  '09-05': 'Boris',
  '09-06': 'Boleslav',
  '09-07': 'Regína',
  '09-08': 'Mariana',
  '09-09': 'Daniela',
  '09-10': 'Irma',
  '09-11': 'Denisa a Denis',
  '09-12': 'Marie',
  '09-13': 'Lubor',
  '09-14': 'Radka',
  '09-15': 'Jolana',
  '09-16': 'Ludmila a Lidmila',
  '09-17': 'Naděžda a Naďa',
  '09-18': 'Kryštof',
  '09-19': 'Zita',
  '09-20': 'Oleg',
  '09-21': 'Matouš',
  '09-22': 'Darina',
  '09-23': 'Berta',
  '09-24': 'Jaromír a Jaromíra',
  '09-25': 'Zlata a Zlatuše',
  '09-26': 'Andrea',
  '09-27': 'Jonáš',
  '09-28': 'Václav a Václava',
  '09-29': 'Michal a Michael',
  '09-30': 'Jeroným a Ráchel',
  '10-01': 'Igor',
  '10-02': 'Olívie a Oliver',
  '10-03': 'Bohumil',
  '10-04': 'František',
  '10-05': 'Eliška',
  '10-06': 'Hanuš',
  '10-07': 'Justýna',
  '10-08': 'Věra',
  '10-09': 'Štefan a Sára',
  '10-10': 'Marina',
  '10-11': 'Andrej',
  '10-12': 'Marcel',
  '10-13': 'Renáta',
  '10-14': 'Agáta',
  '10-15': 'Tereza a Terezie',
  '10-16': 'Havel a Galina',
  '10-17': 'Hedvika',
  '10-18': 'Lukáš',
  '10-19': 'Michaela a Michala',
  '10-20': 'Vendelín',
  '10-21': 'Brigita',
  '10-22': 'Sabina',
  '10-23': 'Teodor',
  '10-24': 'Nina',
  '10-25': 'Beáta',
  '10-26': 'Erik',
  '10-27': 'Šarlota a Zoe',
  '10-28': 'Jidáš a Alfréd',
  '10-29': 'Silvie a Sylva',
  '10-30': 'Tadeáš',
  '10-31': 'Štěpánka',
  '11-01': 'Felix',
  '11-02': 'Tobiáš',
  '11-03': 'Hubert',
  '11-04': 'Karel a Karla',
  '11-05': 'Miriam',
  '11-06': 'Liběna a Leonard',
  '11-07': 'Saskie',
  '11-08': 'Bohumír a Bohumíra',
  '11-09': 'Bohdan',
  '11-10': 'Evžen',
  '11-11': 'Martin',
  '11-12': 'Benedikt',
  '11-13': 'Tibor',
  '11-14': 'Sáva',
  '11-15': 'Leopold',
  '11-16': 'Otmar',
  '11-17': 'Mahulena a Gertruda',
  '11-18': 'Romana',
  '11-19': 'Alžběta',
  '11-20': 'Nikola',
  '11-21': 'Albert',
  '11-22': 'Cecílie',
  '11-23': 'Klement',
  '11-24': 'Emílie',
  '11-25': 'Kateřina',
  '11-26': 'Artur',
  '11-27': 'Xenie',
  '11-28': 'René',
  '11-29': 'Zina',
  '11-30': 'Ondřej',
  '12-01': 'Iva',
  '12-02': 'Blanka',
  '12-03': 'Svatoslav',
  '12-04': 'Barbora',
  '12-05': 'Jitka',
  '12-06': 'Mikuláš',
  '12-07': 'Ambrož a Benjamín',
  '12-08': 'Květoslava',
  '12-09': 'Vratislav',
  '12-10': 'Julie',
  '12-11': 'Dana a Danuše',
  '12-12': 'Simona',
  '12-13': 'Lucie',
  '12-14': 'Lýdie',
  '12-15': 'Radana a Radan',
  '12-16': 'Albína',
  '12-17': 'Daniel',
  '12-18': 'Miloslav',
  '12-19': 'Ester',
  '12-20': 'Dagmar',
  '12-21': 'Natálie',
  '12-22': 'Šimon',
  '12-23': 'Vlasta',
  '12-24': 'Adam a Eva',
  '12-26': 'Štěpán',
  '12-27': 'Žaneta',
  '12-28': 'Bohumila',
  '12-29': 'Judita',
  '12-30': 'David',
  '12-31': 'Silvestr',
}

const pad = (n: number) => String(n).padStart(2, '0')
const key = (d: Date) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const nameDay = (d: Date): string | undefined => NAMEDAYS[key(d)]

/** Velikonoční neděle (gregoriánský kalendář, anonymní algoritmus). */
export function easterSunday(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(y, month - 1, day)
}

const FIXED: Record<string, string> = {
  '01-01': 'Nový rok · Den obnovy samostatného českého státu',
  '05-01': 'Svátek práce',
  '05-08': 'Den vítězství',
  '07-05': 'Den slovanských věrozvěstů Cyrila a Metoděje',
  '07-06': 'Den upálení mistra Jana Husa',
  '09-28': 'Den české státnosti',
  '10-28': 'Den vzniku samostatného československého státu',
  '11-17': 'Den boje za svobodu a demokracii',
  '12-24': 'Štědrý den',
  '12-25': '1. svátek vánoční',
  '12-26': '2. svátek vánoční',
}

/** Státní nebo ostatní svátek ČR (dny pracovního klidu). */
export function holiday(d: Date): string | undefined {
  const f = FIXED[key(d)]
  if (f) return f
  const e = easterSunday(d.getFullYear())
  const same = (x: Date) => x.getMonth() === d.getMonth() && x.getDate() === d.getDate()
  if (same(new Date(e.getFullYear(), e.getMonth(), e.getDate() - 2))) return 'Velký pátek'
  if (same(new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1))) return 'Velikonoční pondělí'
  return undefined
}

/* ---------- narozeniny z Google Kalendáře ---------- */

const CAL = 'https://www.googleapis.com/calendar/v3'

/** „Narozeniny: Jan Novák“, „Jan Novák – narozeniny“, „Jan Novák's birthday“ → „Jan Novák“ */
export function birthdayName(title: string): string {
  const t = title
    .replace(/(['’]s)?\s*birthday/i, ' ')
    .replace(/\b(má\s+)?narozeniny\b/i, ' ')
    .replace(/^[\s:–—-]+|[\s:–—-]+$/g, '')
    .replace(/\s+/g, ' ')
  return t.trim() || title.trim()
}

const isBirthdayTitle = (t: string) => /narozenin|birthday/i.test(t)

const dayRange = (d: Date) => {
  const a = new Date(d); a.setHours(0, 0, 0, 0)
  const b = new Date(a); b.setDate(b.getDate() + 1)
  return { a, b }
}

/**
 * Dnešní narozeniny: události typu „birthday“ v hlavním kalendáři (Google je tam od 2024
 * přidává z Kontaktů), starý kalendář „Narozeniny“ z Kontaktů a události s „narozeniny“ v názvu.
 */
export async function fetchBirthdays(d: Date): Promise<string[]> {
  const { a, b } = dayRange(d)
  const q = `timeMin=${encodeURIComponent(a.toISOString())}&timeMax=${encodeURIComponent(b.toISOString())}&singleEvents=true&maxResults=50`
  const names = new Set<string>()
  const add = (items: any[], all: boolean) => {
    for (const e of items ?? []) {
      if (e.status === 'cancelled') continue
      const title = String(e.summary || '')
      if (all || e.eventType === 'birthday' || isBirthdayTitle(title)) names.add(birthdayName(title))
    }
  }
  const cl = await (await googleFetch(`${CAL}/users/me/calendarList?maxResults=250`, {}, 'Kalendář')).json()
  const cals: any[] = cl.items ?? []
  try {
    const j = await (await googleFetch(`${CAL}/calendars/primary/events?${q}&eventTypes=birthday`, {}, 'Kalendář')).json()
    add(j.items, true)
  } catch { /* starší účty bez eventTypes */ }
  for (const c of cals) {
    const contacts = /#contacts@group\.v\.calendar\.google\.com$/.test(c.id)
    if (!contacts && (c.selected === false || c.hidden)) continue
    try {
      const j = await (await googleFetch(`${CAL}/calendars/${encodeURIComponent(c.id)}/events?${q}`, {}, 'Kalendář')).json()
      add(j.items, contacts)
    } catch { /* kalendář bez přístupu přeskočit */ }
  }
  return [...names].filter(Boolean).sort((x, y) => x.localeCompare(y, 'cs'))
}

type Cache = { day: string; names: string[]; at: number }
const ymd = (d: Date) => `${d.getFullYear()}-${key(d)}`

export const cachedBirthdays = (d: Date): string[] => {
  const c = getPref<Cache | null>('bday-cache', null)
  return c && c.day === ymd(d) ? c.names : []
}

/** Načte narozeniny, nejvýš jednou za hodinu (výsledek se pamatuje pro offline). */
export async function loadBirthdays(d: Date, force = false): Promise<string[]> {
  const c = getPref<Cache | null>('bday-cache', null)
  if (!force && c && c.day === ymd(d) && Date.now() - c.at < 3600_000) return c.names
  const names = await fetchBirthdays(d)
  setPref('bday-cache', { day: ymd(d), names, at: Date.now() })
  return names
}
