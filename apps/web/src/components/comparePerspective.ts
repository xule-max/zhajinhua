import { canViewCompareHand } from '@zhajinhua/shared'
import type { CompareState } from '../store/gameStore'

export function comparePerspective(compare: CompareState, viewerId?: string) {
  const spectator = viewerId !== compare.initiatorId && viewerId !== compare.targetId
  const selfIsTarget = viewerId === compare.targetId
  return {
    spectator,
    sides: (selfIsTarget ? [compare.targetId, compare.initiatorId] : [compare.initiatorId, compare.targetId]).map((id) => ({
      id,
      seen: id === compare.initiatorId ? compare.initiatorSeen : compare.targetSeen,
      category: canViewCompareHand(compare, viewerId, id) ? id === compare.initiatorId ? compare.initiatorCategory : compare.targetCategory : '未亮牌',
      cards: canViewCompareHand(compare, viewerId, id) ? compare.cards[id] ?? [] : [],
    })),
  }
}
