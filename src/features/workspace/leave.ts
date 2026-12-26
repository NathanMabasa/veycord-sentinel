/**
 * The router listens for Back too, and a window runs its listeners in the order they were added.
 * This one is added when the application loads, before the router starts, so it can stop a step the person does not want.
 */
let guard: ((event: PopStateEvent) => void) | null = null
// The public site's pages are also drawn on the build machine, where there is no window.
if (typeof window !== 'undefined') window.addEventListener('popstate', event => guard?.(event))

export function guardBack(next: (event: PopStateEvent) => void) {
  guard = next
  return () => { if (guard === next) guard = null }
}
