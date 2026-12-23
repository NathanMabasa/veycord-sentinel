import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'

const STEP = 24
const REACH = 84

/** An invented rhythm, not measured data. Low in the middle so it never reaches the buttons. */
const BARS = Array.from({ length: REACH * 2 + 1 }, (_, index) => {
  const x = index - REACH
  const wave = Math.abs(Math.sin(x * .9) + Math.sin(x * .37 + 1) + Math.sin(x * 2.3) * .6)
  return { x, height: Math.min(Math.abs(x) < 12 ? 2 : 5, 1 + Math.round(wave * 1.8)) }
})

/** The dots from the sign-in page, spread behind a section. They light up once when scrolled to, then only answer the pointer. */
export function SignalField({ className, labelledBy, children }: { className: string; labelledBy: string; children: ReactNode }) {
  const section = useRef<HTMLElement>(null)
  const glow = useRef<SVGSVGElement>(null)
  const [state, setState] = useState<'' | 'is-waiting' | 'is-lighting'>('')
  useEffect(() => {
    if (!section.current || !('IntersectionObserver' in window)) return
    setState('is-waiting')
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      setState('is-lighting')
      observer.disconnect()
    }, { threshold: .35 })
    observer.observe(section.current)
    return () => observer.disconnect()
  }, [])
  function follow(event: PointerEvent<HTMLElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    glow.current?.style.setProperty('--x', `${event.clientX - box.left}px`)
    glow.current?.style.setProperty('--y', `${event.clientY - box.top}px`)
  }
  const field = (id: string, radius: number) => <>
    <defs><pattern id={id} x={-STEP / 2} y={-STEP} width={STEP} height={STEP} patternUnits="userSpaceOnUse"><circle cx={STEP / 2} cy={STEP / 2} r={radius} /></pattern></defs>
    <rect x={-REACH * STEP} y={-1200} width={REACH * STEP * 2} height={1200} fill={`url(#${id})`} />
  </>
  return <section ref={section} className={`${className} vs-signal ${state}`} aria-labelledby={labelledBy} onPointerMove={follow}>
    <div className="vs-signal__dots" aria-hidden="true">
      <svg className="vs-signal__field"><svg x="50%" y="100%" overflow="visible">{field('signal-dots', 2.6)}</svg></svg>
      <svg className="vs-signal__bars"><svg x="50%" y="100%" overflow="visible">
        {BARS.flatMap(({ x, height }) => Array.from({ length: height }, (_, level) => <circle key={`${x}-${level}`} cx={x * STEP} cy={-(level + .5) * STEP} r="3.6" style={{ animationDelay: `${Math.abs(x) * 16 + level * 70}ms` }} />))}
      </svg></svg>
      <svg ref={glow} className="vs-signal__glow"><svg x="50%" y="100%" overflow="visible">{field('signal-glow', 3.2)}</svg></svg>
    </div>
    {children}
  </section>
}
