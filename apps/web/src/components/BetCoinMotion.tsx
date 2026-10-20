import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useMotionPreference } from '../animationSettings'
import { useGameStore } from '../store/gameStore'
import { FlightRibbon, MintedChip } from './ClubMotionArtwork'
import { NativeFlight, flightTransform } from './NativeFlight'
import './TableEconomyMotion.css'

export const BET_ARRIVAL_MS = 800
export const REDUCED_BET_ARRIVAL_MS = 120

interface CoinBurst {
  id: number
  amount: number
  action?: 'follow' | 'raise'
  from: { x: number; y: number }
  to: { x: number; y: number }
}

/** The authoritative balance stays in the store; this only reports visual arrival. */
export function BetCoinMotion({ onArrival }: { onArrival?: (eventId: number) => void }) {
  const event = useGameStore((state) => state.betMotion)
  const roomId = useGameStore((state) => state.roomId)
  const resumeEpoch = useGameStore((state) => state.resumeEpoch)
  const reducedMotion = useMotionPreference()
  const [bursts, setBursts] = useState<CoinBurst[]>([])
  const callbacks = useRef(onArrival)
  callbacks.current = onArrival
  const timers = useRef(new Map<number, { arrival: number; removal: number; arrived: boolean }>())
  const previous = useRef({ roomId, resumeEpoch, id: undefined as number | undefined })

  const clearTimers = () => {
    timers.current.forEach(({ arrival, removal }) => {
      window.clearTimeout(arrival)
      window.clearTimeout(removal)
    })
    timers.current.clear()
  }

  useLayoutEffect(() => {
    const changedContext = previous.current.roomId !== roomId || previous.current.resumeEpoch !== resumeEpoch
    if (changedContext || !event) {
      clearTimers()
      setBursts([])
      previous.current = { roomId, resumeEpoch, id: event?.id }
      return
    }
    if (event.id === previous.current.id) return
    previous.current.id = event.id
    const arrive = () => {
      const timer = timers.current.get(event.id)
      if (!timer || timer.arrived) return
      timer.arrived = true
      callbacks.current?.(event.id)
    }
    const origin = [...document.querySelectorAll<HTMLElement>('[data-duel-player]')].find((element) => element.dataset.duelPlayer === event.playerId)?.getBoundingClientRect()
    const pot = document.querySelector('[data-bet-pot]')?.getBoundingClientRect()
    const arrival = window.setTimeout(arrive, reducedMotion || !origin || !pot ? REDUCED_BET_ARRIVAL_MS : BET_ARRIVAL_MS)
    const removal = window.setTimeout(() => {
      arrive()
      timers.current.delete(event.id)
      setBursts((current) => current.filter((item) => item.id !== event.id))
    }, reducedMotion ? 550 : 1400)
    timers.current.set(event.id, { arrival, removal, arrived: false })
    if (!origin || !pot) return
    const burst = { ...event, from: { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 }, to: { x: pot.left + pot.width / 2, y: pot.top + pot.height / 2 } }
    setBursts((current) => [...current.filter((item) => item.id !== event.id), burst])
  }, [event, roomId, resumeEpoch, reducedMotion])

  useEffect(() => {
    const finish = () => {
      timers.current.forEach((timer, id) => {
        if (!timer.arrived) {
          timer.arrived = true
          callbacks.current?.(id)
        }
      })
      clearTimers()
      setBursts([])
    }
    const hidden = () => { if (document.hidden) finish() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('resize', finish)
    return () => {
      clearTimers()
      previous.current.id = undefined
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('resize', finish)
    }
  }, [])

  return <div className="bet-coin-layer" aria-hidden="true">
    {bursts.map((burst) => <div key={burst.id}>
      {!reducedMotion && <FlightRibbon from={burst.from} to={burst.to} lift={35} delay={.035} duration={.73} />}
      {!reducedMotion && Array.from({ length: 10 }, (_, index) => {
        const spread = (index % 5 - 2) * 7
        const lift = 30 + index % 3 * 10
        return <NativeFlight key={index} className="bet-flying-coin" duration={620} delay={index * 18} easing="ease-in-out" frames={[
          { transform: flightTransform(burst.from.x - 9 + spread, burst.from.y - 9, .6, 0, 12), offset: 0 },
          { transform: flightTransform((burst.from.x + burst.to.x) / 2 + spread * 2, Math.min(burst.from.y, burst.to.y) - lift, 1, 140 + index * 25, index % 2 ? 58 : -48), offset: .5 },
          { transform: flightTransform(burst.to.x - 9 + spread / 3, burst.to.y - 9, .8, 290 + index * 20, 8), offset: 1 },
        ]}><MintedChip tone={burst.action === 'raise' || index % 3 === 0 ? 'brass' : index % 3 === 1 ? 'peacock' : 'ivory'} /></NativeFlight>
      })}
      {!reducedMotion && <motion.span className="bet-pot-seal" style={{ left: burst.to.x, top: burst.to.y }} initial={{ scale: .55, opacity: 0, rotate: -20 }} animate={{ scale: [.55, 1.15, 1.25], opacity: [0, .8, 0], rotate: 14 }} transition={{ duration: .4, delay: BET_ARRIVAL_MS / 1000 }} />}
      <motion.span className="bet-pot-arrival" style={{ left: burst.to.x, top: burst.to.y - 12 }}
        initial={{ opacity: 0, scale: 0.8, y: 0 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.8, 1.1, 1], y: reducedMotion ? 0 : -22 }}
        transition={{ duration: reducedMotion ? 0.35 : 0.5, delay: (reducedMotion ? REDUCED_BET_ARRIVAL_MS : BET_ARRIVAL_MS) / 1000 }}
      >+{burst.amount}</motion.span>
    </div>)}
  </div>
}
