import { useEffect, useState } from 'react'
import { CloudState, cloudSignIn, cloudSignOut, cloudState, onCloudState } from './cloud'
import { startAutoSync } from './drive'

export function useCloud(): CloudState {
  const [s, setS] = useState(cloudState())
  useEffect(() => onCloudState(setS), [])
  return s
}

const LABEL: Record<CloudState['status'], string> = {
  off: 'Nepřihlášeno',
  connecting: 'Připojuji…',
  offline: 'Bez připojení. Změny jsou uložené v zařízení a odešlou se samy.',
  sending: 'Odesílám změny…',
  ok: 'Vše uloženo v cloudu.',
  error: 'Chyba',
}

/** Přihlášení přes Google a zároveň připojení Google Drive (úkoly z MATRIXu). */
export async function signInEverywhere() {
  await cloudSignIn()
  startAutoSync(() => {})
}

export function CloudCard() {
  const s = useCloud()
  const [msg, setMsg] = useState('')
  if (!s.configured) return null
  const go = async () => {
    setMsg('Přihlašuji…')
    try { await signInEverywhere(); setMsg('') } catch (e) { setMsg('Nepovedlo se: ' + (e as Error).message) }
  }
  return (
    <section className="card pad">
      <h3>Úkoly v cloudu (Firebase)</h3>
      <p className="muted">Úkoly a seznamy se ukládají do tvé databáze ve Firebase. Vidí je jen tvůj účet Google. Mac, iPhone a iPad mají změny hned a bez signálu aplikace funguje dál.</p>
      {s.user
        ? <>
            <p className="muted" role="status">Přihlášen: {s.user}. {s.status === 'error' ? 'Chyba: ' + (s.error ?? '') : LABEL[s.status]}</p>
            <div className="chips"><button className="small" onClick={() => cloudSignOut()}>Odhlásit</button></div>
          </>
        : <div className="chips"><button className="primary small" onClick={go}>Přihlásit přes Google</button></div>}
      {msg && <p className="muted" role="status">{msg}</p>}
    </section>
  )
}
