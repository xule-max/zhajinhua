import { describe, expect, it } from 'vitest'
import { createTablePresentationSelector } from '../../web/src/components/comparisonTableSnapshot'
import type { GameState } from '../../web/src/store/gameStore'

const snapshot = (patch: Partial<GameState> = {}): GameState => Object.assign({} as GameState, {
  isOnline: true, isComparing: true, inRoom: true, roomId: 'ROOM', round: 3,
  playerId: 'a', playMode: 'online', connectionStatus: 'connected', resumeEpoch: 2,
  roomStatus: 'active', pot: 40, revision: 5, players: [],
  compare: { initiatorId: 'a', targetId: 'b', winnerId: 'a', loserId: 'b', intro: false, open: true,
    initiatorSeen: false, targetSeen: false, initiatorCategory: '单牌', targetCategory: '单牌', revealOrder: [], cards: {}, total: 6, revealed: 0 },
}, patch)

describe('comparison table presentation isolation', () => {
  it('keeps the obscured table stable through reveal ticks and flushes final balances when closed', () => {
    const select = createTablePresentationSelector(), initial = snapshot()
    expect(select(initial)).toBe(initial)
    const reveal = snapshot({ revision: 6, compare: { ...initial.compare!, cards: { a: [{ id: 'a-0', rank: 'A', suit: 'spade', phase: 'revealed' }] }, revealed: 1 } })
    expect(select(reveal)).toBe(initial)
    const finished = snapshot({ roomStatus: 'finished', pot: 0, roundWinnerId: 'a', compare: { ...reveal.compare!, finished: true } })
    expect(select(finished)).toBe(initial)
    const closed = { ...finished, isComparing: false, compare: undefined }
    expect(select(closed)).toBe(closed)
    expect(closed.pot).toBe(0)
    expect(closed.roundWinnerId).toBe('a')
  })

  it.each([
    { roomId: 'OTHER' }, { round: 4 }, { inRoom: false }, { playerId: 'other' },
    { connectionStatus: 'connecting' as const }, { resumeEpoch: 3 }, { playMode: 'solo' as const },
  ])('immediately accepts a new connection or room context: %o', patch => {
    const select = createTablePresentationSelector(), initial = snapshot()
    select(initial)
    const changed = snapshot(patch)
    expect(select(changed)).toBe(changed)
  })

  it('updates once when the intro ends and accepts a different comparison', () => {
    const select = createTablePresentationSelector(), initial = snapshot()
    const intro = snapshot({ compare: { ...initial.compare!, intro: true } })
    select(intro)
    expect(select(initial)).toBe(initial)
    const next = snapshot({ compare: { ...initial.compare!, targetId: 'c' } })
    expect(select(next)).toBe(next)
  })

  it('does not hold ordinary table updates, reconnect snapshots without a modal, or demo state', () => {
    for (const patch of [{ isComparing: false }, { isOnline: false }, { compare: undefined }]) {
      const select = createTablePresentationSelector(), first = snapshot(patch), next = snapshot({ ...patch, revision: 9 })
      select(first)
      expect(select(next)).toBe(next)
    }
  })
})
