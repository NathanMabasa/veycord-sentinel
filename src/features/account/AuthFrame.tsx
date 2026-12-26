import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ExternalLink, Eye, EyeOff } from 'lucide-react'
import Brand from '../../components/Brand'

/** Bright lead and muted continuation, the public site's heading pattern. */
export function AuthHeading({ lead, rest }: { lead: string; rest?: string }) {
  return <h1 className="auth-heading" tabIndex={-1}>{lead}{rest && <> <span>{rest}</span></>}</h1>
}

const STEPS = ['Account', 'Confirm email', 'Authenticator'] as const

/** Sign-up really is a three-step sequence, so the steps are numbered. */
export function AuthSteps({ current }: { current: 0 | 1 | 2 }) {
  return <ol className="auth-steps" aria-label="Account setup steps">
    {STEPS.map((step, index) => <li key={step} className={index < current ? 'is-done' : index === current ? 'is-current' : undefined} aria-current={index === current ? 'step' : undefined}>
      <span aria-hidden="true">{index + 1}</span>{step}
    </li>)}
  </ol>
}

type PasswordProps = { id: string; value: string; onChange: (value: string) => void; autoComplete: 'current-password' | 'new-password'; minLength?: number; describedBy?: string }

export function PasswordField({ id, value, onChange, autoComplete, minLength, describedBy }: PasswordProps) {
  const [visible, setVisible] = useState(false)
  return <div className="auth-password">
    <input id={id} type={visible ? 'text' : 'password'} minLength={minLength} maxLength={128} autoComplete={autoComplete} required aria-describedby={describedBy} value={value} onChange={event => onChange(event.target.value)} />
    <button type="button" className="auth-password__toggle" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} aria-controls={id} onClick={() => setVisible(current => !current)}>
      {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  </div>
}

export type AuthStep = 'login' | 'signup' | 'email' | 'link' | 'authenticator' | 'reset'

const PICTURES: Record<AuthStep, { title: string; caption: string; dots: string[] }> = {
  login: { title: 'Sign in', caption: 'Your password opens the first lock. Your authenticator opens the second.', dots: [
    '....#####....', '...#.....#...', '...#.....#...', '...#.....#...', '.###########.', '.#.........#.', '.#....#....#.',
    '.#...###...#.', '.#....#....#.', '.#....#....#.', '.#.........#.', '.###########.', '.............'] },
  signup: { title: 'Create your account', caption: 'One workspace for your team, closed to everyone else.', dots: [
    '...####......', '..#....#.....', '..#....#.....', '..#....#.....', '...####......', '..........#..', '..........#..',
    '..#####.#####', '.#.....#..#..', '#.........#..', '#............', '#.......#....', '#########....'] },
  email: { title: 'Confirm your email', caption: 'The code proves the address is yours. It works for 15 minutes.', dots: [
    '.............', '#############', '##.........##', '#.#.......#.#', '#..#.....#..#', '#...#...#...#', '#....#.#....#',
    '#.....#.....#', '#...........#', '#...........#', '#############', '.............', '.............'] },
  link: { title: 'Confirm your email', caption: 'The link proves the address is yours. It works for one hour.', dots: [
    '.............', '#############', '##.........##', '#.#.......#.#', '#..#.....#..#', '#...#...#...#', '#....#.#....#',
    '#.....#.....#', '#...........#', '#...........#', '#############', '.............', '.............'] },
  authenticator: { title: 'Authenticator', caption: 'The code changes every 30 seconds, so a stolen password is not enough.', dots: [
    '......#......', '....##.##....', '.###.....###.', '.#.........#.', '.#.......#.#.', '.#......#..#.', '.#.#...#...#.',
    '.#..#.#....#.', '..#..#....#..', '..#.......#..', '...#.....#...', '....##.##....', '......#......'] },
  reset: { title: 'Reset your password', caption: 'One link, one hour, one use.', dots: [
    '.............', '.............', '..###........', '.#...#.......', '#.....#......', '#.....#######', '#.....#..#.#.',
    '.#...#...#.#.', '..###........', '.............', '.............', '.............', '.............'] },
}

const SIZE = 23
const INSET = (SIZE - 13) / 2
const CELLS = Array.from({ length: SIZE * SIZE }, (_, index) => {
  const x = index % SIZE, y = Math.floor(index / SIZE)
  return { x, y, delay: Math.round(Math.hypot(x - SIZE / 2 + .5, y - SIZE / 2 + .5) * 38) }
})

/** Dots that rearrange once when the step changes, and brighten under the pointer. Nothing moves on its own. */
function DotPicture({ step }: { step: AuthStep }) {
  const picture = useRef<HTMLDivElement>(null)
  const { dots } = PICTURES[step]
  function follow(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    picture.current?.style.setProperty('--x', `${event.clientX - box.left}px`)
    picture.current?.style.setProperty('--y', `${event.clientY - box.top}px`)
  }
  return <div className="auth-dots" ref={picture} onPointerMove={follow} aria-hidden="true">
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} key={step}>
      {CELLS.map(({ x, y, delay }) => <circle key={`${x}-${y}`} cx={x + .5} cy={y + .5} r=".17" style={{ animationDelay: `${delay}ms` }}
        className={dots[y - INSET]?.[x - INSET] === '#' ? 'is-lit' : undefined} />)}
    </svg>
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="auth-dots__glow">
      {CELLS.map(({ x, y }) => <circle key={`${x}-${y}`} cx={x + .5} cy={y + .5} r=".2" />)}
    </svg>
  </div>
}

export function AuthFrame({ step, children }: { step: AuthStep; children: ReactNode }) {
  const { title, caption } = PICTURES[step]
  useEffect(() => { document.title = `${title} | Veycord Sentinel` }, [title])
  const shown = useRef(step)
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    // The control that was focused is gone after a step change; a field that focused itself keeps focus.
    if (!(document.activeElement instanceof HTMLInputElement)) document.querySelector<HTMLElement>('.auth-heading')?.focus()
  }, [step])
  return <main className="site-public auth-page">
    <header className="auth-top">
      <Brand />
      <a href="https://veycordsentinel.com">Veycord website <ExternalLink size={14} aria-hidden="true" /></a>
    </header>
    <div className="auth-main"><div className="auth-form">{children}</div></div>
    <aside className="auth-art" aria-label="About this step">
      <DotPicture step={step} />
      <p>{caption}</p>
    </aside>
  </main>
}
