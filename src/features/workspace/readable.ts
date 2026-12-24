// Direction marks and control characters, except tab and line breaks. Letters and emoji of every language stay as they are.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

const originals = new WeakMap<object, object>()
/** The item as it was stored. A search must ask for the stored text, not for the spelled-out version on screen. */
export const original = <T extends object>(item: T): T => (originals.get(item) as T | undefined) ?? item

/** Events come from outside. A hidden mark can make "gpj.exe" read as "exe.jpg", so it is spelled out before anyone sees it. */
export function readable<T>(value: T): T {
  if (typeof value === 'string') return value.replace(HIDDEN, mark => `\\u{${mark.charCodeAt(0).toString(16)}}`) as T
  if (Array.isArray(value)) return value.map(readable) as T
  if (value && typeof value === 'object') {
    const shown = Object.fromEntries(Object.entries(value).map(([key, item]) => [readable(key), readable(item)]))
    originals.set(shown, value)
    return shown as T
  }
  return value
}
