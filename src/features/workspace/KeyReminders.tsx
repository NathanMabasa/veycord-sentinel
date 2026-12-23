import type { SourceHealth } from '../../../server/data-model'
import { endingKeys } from './key-reminders'

export default function KeyReminders({ sources }: { sources: SourceHealth[] }) {
  const ending = endingKeys(sources, Date.now())
  if (!ending.length) return null
  return <section className="key-reminders" aria-label="Keys that need replacing"><ul>{ending.map(item => <li key={item.source}>The key for <strong>{item.source}</strong> {item.text}.</li>)}</ul>
    <a className="private-workspace__button is-secondary" href="/account#connections">Replace keys</a></section>
}
