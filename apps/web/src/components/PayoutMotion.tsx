import { useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useMotionPreference } from '../animationSettings'
import { FlightRibbon, MintedChip } from './ClubMotionArtwork'
import { NativeFlight, flightTransform } from './NativeFlight'
import { PayoutCrest } from './PayoutCrest'
import { PayoutArrivalBurst } from './PayoutArrivalBurst'
import { layoutPayoutCrests } from './payoutLayout'
import './TableEconomyMotion.css'

export const PAYOUT_DURATION_MS = 2300
export const PAYOUT_ARRIVAL_MS = 850

interface PayoutMotionProps {
  winnerId: string
  pot: number
  netScore: number
  onArrival?: () => void
  onComplete: () => void
}

interface PayoutAnchors {
  pot: { x: number; y: number }
  winner: { x: number; y: number }
  crest: { x: number; y: number; width: number; compact: boolean }
}

/** Mount only for a live round completion, after any comparison has closed. */
export function PayoutMotion({ winnerId, pot, netScore, onArrival, onComplete }: PayoutMotionProps) {
  const reducedMotion = useMotionPreference()
  const [anchors, setAnchors] = useState<PayoutAnchors>()
  const callbacks = useRef({ onArrival, onComplete })
  callbacks.current = { onArrival, onComplete }

  useLayoutEffect(() => {
    let arrived = false
    let finished = false
    const arrive = () => {
      if (arrived) return
      arrived = true
      callbacks.current.onArrival?.()
    }
    const finish = () => {
      if (finished) return
      finished = true
      arrive()
      callbacks.current.onComplete()
    }
    const seat = [...document.querySelectorAll<HTMLElement>('[data-seat-id]')].find((element) => element.dataset.seatId === winnerId)
    const avatar = [...document.querySelectorAll<HTMLElement>('[data-duel-player]')].find((element) => element.dataset.duelPlayer === winnerId)
    const winnerBounds = (avatar ?? seat)?.getBoundingClientRect()
    const seatBounds = (seat ?? avatar)?.getBoundingClientRect()
    const potBounds = document.querySelector('[data-bet-pot]')?.getBoundingClientRect()
    const hasAnchors = Boolean(winnerBounds && seatBounds && potBounds)
    if (winnerBounds && seatBounds && potBounds) {
      const self = seat?.classList.contains('player-seat--self')
      const cards = !self && [...document.querySelectorAll<HTMLElement>('[data-card-owner]')].find(element => element.dataset.cardOwner === winnerId)
      const winner = { x: winnerBounds.left + winnerBounds.width / 2, y: winnerBounds.top + winnerBounds.height / 2 }
      const obstacles = [...document.querySelectorAll<HTMLElement>('[data-seat-id],.topbar')].filter(element => element !== seat).map(element => element.getBoundingClientRect())
      const layout = layoutPayoutCrests([{ id: winnerId, avatar: winner, seat: seatBounds, isSelf: Boolean(self), cardsBottom: cards ? cards.getBoundingClientRect().bottom : undefined }], { width: window.innerWidth, height: window.innerHeight }, obstacles)
      setAnchors({
        pot: { x: potBounds.left + potBounds.width / 2, y: potBounds.top + potBounds.height / 2 },
        winner,
        crest: { ...layout.positions[winnerId], width: layout.width, compact: layout.compact },
      })
    } else {
      setAnchors(undefined)
    }
    const arrivalTimer = window.setTimeout(arrive, reducedMotion || !hasAnchors ? 120 : PAYOUT_ARRIVAL_MS)
    const finishTimer = window.setTimeout(finish, reducedMotion || !hasAnchors ? 700 : PAYOUT_DURATION_MS)
    const hidden = () => { if (document.hidden) finish() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('resize', finish)
    return () => {
      window.clearTimeout(arrivalTimer)
      window.clearTimeout(finishTimer)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('resize', finish)
    }
  }, [winnerId, pot, reducedMotion])

  if (!anchors) return null
  return <div className="payout-motion-layer" data-payout-player={winnerId} data-payout-kind="zhajinhua" aria-hidden="true">
    {!reducedMotion && <>
      <FlightRibbon from={anchors.pot} to={anchors.winner} lift={46} delay={.08} duration={.76} payout />
      <motion.span className="payout-pot-ring" style={{ left: anchors.pot.x, top: anchors.pot.y }}
        initial={{ opacity: 0, scale: 1.25 }} animate={{ opacity: [0, 0.8, 0], scale: [1.25, 0.5, 0.2] }} transition={{ duration: 0.4 }} />
      {Array.from({ length: 14 }, (_, index) => {
        const angle = index * Math.PI * 2 / 14
        const spreadX = Math.cos(angle) * (20 + index % 3 * 6)
        const spreadY = Math.sin(angle) * 16
        const lift = Math.min(anchors.pot.y, anchors.winner.y) - 42 - index % 3 * 7
        return <NativeFlight key={index} className="bet-flying-coin payout-flying-coin" duration={580} delay={index * 18} easing="cubic-bezier(.3,.05,.45,1)" frames={[
          { transform: flightTransform(anchors.pot.x - 9 + spreadX, anchors.pot.y - 9 + spreadY, .7, index * 17, 12), offset: 0 },
          { transform: flightTransform(anchors.pot.x - 9 + spreadX * .3, anchors.pot.y - 9 + spreadY * .3, 1.05, index * 17 + 45, -32), offset: .23 },
          { transform: flightTransform((anchors.pot.x + anchors.winner.x) / 2 - 9 + Math.cos(angle) * 7, lift, .9, 150 + index * 18, index % 2 ? 54 : -44), offset: .62 },
          { transform: flightTransform(anchors.winner.x - 9, anchors.winner.y - 9, .22, 300 + index * 13, 8), offset: 1 },
        ]}><MintedChip tone={index % 4 === 0 ? 'ivory' : 'brass'} /></NativeFlight>
      })}
      <PayoutArrivalBurst x={anchors.winner.x} y={anchors.winner.y} delayMs={PAYOUT_ARRIVAL_MS - 40} />
    </>}
    <PayoutCrest amount={netScore} caption="本局净赢" detail={`收取底池 ${pot}`} x={anchors.crest.x} y={anchors.crest.y} width={anchors.crest.width} compact={anchors.crest.compact} delayMs={reducedMotion ? 120 : PAYOUT_ARRIVAL_MS} reduced={reducedMotion} />
  </div>
}
