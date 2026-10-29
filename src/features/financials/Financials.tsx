import { useState } from 'react'
import { PageFrame } from '../site/SitePages'
import './financials.css'
const transactions = [
  {id:'TX-1041',account:'DEMO-014',payee:'Demo supplier A',cents:420000,newPayee:true,time:'09:42'},
  {id:'TX-1042',account:'DEMO-027',payee:'Demo utility',cents:87000,newPayee:false,time:'09:44'},
  {id:'TX-1043',account:'DEMO-014',payee:'Demo supplier B',cents:315000,newPayee:true,time:'09:46'},
  {id:'TX-1044',account:'DEMO-052',payee:'Demo retailer',cents:129900,newPayee:true,time:'09:49'},
] as const
const money=(cents:number)=>new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR'}).format(cents/100)
// Illustrative portfolio heuristic, not a legal threshold or fraud probability.
const reasons=(t:typeof transactions[number])=>t.newPayee&&t.cents>=250000?['New beneficiary','Amount at or above the demo R2,500 review threshold']:[]
export default function Financials(){
  const [query,setQuery]=useState('');const [onlyAlerts,setOnlyAlerts]=useState(false)
  const [selected,setSelected]=useState<string|null>(null)
  const [notes,setNotes]=useState<Record<string,string>>({});const [reviewed,setReviewed]=useState<string[]>([])
  const visible=transactions.filter(t=>(!onlyAlerts||reasons(t).length>0)&&`${t.id} ${t.account} ${t.payee}`.toLowerCase().includes(query.toLowerCase()))
  const current=transactions.find(t=>t.id===selected)
  return <PageFrame compact eyebrow="Project 03 · Sentinel Risk" title="Veycord Financials" lead="Review transaction signals and document the evidence behind a decision.">
    <div className="financials">
      <p className="financials-notice">Synthetic portfolio demo · 29 October 2026. No bank connection, real customer data or automated payment blocking. Notes reset when this page reloads.</p>
      <div className="financials-summary"><p><strong>{transactions.length}</strong>Transactions in this scenario</p><p><strong>{transactions.filter(t=>reasons(t).length).length}</strong>Transactions for review</p><p><strong>{money(transactions.reduce((sum,t)=>sum+t.cents,0))}</strong>Total scenario value</p></div>
      <section aria-labelledby="transaction-heading"><h2 id="transaction-heading">Transaction monitoring</h2><div className="financials-filters"><label>Search transactions<input type="search" placeholder="Transaction, account or payee" value={query} onChange={e=>setQuery(e.target.value)}/></label><label className="financials-check"><input type="checkbox" checked={onlyAlerts} onChange={e=>setOnlyAlerts(e.target.checked)}/>Only transactions for review</label></div>
        <ul className="financials-transactions">{visible.map(t=><li key={t.id}><div><strong>{t.payee}</strong><span>{t.id} · {t.account} · {t.time} SAST</span></div><strong>{money(t.cents)}</strong><span>{reviewed.includes(t.id)?'Reviewed':reasons(t).length?'Needs review':'No rule match'}</span><button type="button" aria-expanded={selected===t.id} onClick={()=>setSelected(t.id)}>Investigate {t.id}</button></li>)}</ul>
        {!visible.length&&<p role="status">No transactions match these filters. Clear the search or turn off the review filter.</p>}
      </section>
      {current&&<section className="financials-investigation" aria-labelledby="investigation-heading"><h2 id="investigation-heading">Investigation · {current.id}</h2><p>{current.account} paid {money(current.cents)} to {current.payee}.</p><h3>Why this transaction appears</h3>{reasons(current).length?<ul>{reasons(current).map(reason=><li key={reason}>{reason}</li>)}</ul>:<p>No current demo rule matched. This does not establish that a transaction is safe.</p>}<p>Rule FIN-001 v0.1: new beneficiary and amount ≥ R2,500. This illustrative rule creates a review lead, not a confirmed fraud finding.</p><label htmlFor="financial-note">Investigation notes<textarea id="financial-note" maxLength={2000} value={notes[current.id]??''} onChange={e=>setNotes({...notes,[current.id]:e.target.value})}/></label><button type="button" onClick={()=>setReviewed(reviewed.includes(current.id)?reviewed.filter(id=>id!==current.id):[...reviewed,current.id])}>{reviewed.includes(current.id)?'Reopen review':'Mark reviewed'}</button><p role="status">{reviewed.includes(current.id)?'Review marked complete in this browser session.':'Review open. Record your evidence before making a decision.'}</p></section>}
    </div>
  </PageFrame>
}
