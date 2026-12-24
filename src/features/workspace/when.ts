const clock = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const

/** The shortest time that is still clear: 07:41 today, "Yesterday, 19:05", "12 Dec, 19:05", then the year. */
export function when(value: string | null, now = Date.now(), seconds = false): string {
  const date = new Date(value ?? '')
  if (Number.isNaN(date.getTime())) return 'Unknown'
  const time = new Intl.DateTimeFormat('en-GB', seconds ? { ...clock, second: '2-digit' } : clock).format(date)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) return time
  if (date.toDateString() === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString()) return `Yesterday, ${time}`
  const sameYear = date.getFullYear() === today.getFullYear()
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(date)
  return `${day}, ${time}`
}

export function fullTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }).format(date)
}

/** "Yesterday, 19:05" starts a table cell but not a sentence. */
export const inSentence = (value: string) => value.replace(/^Yesterday/, 'yesterday')
