import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'

const BESIDE = '(min-width: 1180px)'

/**
 * Details of one row. On a wide screen it sits beside the list, which stays usable. On a smaller one it covers the
 * page, so it is opened as a modal and the browser keeps the keyboard inside it.
 */
export default function SidePanel({ rowId, title, onClose, children }: { rowId: string; title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const beside = window.matchMedia(BESIDE)
    const open = () => {
      if (element.open) element.close()
      if (beside.matches) element.show(); else element.showModal()
      heading.current?.focus({ preventScroll: true })
      element.scrollTop = 0
    }
    open()
    beside.addEventListener('change', open)
    return () => {
      beside.removeEventListener('change', open)
      element.close()
      // The row may be gone, for example after resolving a finding, so the list itself is the fallback.
      const row = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(rowId)}"]`) ?? document.querySelector<HTMLElement>('[data-list]')
      row?.focus({ preventScroll: true })
    }
  }, [rowId])
  return <dialog ref={dialog} className="wk-panel" aria-labelledby="wk-panel-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClose={event => { if (!event.currentTarget.open) onClose() }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }}>
    <header className="wk-panel__head"><h2 id="wk-panel-title" ref={heading} tabIndex={-1}>{title}</h2>
      <button type="button" className="wk-panel__close" aria-label="Close details" onClick={onClose}><X size={18} aria-hidden="true" /></button></header>
    {children}
  </dialog>
}
