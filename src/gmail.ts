import { DB } from './model'
import { newTask } from './importers'
import { googleFetch } from './drive'

/*
 * E-maily jako úkoly: zpráva se štítkem "Ukolnicek" v Gmailu = úkol v seznamu "Z e-mailu".
 * Štítek přidává filtr v Gmailu (např. na adresu s +ukol), takže stačí e-mail přeposlat z Outlooku.
 * Úkolníček poštu jen čte, nic v ní nemění.
 */

const GM = 'https://gmail.googleapis.com/gmail/v1/users/me'
const gm = (path: string) => googleFetch(GM + path, {}, 'Gmail')
export const MAIL_LIST_ID = 'gmail:ukolnicek'

export function cleanSubject(s: string) {
  return s.replace(/^(\s*(fwd?|fw|tr|wg|př|přep|re|odp|aw)\s*:\s*)+/i, '').trim() || '(bez předmětu)'
}

export async function syncMail(db: DB): Promise<number> {
  const labels = (await (await gm('/labels')).json()).labels ?? []
  const label = labels.find((l: any) => /^[uú]kol[nň][ií][cč]ek$/i.test(l.name))
  if (!label) throw new Error('Gmail: chybí štítek „Ukolnicek“. Založ ho filtrem podle návodu v Nastavení.')
  const j = await (await gm(`/messages?labelIds=${label.id}&maxResults=50`)).json()
  const known = new Set(db.tasks.map(t => t.id))
  let added = 0
  for (const m of j.messages ?? []) {
    const id = 'gmail:' + m.id
    if (known.has(id)) continue
    const x = await (await gm(`/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`)).json()
    const h = (n: string) => x.payload?.headers?.find((y: any) => y.name.toLowerCase() === n)?.value ?? ''
    if (!db.lists.some(l => l.id === MAIL_LIST_ID)) {
      db.lists.push({ id: MAIL_LIST_ID, name: 'Z e-mailu', color: '#C2410C', mode: 'both', source: 'gmail', externalId: MAIL_LIST_ID, order: db.lists.length, updatedAt: new Date().toISOString() })
    }
    const snippet = String(x.snippet ?? '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    db.tasks.push(newTask({
      id, title: cleanSubject(h('subject')), notes: snippet, listId: MAIL_LIST_ID,
      source: 'gmail', externalId: id, origin: 'E-mail',
      link: `https://mail.google.com/mail/u/0/#all/${m.id}`,
      ...(x.internalDate ? { createdAt: new Date(Number(x.internalDate)).toISOString() } : {}),
    }))
    added++
  }
  return added
}
