import { describe, expect, it } from 'vitest'
import { canKeepPayout, createPayoutPresentation, type RoundPresentationSnapshot } from '../../web/src/components/payoutPresentation'

const active: RoundPresentationSnapshot = {
  roomId: 'ROOM', round: 2, status: 'active', inRoom: true, connected: true, resumeEpoch: 3,
  pot: 50, players: [{ id: 'winner', score: -20 }, { id: 'loser', score: -30 }],
}
const finished: RoundPresentationSnapshot = {
  ...active, status: 'finished', pot: 0, winnerId: 'winner',
  players: [{ id: 'winner', score: 30, roundDelta: 30 }, { id: 'loser', score: -30, roundDelta: -30 }],
}

describe('live payout presentation', () => {
  it('holds the final active pot and displays net round profit independently of the payout amount', () => {
    expect(createPayoutPresentation(active, finished)).toMatchObject({ pot: 50, netScore: 30, scoreBefore: -20, winnerId: 'winner' })
    expect(createPayoutPresentation(finished, finished)).toBeUndefined()
  })
  it('does not replay payouts after a reconnect, new room, new round, or initial finished snapshot', () => {
    for (const patch of [{ resumeEpoch: 4 }, { roomId: 'OTHER' }, { round: 3 }, { connected: false }, { inRoom: false }]) {
      expect(createPayoutPresentation(active, { ...finished, ...patch })).toBeUndefined()
    }
    expect(createPayoutPresentation({ ...active, connected: false }, finished)).toBeUndefined()
    expect(createPayoutPresentation({ ...active, status: 'waiting' }, finished)).toBeUndefined()
  })
  it('cancels queued payouts when a newer room snapshot replaces the result', () => {
    const payout = createPayoutPresentation(active, finished)!
    expect(canKeepPayout(payout, finished)).toBe(true)
    for (const patch of [{ status: 'active' as const }, { connected: false }, { resumeEpoch: 4 }, { roomId: 'OTHER' }, { players: [] }]) {
      expect(canKeepPayout(payout, { ...finished, ...patch })).toBe(false)
    }
  })
})
