import { flushSync } from 'react-dom'
import { readPreferences } from '../features/workspace/preferences'

/** Blends the old page into the new one, so nothing dark shows between them. Without support, or with reduced motion, the page simply changes. */
export function smoothly(update: () => void) {
  if (typeof document.startViewTransition !== 'function' || document.hidden || readPreferences().reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return update()
  let changed = false
  const run = () => { if (!changed) { changed = true; flushSync(update) } }
  const change = document.startViewTransition(run)
  // The browser waits for a drawn frame first. On a busy computer the click must not wait with it.
  setTimeout(run, 100)
  // A quick second click ends the first blend early. The page itself has still changed.
  change.ready.catch(() => {})
  change.finished.catch(() => {})
}
