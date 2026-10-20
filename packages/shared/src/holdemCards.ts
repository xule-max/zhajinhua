import type { Card } from './cards.js';
import { SUITS } from './cards.js';
import { RuleError } from './game.js';

export type HoldemHandCategory = 'high-card' | 'pair' | 'two-pair' | 'three-of-a-kind' | 'straight' | 'flush' | 'full-house' | 'four-of-a-kind' | 'straight-flush';
export const HOLDEM_HAND_CATEGORY_VALUE: Record<HoldemHandCategory, number> = {
  'high-card': 0, pair: 1, 'two-pair': 2, 'three-of-a-kind': 3, straight: 4,
  flush: 5, 'full-house': 6, 'four-of-a-kind': 7, 'straight-flush': 8,
};
const names: Record<HoldemHandCategory, string> = {
  'high-card': '高牌', pair: '一对', 'two-pair': '两对', 'three-of-a-kind': '三条',
  straight: '顺子', flush: '同花', 'full-house': '葫芦', 'four-of-a-kind': '四条', 'straight-flush': '同花顺',
};
export interface HoldemHandEvaluation {
  category: HoldemHandCategory;
  categoryName: string;
  /** Rank values only: suits never break a hold'em tie. */
  tiebreak: number[];
  cards: Card[];
}

export function validateHoldemCards(cards: readonly Card[]): void {
  const identities = new Set<string>();
  for (const card of cards) {
    if (!card || !SUITS.includes(card.suit) || !Number.isInteger(card.rank) || card.rank < 2 || card.rank > 14) {
      throw new RuleError('INVALID_DECK', '牌堆中含有无效扑克牌');
    }
    const key = `${card.suit}-${card.rank}`;
    if (identities.has(key)) throw new RuleError('INVALID_DECK', '牌堆中存在重复扑克牌');
    identities.add(key);
  }
}

function evaluateFive(input: readonly Card[]): HoldemHandEvaluation {
  const cards = [...input].sort((a, b) => b.rank - a.rank);
  const ranks = cards.map((card) => card.rank);
  const grouped = new Map<number, number>();
  for (const rank of ranks) grouped.set(rank, (grouped.get(rank) ?? 0) + 1);
  const counts = [...grouped].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const unique = [...grouped.keys()].sort((a, b) => b - a);
  const straightHigh = unique.length === 5 && unique[0] - unique[4] === 4 ? unique[0]
    : unique.join(',') === '14,5,4,3,2' ? 5 : undefined;
  const flush = cards.every((card) => card.suit === cards[0].suit);
  let category: HoldemHandCategory;
  let tiebreak: number[];
  if (flush && straightHigh !== undefined) { category = 'straight-flush'; tiebreak = [straightHigh]; }
  else if (counts[0][1] === 4) { category = 'four-of-a-kind'; tiebreak = [counts[0][0], counts[1][0]]; }
  else if (counts[0][1] === 3 && counts[1][1] === 2) { category = 'full-house'; tiebreak = [counts[0][0], counts[1][0]]; }
  else if (flush) { category = 'flush'; tiebreak = ranks; }
  else if (straightHigh !== undefined) { category = 'straight'; tiebreak = [straightHigh]; }
  else if (counts[0][1] === 3) { category = 'three-of-a-kind'; tiebreak = [counts[0][0], ...counts.slice(1).map(([rank]) => rank).sort((a, b) => b - a)]; }
  else if (counts[0][1] === 2 && counts[1][1] === 2) { category = 'two-pair'; tiebreak = [Math.max(counts[0][0], counts[1][0]), Math.min(counts[0][0], counts[1][0]), counts[2][0]]; }
  else if (counts[0][1] === 2) { category = 'pair'; tiebreak = [counts[0][0], ...counts.slice(1).map(([rank]) => rank).sort((a, b) => b - a)]; }
  else { category = 'high-card'; tiebreak = ranks; }
  return { category, categoryName: category === 'straight-flush' && straightHigh === 14 ? '皇家同花顺' : names[category], tiebreak, cards: cards.map((card) => ({ ...card })) };
}

/** Best five of five, six or seven cards; either, both or neither hole card may play. */
export function evaluateHoldemHand(input: readonly Card[]): HoldemHandEvaluation {
  if (input.length < 5 || input.length > 7) throw new RuleError('INVALID_HAND', '德州评牌需要五至七张牌');
  validateHoldemCards(input);
  let best: HoldemHandEvaluation | undefined;
  for (let a = 0; a < input.length - 4; a += 1) {
    for (let b = a + 1; b < input.length - 3; b += 1) {
      for (let c = b + 1; c < input.length - 2; c += 1) {
        for (let d = c + 1; d < input.length - 1; d += 1) {
          for (let e = d + 1; e < input.length; e += 1) {
            const value = evaluateFive([input[a], input[b], input[c], input[d], input[e]]);
            if (!best || compareHoldemHands(value, best) > 0) best = value;
          }
        }
      }
    }
  }
  return best!;
}

export function compareHoldemHands(a: readonly Card[] | HoldemHandEvaluation, b: readonly Card[] | HoldemHandEvaluation): number {
  const left = 'category' in a ? a : evaluateHoldemHand(a);
  const right = 'category' in b ? b : evaluateHoldemHand(b);
  const categoryDiff = HOLDEM_HAND_CATEGORY_VALUE[left.category] - HOLDEM_HAND_CATEGORY_VALUE[right.category];
  if (categoryDiff) return Math.sign(categoryDiff);
  for (let index = 0; index < left.tiebreak.length; index += 1) {
    const diff = left.tiebreak[index] - right.tiebreak[index];
    if (diff) return Math.sign(diff);
  }
  return 0;
}
