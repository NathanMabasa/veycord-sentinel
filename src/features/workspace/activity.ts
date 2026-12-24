const QUIET_MS = 2 * 60_000
let lastInput = Date.now()
if (typeof window !== 'undefined') for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'click', 'input']) window.addEventListener(name, () => { lastInput = Date.now() }, { capture: true, passive: true })

/**
 * Pages refresh by themselves. Without this mark, an unattended screen would keep its own sign-in alive past the
 * 30-minute limit. The server only uses it to withhold the extension, so sending it falsely gains nothing.
 */
export const backgroundMark = (now = Date.now()): Record<string, string> => now - lastInput > QUIET_MS ? { 'x-veycord-background': '1' } : {}
