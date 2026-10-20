import { memo, useLayoutEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { useMotionPreference } from '../animationSettings'
import './DuelArena.css'

type Point = { x: number; y: number }
type Arena = { start: Point; end: Point; impact: Point }

/** Decorative only: no hands, names or outcome are passed to the duel. */
export const CompareDuel = memo(function CompareDuel({ initiatorId, targetId }: { initiatorId: string; targetId: string }) {
  const [arena, setArena] = useState<Arena>()
  const reducedMotion = useMotionPreference()
  useLayoutEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const seats = [...document.querySelectorAll<HTMLElement>('[data-duel-player]')]
      const start = seats.find(seat => seat.dataset.duelPlayer === initiatorId)?.getBoundingClientRect()
      const end = seats.find(seat => seat.dataset.duelPlayer === targetId)?.getBoundingClientRect()
      if (!start || !end) return
      const a = { x: start.left + start.width / 2, y: start.top + start.height / 2 }
      const b = { x: end.left + end.width / 2, y: end.top + end.height / 2 }
      setArena({ start: a, end: b, impact: {
        x: Math.min(innerWidth - 72, Math.max(72, (a.x + b.x) / 2)),
        y: Math.min(innerHeight - 76, Math.max(76, (a.y + b.y) / 2)),
      } })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [initiatorId, targetId])
  if (!arena) return null
  return <div className={`duel-layer duel-layer--clash${reducedMotion ? ' duel-layer--simple' : ''}`} data-duel-initiator={initiatorId} data-duel-target={targetId} role="status" aria-label="双方正在决斗比牌">
    <div className="clash-vignette" aria-hidden="true" />
    {[arena.start, arena.end].map((point, index) => {
      const dx = arena.impact.x - point.x, dy = arena.impact.y - point.y
      const distance = Math.hypot(dx, dy)
      return <div key={index} className={`clash-lane clash-lane--${index ? 'peacock' : 'brass'}`} aria-hidden="true" style={{ left: point.x, top: point.y, width: distance, transform: `rotate(${Math.atan2(dy, dx)}rad)`, '--run': `${Math.max(0, distance - 34)}px` } as CSSProperties}>
        <i className="clash-lock"><b /><b /></i>
        <i className="clash-wake" /><i className="clash-tracer" /><i className="clash-projectile" />
      </div>
    })}
    <div className="clash-impact" style={{ left: arena.impact.x, top: arena.impact.y }} aria-hidden="true">
      <i className="clash-pressure" /><i className="clash-shock clash-shock--outer" /><i className="clash-shock clash-shock--inner" />
      <i className="clash-flare" /><i className="clash-flare clash-flare--counter" />
      <i className="clash-cut clash-cut--gold" /><i className="clash-cut clash-cut--steel" />
      {!reducedMotion && Array.from({ length: 28 }, (_, index) => {
        const angle = index * 2.39996
        const distance = 60 + index % 5 * 23
        return <i key={index} className={`clash-debris${index % 4 === 0 ? ' clash-debris--hot' : ''}`} style={{ '--dx': `${Math.cos(angle) * distance}px`, '--dy': `${Math.sin(angle) * distance * .66}px`, '--angle': `${angle}rad`, '--delay': `${450 + index % 4 * 17}ms`, width: index % 4 === 0 ? 17 : 5 + index % 3 * 3 } as CSSProperties} />
      })}
      <div className="clash-seal"><i /><div><span>V</span><b>/</b><span>S</span></div><small>对 决</small></div>
      <i className="clash-afterglow" />
    </div>
  </div>
})
