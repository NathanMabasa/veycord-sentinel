import React from 'react'
import ReactDOM from 'react-dom/client'
import Bootstrap, { ApplicationBoundary } from './Bootstrap'
import './styles.css'

const root = document.getElementById('root')!
const start = (content: React.ReactNode) => ReactDOM.createRoot(root).render(<React.StrictMode>{content}</React.StrictMode>)

// Public pages arrive complete, so they stay readable while the script loads and if it never does.
if ('page' in root.dataset) {
  void import('./App').then(({ default: Application }) => start(<div className="application-root"><ApplicationBoundary><Application /></ApplicationBoundary></div>)).catch(() => {})
} else start(<Bootstrap />)
