export type Signal = { title: string; detail: string; level: 'review' | 'info' }
export const MAX_URL_LENGTH = 2048
const SECRET_NAMES = /(?:^|[^a-z])(?:token|secret|password|passwd|session|sessionid|auth|key|credentials?)(?:[^a-z]|$)|token$|apikey$/i
const REDIRECT_NAMES = /^(?:url|uri|next|redirect(?:[_-]?ur[il])?|return[_-]?url|return|return_to|continue|dest|destination)$/i

/** Only the text of the address is read. Nothing is visited. */
export function inspectUrl(raw: string): { host: string; signals: Signal[] } {
  const value = raw.trim()
  if (!value || value.length > MAX_URL_LENGTH) throw new Error(`Enter an address of up to ${MAX_URL_LENGTH} characters.`)
  let url: URL
  try { url = new URL(value) } catch { throw new Error('Enter the whole address, including https:// or http://.') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only addresses that start with https:// or http:// can be checked.')

  const signals: Signal[] = []
  const add = (title: string, detail: string, level: Signal['level'] = 'review') => signals.push({ title, detail, level })
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const numbers = /^\d+(?:\.\d+){3}$/.test(host) || host.includes(':')
  if (url.username || url.password) add('Made to look like another site', `Everything before the @ is ignored. This address goes to ${host}.`)
  if (host.split('.').some(label => label.startsWith('xn--'))) add('Letters that can look like others', 'The name uses letters from outside the English alphabet. Some look the same as normal ones, so it may copy a name you know.')
  if (host === 'localhost' || /\.(?:localhost|local)$/.test(host) || /^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(host) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) || host === '::1' || (host.includes(':') && /^f[cd]/.test(host))) {
    add('Not on the internet', 'This points to a device on your own network, not to a public website.')
  } else if (numbers) add('Numbers instead of a name', 'Real businesses rarely send you to a bare number.')
  if (url.protocol === 'http:') add('Not encrypted', 'It starts with http, so others on the network can read what you send. Do not type a password there.')
  if (url.hostname.split('.').length > 5) add('A very long name', 'Only the last part before the first / says who owns the site. The rest can be anything.')
  if (url.port) add('An unusual door', `It uses port ${url.port}. Public websites rarely do.`)
  // Some sign-in services put the token after the #.
  const names = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()]
  if (names.some(name => SECRET_NAMES.test(name))) add('May contain a secret', 'It seems to carry a password, key or sign-in code. Do not share it.')
  if (names.some(name => REDIRECT_NAMES.test(name))) add('May send you on', 'It names another address to open next, so you may end up on a different site.')
  if (!signals.length) add('Nothing stands out', 'The address itself looks normal. Check that the name above is the one you expect.', 'info')
  return { host, signals }
}
