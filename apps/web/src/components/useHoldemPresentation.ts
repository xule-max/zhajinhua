import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HoldemRoomState } from '@zhajinhua/shared'
import { describeHoldemTransition, holdemPayoutRecipients } from '../holdem/motionEvents'
import { playSound } from '../audio/sound'
import { BOARD_CARD_FLIP_MS, HOLE_CARD_INTERVAL_MS, holdemBoardDuration, holdemDealDuration } from '../holdem/dealTiming'
import { BET_ARRIVAL_MS, FOLD_DURATION_MS, PAYOUT_DURATION_MS, REDUCED_PAYOUT_DURATION_MS, type HoldemMotionEvent } from './HoldemTableMotion'

type Phase = 'idle' | 'deal' | 'board' | 'showdown' | 'payout'
interface View {
  key?: string
  phase: Phase
  board: number
  holes: boolean
  holeCards: Record<string, number>
  done?: string
  paid: Record<string, number>
}
const keyOf = (state?: HoldemRoomState) => state?.round ? `${state.roomId}:${state.roundNumber}` : undefined
const directView = (state?: HoldemRoomState): View => ({ key: keyOf(state), phase: 'idle', board: state?.round?.board.length ?? 0, holes: Boolean(state?.round?.showdown), holeCards: {}, done: state?.status === 'finished' ? keyOf(state) : undefined, paid: {} })

/** Visual accounting only. Authoritative wagers and payouts never wait for animation. */
export function useHoldemPresentation(state: HoldemRoomState | undefined, playerId: string | undefined, connected: boolean, isSolo: boolean, reduced: boolean, epoch: number) {
  const [view, setView] = useState<View>(() => directView(state))
  const [events, setEvents] = useState<HoldemMotionEvent[]>([])
  const [withheld, setWithheld] = useState<Record<string, number>>({})
  const [pendingFoldIds, setPendingFoldIds] = useState<string[]>([])
  const viewRef = useRef(view)
  const eventsRef = useRef<HoldemMotionEvent[]>([])
  const previous = useRef<HoldemRoomState>()
  const baseline = useRef({ epoch, connected, reduced })
  const latest = useRef({ state, playerId })
  latest.current = { state, playerId }
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const generation = useRef(0)
  const boardScheduled = useRef(0)
  const boardNextAt = useRef(0)
  const revealEndsAt = useRef(0)
  const betEndsAt = useRef(0)
  const dealEndsAt = useRef(0)
  const payoutRemaining = useRef(new Set<string>())
  const finishing = useRef<string>()

  const updateView = useCallback((update: (current: View) => View) => {
    viewRef.current = update(viewRef.current)
    setView(viewRef.current)
  }, [])
  const setMotions = useCallback((next: HoldemMotionEvent[]) => { eventsRef.current = next; setEvents(next) }, [])
  const clear = useCallback(() => {
    generation.current++
    timers.current.forEach(clearTimeout)
    timers.current.clear()
    payoutRemaining.current.clear()
    finishing.current = undefined
    setMotions([])
    setWithheld({})
    setPendingFoldIds([])
    boardNextAt.current = revealEndsAt.current = betEndsAt.current = dealEndsAt.current = 0
  }, [setMotions])
  const adopt = useCallback((next?: HoldemRoomState) => {
    clear()
    boardScheduled.current = next?.round?.board.length ?? 0
    updateView(() => directView(next))
  }, [clear, updateView])
  const later = useCallback((at: number, work: () => void) => {
    const ownGeneration = generation.current
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      if (ownGeneration === generation.current) work()
    }, Math.max(0, at - Date.now()))
    timers.current.add(timer)
  }, [])
  const add = useCallback((event: HoldemMotionEvent) => {
    if (!eventsRef.current.some(item => item.id === event.id)) setMotions([...eventsRef.current, event])
  }, [setMotions])

  const finish = useCallback(() => {
    const current = latest.current.state
    if (!current || current.status !== 'finished' || finishing.current !== keyOf(current)) return
    finishing.current = undefined
    updateView(old => ({ ...old, phase: 'idle', done: keyOf(current) }))
    if (!document.hidden) {
      const self = current.round?.players.find(player => player.id === latest.current.playerId)
      playSound(current.round?.winnerIds.includes(latest.current.playerId ?? '') ? 'compare-win' : self ? 'compare-lose' : 'round-win')
    }
  }, [updateView])

  const onArrival = useCallback((id: string) => {
    const event = eventsRef.current.find(item => item.id === id)
    if (!event) return
    if (event.kind === 'bet') setWithheld(old => { const next = { ...old }; delete next[id]; return next })
    if (event.kind === 'payout') updateView(old => {
      const paid = { ...old.paid }
      // Arrival may also be called by a cancellation fallback; apply each pot once.
      if (paid[`event:${id}`]) return old
      paid[`event:${id}`] = 1
      event.players.forEach(player => { paid[player.id] = (paid[player.id] ?? 0) + (player.amount ?? 0) })
      return { ...old, paid }
    })
  }, [updateView])
  const onCardArrival = useCallback((id: string, index: number, ownerId?: string) => {
    const event = eventsRef.current.find(item => item.id === id)
    if (!event) return
    if (event.kind === 'deal' && ownerId && event.players.some(player => player.id === ownerId)) {
      updateView(old => ({ ...old, holeCards: { ...old.holeCards, [ownerId]: Math.max(old.holeCards[ownerId] ?? 0, Math.min(2, index + 1)) } }))
    }
    if (event.kind === 'board' && event.boardIndices?.includes(index)) {
      if (!document.hidden && !reduced) playSound('card-flip')
      updateView(old => ({ ...old, board: Math.max(old.board, index + 1) }))
    }
  }, [reduced, updateView])
  const onComplete = useCallback((id: string) => {
    const event = eventsRef.current.find(item => item.id === id)
    if (!event) return
    onArrival(id)
    setMotions(eventsRef.current.filter(item => item.id !== id))
    // Missing anchors, resizing or native-animation cancellation must still land
    // every card. The visual flip tail is released separately from the flight.
    if (event.kind === 'deal') updateView(old => ({ ...old, holeCards: { ...old.holeCards, ...Object.fromEntries(event.players.map(player => [player.id, 2])) } }))
    if (event.kind === 'board') updateView(old => ({ ...old, board: Math.max(old.board, ...(event.boardIndices ?? []).map(index => index + 1)) }))
    if (event.kind === 'payout') {
      payoutRemaining.current.delete(id)
      if (!payoutRemaining.current.size) finish()
    }
  }, [finish, onArrival, setMotions, updateView])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = state
    const changedBaseline = baseline.current.epoch !== epoch || baseline.current.connected !== connected || baseline.current.reduced !== reduced
    baseline.current = { epoch, connected, reduced }
    const freshSolo = isSolo && state?.status === 'active' && state.round?.board.length === 0 && (!before || before.roomId !== state.roomId)
    if (!state?.round || !connected || document.hidden || (changedBaseline && !freshSolo)) { adopt(state); return }
    const round = state.round
    const key = keyOf(state)!
    const transition = describeHoldemTransition(before, state)
    const newSolo = isSolo && state.status === 'active' && round.board.length === 0 && (!before || before.roomId !== state.roomId)
    const newHand = transition.newHand || newSolo
    if (!newHand && (!before?.round || before.roomId !== state.roomId || before.roundNumber !== state.roundNumber)) { adopt(state); return }
    if (before && before.roomId === state.roomId && before.roundNumber === state.roundNumber && state.revision <= before.revision) return
    if (newHand) {
      clear()
      boardScheduled.current = 0
      updateView(() => ({ key, phase: 'deal', board: 0, holes: false, holeCards: Object.fromEntries(round.players.map(player => [player.id, 0])), paid: {} }))
      const order = [...round.players].sort((a, b) => a.seat - b.seat)
      const clockwise = [...order.filter(player => player.seat > round.buttonSeat), ...order.filter(player => player.seat <= round.buttonSeat)]
      add({ id: `${key}:deal`, kind: 'deal', players: clockwise.map(player => ({ id: player.id })) })
      dealEndsAt.current = Date.now() + holdemDealDuration(clockwise.length, reduced) + (reduced ? 40 : BOARD_CARD_FLIP_MS + 80)
      revealEndsAt.current = dealEndsAt.current
      later(dealEndsAt.current, () => { if (viewRef.current.phase === 'deal') updateView(old => ({ ...old, phase: 'idle' })) })
      for (const delay of reduced ? [0] : [30, clockwise.length * HOLE_CARD_INTERVAL_MS]) later(Date.now() + delay, () => { if (!document.hidden) playSound('deal') })
    }

    const bets = newSolo ? round.players.filter(player => player.contribution > 0).map(player => ({ id: player.id, amount: player.contribution, allIn: player.allIn })) : transition.bets
    const actionAt = newHand ? Date.now() : Math.max(Date.now(), dealEndsAt.current)
    if (bets.length) {
      const id = `${key}:bet:${state.revision}`
      setWithheld(old => ({ ...old, [id]: bets.reduce((sum, player) => sum + player.amount, 0) }))
      betEndsAt.current = actionAt + (reduced ? 180 : BET_ARRIVAL_MS)
      const event: HoldemMotionEvent = { id, kind: 'bet', players: bets }
      if (actionAt > Date.now()) later(actionAt, () => add(event))
      else add(event)
    }
    if (transition.folds.length) {
      const event: HoldemMotionEvent = { id: `${key}:fold:${state.revision}`, kind: 'fold', players: transition.folds.map(id => ({ id })) }
      if (actionAt > Date.now()) {
        setPendingFoldIds(old => [...new Set([...old, ...transition.folds])])
        later(actionAt, () => {
          setPendingFoldIds(old => old.filter(id => !transition.folds.includes(id)))
          add(event)
        })
      } else add(event)
      revealEndsAt.current = Math.max(revealEndsAt.current, actionAt + (reduced ? 180 : FOLD_DURATION_MS))
    }

    const liveFinish = transition.finished
    if (liveFinish) {
      finishing.current = key
      updateView(old => ({ ...old, phase: 'showdown', holes: round.showdown, done: undefined, paid: {} }))
      revealEndsAt.current = Math.max(revealEndsAt.current, Date.now() + (reduced ? 80 : round.showdown ? 650 : 80), betEndsAt.current)
    }
    if (round.board.length > boardScheduled.current) {
      if (!liveFinish) updateView(old => ({ ...old, phase: 'board' }))
      const delay = liveFinish && round.showdown ? (reduced ? 80 : 650) : 0
      let at = Math.max(Date.now() + delay, boardNextAt.current, betEndsAt.current, dealEndsAt.current)
      // Even an atomic all-in runout retains the flop / turn / river cadence.
      for (let from = boardScheduled.current; from < round.board.length;) {
        const to = Math.min(round.board.length, from < 3 ? 3 : from + 1)
        const indices = Array.from({ length: to - from }, (_, index) => from + index)
        const event: HoldemMotionEvent = { id: `${key}:board:${from}-${to}`, kind: 'board', players: [], boardIndices: indices }
        later(at, () => {
          updateView(old => ({ ...old, phase: 'board' }))
          add(event)
        })
        const end = at + holdemBoardDuration(indices, reduced) + (reduced ? 40 : BOARD_CARD_FLIP_MS + 80)
        revealEndsAt.current = Math.max(revealEndsAt.current, end)
        at = end + (reduced ? 20 : 100)
        from = to
      }
      boardNextAt.current = at
      boardScheduled.current = round.board.length
      if (!liveFinish && !finishing.current) {
        const scheduledCount = boardScheduled.current
        later(revealEndsAt.current, () => {
          if (!finishing.current && scheduledCount === boardScheduled.current) updateView(old => ({ ...old, phase: 'idle' }))
        })
      }
    }

    if (liveFinish) {
      const recipients = holdemPayoutRecipients(round.pots)
      const payouts: HoldemMotionEvent[] = recipients.length ? [{ id: `${key}:payout`, kind: 'payout', players: recipients }] : []
      payoutRemaining.current = new Set(payouts.map(event => event.id))
      const startAt = Math.max(Date.now(), revealEndsAt.current, betEndsAt.current) + (reduced ? 20 : 100)
      payouts.forEach((event, index) => later(startAt + index * (reduced ? 20 : 170), () => {
        updateView(old => ({ ...old, phase: 'payout' }))
        add(event)
      }))
      if (!payouts.length) later(startAt, finish)
      // DOM anchors/animation callbacks must never be the only route to settlement.
      later(startAt + payouts.length * (reduced ? 20 : 170) + (reduced ? REDUCED_PAYOUT_DURATION_MS + 250 : PAYOUT_DURATION_MS + 250), () => {
        if (finishing.current === key) {
          payouts.forEach(event => { if (eventsRef.current.some(item => item.id === event.id)) onComplete(event.id) })
          finish()
        }
      })
    }
  }, [state, connected, isSolo, reduced, epoch, add, adopt, clear, finish, later, onComplete, updateView])

  useEffect(() => {
    const skip = () => { previous.current = latest.current.state; adopt(latest.current.state) }
    const hidden = () => { if (document.hidden) skip() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('resize', skip)
    return () => { generation.current++; timers.current.forEach(clearTimeout); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('resize', skip) }
  }, [adopt])

  const key = keyOf(state)
  const newHandFrame = describeHoldemTransition(previous.current, state).newHand || Boolean(isSolo && state?.status === 'active' && state.round?.board.length === 0 && (!previous.current || previous.current.roomId !== state.roomId))
  const liveFinishFrame = state?.status === 'finished' && previous.current?.status === 'active' && keyOf(previous.current) === key
  const presentingSettlement = state?.status === 'finished' && (liveFinishFrame || view.done !== key)
  const paid = Object.fromEntries((state?.players ?? []).map(player => [player.id, view.paid[player.id] ?? 0]))
  const inFlight = Object.values(withheld).reduce((sum, amount) => sum + amount, 0)
  const pot = state?.round ? presentingSettlement ? state.round.pots.reduce((sum, item) => sum + item.amount, 0) - Object.values(paid).reduce((sum, amount) => sum + amount, 0) - inFlight : state.round.pot - inFlight : 0
  const displayStacks = Object.fromEntries((state?.players ?? []).map(player => {
    const participant = state?.round?.players.find(candidate => candidate.id === player.id)
    // Finished hand snapshots remain immutable when a player replenishes chips.
    // Show the new room balance only after the current payout presentation ends.
    const stack = presentingSettlement && participant
      ? participant.stack - (participant.payout ?? 0) + (paid[player.id] ?? 0)
      : player.stack
    return [player.id, stack]
  }))
  return {
    events, onArrival, onCardArrival, onComplete, phase: newHandFrame ? 'deal' : view.phase, presentedBoard: newHandFrame ? 0 : Math.min(view.board, state?.round?.board.length ?? 0),
    presentedHoleCards: newHandFrame ? Object.fromEntries((state?.round?.players ?? []).map(player => [player.id, 0])) : view.holeCards,
    showShowdownCards: view.holes, presentingSettlement, showSettlement: state?.status === 'finished' && !presentingSettlement,
    displayPot: Math.max(0, pot), displayStacks, pendingFoldIds,
    awardedIds: presentingSettlement ? Object.keys(paid).filter(id => paid[id] > 0) : state?.round?.winnerIds ?? [],
    busy: newHandFrame || view.phase === 'deal' || view.phase === 'board' || view.phase === 'showdown',
    dealing: newHandFrame || view.phase === 'deal',
  }
}
