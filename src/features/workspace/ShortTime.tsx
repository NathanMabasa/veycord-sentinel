import { fullTime, when } from './when'

export default function ShortTime({ value, seconds }: { value: string; seconds?: boolean }) {
  return <time dateTime={value} title={fullTime(value)}>{when(value, Date.now(), seconds)}</time>
}
