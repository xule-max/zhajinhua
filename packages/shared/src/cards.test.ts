import { describe, expect, it } from 'vitest';
import { Card, compareHands, evaluateHand } from './cards.js';

const c = (rank: Card['rank'], suit: Card['suit']): Card => ({ rank, suit });

describe('炸金花牌型', () => {
  it('orders category from high card to three of a kind', () => {
    const high = [c(14, 'spades'), c(9, 'clubs'), c(2, 'diamonds')];
    const pair = [c(4, 'spades'), c(4, 'diamonds'), c(2, 'clubs')];
    const straight = [c(2, 'spades'), c(3, 'clubs'), c(4, 'diamonds')];
    const flush = [c(14, 'spades'), c(9, 'spades'), c(2, 'spades')];
    const straightFlush = [c(2, 'spades'), c(3, 'spades'), c(4, 'spades')];
    const trips = [c(7, 'spades'), c(7, 'clubs'), c(7, 'diamonds')];
    expect(compareHands(pair, high)).toBeGreaterThan(0);
    expect(compareHands(straight, pair)).toBeGreaterThan(0);
    expect(compareHands(flush, straight)).toBeGreaterThan(0);
    expect(compareHands(straightFlush, flush)).toBeGreaterThan(0);
    expect(compareHands(trips, straightFlush)).toBeGreaterThan(0);
  });

  it('treats A23 as the smallest straight and KA2 as invalid', () => {
    expect(evaluateHand([c(14, 'spades'), c(2, 'clubs'), c(3, 'diamonds')]).category).toBe('straight');
    expect(evaluateHand([c(14, 'spades'), c(2, 'clubs'), c(13, 'diamonds')]).category).toBe('high-card');
    expect(compareHands([c(5, 'spades'), c(4, 'clubs'), c(3, 'diamonds')], [c(14, 'spades'), c(2, 'clubs'), c(3, 'diamonds')])).toBeGreaterThan(0);
  });

  it('uses spades > clubs > hearts > diamonds for a final tie', () => {
    const spadeHigh = [c(14, 'spades'), c(9, 'hearts'), c(2, 'diamonds')];
    const clubHigh = [c(14, 'clubs'), c(9, 'hearts'), c(2, 'diamonds')];
    expect(compareHands(spadeHigh, clubHigh)).toBeGreaterThan(0);
  });
});
