import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { CardBackArtwork } from './CardArtwork'
import { FlightRibbon, MintedChip } from './ClubMotionArtwork'
import { NativeFlight, flightTransform } from './NativeFlight'
import { PayoutCrest } from './PayoutCrest'
import { PayoutArrivalBurst } from './PayoutArrivalBurst'
import { layoutPayoutCrests, type PayoutRecipientAnchor } from './payoutLayout'
import { BOARD_CARD_FLIGHT_MS, HOLE_CARD_FLIGHT_MS, holdemBoardCardSchedule, holdemBoardDuration, holdemDealDuration, holdemHoleCardSchedule } from '../holdem/dealTiming'
import './HoldemTableMotion.css'

export const DEAL_DURATION_MS = holdemDealDuration(6)
export const BET_ARRIVAL_MS = 550
export const BET_DURATION_MS = 850
export const FOLD_DURATION_MS = 560
export const PAYOUT_ARRIVAL_MS = 650
export const PAYOUT_DURATION_MS = 2050
export const REDUCED_PAYOUT_DURATION_MS = 700
export const REDUCED_MOTION_DURATION_MS = 180

export interface HoldemMotionEvent {
  id: string
  kind: 'deal' | 'board' | 'fold' | 'bet' | 'payout'
  players: Array<{ id: string; amount?: number; allIn?: boolean }>
  boardIndices?: number[]
}

interface HoldemTableMotionProps {
  events: HoldemMotionEvent[]
  reduced: boolean
  onComplete: (id: string) => void
  onArrival?: (id: string) => void
  onCardArrival?: (id: string, index: number, playerId?: string) => void
}

type Point = { x: number; y: number }
type CardTarget = Point & { scale: number }
interface MotionPlayer {
  id: string
  point: Point
  label: Point
  winLabel: Point
  cards: CardTarget[]
  amount?: number
  allIn: boolean
}
interface MotionPlan {
  id: string
  kind: HoldemMotionEvent['kind']
  players: MotionPlayer[]
  boardCards: Array<CardTarget & { index: number }>
  pot: Point
  deck: Point
  discard: Point
  reduced: boolean
  crests?: ReturnType<typeof layoutPayoutCrests>
}
interface RunningEvent {
  source: HoldemMotionEvent
  plan: MotionPlan
  arrivalTimer: ReturnType<typeof setTimeout>
  completeTimer: ReturnType<typeof setTimeout>
  cardTimers: Array<ReturnType<typeof setTimeout>>
  arrived: boolean
}
interface PendingEvent {
  frame: number
}

const chipOffsets = [
  [-12, -5], [-5, -10], [5, -7], [12, 0], [-8, 5], [0, 2], [8, 7], [-1, 11],
] as const
const sparkDirections = [[-20, -21], [22, -15], [-27, 5], [25, 11], [-7, -29], [7, 26]] as const
const durationFor = (event: HoldemMotionEvent, reduced: boolean) => event.kind === 'deal' ? holdemDealDuration(event.players.length, reduced) : event.kind === 'board' ? holdemBoardDuration(event.boardIndices ?? [], reduced) : reduced ? event.kind === 'payout' ? REDUCED_PAYOUT_DURATION_MS : REDUCED_MOTION_DURATION_MS : event.kind === 'fold' ? FOLD_DURATION_MS : event.kind === 'bet' ? BET_DURATION_MS : PAYOUT_DURATION_MS
const arrivalFor = (event: HoldemMotionEvent, reduced: boolean) => reduced ? REDUCED_MOTION_DURATION_MS : event.kind === 'bet' ? BET_ARRIVAL_MS : event.kind === 'payout' ? PAYOUT_ARRIVAL_MS : durationFor(event, reduced)

function visibleRect(element: Element | undefined | null): DOMRect | undefined {
  if (!element) return undefined
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? rect : undefined
}

function playerAnchor(attribute: 'data-holdem-player' | 'data-holdem-cards', id: string): Element | undefined {
  return Array.from(document.querySelectorAll(`[${attribute}]`)).find((element) => element.getAttribute(attribute) === id && visibleRect(element))
}

const center = (rect: DOMRect): Point => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

function makePlan(event: HoldemMotionEvent, reduced: boolean): MotionPlan | undefined {
  const pot = visibleRect(document.querySelector('[data-holdem-pot]'))
  const deck = visibleRect(document.querySelector('[data-holdem-deck]'))
  const discard = visibleRect(document.querySelector('[data-holdem-discard]'))
  if (!pot || ((event.kind === 'deal' || event.kind === 'board') && !deck) || (event.kind === 'fold' && !discard) || (event.kind !== 'board' && !event.players.length)) return undefined
  const boardCards: MotionPlan['boardCards'] = []
  if (event.kind === 'board') {
    for (const card of holdemBoardCardSchedule(event.boardIndices ?? [], reduced)) {
      const target = visibleRect(document.querySelector(`[data-holdem-board-index="${card.index}"]`))
      if (!target) return undefined
      boardCards.push({ index: card.index, ...center(target), scale: Math.min(2.2, Math.max(0.5, target.width / 32)) })
    }
    if (!boardCards.length) return undefined
  }
  const players: MotionPlayer[] = []
  const recipients: PayoutRecipientAnchor[] = []
  for (const player of event.players.slice(0, 6)) {
    const anchor = playerAnchor('data-holdem-player', player.id)
    const rect = visibleRect(anchor)
    if (!rect) return undefined
    const cardArea = playerAnchor('data-holdem-cards', player.id)
    const cardRect = visibleRect(cardArea)
    const avatar = event.kind === 'payout' ? visibleRect(anchor?.querySelector('.holdem-avatar')) : undefined
    const point = center(avatar ?? rect)
    const isSelf = Boolean(anchor?.closest('.holdem-self-dock'))
    const label = { x: point.x, y: isSelf ? rect.top - 25 : Math.max(rect.bottom, cardRect?.bottom ?? 0) + 22 }
    const winLabel = { x: point.x, y: isSelf ? label.y - 28 : label.y }
    const cards = [0, 1].map((index): CardTarget => {
      const individual = cardArea ? Array.from(cardArea.querySelectorAll('[data-holdem-card-index]')).find((element) => element.getAttribute('data-holdem-card-index') === String(index)) : undefined
      const target = visibleRect(individual)
      if (target) return { ...center(target), scale: Math.min(2.2, Math.max(0.5, target.width / 32)) }
      if (cardRect) return { x: cardRect.left + cardRect.width * (index ? 0.75 : 0.25), y: cardRect.top + cardRect.height / 2, scale: Math.min(2.2, Math.max(0.5, cardRect.height / 45)) }
      return { x: point.x + (index ? 11 : -11), y: rect.bottom + 18, scale: 0.65 }
    })
    players.push({ id: player.id, point, label, winLabel, cards, amount: Number.isFinite(player.amount) ? player.amount : undefined, allIn: player.allIn === true })
    if (event.kind === 'payout') recipients.push({ id: player.id, avatar: point, seat: rect, cardsBottom: !isSelf ? cardRect?.bottom : undefined, isSelf })
  }
  const obstacles = event.kind === 'payout' ? [...document.querySelectorAll('[data-holdem-player],.holdem-board,.holdem-header')].map(element => element.getBoundingClientRect()) : []
  return { id: event.id, kind: event.kind, players, boardCards, pot: center(pot), deck: center(deck ?? pot), discard: center(discard ?? pot), reduced, crests: event.kind === 'payout' ? layoutPayoutCrests(recipients, { width: window.innerWidth, height: window.innerHeight }, obstacles) : undefined }
}

/** Scroll notifications can be queued by a layout that has already returned to
 * the same coordinates. Only invalidate flights whose real anchors moved. */
function anchorsMoved(before: MotionPlan, after: MotionPlan | undefined): boolean {
  if (!after) return true
  const points = (plan: MotionPlan): Point[] => plan.kind === 'deal'
    ? [plan.deck, ...plan.players.flatMap(player => player.cards)]
    : plan.kind === 'board'
      ? [plan.deck, ...plan.boardCards]
      : plan.kind === 'fold'
        ? [plan.discard, ...plan.players.flatMap(player => player.cards)]
        : [plan.pot, ...plan.players.flatMap(player => [player.point, player.label, player.winLabel])]
  const initial = points(before)
  const current = points(after)
  return initial.length !== current.length || initial.some((point, index) => Math.abs(point.x - current[index].x) > 1 || Math.abs(point.y - current[index].y) > 1)
}

function amountLabel(point: Point): Point {
  return { x: Math.max(58, Math.min(window.innerWidth - 58, point.x)), y: Math.max(30, Math.min(window.innerHeight - 30, point.y)) }
}

function Amount({ point, amount, allIn, payout, reduced, delay = 0 }: { point: Point; amount?: number; allIn?: boolean; payout?: boolean; reduced: boolean; delay?: number }) {
  const target = amountLabel(point)
  return <motion.div className={`holdem-motion-amount${allIn ? ' holdem-motion-amount--allin' : ''}${payout ? ' holdem-motion-amount--payout' : ''}`} style={{ left: target.x, top: target.y }} initial={{ opacity: 0, y: reduced ? 0 : 8, scale: reduced ? 1 : 0.86 }} animate={{ opacity: [0, 1, 1, 0], y: reduced ? 0 : [8, 0, -2, -12], scale: reduced ? 1 : [0.86, 1.05, 1, 1] }} transition={{ duration: reduced ? 0.18 : payout ? 0.4 : 0.68, delay, times: [0, 0.2, 0.72, 1] }}>
    {allIn && <small>ALL IN</small>}{amount !== undefined && amount > 0 && <b>+{amount.toLocaleString()}</b>}
  </motion.div>
}

function Halo({ point, delay, payout = false, reduced = false, duration = 0.34 }: { point: Point; delay: number; payout?: boolean; reduced?: boolean; duration?: number }) {
  return <motion.div className={`holdem-motion-halo${payout ? ' holdem-motion-halo--win' : ''}`} style={{ left: point.x, top: point.y }} initial={{ opacity: 0, scale: reduced ? 1 : 0.35 }} animate={{ opacity: [0, 0.9, 0], scale: reduced ? 1 : [0.35, 1.2, 1.7] }} transition={{ duration: reduced ? 0.18 : duration, delay, times: [0, 0.2, 1] }} />
}

function CardBack({ from, to, delay, fold, gather, index, flightIndex = index, playerId, board = false }: { from: CardTarget; to: CardTarget; delay: number; fold?: boolean; gather?: Point; index: number; flightIndex?: number; playerId?: string; board?: boolean }) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const lift = Math.min(52, distance * 0.18)
  const rotation = (index % 2 ? 1 : -1) * (fold ? 11 : 9)
  return <NativeFlight className={`holdem-motion-card${fold ? ' holdem-motion-card--fold' : ''}${board ? ' holdem-motion-card--board' : ''}`} playerId={playerId} flightIndex={flightIndex} duration={fold ? 430 : board ? BOARD_CARD_FLIGHT_MS : HOLE_CARD_FLIGHT_MS} delay={delay * 1000} opacity={fold ? undefined : [{ opacity: 0, offset: 0 }, { opacity: 1, offset: .035 }, { opacity: 1, offset: .995 }, { opacity: 0, offset: 1 }]} frames={[
    { transform: flightTransform(from.x - 16, from.y - 22.5, from.scale, rotation), offset: 0 },
    { transform: flightTransform((gather?.x ?? (from.x + to.x) / 2) - 16, (gather?.y ?? (from.y + to.y) / 2 - lift) - 22.5, Math.max(from.scale, to.scale) * 1.05, -rotation * .4), offset: fold ? .24 : .5 },
    { transform: flightTransform(to.x - 16, to.y - 22.5, to.scale, fold ? rotation * 1.4 : 0), offset: 1 },
  ]}><CardBackArtwork /></NativeFlight>
}

function FlyingChips({ from, to, payout, playerIndex, allIn }: { from: Point; to: Point; payout: boolean; playerIndex: number; allIn: boolean }) {
  const arc = Math.min(82, Math.max(28, Math.hypot(to.x - from.x, to.y - from.y) * 0.25))
  return <><FlightRibbon from={from} to={to} lift={arc} delay={.02} duration={payout ? .6 : .53} payout={payout} />{chipOffsets.map(([offsetX, offsetY], index) => {
    const delay = 0.02 + index * 0.024 + (payout ? playerIndex * 0.005 : 0)
    const duration = payout ? 0.38 : 0.36
    return <NativeFlight key={index} className={`holdem-motion-chip${allIn ? ' holdem-motion-chip--allin' : ''}`} duration={duration * 1000} delay={delay * 1000} frames={[
      { transform: flightTransform(from.x + offsetX - 7, from.y + offsetY - 7, .72, index * 42, 10, 200), offset: 0 },
      { transform: flightTransform((from.x + to.x) / 2 + offsetX * 1.8 - 7, (from.y + to.y) / 2 - arc + offsetY - 7, 1.12, index * 42 + 110, index % 2 ? 55 : -42, 200), offset: .5 },
      { transform: flightTransform(to.x + offsetX * .35 - 7, to.y + offsetY * .35 - 7, .88, index * 42 + 240, 8, 200), offset: 1 },
    ]}><MintedChip tone={payout || allIn || index % 3 === 0 ? 'brass' : index % 3 === 1 ? 'peacock' : 'ivory'} /></NativeFlight>
  })}</>
}

function Sparks({ point, delay }: { point: Point; delay: number }) {
  return <>{sparkDirections.map(([dx, dy], index) => <motion.i key={index} className="holdem-motion-spark" initial={{ x: point.x - 2, y: point.y - 2, opacity: 0, scale: 0.2, rotate: 45 }} animate={{ x: [point.x - 2, point.x + dx - 2], y: [point.y - 2, point.y + dy - 2], opacity: [0, 1, 0], scale: [0.2, 1, 0.3] }} transition={{ duration: 0.32, delay: delay + index * 0.006, ease: 'easeOut', opacity: { duration: 0.32, delay: delay + index * 0.006, times: [0, 0.25, 1] } }} />)}</>
}

function EventMotion({ plan }: { plan: MotionPlan }) {
  if (plan.reduced) return <>
    {(plan.kind === 'deal' || plan.kind === 'board') && <Halo point={plan.deck} delay={0} reduced />}
    {plan.kind === 'fold' && <Halo point={plan.discard} delay={0} reduced />}
    {plan.kind === 'bet' && <Amount point={{ x: plan.pot.x, y: plan.pot.y - 25 }} amount={plan.players.reduce((total, player) => total + (player.amount ?? 0), 0)} allIn={plan.players.some((player) => player.allIn)} reduced />}
    {plan.kind === 'payout' && plan.players.map(player => <PayoutAward key={player.id} plan={plan} player={player} />)}
  </>
  if (plan.kind === 'deal') return <>
    {holdemHoleCardSchedule(plan.players.map(player => player.id)).map(card => {
      const player = plan.players.find(item => item.id === card.playerId)!
      return <CardBack key={`${player.id}-${card.index}`} playerId={player.id} from={{ ...plan.deck, scale: 0.78 }} to={player.cards[card.index]} index={card.index + plan.players.indexOf(player)} flightIndex={card.index} delay={card.launchMs / 1000} />
    })}
    <Halo point={plan.deck} delay={0} />
  </>
  if (plan.kind === 'board') return <>
    {holdemBoardCardSchedule(plan.boardCards.map(card => card.index)).map(card => <CardBack key={card.index} from={{ ...plan.deck, scale: .78 }} to={plan.boardCards.find(target => target.index === card.index)!} index={card.index} delay={card.launchMs / 1000} board />)}
    <Halo point={plan.deck} delay={0} duration={.28} />
  </>
  if (plan.kind === 'fold') return <>
    {plan.players.flatMap((player) => player.cards.map((card, index) => <CardBack key={`${player.id}-${index}`} playerId={player.id} from={card} to={{ ...plan.discard, scale: 0.5 }} gather={{ x: (player.cards[0].x + player.cards[1].x) / 2 + index * 3, y: card.y - 12 }} index={index} delay={0.025 + index * 0.04} fold />))}
    <Halo point={plan.discard} delay={0.36} duration={0.2} />
  </>
  if (plan.kind === 'bet') return <>
    {plan.players.map((player, index) => <div key={player.id} data-holdem-motion-player={player.id}><FlyingChips from={player.point} to={plan.pot} payout={false} playerIndex={index} allIn={player.allIn} /><Amount point={player.label} amount={player.amount} allIn={player.allIn} reduced={false} /></div>)}
    <Halo point={plan.pot} delay={0.5} /><Sparks point={plan.pot} delay={0.5} />
  </>
  return <>{plan.players.map((player, index) => <div key={player.id} data-holdem-motion-player={player.id}>
    <FlyingChips from={plan.pot} to={player.point} payout playerIndex={index} allIn={false} />
    <PayoutArrivalBurst x={player.point.x} y={player.point.y} delayMs={PAYOUT_ARRIVAL_MS - 30} />
    <PayoutAward plan={plan} player={player} />
  </div>)}</>
}

function PayoutAward({ plan, player }: { plan: MotionPlan; player: MotionPlayer }) {
  const crest = plan.crests
  const position = crest?.positions[player.id]
  if (!crest || !position) return null
  return <div data-payout-player={player.id} data-payout-kind="holdem"><PayoutCrest amount={player.amount ?? 0} caption="收取筹码" x={position.x} y={position.y} width={crest.width} compact={crest.compact} delayMs={plan.reduced ? REDUCED_MOTION_DURATION_MS : PAYOUT_ARRIVAL_MS} reduced={plan.reduced} /></div>
}

/** Uses public seat anchors and anonymous card backs; no hole-card values enter the overlay. */
export function HoldemTableMotion({ events, reduced, onComplete, onArrival, onCardArrival }: HoldemTableMotionProps) {
  const [plans, setPlans] = useState<MotionPlan[]>([])
  const running = useRef(new Map<string, RunningEvent>())
  const pending = useRef(new Map<string, PendingEvent>())
  const completed = useRef(new Set<string>())
  const callbacks = useRef({ onComplete, onArrival, onCardArrival })
  const previousReduced = useRef(reduced)
  const latestInput = useRef({ events, reduced })
  callbacks.current = { onComplete, onArrival, onCardArrival }
  latestInput.current = { events, reduced }

  function arrive(id: string) {
    const event = running.current.get(id)
    if (!event || event.arrived) return
    event.arrived = true
    callbacks.current.onArrival?.(id)
  }

  function finish(id: string) {
    if (completed.current.has(id)) return
    const scheduled = pending.current.get(id)
    if (scheduled) { cancelAnimationFrame(scheduled.frame); pending.current.delete(id) }
    const event = running.current.get(id)
    if (event) {
      clearTimeout(event.arrivalTimer)
      clearTimeout(event.completeTimer)
      event.cardTimers.forEach(clearTimeout)
      arrive(id)
    } else callbacks.current.onArrival?.(id)
    running.current.delete(id)
    completed.current.add(id)
    setPlans((current) => current.filter((plan) => plan.id !== id))
    callbacks.current.onComplete(id)
  }

  function queue(event: HoldemMotionEvent) {
    const scheduled: PendingEvent = { frame: 0 }
    pending.current.set(event.id, scheduled)
    // Settlement can be taller than the table. Let its removal and the browser's
    // scroll restoration settle before measuring the next hand's destinations.
    scheduled.frame = requestAnimationFrame(() => {
      if (pending.current.get(event.id) !== scheduled) return
      scheduled.frame = requestAnimationFrame(() => {
        if (pending.current.get(event.id) !== scheduled) return
        pending.current.delete(event.id)
        const input = latestInput.current
        if (!input.events.some(item => item.id === event.id) || completed.current.has(event.id)) return
        const plan = document.visibilityState === 'hidden' ? undefined : makePlan(event, input.reduced)
        if (!plan) { finish(event.id); return }
        const cardSchedule = event.kind === 'deal' ? holdemHoleCardSchedule(plan.players.map(player => player.id), input.reduced) : event.kind === 'board' ? holdemBoardCardSchedule(event.boardIndices ?? [], input.reduced) : []
        running.current.set(event.id, {
          source: event,
          plan,
          arrived: false,
          arrivalTimer: setTimeout(() => arrive(event.id), arrivalFor(event, input.reduced)),
          completeTimer: setTimeout(() => finish(event.id), durationFor(event, input.reduced)),
          cardTimers: cardSchedule.map(card => setTimeout(() => {
            if (running.current.has(event.id)) callbacks.current.onCardArrival?.(event.id, card.index, card.playerId)
          }, card.arrivalMs)),
        })
        setPlans(current => [...current.filter(item => item.id !== event.id), plan])
      })
    })
  }

  useEffect(() => {
    if (previousReduced.current !== reduced) {
      [...running.current.keys(), ...pending.current.keys()].forEach(finish)
      previousReduced.current = reduced
    }
    const currentIds = new Set(events.map((event) => event.id))
    const knownIds = [...running.current.keys(), ...pending.current.keys()]
    knownIds.filter((id) => !currentIds.has(id)).forEach(finish)
    // A reset can reuse room/round IDs. Deduplicate only while an event remains in props.
    Array.from(completed.current).filter((id) => !currentIds.has(id)).forEach((id) => completed.current.delete(id))
    for (const event of events) {
      if (completed.current.has(event.id) || running.current.has(event.id) || pending.current.has(event.id)) continue
      if (document.visibilityState === 'hidden') { finish(event.id); continue }
      queue(event)
    }
  }, [events, reduced])

  useEffect(() => {
    const finishAll = () => [...running.current.keys(), ...pending.current.keys()].forEach(finish)
    const onScroll = () => {
      for (const [id, event] of running.current) {
        if (anchorsMoved(event.plan, makePlan(event.source, event.plan.reduced))) finish(id)
      }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') finishAll() }
    window.addEventListener('resize', finishAll)
    window.addEventListener('scroll', onScroll, true)
    window.visualViewport?.addEventListener('resize', finishAll)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('resize', finishAll)
      window.removeEventListener('scroll', onScroll, true)
      window.visualViewport?.removeEventListener('resize', finishAll)
      document.removeEventListener('visibilitychange', onVisibility)
      running.current.forEach((event) => { clearTimeout(event.arrivalTimer); clearTimeout(event.completeTimer); event.cardTimers.forEach(clearTimeout) })
      running.current.clear()
      pending.current.forEach(event => cancelAnimationFrame(event.frame))
      pending.current.clear()
    }
  }, [])

  return plans.length ? createPortal(<div className="holdem-motion-overlay" aria-hidden="true">{plans.map((plan) => <div key={plan.id} className="holdem-motion-event" data-holdem-motion-kind={plan.kind} data-holdem-motion-id={plan.id}><EventMotion plan={plan} /></div>)}</div>, document.body) : null
}
