import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './design.css'
import { initFoldableCards } from './fold'
import { initCloud } from './cloud'
import { initTheme } from './theme'

initTheme()

import { handleMsAuthReturn, isMsAuthReturn, msInit } from './microsoft'

if (isMsAuthReturn()) {
  // návrat z přihlášení Microsoftu: předat výsledek a nic dalšího nevykreslovat
  document.getElementById('root')!.textContent = 'Přihlašuji…'
  handleMsAuthReturn().catch(e => { document.getElementById('root')!.textContent = 'Přihlášení se nepovedlo: ' + e.message })
} else {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
  msInit()
  initCloud()
  initFoldableCards()
}

if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai') && !location.hostname.includes('claudeusercontent')) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {})
}

/* Aplikace z plochy iPhonu se při návratu nenačítá znovu. Proto při každém návratu
   zkontrolujeme, jestli na webu není novější verze, a případně se obnovíme. */
async function checkForUpdate() {
  if (document.visibilityState !== 'visible' || !location.protocol.startsWith('http') || location.hostname.endsWith('claude.ai')) return
  try {
    const r = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
    if (!r.ok) return
    const { build } = await r.json()
    if (build && build !== __BUILD__ && sessionStorage.getItem('reloaded-for') !== build) {
      sessionStorage.setItem('reloaded-for', build)
      location.reload()
    }
  } catch { /* offline */ }
}
document.addEventListener('visibilitychange', checkForUpdate)
// okno vedle jiného okna zůstává viditelné, při návratu do něj přijde jen focus
addEventListener('focus', checkForUpdate)
checkForUpdate()
