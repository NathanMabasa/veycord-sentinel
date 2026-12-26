import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { AppRoutes } from './App'

export { publicPages, notFoundMeta, siteOrigin } from './features/site/page-meta'
export { articles } from './features/site/articles'
export { questions } from './features/site/questions'

/** Build-time only: the page a visitor would see before any script runs. */
export function render(path: string) {
  return renderToString(<div className="application-root"><StaticRouter location={path}><AppRoutes /></StaticRouter></div>)
}
