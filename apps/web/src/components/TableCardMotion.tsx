import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NativeFlight, flightTransform } from './NativeFlight'
import type { Player } from '../store/gameStore'
import { playSound } from '../audio/sound'
import { useGameStore } from '../store/gameStore'
import { useMotionPreference } from '../animationSettings'
import { CardBackArtwork } from './CardArtwork'
import './TableCardMotion.css'

interface Flight {
  id: string
  from: { x: number; y: number }
  to: { x: number; y: number }
  delay: number
  discard: boolean
  rotation: number
  gather: { x: number; y: number }
  gatherAt: number
}

export function useTableCardMotion(roomId: string | undefined, status: string, players: Player[], comparing: boolean) {
  const resumeEpoch = useGameStore((state) => state.resumeEpoch)
  const lastEpoch = useRef(resumeEpoch)
  const resuming = lastEpoch.current !== resumeEpoch
  const previous = useRef({ roomId, status: 'waiting', folded: new Set<string>() })
  const batch = useRef(0)
  const [queued, setQueued] = useState<string[]>([])
  const [flights, setFlights] = useState<Flight[]>([])
  const [dealing, setDealing] = useState(false)
  const reducedMotion = useMotionPreference()
  const newRound = status === 'active' && (previous.current.status !== 'active' || previous.current.roomId !== roomId)
  const newlyFolded = players.filter((player) => player.state === '已弃牌' && !previous.current.folded.has(player.id))
  const busy = !resuming && (flights.length > 0 || queued.length > 0 || newlyFolded.length > 0 || newRound)

  useLayoutEffect(() => {
    const folded = new Set(players.filter((player) => player.state === '已弃牌').map((player) => player.id))
    if (lastEpoch.current !== resumeEpoch) {
      lastEpoch.current = resumeEpoch
      previous.current = { roomId, status, folded }
      setFlights([]); setQueued([]); setDealing(false)
      return
    }
    const added = [...folded].filter((id) => !previous.current.folded.has(id))
    const start = status === 'active' && (previous.current.status !== 'active' || previous.current.roomId !== roomId)
    const changedRoom = previous.current.roomId !== roomId
    previous.current = { roomId, status, folded }
    if (changedRoom || status === 'waiting') {
      if (flights.length) setFlights([])
      if (queued.length) setQueued([])
      setDealing(false)
      if (!start) return
    }
    const pending = start ? [] : [...new Set([...queued, ...added])]
    if (comparing || (!start && flights.length > 0)) {
      if (added.length) setQueued(pending)
      return
    }
    if (!start && !pending.length) return
    const pile = document.querySelector('[data-card-pile]')?.getBoundingClientRect()
    if (!pile) {
      setQueued([])
      return
    }
    const center = { x: pile.left + pile.width / 2, y: pile.top + pile.height / 2 }
    const participants = start ? players.filter(player => player.participating !== false) : players.filter((player) => pending.includes(player.id))
    const anchors = [...document.querySelectorAll<HTMLElement>('[data-card-owner]')]
    batch.current += 1
    const next = participants.flatMap((player, seatIndex) => {
      const anchor = anchors.find((element) => element.dataset.cardOwner === player.id)
      if (!anchor) return []
      const bounds = anchor.getBoundingClientRect()
      const cardAnchors = [...anchor.children].filter((element) => element.matches('.playing-card, span'))
      return [0, 1, 2].map((cardIndex) => {
        const cardBounds = cardAnchors[cardIndex]?.getBoundingClientRect()
        const position = cardBounds
          ? { x: cardBounds.left + cardBounds.width / 2, y: cardBounds.top + cardBounds.height / 2 }
          : { x: bounds.left + bounds.width / 2 + (cardIndex - 1) * 18, y: bounds.top + bounds.height / 2 }
        return {
          id: `${batch.current}-${player.id}-${cardIndex}`,
          from: start ? center : position,
          to: start ? position : center,
          delay: reducedMotion ? 0 : start ? (cardIndex * participants.length + seatIndex) * 0.075 : cardIndex * 0.09,
          discard: !start,
          rotation: (cardIndex - 1) * 12,
          gather: { x: bounds.left + bounds.width / 2 + (cardIndex - 1) * 2, y: bounds.top + bounds.height / 2 },
          // Offset the existing stagger so all three cards gather together.
          gatherAt: 0.45 - cardIndex * 0.15,
        }
      })
    })
    setQueued([])
    setDealing(start)
    setFlights(next)
  }, [roomId, status, players, comparing, queued, flights.length, reducedMotion, resumeEpoch])

  useEffect(() => {
    if (!flights.length) return
    const duration = reducedMotion ? 80 : (Math.max(...flights.map((flight) => flight.delay)) + 0.65) * 1000
    const timer = window.setTimeout(() => { setFlights([]); setDealing(false) }, duration)
    return () => window.clearTimeout(timer)
  }, [flights, reducedMotion])

  useEffect(() => {
    if (!flights.length) return
    const soundTimers = flights.filter((flight) => !flight.discard).map((flight) => window.setTimeout(() => playSound('deal'), flight.delay * 1000))
    return () => soundTimers.forEach(window.clearTimeout)
  }, [flights])

  return { busy, dealing: dealing || newRound, flights, reducedMotion: Boolean(reducedMotion) }
}

export function TableCardMotion({ flights, reducedMotion }: { flights: Flight[]; reducedMotion: boolean }) {
  return <div className="card-flight-layer" aria-hidden="true">
    {flights.map((flight) => {
      const startX = flight.from.x - 22
      const startY = flight.from.y - 31
      const endX = flight.to.x - 22
      const endY = flight.to.y - 31
      const times = flight.discard ? [0, flight.gatherAt, (flight.gatherAt + 0.9) / 2, 0.9, 1] : [0, 0.52, 0.8, 0.9, 1]
      const xs = reducedMotion ? [endX, endX] : flight.discard ? [startX, flight.gather.x - 22, (flight.gather.x + flight.to.x) / 2 - 22, endX, endX] : [startX, (startX + endX) / 2, endX + (endX - startX) * .012, endX, endX]
      const ys = reducedMotion ? [endY, endY] : flight.discard ? [startY, flight.gather.y - 31, (flight.gather.y + flight.to.y) / 2 - 44, endY + 2, endY] : [startY, (startY + endY) / 2 - 16, endY + 3, endY - 1, endY]
      const rotations = reducedMotion ? [0, 0] : flight.discard ? [flight.rotation, 0, 4, 0, 0] : [0, flight.rotation * .65, flight.rotation + 1, flight.rotation - .4, flight.rotation]
      const scales = reducedMotion ? [1, 1] : flight.discard ? [1, .96, .88, .76, .75] : [1, 1.035, .975, 1.012, 1]
      return <NativeFlight
        key={flight.id}
        className={`flying-card table-motion-card${flight.discard ? ' table-motion-card--discard' : ''}`}
        duration={reducedMotion ? 60 : 600} delay={reducedMotion ? 0 : flight.delay * 1000} easing="cubic-bezier(.22,1,.36,1)"
        frames={xs.map((x, index) => ({ transform: flightTransform(x, ys[index], scales[index], rotations[index]), offset: reducedMotion ? index : times[index] }))}
        opacity={[{ opacity: 0, offset: 0 }, { opacity: 1, offset: .08 }, { opacity: 1, offset: .8 }, { opacity: 1, offset: .96 }, { opacity: reducedMotion || flight.discard ? 0 : 1, offset: 1 }]}
      ><CardBackArtwork /></NativeFlight>
    })}
  </div>
}
