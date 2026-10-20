import { describe, expect, it } from 'vitest'
import { comparePerspective } from '../../web/src/components/comparePerspective'
import type { CompareState } from '../../web/src/store/gameStore'

const compare: CompareState = {
  initiatorId: 'first', targetId: 'second', winnerId: 'second', loserId: 'first',
  initiatorSeen: true, targetSeen: false, initiatorCategory: '单牌', targetCategory: '对子',
  open: true, revealOrder: [], revealed: 0, total: 0,
  cards: { first: [{ id: 'compare-first-0', rank: 'A', suit: 'spade', phase: 'revealed' }] },
}

describe('comparison viewer perspective', () => {
  it.each(['first', 'second'])('puts participant %s first with their own cards and category', (viewer) => {
    const perspective = comparePerspective(compare, viewer)
    expect(perspective.spectator).toBe(false)
    expect(perspective.sides[0].id).toBe(viewer)
    expect(perspective.sides[0].category).toBe(viewer === 'first' ? '单牌' : '对子')
    expect(perspective.sides[0].cards).toEqual(compare.cards[viewer] ?? [])
    expect(perspective.sides[0].seen).toBe(viewer === 'first')
  })

  it('keeps both actual participants in spectator order without borrowing spectator cards', () => {
    const perspective = comparePerspective(compare, 'folded-viewer')
    expect(perspective.spectator).toBe(true)
    expect(perspective.sides.map((side) => side.id)).toEqual(['first', 'second'])
    expect(perspective.sides[1].cards).toEqual([])
  })

  it.each(['first', 'second', 'folded-viewer'])('protects both-blind comparison cards from cached data for %s', viewer => {
    const blind: CompareState = { ...compare, open: false, initiatorSeen: false, targetSeen: false,
      cards: { first: [{ id: 'compare-first-0', rank: 'A', suit: 'spade', phase: 'revealed' }], second: [{ id: 'compare-second-0', rank: 'K', suit: 'heart', phase: 'revealed' }] } }
    const perspective = comparePerspective(blind, viewer)
    for (const side of perspective.sides) {
      const allowed = viewer === blind.loserId && side.id === viewer
      expect(side.cards).toEqual(allowed ? blind.cards[side.id] : [])
      expect(side.category).toBe(allowed ? blind.initiatorCategory : '未亮牌')
    }
  })

  it('preserves public final opening even when both participants stayed blind', () => {
    const opening = { ...compare, initiatorSeen: false, targetSeen: false }
    for (const viewer of ['first', 'second', 'folded-viewer']) {
      expect(comparePerspective(opening, viewer).sides.find(side => side.id === 'first')?.cards).toEqual(opening.cards.first)
    }
  })
})
