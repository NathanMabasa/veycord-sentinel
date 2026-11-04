import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { FinanceTransaction } from '../../../server/private-finance'
import { PageFrame } from '../site/SitePages'
import './financials.css'

type FinanceState =
  | { status: 'loading' }
  | { status: 'ready'; transactions: FinanceTransaction[] }
  | { status: 'error'; message: string; signIn?: boolean }

const currency = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' })
const money = (cents: number) => currency.format(cents / 100)

function focusInvestigation(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start' })
}

export default function Financials() {
  const [state, setState] = useState<FinanceState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/finance/v1/transactions', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        })
        const result = await response.json()
        if (controller.signal.aborted) return
        if (response.ok && Array.isArray(result.data)) {
          setState({ status: 'ready', transactions: result.data })
        } else if (response.status === 401 || result.error?.code === 'ACCESS_DENIED') {
          setState({ status: 'error', message: 'Sign in and verify MFA with a workspace account to continue.', signIn: true })
        } else if (result.error?.code === 'FINANCE_ACCESS_REQUIRED') {
          setState({ status: 'error', message: 'Ask your administrator for a Finance entitlement and an analyst or administrator role.' })
        } else if (response.status === 429) {
          setState({ status: 'error', message: 'The workspace request limit was reached. Wait a minute before retrying.' })
        } else if (result.error?.code === 'FINANCE_DISABLED') {
          setState({ status: 'error', message: 'Finance access has yet to be configured for this installation.' })
        } else {
          setState({ status: 'error', message: 'Finance is temporarily unavailable. Try again shortly.' })
        }
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error', message: 'Finance is temporarily unavailable. Try again shortly.' })
      }
    }
    void load()
    return () => controller.abort()
  }, [attempt])

  return (
    <PageFrame compact eyebrow="Project 03 · Sentinel Risk" title="Veycord Financials" lead="Review transaction signals and document the evidence behind a decision.">
      <div className="financials">
        <nav className="inline-links finance-switch" aria-label="Workspace product">
          <Link to="/workspace">Security</Link>
          <Link to="/financials" aria-current="page">Finance</Link>
        </nav>
        {state.status === 'loading' && <p role="status">Checking Finance access…</p>}
        {state.status === 'error' && (
          <section className="financials-investigation" aria-labelledby="finance-access-heading">
            <h2 id="finance-access-heading">Finance access</h2>
            <p role="status">{state.message}</p>
            {state.signIn ? <Link className="button button-primary" to="/account">Sign in to your workspace</Link> :
              <button type="button" onClick={() => {
                setState({ status: 'loading' })
                setAttempt(value => value + 1)
              }}>Retry Finance access</button>}
          </section>
        )}
        {state.status === 'ready' && <Investigation transactions={state.transactions} />}
      </div>
    </PageFrame>
  )
}

function Investigation({ transactions }: { transactions: FinanceTransaction[] }) {
  const [query, setQuery] = useState('')
  const [onlyAlerts, setOnlyAlerts] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [reviewed, setReviewed] = useState<string[]>([])
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const visible = transactions.filter(t =>
    (!onlyAlerts || t.reasons.length > 0) &&
    `${t.id} ${t.account} ${t.payee}`.toLowerCase().includes(query.trim().toLowerCase()))
  const current = transactions.find(t => t.id === selected)
  useEffect(() => { if (selected) focusInvestigation(detailHeading.current) }, [selected])

  return (
    <>
      <p className="financials-notice">Synthetic scenario. Practice reviewing a signal and recording your reasoning. Notes and review status are cleared when you leave or reload this page.</p>
      <div className="financials-summary">
        <p><strong>{transactions.length}</strong>Scenario transactions</p>
        <p><strong>{transactions.filter(t => t.reasons.length && !reviewed.includes(t.id)).length}</strong>Awaiting review</p>
        <p><strong>{money(transactions.reduce((sum, t) => sum + t.cents, 0))}</strong>Total scenario value</p>
      </div>
      <section aria-labelledby="transaction-heading">
        <h2 id="transaction-heading">Transaction monitoring</h2>
        <div className="financials-filters">
          <label>Search transactions<input type="search" placeholder="Transaction, account or payee" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label className="financials-check"><input type="checkbox" checked={onlyAlerts} onChange={event => setOnlyAlerts(event.target.checked)} />Only flagged transactions</label>
        </div>
        <ul className="financials-transactions">
          {visible.map(t => (
            <li key={t.id}>
              <div><strong>{t.payee}</strong><span>{t.id} · {t.account} · {t.time} SAST</span></div>
              <strong>{money(t.cents)}</strong>
              <span>{reviewed.includes(t.id) ? 'Reviewed' : t.reasons.length ? 'Needs review' : 'No rule match'}</span>
              <button type="button" onClick={() => {
                if (selected === t.id) focusInvestigation(detailHeading.current)
                else setSelected(t.id)
              }}>Investigate {t.id}</button>
            </li>
          ))}
        </ul>
        {!visible.length && <p role="status">No transactions match these filters. Clear the search or turn off the review filter.</p>}
      </section>
      {current && (
        <section className="financials-investigation" aria-labelledby="investigation-heading">
          <h2 id="investigation-heading" ref={detailHeading} tabIndex={-1}>Investigation · {current.id}</h2>
          <h3>What happened</h3>
          <p>{current.account} paid {money(current.cents)} to {current.payee} at {current.time} SAST in this scenario.</p>
          <h3>Why review it?</h3>
          {current.reasons.length ? <ul>{current.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>The scenario rule returned no match. Review the payment context if other signals warrant it.</p>}
          <h3>Suggested next check</h3>
          <p>Compare this payment with the account’s usual activity. Confirm the beneficiary change with an approved contact before recording your assessment.</p>
          <label htmlFor="financial-note">Investigation notes<textarea id="financial-note" maxLength={2000} value={notes[current.id] ?? ''} onChange={event => setNotes({ ...notes, [current.id]: event.target.value })} /></label>
          <button type="button" onClick={() => setReviewed(previous => previous.includes(current.id) ? previous.filter(id => id !== current.id) : [...previous, current.id])}>
            {reviewed.includes(current.id) ? 'Reopen review' : 'Mark reviewed'}
          </button>
          <p role="status">{reviewed.includes(current.id) ? 'Review complete for this session.' : 'Review open.'}</p>
        </section>
      )}
    </>
  )
}
