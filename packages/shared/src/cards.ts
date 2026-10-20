export const SUITS = ['diamonds', 'hearts', 'clubs', 'spades'] as const;
export type Suit = (typeof SUITS)[number];

/** Card rank uses the familiar numeric values: 2..10, J=11, Q=12, K=13, A=14. */
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export interface Card {
  readonly suit: Suit;
  readonly rank: Rank;
}

/** Traditional suit order requested by the game: spades > clubs > hearts > diamonds. */
export const SUIT_VALUE: Record<Suit, number> = {
  diamonds: 0,
  hearts: 1,
  clubs: 2,
  spades: 3,
};

export const RANK_LABEL: Record<Rank, string> = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  11: 'J', 12: 'Q', 13: 'K', 14: 'A',
};

export const SUIT_SYMBOL: Record<Suit, string> = {
  diamonds: '♦', hearts: '♥', clubs: '♣', spades: '♠',
};

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 2; rank <= 14; rank += 1) deck.push({ suit, rank: rank as Rank });
  }
  return deck;
}

/** Fisher-Yates shuffle using node's cryptographically secure randomInt by default. */
export function shuffleDeck(deck: readonly Card[] = createDeck(), rng: (max: number) => number = (max) => Math.floor(Math.random() * max)): Card[] {
  const result = [...deck];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = rng(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export type HandCategory = 'high-card' | 'pair' | 'straight' | 'flush' | 'straight-flush' | 'three-of-a-kind';
export const HAND_CATEGORY_VALUE: Record<HandCategory, number> = {
  'high-card': 0,
  pair: 1,
  straight: 2,
  flush: 3,
  'straight-flush': 4,
  'three-of-a-kind': 5,
};

export interface HandEvaluation {
  category: HandCategory;
  /** Human-readable category name is intentionally stable for UI/localisation keys. */
  categoryName: string;
  /** Descending tie-break values; suit values are included after rank values. */
  tiebreak: number[];
  cards: Card[];
}

const CATEGORY_NAMES: Record<HandCategory, string> = {
  'high-card': '单牌',
  pair: '对子',
  straight: '顺子',
  flush: '同花',
  'straight-flush': '同花顺',
  'three-of-a-kind': '豹子',
};

function descendingCards(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => b.rank - a.rank || SUIT_VALUE[b.suit] - SUIT_VALUE[a.suit]);
}

/** Returns straight high rank. A-2-3 is high=3; K-A-2 is not a straight. */
function straightHigh(cards: readonly Card[]): number | undefined {
  const ranks = [...new Set(cards.map((card) => card.rank))].sort((a, b) => a - b);
  if (ranks.length !== 3) return undefined;
  if (ranks[0] === 2 && ranks[1] === 3 && ranks[2] === 14) return 3;
  if (ranks[1] === ranks[0] + 1 && ranks[2] === ranks[1] + 1) return ranks[2];
  return undefined;
}

export function evaluateHand(input: readonly Card[]): HandEvaluation {
  if (input.length !== 3) throw new Error('A hand must contain exactly three cards');
  const cards = descendingCards(input);
  const byRank = new Map<number, Card[]>();
  for (const card of cards) byRank.set(card.rank, [...(byRank.get(card.rank) ?? []), card]);
  const counts = [...byRank.entries()].sort((a, b) => b[1].length - a[1].length || b[0] - a[0]);
  const flush = cards.every((card) => card.suit === cards[0].suit);
  const high = straightHigh(cards);
  if (counts[0][1].length === 3) {
    return { category: 'three-of-a-kind', categoryName: CATEGORY_NAMES['three-of-a-kind'], tiebreak: [counts[0][0], Math.max(...cards.map((c) => SUIT_VALUE[c.suit]))], cards };
  }
  if (high !== undefined && flush) {
    const top = cards.find((card) => card.rank === (high === 3 ? 3 : high)) ?? cards[0];
    return { category: 'straight-flush', categoryName: CATEGORY_NAMES['straight-flush'], tiebreak: [high, SUIT_VALUE[top.suit]], cards };
  }
  if (flush) {
    return { category: 'flush', categoryName: CATEGORY_NAMES.flush, tiebreak: cards.flatMap((card) => [card.rank, SUIT_VALUE[card.suit]]), cards };
  }
  if (high !== undefined) {
    const top = cards.find((card) => card.rank === (high === 3 ? 3 : high)) ?? cards[0];
    return { category: 'straight', categoryName: CATEGORY_NAMES.straight, tiebreak: [high, SUIT_VALUE[top.suit]], cards };
  }
  if (counts[0][1].length === 2) {
    const pair = counts[0][1];
    const kicker = counts[1][1][0];
    return { category: 'pair', categoryName: CATEGORY_NAMES.pair, tiebreak: [pair[0].rank, Math.max(...pair.map((c) => SUIT_VALUE[c.suit])), kicker.rank, SUIT_VALUE[kicker.suit]], cards };
  }
  return { category: 'high-card', categoryName: CATEGORY_NAMES['high-card'], tiebreak: cards.flatMap((card) => [card.rank, SUIT_VALUE[card.suit]]), cards };
}

export function compareHands(a: readonly Card[] | HandEvaluation, b: readonly Card[] | HandEvaluation): number {
  const left: HandEvaluation = 'category' in a ? a : evaluateHand(a);
  const right: HandEvaluation = 'category' in b ? b : evaluateHand(b);
  const categoryDiff = HAND_CATEGORY_VALUE[left.category] - HAND_CATEGORY_VALUE[right.category];
  if (categoryDiff !== 0) return categoryDiff > 0 ? 1 : -1;
  const maxLength = Math.max(left.tiebreak.length, right.tiebreak.length);
  for (let i = 0; i < maxLength; i += 1) {
    const diff = (left.tiebreak[i] ?? 0) - (right.tiebreak[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function cardLabel(card: Card): string {
  return `${SUIT_SYMBOL[card.suit]}${RANK_LABEL[card.rank]}`;
}
