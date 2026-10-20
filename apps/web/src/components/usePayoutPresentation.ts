import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canKeepPayout, createPayoutPresentation, type PayoutPresentation, type RoundPresentationSnapshot } from './payoutPresentation'

export function usePayoutPresentation(snapshot: RoundPresentationSnapshot) {
  const previous = useRef(snapshot)
  const [queued, setQueued] = useState<PayoutPresentation>()
  const candidate = createPayoutPresentation(previous.current, snapshot)
  const payout = queued && canKeepPayout(queued, snapshot) ? queued : candidate

  useLayoutEffect(() => {
    previous.current = snapshot
    if (candidate) setQueued(candidate)
    else if (queued && !canKeepPayout(queued, snapshot)) setQueued(undefined)
  }, [snapshot, candidate, queued])

  useEffect(() => {
    const hide = () => { if (document.hidden) setQueued(undefined) }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])

  const arrive = useCallback((id: string) => {
    setQueued((current) => current?.id === id ? { ...current, arrived: true } : current)
  }, [])
  const complete = useCallback((id: string) => {
    setQueued((current) => current?.id === id ? undefined : current)
  }, [])
  return { payout, arrive, complete }
}
