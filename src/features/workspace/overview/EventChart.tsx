import { useState } from 'react'
import { when } from '../when'

export type Bucket = { timestamp: string; count: number }
export type Marks = Record<number, { count: number; worst: 'high' | 'medium' | 'low' }>

const events = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'event' : 'events'}`
const found = (count: number) => `${count} ${count === 1 ? 'finding' : 'findings'}`

/** Bars of events over time. Choosing a bar opens the events inside it, with a mouse here or from the list below. */
export default function EventChart({ buckets, to, name, marks = {}, onPick }: {
  buckets: Bucket[]; to: string; name: string; marks?: Marks; onPick?: (from: string, to: string) => void
}) {
  const [active, setActive] = useState<number | null>(null)
  const peak = Math.max(1, ...buckets.map(bucket => bucket.count))
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0)
  const now = Date.now()
  const end = (index: number) => buckets[index + 1]?.timestamp ?? to
  const range = (index: number) => `${when(buckets[index].timestamp, now)} to ${when(end(index), now)}`
  const ticks = [0, 1, 2, 3].map(part => buckets[Math.floor(buckets.length * part / 4)]).filter(Boolean)
  const shown = active === null ? undefined : buckets[active]
  // A search includes both its ends, so stop just before the next bar begins.
  const last = (index: number) => index < buckets.length - 1 ? new Date(Date.parse(end(index)) - 1).toISOString() : to
  const pick = (index: number) => { if (onPick && buckets[index].count) onPick(buckets[index].timestamp, last(index)) }
  return <div className="wk-chart">
    <div className="wk-chart__plot" role="img" aria-label={`${name}. ${events(total)}, at most ${peak === 1 && !total ? 0 : peak} in one bar.`} onPointerLeave={() => setActive(null)}>
      {buckets.map((bucket, index) => <span key={bucket.timestamp} className={`wk-chart__slot${onPick && bucket.count ? ' is-link' : ''}`} onPointerEnter={() => setActive(index)} onClick={() => pick(index)}>
        {marks[index] && <b>{marks[index].count}</b>}
        <i className={marks[index] ? `is-${marks[index].worst}` : undefined} style={{ height: bucket.count ? `max(3px, ${(bucket.count / peak) * 82}%)` : '1px' }} />
      </span>)}
      {shown && active !== null && <p className={`wk-chart__tip${active > buckets.length * 0.7 ? ' is-left' : ''}`} style={{ left: `${((active + 0.5) / buckets.length) * 100}%` }}><strong>{events(shown.count)}</strong>{marks[active] && <span>{found(marks[active].count)}</span>}<span>{range(active)}</span></p>}
    </div>
    <div className="wk-chart__axis" aria-hidden="true">{ticks.map(bucket => <span key={bucket.timestamp}>{when(bucket.timestamp, now)}</span>)}<span>{when(to, now)}</span></div>
    <details className="wk-more"><summary>Show as a list</summary>
      <ol aria-label={`${name}, as a list`}>{buckets.map((bucket, index) => <li key={bucket.timestamp}>
        {onPick && bucket.count ? <button type="button" className="wk-link" onClick={() => pick(index)}>{range(index)}</button> : range(index)}
        <span>{events(bucket.count)}{marks[index] ? `, ${found(marks[index].count)}` : ''}</span></li>)}</ol></details>
  </div>
}
