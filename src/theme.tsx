import { useEffect, useState } from 'react'

/** Vzhled: Podle systému / Světlý / Tmavý. Volba se pamatuje jen v tomto zařízení. */
export type ThemePref = 'system' | 'light' | 'dark'
const KEY = 'collino-theme'
const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

export function getThemePref(): ThemePref {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark') return v } catch { /* bez úložiště */ }
  return 'system'
}

export function applyTheme() {
  const p = getThemePref()
  const t = p === 'system' ? (mq?.matches ? 'dark' : 'light') : p
  const r = document.documentElement
  if (r.getAttribute('data-theme') !== t) r.setAttribute('data-theme', t)
  r.style.colorScheme = t
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', t === 'dark' ? '#111317' : '#F5F6F8'))
}

export function setThemePref(p: ThemePref) {
  try { if (p === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, p) } catch { /* bez úložiště */ }
  applyTheme()
}

export function initTheme() {
  applyTheme()
  mq?.addEventListener?.('change', () => { if (getThemePref() === 'system') applyTheme() })
  window.addEventListener('storage', e => { if (e.key === KEY) applyTheme() })
}

const OPTS: [ThemePref, string][] = [['system', 'Podle systému'], ['light', 'Světlý'], ['dark', 'Tmavý']]

export function ThemeCard() {
  const [p, setP] = useState<ThemePref>(getThemePref)
  useEffect(() => { setThemePref(p) }, [p])
  return (
    <section className="card pad">
      <h3>Vzhled</h3>
      <div className="seg" role="group" aria-label="Vzhled">
        {OPTS.map(([v, label]) => (
          <button key={v} type="button" className={p === v ? 'on' : ''} aria-pressed={p === v} onClick={() => setP(v)}>{label}</button>
        ))}
      </div>
      <p className="muted">Podle systému se řídí nastavením telefonu nebo počítače. Volba platí jen v tomto zařízení.</p>
    </section>
  )
}
