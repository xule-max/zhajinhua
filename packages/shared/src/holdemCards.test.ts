import { describe, expect, it } from 'vitest';
import { compareHoldemHands, evaluateHoldemHand, type HoldemHandCategory } from './holdemCards.js';
import type { Card, Rank, Suit } from './cards.js';

function cards(text: string): Card[] {
  const suits: Record<string, Suit> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
  const faces: Record<string, number> = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
  return text.split(' ').map((label) => ({ suit: suits[label.at(-1)!], rank: (faces[label.slice(0, -1)] ?? Number(label.slice(0, -1))) as Rank }));
}

describe('holdem hand evaluation', () => {
  const examples: Array<[HoldemHandCategory, string]> = [
    ['high-card', 'As Kh 9d 7c 3s'], ['pair', 'As Ah 9d 7c 3s'], ['two-pair', 'As Ah 9d 9c 3s'],
    ['three-of-a-kind', 'As Ah Ad 7c 3s'], ['straight', '9s 8h 7d 6c 5s'], ['flush', 'As Ts 9s 7s 3s'],
    ['full-house', 'As Ah Ad 7c 7s'], ['four-of-a-kind', 'As Ah Ad Ac 3s'], ['straight-flush', '9s 8s 7s 6s 5s'],
  ];
  it.each(examples)('recognizes %s', (category, hand) => expect(evaluateHoldemHand(cards(hand)).category).toBe(category));
  it('orders every category according to standard hold’em', () => {
    for (let index = 1; index < examples.length; index += 1) expect(compareHoldemHands(cards(examples[index][1]), cards(examples[index - 1][1]))).toBe(1);
  });
  it('selects the strongest five of seven, including a full house from two triples', () => {
    const hand = evaluateHoldemHand(cards('As Ah Ad Ks Kh Kd 2s'));
    expect(hand.category).toBe('full-house');
    expect(hand.tiebreak).toEqual([14, 13]);
    expect(hand.cards).toHaveLength(5);
  });
  it('allows the board to play with zero hole cards', () => {
    expect(compareHoldemHands(cards('As Ks Qs Js Ts 2h 3d'), cards('As Ks Qs Js Ts 8h 9d'))).toBe(0);
    expect(evaluateHoldemHand(cards('As Ks Qs Js Ts 2h 3d')).categoryName).toBe('皇家同花顺');
  });
  it('treats A2345 as a five-high straight and rejects KA234', () => {
    expect(evaluateHoldemHand(cards('As 2h 3d 4c 5s')).tiebreak).toEqual([5]);
    expect(compareHoldemHands(cards('As 2h 3d 4c 5s'), cards('2s 3h 4d 5c 6s'))).toBe(-1);
    expect(evaluateHoldemHand(cards('Ks Ah 2d 3c 4s')).category).toBe('high-card');
  });
  it('never uses a suit to break ties', () => {
    expect(compareHoldemHands(cards('As Ah Kd Qc 8s'), cards('Ac Ad Kh Qs 8h'))).toBe(0);
    expect(compareHoldemHands(cards('As Ts 8s 6s 4s'), cards('Ah Th 8h 6h 4h'))).toBe(0);
  });
  it('uses pair, two-pair, trip, flush and quad kickers', () => {
    expect(compareHoldemHands(cards('As Ah Kd Qc 8s'), cards('Ac Ad Kh Js 9h'))).toBe(1);
    expect(compareHoldemHands(cards('As Ah Kd Kc 8s'), cards('Ac Ad Qh Qs Kh'))).toBe(1);
    expect(compareHoldemHands(cards('As Ah Ad Kc 8s'), cards('Ac Ah Ad Qs Jh'))).toBe(1);
    expect(compareHoldemHands(cards('As Ts 9s 6s 4s'), cards('Ah Th 8h 7h 4h'))).toBe(1);
    expect(compareHoldemHands(cards('As Ah Ad Ac Ks'), cards('As Ah Ad Ac Qs'))).toBe(1);
  });
  it('rejects duplicates, invalid cards and unsupported hand lengths', () => {
    expect(() => evaluateHoldemHand(cards('As As Kh Qd Jc'))).toThrow();
    expect(() => evaluateHoldemHand(cards('As Kh Qd Jc'))).toThrow();
    expect(() => evaluateHoldemHand(cards('As Kh Qd Jc Ts 9h 8h 7c'))).toThrow();
    expect(() => evaluateHoldemHand([...cards('As Kh Qd Jc'), { suit: 'spades', rank: 1 as Rank }])).toThrow();
  });
});
