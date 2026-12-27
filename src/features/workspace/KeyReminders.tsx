import { Link } from 'react-router-dom'
import type { SourceHealth } from '../../../server/data-model'
import { endingKeys } from './key-reminders'

export default function KeyReminders({ sources, here = false }: { sources: SourceHealth[]; here?: boolean }) {
  const ending = endingKeys(sources, Date.now())
  if (!ending.length) return null
  return <section className="key-reminders" aria-label="Keys that need replacing"><ul>{ending.map(item => <li key={item.source}>The key for <strong>{item.source}</strong> {item.text}.</li>)}</ul>
    {!here && <Link className="private-workspace__button is-secondary" to="/workspace#sources">Replace keys</Link>}</section>
}
