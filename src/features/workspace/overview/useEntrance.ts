import { useEffect, useRef, type RefObject } from 'react'
import { readPreferences } from '../preferences'

// Started on module load so the library is usually ready before workspace data arrives.
const gsapModule = import('gsap').catch(() => null)

/**
 * One entrance per view load, run once `ready` becomes true: panels rise in, the activity line draws, bars and
 * map points grow. Nothing loops and no number counts up, so motion never suggests live telemetry. Content is
 * already rendered and visible; with reduced motion, or if GSAP fails to load, it simply stays as it is.
 */
export function useEntrance(scope: RefObject<HTMLElement | null>, ready: boolean) {
  const played = useRef(false)
  useEffect(() => {
    if (!ready || played.current) return
    played.current = true
    if (readPreferences().reduceMotion) return
    let cancelled = false
    let revert: (() => void) | undefined
    void gsapModule.then(module => {
      const root = scope.current
      if (cancelled || !module || !root) return
      const { gsap } = module
      const media = gsap.matchMedia()
      media.add('(prefers-reduced-motion: no-preference)', () => {
        const timeline = gsap.timeline({ defaults: { ease: 'power2.out' } })
        const panels = root.querySelectorAll('[data-entrance="panel"]')
        if (panels.length) timeline.from(panels, { autoAlpha: 0, y: 14, duration: 0.42, stagger: 0.05, clearProps: 'opacity,visibility,transform' })
        root.querySelectorAll<SVGPathElement>('[data-entrance="line"]').forEach(path => {
          const length = path.getTotalLength()
          if (length > 0) timeline.fromTo(path, { strokeDasharray: length, strokeDashoffset: length }, { strokeDashoffset: 0, duration: 0.9, ease: 'power1.inOut', clearProps: 'strokeDasharray,strokeDashoffset' }, 0.2)
        })
        const fills = root.querySelectorAll('[data-entrance="fill"]')
        if (fills.length) timeline.from(fills, { autoAlpha: 0, duration: 0.6, clearProps: 'opacity,visibility' }, 0.45)
        const bars = root.querySelectorAll('[data-entrance="bar"]')
        if (bars.length) timeline.from(bars, { scaleY: 0, transformOrigin: '50% 100%', duration: 0.5, stagger: 0.04, clearProps: 'transform' }, 0.25)
        const growth = root.querySelectorAll('[data-entrance="grow"]')
        if (growth.length) timeline.from(growth, { scaleX: 0, transformOrigin: '0% 50%', duration: 0.55, stagger: 0.04, clearProps: 'transform' }, 0.3)
        const points = root.querySelectorAll('[data-entrance="point"]')
        if (points.length) timeline.from(points, { scale: 0, transformOrigin: '50% 50%', duration: 0.4, stagger: 0.03, ease: 'back.out(2)', clearProps: 'transform' }, 0.4)
      })
      revert = () => media.revert()
    })
    return () => { cancelled = true; revert?.() }
  }, [ready, scope])
}
