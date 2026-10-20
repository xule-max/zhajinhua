import { useEffect } from 'react'
import { animate, motion, useMotionValue, useTransform } from 'motion/react'
import { useMotionPreference } from '../animationSettings'

export function AnimatedNumber({ value, signed = false }: { value: number; signed?: boolean }) {
  const counter = useMotionValue(value)
  const reducedMotion = useMotionPreference()
  const text = useTransform(counter, (current) => {
    const rounded = Math.round(current)
    return `${signed && rounded > 0 ? '+' : ''}${rounded}`
  })
  useEffect(() => {
    const animation = animate(counter, value, { duration: reducedMotion ? 0 : 0.32, ease: 'easeOut' })
    return () => animation.stop()
  }, [counter, value, reducedMotion])
  return <motion.span aria-label={`${signed && value > 0 ? '+' : ''}${value}`}>{text}</motion.span>
}
