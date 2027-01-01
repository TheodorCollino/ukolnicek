import { useEffect, useState } from 'react'
import { GOOGLE_CLIENT_ID, MAILSEARCH_URL, MS_CLIENT_ID } from './config'
import { CONTACTS_SCOPE, contactsError, fetchContacts } from './contacts'
import { GMAIL_SCOPE, TASKS_SCOPE, getToken, startAutoSync, syncNow } from './drive'
import { msAccountName, msConnect, msConnected, msDisconnect } from './microsoft'
import { getPref, setPref } from './store'

/** Karty v Nastavení: Google Tasks (Gemini) a Outlook.com (Microsoft To Do). */
export function Connections({ onMessage }: { onMessage: (s: string) => void }) {
  const [, force] = useState(0)
  const [status, setStatus] = useState('')
  const [msUser, setMsUser] = useState('')
  const gOn = getPref('gtasks-connected', false)
  const mOn = msConnected()
  useEffect(() => { if (mOn) msAccountName().then(setMsUser).catch(() => {}) }, [mOn])

  const after = async () => {
    force(x => x + 1)
    setStatus('Synchronizuji…')
    try { const r = await syncNow(); setStatus(r); onMessage(r) } catch (e) { setStatus('Chyba: ' + (e as Error).message) }
    startAutoSync(() => {})
  }
  const connectGoogle = async () => {
    try {
      await getToken(true, TASKS_SCOPE)
      setPref('gtasks-connected', true)
      await after()
    } catch (e) { setStatus('Chyba: ' + (e as Error).message) }
  }
  const mailOn = getPref('gmail-connected', false)
  const connectMail = async () => {
    try {
      await getToken(true, GMAIL_SCOPE)
      setPref('gmail-connected', true)
      await after()
    } catch (e) { setStatus('Chyba: ' + (e as Error).message) }
  }
  const contactsOn = getPref('contacts-connected', false)
  const connectContacts = async () => {
    try {
      await getToken(true, CONTACTS_SCOPE)
      setStatus('Načítám kontakty…')
      await fetchContacts()
      setPref('contacts-run', null)
      setPref('contacts-connected', true)
      await after()
    } catch (e) { setStatus('Chyba: ' + contactsError(e)) }
  }
  const connectMs = async () => {
    try { await msConnect(); await after() } catch (e) { setStatus('Chyba: ' + (e as Error).message) }
  }

  return (
    <>
      <section className="card pad">
        <h3>Google Tasks a Gemini</h3>
        <p className="muted">Úkoly, které zadáš Gemini („přidej úkol…“) nebo v Gmailu, se ukládají do Google Tasks. Úkolníček je odtud načte a odškrtnutí pošle zpátky.</p>
        {!GOOGLE_CLIENT_ID ? <p className="muted">Nejdřív je potřeba nastavit přihlášení Google.</p> : (
          <div className="chips">
            {gOn
              ? <><span className="muted">Připojeno</span><button className="small" onClick={() => { setPref('gtasks-connected', false); force(x => x + 1) }}>Odpojit</button></>
              : <button className="primary small" onClick={connectGoogle}>Připojit Google Tasks</button>}
          </div>
        )}
        {gOn && (
          <label className="checkrow">
            <input type="checkbox" checked={getPref('gtasks-mirror', true)} onChange={e => { setPref('gtasks-mirror', e.target.checked); force(x => x + 1); if (e.target.checked) after() }} />
            <span>Zrcadlit všechny úkoly do Google Tasks, aby je našlo Gemini. Seznamy „Úkolníček · …“ jen čti, změny v nich se nevrací.</span>
          </label>
        )}
      </section>

      <section className="card pad">
        <h3>Úkoly z e-mailu (i z Outlooku)</h3>
        <p className="muted">E-mail přepošli na svou adresu Gmailu s <code>+ukol</code> před zavináčem. Filtr v Gmailu mu dá štítek <b>Ukolnicek</b> a Úkolníček z něj udělá úkol v seznamu „Z e-mailu“. Pošta se nijak nemění.</p>
        {GOOGLE_CLIENT_ID && (
          <div className="chips">
            {mailOn
              ? <><span className="muted">Připojeno</span><button className="small" onClick={() => { setPref('gmail-connected', false); force(x => x + 1) }}>Odpojit</button></>
              : <button className="primary small" onClick={connectMail}>Připojit Gmail</button>}
          </div>
        )}
      </section>

      <section className="card pad">
        <h3>Kontakty Google pro Asistenta</h3>
        <p className="muted">Jména, maily, telefony a firmy z Kontaktů Google se uloží do složky Ukolnicek na Google Drive a Asistent je odtud načte do záložky Kontakty. Obnovují se nejvýš jednou za 6 hodin, když je aplikace otevřená. Kontakty se jen čtou.</p>
        {GOOGLE_CLIENT_ID && (
          <div className="chips">
            {contactsOn
              ? <><span className="muted">Připojeno</span><button className="small" onClick={() => { setPref('contacts-connected', false); force(x => x + 1) }}>Odpojit</button></>
              : <button className="primary small" onClick={connectContacts}>Připojit Kontakty Google</button>}
          </div>
        )}
      </section>

      <section className="card pad">
        <h3>Hledání v poště</h3>
        <p className="muted">Z mailu v Hledání v poště uděláš úkol tlačítkem „Do Úkolníčku“. Objeví se tu v seznamu „Z pošty“. Když ho tady odškrtneš, Hledání v poště u mailu ukáže, že je hotový. Výměna jde přes složku Ukolnicek na Google Drive.</p>
        <div className="chips"><a className="primary small btnlink" href={MAILSEARCH_URL} target="hledani-v-poste">Otevřít Hledání v poště ↗</a></div>
      </section>

      <section className="card pad">
        <h3>Outlook.com (Microsoft To Do)</h3>
        <p className="muted">Úkoly z Outlooku a aplikace To Do. Změny se přenáší oběma směry.</p>
        {!MS_CLIENT_ID ? <p className="muted">Přímé napojení zatím není. Úkoly z Outlooku posílej přeposláním e-mailu (viz výše).</p> : (
          <div className="chips">
            {mOn
              ? <><span className="muted">Připojeno{msUser ? ' jako ' + msUser : ''}</span>
                  <button className="small" onClick={connectMs}>Přihlásit znovu</button>
                  <button className="small" onClick={async () => { await msDisconnect(); force(x => x + 1) }}>Odpojit</button></>
              : <button className="primary small" onClick={connectMs}>Připojit Outlook</button>}
          </div>
        )}
      </section>
      {status && <p className="muted" role="status">{status}</p>}
    </>
  )
}
