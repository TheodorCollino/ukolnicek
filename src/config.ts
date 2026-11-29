/** OAuth klient typu „Webová aplikace“ z Google Cloud Console. Prázdné = synchronizace vypnutá. */
export const GOOGLE_CLIENT_ID = '526067308295-4fp9jvlr2em41f1agspj0ctjg3r7ui5r.apps.googleusercontent.com'

/** ID aplikace (klienta) z registrace u Microsoftu (Entra, osobní účty). Prázdné = Outlook vypnutý. */
export const MS_CLIENT_ID = ''

/** Hledání v poště (artifact v claude.ai). Úkol se tam otevře s hledaným výrazem v #q=… */
export const MAILSEARCH_URL = 'https://claude.ai/artifact/XtgrBukHFt7ckCcASomxaL'

/** Odkaz do Hledání v poště s předvyplněným výrazem (název úkolu bez štítků a předpon Re:/Fwd:). */
export function mailSearchUrl(title: string): string {
  const q = title.replace(/#\S+/g, ' ').replace(/!\d/g, ' ').replace(/^(\s*(re|fw|fwd|odp|tr)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim()
  return q ? `${MAILSEARCH_URL}#q=${encodeURIComponent(q)}` : MAILSEARCH_URL
}
