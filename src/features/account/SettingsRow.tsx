import type { ReactNode } from 'react'

/** A titled part of the account page: its name on the left, what it holds on the right. */
export function SettingsSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="account-section" id={id} aria-labelledby={`${id}-title`}><h2 id={`${id}-title`}>{title}</h2><div>{children}</div></section>
}

/** One setting. It shows what it is for, and opens only its own form. */
export function SettingsRow({ id, title, help, action, className = '', children }: { id?: string; title: string; help: string; action: string; className?: string; children: ReactNode }) {
  return <details className={`account-security ${className}`} id={id}>
    <summary><span><strong>{title}</strong> <small>{help}</small></span><span className="account-security__open"><span>{action}</span><span aria-hidden="true">Close</span></span></summary>
    <div className="account-security__body">{children}</div>
  </details>
}
