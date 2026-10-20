import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'

export function flightTransform(x: number, y: number, scale = 1, rotate = 0, tilt = 0, perspective = 240): string {
  return `perspective(${perspective}px) translate3d(${x}px,${y}px,0) rotate(${rotate}deg) rotateX(${tilt}deg) scale(${scale})`
}

/** Immutable, keyed visual flight. The browser owns frames; game timers own arrival. */
export function NativeFlight({ className, frames, opacity, duration, delay = 0, easing = 'cubic-bezier(.22,.65,.28,1)', style, playerId, flightIndex, children }: {
  className: string; frames: Keyframe[]; opacity?: Keyframe[]; duration: number; delay?: number; easing?: string; style?: CSSProperties; playerId?: string; flightIndex?: number; children: ReactNode
}) {
  const element = useRef<HTMLSpanElement>(null)
  const plan = useRef({ frames, opacity, duration, delay, easing })
  useLayoutEffect(() => {
    const node = element.current
    if (!node) return
    const flight = plan.current
    const timing: KeyframeAnimationOptions = { duration: flight.duration, delay: flight.delay, easing: flight.easing, fill: 'both' }
    const movement = node.animate(flight.frames, timing)
    const visibility = node.animate(flight.opacity ?? [{ opacity: 0, offset: 0 }, { opacity: 1, offset: .08 }, { opacity: 1, offset: .9 }, { opacity: 0, offset: 1 }], { ...timing, easing: 'linear' })
    return () => { movement.cancel(); visibility.cancel() }
  }, [])
  return <span ref={element} className={className} data-holdem-motion-player={playerId} data-holdem-flight-index={flightIndex} style={{ ...style, opacity: 0, transform: String(plan.current.frames[0]?.transform ?? 'none') }}>{children}</span>
}
