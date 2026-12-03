import { useState } from 'react'
import { Task } from './model'
import { actions } from './store'
import { describeRule, firstOnOrAfter, formatRule, Freq, nextOccurrence, parseRule, Rule, WD, WD_SHORT } from './repeat'

/* Volba opakování v detailu úkolu: rychlé volby jako v TickTicku a „Vlastní…“ s podrobnostmi. */

type Preset = '' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly' | 'custom'
const WORK = ['MO', 'TU', 'WE', 'TH', 'FR']
const ORDER = [1, 2, 3, 4, 5, 6, 0] // po … ne
const NOM = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota']
const UNITS: [Freq, string][] = [['DAILY', 'den / dny'], ['WEEKLY', 'týden / týdny'], ['MONTHLY', 'měsíc / měsíce'], ['YEARLY', 'rok / roky']]

function presetOf(r: Rule | null): Preset {
  if (!r) return ''
  if (r.until || r.count || r.interval !== 1) return 'custom'
  if (r.freq === 'DAILY') return 'daily'
  if (r.freq === 'WEEKLY' && r.byDay?.length === 5 && WORK.every(d => r.byDay!.includes(d))) return 'weekdays'
  if (r.freq === 'WEEKLY' && (r.byDay?.length ?? 0) <= 1) return 'weekly'
  if (r.freq === 'MONTHLY' && !r.byDay) return 'monthly'
  if (r.freq === 'YEARLY') return 'yearly'
  return 'custom'
}

function presetRule(p: Preset, base: Date): Rule | null {
  switch (p) {
    case 'daily': return { freq: 'DAILY', interval: 1 }
    case 'weekdays': return { freq: 'WEEKLY', interval: 1, byDay: WORK }
    case 'weekly': case 'custom': return { freq: 'WEEKLY', interval: 1, byDay: [WD[base.getDay()]] }
    case 'monthly': return { freq: 'MONTHLY', interval: 1, byMonthDay: base.getDate() }
    case 'yearly': return { freq: 'YEARLY', interval: 1, byMonth: base.getMonth() + 1, byMonthDay: base.getDate() }
    default: return null
  }
}

export function RepeatField({ task }: { task: Task }) {
  const rule = parseRule(task.repeat)
  const [custom, setCustom] = useState(false)
  const preset = custom && rule ? 'custom' : presetOf(rule)
  const base = task.due ? new Date(task.due) : new Date()

  const save = (r: Rule | null, extra: Partial<Task> = {}) => {
    if (!r) return actions.updateTask(task.id, { repeat: undefined, repeatFrom: undefined, ...extra })
    const repeat = formatRule(r)
    // opakovaný úkol potřebuje termín: dnes nebo nejbližší den podle pravidla
    const due = task.due ? {} : { due: firstOnOrAfter(repeat, new Date())?.toISOString(), hasTime: false }
    actions.updateTask(task.id, { repeat, ...due, ...extra })
  }
  const pick = (p: Preset) => {
    setCustom(p === 'custom')
    save(p === 'custom' && rule ? rule : presetRule(p, base))
  }
  const edit = (p: Partial<Rule>) => rule && save({ ...rule, ...p })

  const nth = Math.min(Math.ceil(base.getDate() / 7), 4)
  const lastWeek = base.getDate() + 7 > new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate()
  const monthMode = rule?.byDay?.[0] ? (rule.byDay[0].startsWith('-1') ? 'lastwd' : 'nth') : rule?.byMonthDay === -1 ? 'last' : 'day'

  return (
    <>
      <label className="field"><span>Opakování</span>
        <select value={preset} onChange={e => pick(e.target.value as Preset)}>
          <option value="">Neopakovat</option>
          <option value="daily">Každý den</option>
          <option value="weekdays">Každý pracovní den</option>
          <option value="weekly">Každý týden ({WD_SHORT[base.getDay()]})</option>
          <option value="monthly">Každý měsíc ({base.getDate()}.)</option>
          <option value="yearly">Každý rok ({base.getDate()}. {base.getMonth() + 1}.)</option>
          <option value="custom">{preset === 'custom' && rule ? describeRule(task.repeat) : 'Vlastní…'}</option>
        </select>
      </label>
      {rule && preset === 'custom' && (
        <div className="repeatbox">
          <div className="rrow">
            <span>Každ{rule.interval === 1 ? 'ý' : rule.interval < 5 ? 'é' : 'ých'}</span>
            <input type="number" min={1} max={365} value={rule.interval} aria-label="Interval"
              onChange={e => edit({ interval: Math.max(1, Math.min(365, Number(e.target.value) || 1)) })} />
            <select value={rule.freq} aria-label="Jednotka" onChange={e => {
              const f = e.target.value as Freq
              const r = presetRule(f === 'DAILY' ? 'daily' : f === 'WEEKLY' ? 'weekly' : f === 'MONTHLY' ? 'monthly' : 'yearly', base)!
              save({ ...r, interval: rule.interval, until: rule.until })
            }}>
              {UNITS.map(([f, l]) => <option key={f} value={f}>{l}</option>)}
            </select>
          </div>
          {rule.freq === 'WEEKLY' && (
            <div className="rrow days" role="group" aria-label="Dny v týdnu">
              {ORDER.map(i => {
                const on = rule.byDay?.includes(WD[i]) ?? false
                return <button key={i} type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => {
                  const set = new Set(rule.byDay ?? [])
                  if (on) set.delete(WD[i]); else set.add(WD[i])
                  edit({ byDay: set.size ? WD.filter(d => set.has(d)) : undefined })
                }}>{WD_SHORT[i]}</button>
              })}
            </div>
          )}
          {rule.freq === 'MONTHLY' && (
            <div className="rrow">
              <select value={monthMode} aria-label="Den v měsíci" onChange={e => {
                const v = e.target.value
                edit(v === 'day' ? { byDay: undefined, byMonthDay: base.getDate() }
                  : v === 'last' ? { byDay: undefined, byMonthDay: -1 }
                  : v === 'nth' ? { byMonthDay: undefined, byDay: [nth + WD[base.getDay()]] }
                  : { byMonthDay: undefined, byDay: ['-1' + WD[base.getDay()]] })
              }}>
                <option value="day">Dne {rule.byMonthDay && rule.byMonthDay > 0 ? rule.byMonthDay : base.getDate()}.</option>
                <option value="nth">{monthMode === 'nth' ? rule.byDay![0].slice(0, -2) + '. ' + NOM[WD.indexOf(rule.byDay![0].slice(-2))] : nth + '. ' + NOM[base.getDay()]}</option>
                {(lastWeek || monthMode === 'lastwd') && <option value="lastwd">Poslední {monthMode === 'lastwd' ? NOM[WD.indexOf(rule.byDay![0].slice(-2))] : NOM[base.getDay()]}</option>}
                <option value="last">Poslední den v měsíci</option>
              </select>
            </div>
          )}
          <div className="rrow">
            <span>Počítat od</span>
            <span className="inline">
              <button type="button" className={'chip' + (task.repeatFrom !== 'done' ? ' on' : '')} aria-pressed={task.repeatFrom !== 'done'} onClick={() => actions.updateTask(task.id, { repeatFrom: undefined })}>termínu</button>
              <button type="button" className={'chip' + (task.repeatFrom === 'done' ? ' on' : '')} aria-pressed={task.repeatFrom === 'done'} onClick={() => actions.updateTask(task.id, { repeatFrom: 'done' })}>dokončení</button>
            </span>
          </div>
          <div className="rrow">
            <span>Konec</span>
            <span className="inline">
              <input type="date" aria-label="Opakovat do" value={rule.until ? `${rule.until.slice(0, 4)}-${rule.until.slice(4, 6)}-${rule.until.slice(6, 8)}` : ''}
                onChange={e => edit({ until: e.target.value ? e.target.value.replace(/-/g, '') : undefined, count: undefined })} />
              {rule.until && <button type="button" className="ghost small" onClick={() => edit({ until: undefined })} aria-label="Opakovat bez konce">×</button>}
            </span>
          </div>
        </div>
      )}
      {rule && <div className="field repeatinfo"><span className="muted">{describeRule(task.repeat, task.repeatFrom === 'done')}. Po dokončení se vytvoří další úkol{nextHint(task)}</span></div>}
    </>
  )
}

/** náhled dalšího termínu: jako by se úkol dokončil teď */
function nextHint(t: Task) {
  const o = nextOccurrence({ ...t, done: true, doneAt: new Date().toISOString() })
  if (!o) return ', tímto řada skončí.'
  const d = o.due
  return ` s termínem ${d.getDate()}. ${d.getMonth() + 1}.${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`
}
