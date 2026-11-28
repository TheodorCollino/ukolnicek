import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

import { handleMsAuthReturn, isMsAuthReturn, msInit } from './microsoft'

if (isMsAuthReturn()) {
  // návrat z přihlášení Microsoftu: předat výsledek a nic dalšího nevykreslovat
  document.getElementById('root')!.textContent = 'Přihlašuji…'
  handleMsAuthReturn().catch(e => { document.getElementById('root')!.textContent = 'Přihlášení se nepovedlo: ' + e.message })
} else {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
  msInit()
}

if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai') && !location.hostname.includes('claudeusercontent')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
