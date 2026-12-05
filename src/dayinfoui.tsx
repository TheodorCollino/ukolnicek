import { useEffect, useState } from 'react'
import { getPref } from './store'
import { cachedBirthdays, holiday, loadBirthdays, nameDay } from './dayinfo'

/** Pravý horní roh: dnešní svátek, státní svátek a narozeniny. */
export function DayInfo() {
  const [day, setDay] = useState(() => new Date().toDateString())
  const today = new Date(day)
  const [bdays, setBdays] = useState<string[]>(() => cachedBirthdays(today))

  // přechod přes půlnoc a návrat do aplikace
  useEffect(() => {
    const tick = () => setDay(new Date().toDateString())
    const id = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [])

  useEffect(() => {
    setBdays(cachedBirthdays(today))
    if (!getPref('cal-connected', false)) return
    let alive = true
    loadBirthdays(today).then(n => { if (alive) setBdays(n) }).catch(() => { /* offline nebo bez přihlášení */ })
    return () => { alive = false }
  }, [day])

  const name = nameDay(today), hol = holiday(today)
  if (!name && !hol && !bdays.length) return null
  return (
    <div className="dayinfo" aria-label="Dnešní svátek a narozeniny">
      {hol && <div className="dayhol">{hol}</div>}
      {name && <div>Svátek má <b>{name}</b></div>}
      {bdays.length > 0 && <div className="daybday" title={bdays.join(', ')}>Narozeniny: <b>{bdays.join(', ')}</b></div>}
    </div>
  )
}
