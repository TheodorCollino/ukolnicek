import { googleFetch } from './drive'

/*
 * Kontakty Google pro Asistenta. Úkolníček je jen přečte a uloží do složky Ukolnicek jako ukolnicek-kontakty.json,
 * v Kontaktech Google nic nemění a sám je nikde neukazuje.
 */

export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly'
export const CONTACTS_FILE = 'ukolnicek-kontakty.json'
/** jak často kontakty číst znovu; po chybě dřív */
const EVERY = 6 * 3600e3, RETRY = 30 * 60e3

export interface Contact { jmeno: string; maily: string[]; telefony: string[]; firma?: string; role?: string }

const unique = (l: unknown[]) => [...new Set(l.map(v => String(v ?? '').trim()).filter(Boolean))]

/** Převede záznamy People API; kontakt bez mailu i telefonu vynechá. */
export function mapContacts(people: any[]): Contact[] {
  const out: Contact[] = []
  for (const p of people) {
    const maily = unique((p.emailAddresses ?? []).map((e: any) => e.value))
    const telefony = unique((p.phoneNumbers ?? []).map((t: any) => t.value))
    if (!maily.length && !telefony.length) continue
    const org = (p.organizations ?? [])[0] ?? {}
    const firma = unique([org.name])[0], role = unique([org.title])[0]
    const jmeno = unique([(p.names ?? [])[0]?.displayName])[0] ?? firma ?? maily[0] ?? telefony[0]
    out.push({ jmeno, maily, telefony, ...(firma ? { firma } : {}), ...(role ? { role } : {}) })
  }
  return out.sort((a, b) => a.jmeno.localeCompare(b.jmeno, 'cs'))
}

export async function fetchContacts(): Promise<Contact[]> {
  const people: any[] = []
  let page = ''
  do {
    const q = new URLSearchParams({ personFields: 'names,emailAddresses,phoneNumbers,organizations', pageSize: '1000', ...(page ? { pageToken: page } : {}) })
    const j = await (await googleFetch('https://people.googleapis.com/v1/people/me/connections?' + q, {}, 'Kontakty Google')).json()
    people.push(...(j.connections ?? []))
    page = j.nextPageToken ?? ''
  } while (page)
  return mapContacts(people)
}

export const buildContactsFile = (kontakty: Contact[], at = new Date().toISOString()) =>
  JSON.stringify({ aplikace: 'ukolnicek', verze_formatu: 1, vygenerovano: at, kontakty })

/** Srozumitelný důvod, proč Google kontakty nevydal. */
export function contactsError(e: unknown): string {
  const m = (e as Error).message
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(m)) return 'Kontakty Google: v Google Cloud ještě není zapnuté People API.'
  if (/insufficient|SCOPE/i.test(m)) return 'Kontakty Google: chybí povolení číst kontakty. V Nastavení klikni na „Připojit Kontakty Google“ a v okně Googlu čtení kontaktů zaškrtni.'
  return m
}

export interface ContactsRun { at: number; ok: boolean }
export const contactsDue = (last: ContactsRun | null, now = Date.now()) => !last || now - last.at > (last.ok ? EVERY : RETRY)
