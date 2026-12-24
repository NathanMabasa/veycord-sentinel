import type { FindingDay } from './series'

export type Level = 'high' | 'medium' | 'low'
const LEVELS: [Level, string][] = [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]
const RADIUS = 42, ROUND = 2 * Math.PI * RADIUS, GAP = 3

/** A ring of open findings by severity. The list beside it says the same in words. */
export function SeverityRing({ counts, more, onOpen }: { counts: Record<Level, number>; more: boolean; onOpen: () => void }) {
  const total = LEVELS.reduce((sum, [level]) => sum + counts[level], 0)
  const several = LEVELS.filter(([level]) => counts[level]).length > 1
  let used = 0
  return <div className="wk-ring">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r={RADIUS} className="is-empty" />
      {LEVELS.filter(([level]) => counts[level]).map(([level]) => {
        const length = (counts[level] / total) * ROUND, offset = -used
        used += length
        return <circle key={level} cx="50" cy="50" r={RADIUS} className={`is-${level}`} strokeDasharray={`${Math.max(1, length - (several ? GAP : 0))} ${ROUND}`} strokeDashoffset={offset} transform="rotate(-90 50 50)" />
      })}
      <text x="50" y="51" className="wk-ring__total">{total.toLocaleString()}{more && '+'}</text>
      <text x="50" y="64" className="wk-ring__label">open</text>
    </svg>
    <ul aria-label="Open findings by severity">{LEVELS.map(([level, name]) => <li key={level}><i className={`is-${level}`} aria-hidden="true" /><button type="button" onClick={onOpen}>{name}</button><b>{counts[level].toLocaleString()}</b></li>)}</ul>
  </div>
}

export type Bar = { key: string; name: string; value: number; text?: string; warn?: boolean; onOpen: () => void }

/** Bars that share one scale. Each name is the button. */
export function BarList({ label, bars }: { label: string; bars: Bar[] }) {
  const peak = Math.max(1, ...bars.map(bar => bar.value))
  return <ul className="wk-bars" aria-label={label}>{bars.map(bar => <li key={bar.key} onClick={bar.onOpen}>
    <button type="button" onClick={event => { event.stopPropagation(); bar.onOpen() }} title={bar.name}>{bar.name}</button>
    <span className={bar.warn ? 'wk-warn' : undefined}>{bar.text ?? bar.value.toLocaleString()}</span>
    <i aria-hidden="true"><b style={{ width: `${(bar.value / peak) * 100}%` }} /></i>
  </li>)}</ul>
}

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const fullDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

/** Findings per day, most serious at the bottom so those bars compare from one line. */
export function DayColumns({ days }: { days: FindingDay[] }) {
  const peak = Math.max(1, ...days.map(day => day.high + day.medium + day.low))
  const words = (day: FindingDay) => `${fullDay.format(day.start)}: ${LEVELS.filter(([level]) => day[level]).map(([level, name]) => `${day[level]} ${name.toLowerCase()}`).join(', ') || 'none'}`
  return <ol className="wk-days" aria-label="Findings per day">{days.map(day => <li key={day.start} title={words(day)}>
    <span className="sr-only">{words(day)}</span>
    <div aria-hidden="true">{day.high + day.medium + day.low > 0 && <b>{day.high + day.medium + day.low}</b>}
      {[...LEVELS].reverse().map(([level]) => day[level] > 0 && <i key={level} className={`is-${level}`} style={{ height: `${(day[level] / peak) * 78}%` }} />)}</div>
    <small aria-hidden="true">{weekday.format(day.start)}</small></li>)}</ol>
}
