/*
 * Karty s nadpisem (Nastavení, Kalendáře a režimy…) jde sbalit kliknutím na nadpis,
 * stejně jako sekce úkolů. Stav se pamatuje podle nadpisu karty na tomto zařízení.
 */
const KEY = 'ukolnicek-pref-folded-cards'
const read = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
const SEL = '.card.pad > h3:first-child'

function apply() {
  const folded = new Set(read())
  document.querySelectorAll<HTMLElement>(SEL).forEach(h => {
    const on = folded.has(h.textContent ?? '')
    if (h.parentElement!.classList.contains('folded') !== on) h.parentElement!.classList.toggle('folded', on)
    if (h.getAttribute('role') !== 'button') { h.setAttribute('role', 'button'); h.tabIndex = 0 }
    if (h.getAttribute('aria-expanded') !== String(!on)) h.setAttribute('aria-expanded', String(!on))
  })
}

function toggle(h: HTMLElement) {
  const t = h.textContent ?? ''
  const f = read()
  const i = f.indexOf(t)
  if (i >= 0) f.splice(i, 1); else f.push(t)
  try { localStorage.setItem(KEY, JSON.stringify(f)) } catch { /* ignore */ }
  apply()
}

export function initFoldableCards() {
  document.addEventListener('click', e => { const h = (e.target as HTMLElement).closest<HTMLElement>(SEL); if (h) toggle(h) })
  document.addEventListener('keydown', e => {
    const h = (e.target as HTMLElement).closest?.<HTMLElement>(SEL)
    if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(h) }
  })
  new MutationObserver(apply).observe(document.body, { childList: true, subtree: true })
  apply()
}
