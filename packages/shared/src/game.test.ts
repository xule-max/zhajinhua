import { describe, expect, it } from 'vitest';
import { canViewCompareHand, compareForViewer, GameRound, RuleError } from './game.js';
import type { Card } from './cards.js';

const deck: Card[] = [
  { rank: 14, suit: 'spades' }, { rank: 14, suit: 'clubs' }, { rank: 14, suit: 'hearts' },
  { rank: 2, suit: 'diamonds' }, { rank: 3, suit: 'clubs' }, { rank: 4, suit: 'hearts' },
];

describe('GameRound', () => {
  it('publishes round profit separately from cumulative scores after settlement', () => {
    const initial = [{ id: 'a', name: 'A', score: 100 }, { id: 'b', name: 'B', score: -100 }];
    const round = GameRound.start(initial, 'a', 10, deck);
    expect(round.publicState().players.every((player) => player.roundDelta === undefined)).toBe(true);
    round.apply('a', { type: 'follow' });
    round.apply('b', { type: 'fold' });
    expect(round.publicState().players.map((player) => [player.score, player.roundDelta])).toEqual([[110, 10], [-110, -10]]);
    const next = GameRound.start(round.players, 'b', 10, deck);
    expect(next.publicState().players.every((player) => player.roundDelta === undefined)).toBe(true);
    next.apply('b', { type: 'compare', targetId: 'a' });
    expect(next.publicState().players.every((player) => player.roundDelta === undefined)).toBe(true);
    for (const step of next.lastCompare!.revealOrder) next.revealCard(step.playerId, step.cardIndex);
    next.completeCompareReveal();
    expect(next.publicState().players.map((player) => [player.score, player.roundDelta])).toEqual([[130, 20], [-130, -20]]);
  });
  it('charges opening ante and applies two-times fee after see', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    expect(round.pot).toBe(20);
    expect(round.players.map((player) => player.score)).toEqual([-10, -10]);
    round.apply('a', { type: 'see' });
    round.apply('a', { type: 'follow' });
    expect(round.pot).toBe(40);
    expect(round.players[0]?.score).toBe(-30);
  });

  it('allows a player to see their own cards outside their turn', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    round.apply('b', { type: 'see' });
    expect(round.players.find((player) => player.id === 'b')?.seen).toBe(true);
    expect(round.publicState('b').players.find((player) => player.id === 'b')?.cards).toHaveLength(3);
    expect(round.currentPlayerId).toBe('a');
  });

  it('keeps compare winner as the current player', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    const result = round.apply('a', { type: 'compare', targetId: 'b' });
    expect(result.compare?.winnerId).toBe('a');
    expect(round.status).toBe('active');
    expect(round.winnerId).toBeUndefined();
    for (const step of result.compare!.revealOrder) {
      round.revealCard(step.playerId, step.cardIndex);
      expect(round.status).toBe('active');
      expect(round.publicState('spectator').players.every((player) => !player.cards && !player.handCategory)).toBe(true);
    }
    round.completeCompareReveal();
    expect(round.currentPlayerId).toBeUndefined();
    expect(round.winnerId).toBe('a');
  });

  it('allows negative scores and rejects action from a non-current player', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    round.apply('a', { type: 'raise', amount: 1000 });
    expect(round.players[0]?.score).toBe(-1010);
    expect(() => round.apply('a', { type: 'follow' })).toThrowError(RuleError);
  });

  it('does not expose blind cards until the server reveals them in order', () => {
    const round = GameRound.start([
      { id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' },
    ], 'a', 10, deck.concat(deck));
    const result = round.apply('a', { type: 'compare', targetId: 'b' });
    expect(result.compare?.revealOrder).toEqual([0, 1, 2].map((cardIndex) => ({ playerId: 'b', cardIndex })));
    expect(round.comparePending).toBe(true);
    expect(round.publicState('a').players.every((player) => !player.cards)).toBe(true);
    expect(() => round.getCardForReveal('a', 0)).toThrowError(RuleError);

    const first = result.compare!.revealOrder[0]!;
    const card = round.revealCard(first.playerId, first.cardIndex);
    expect(card).toEqual(round.getCardForReveal(first.playerId, first.cardIndex));
    expect(round.publicState('a').players.every((player) => !player.cards)).toBe(true);

    for (const step of result.compare!.revealOrder.slice(1)) round.revealCard(step.playerId, step.cardIndex);
    expect(round.publicState('a').players.every((player) => !player.cards)).toBe(true);
    round.completeCompareReveal();
    expect(round.comparePending).toBe(false);
  });

  it.each([false, true])('keeps ordinary blind hands private when the initiator loses: %s', (initiatorLoses) => {
    const hands = initiatorLoses ? [...deck.slice(3), ...deck.slice(0, 3), ...deck] : deck.concat(deck);
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'a', 10, hands);
    const summary = round.apply('a', { type: 'compare', targetId: 'b' }).compare!;
    const loser = initiatorLoses ? 'a' : 'b';
    const winner = initiatorLoses ? 'b' : 'a';
    expect(summary.open).toBe(false);
    expect(summary.loserId).toBe(loser);
    expect(summary.revealOrder).toEqual([0, 1, 2].map((cardIndex) => ({ playerId: loser, cardIndex })));
    expect(compareForViewer(summary, winner)).toMatchObject({ initiatorCategory: '未亮牌', targetCategory: '未亮牌', revealOrder: [] });
    const lossView = compareForViewer(summary, loser)!;
    expect(lossView.revealOrder).toHaveLength(3);
    expect(initiatorLoses ? lossView.targetCategory : lossView.initiatorCategory).toBe('未亮牌');
    expect(initiatorLoses ? lossView.initiatorCategory : lossView.targetCategory).not.toBe('未亮牌');
    expect(compareForViewer(summary, 'c')).toBeUndefined();
    expect(compareForViewer(summary)).toBeUndefined();
    for (const viewer of [winner, loser, 'c', undefined]) {
      for (const owner of ['a', 'b', 'c']) expect(canViewCompareHand(summary, viewer, owner)).toBe(viewer === loser && owner === loser);
    }
    for (const step of summary.revealOrder) {
      round.revealCard(step.playerId, step.cardIndex);
      expect(round.publicState(winner).players.every((player) => !player.cards && !player.handCategory)).toBe(true);
      expect(round.publicState(winner).lastCompare).toEqual(compareForViewer(summary, winner));
      expect(round.publicState(loser).lastCompare).toEqual(lossView);
    }
    expect(() => round.getCardForReveal(winner, 0)).toThrowError(RuleError);
    round.completeCompareReveal();
    expect(round.status).toBe('active');
    expect(round.players.every((player) => !player.seen)).toBe(true);
    expect(round.apply(winner, { type: 'follow' }).charged).toBe(10);
  });

  it('keeps final blind opening public for participants and an earlier folded spectator', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'c', 10, deck.concat(deck));
    round.apply('c', { type: 'fold' });
    const summary = round.apply('a', { type: 'compare', targetId: 'b' }).compare!;
    expect(summary.open).toBe(true);
    expect(summary.revealOrder).toHaveLength(6);
    for (const viewer of ['a', 'b', 'c', undefined]) {
      expect(compareForViewer(summary, viewer)).toEqual(summary);
      for (const owner of ['a', 'b']) expect(canViewCompareHand(summary, viewer, owner)).toBe(true);
    }
    for (const step of summary.revealOrder) {
      round.revealCard(step.playerId, step.cardIndex);
      expect(round.status).toBe('active');
      expect(round.publicState('c').players.every((player) => !player.cards)).toBe(true);
    }
    round.completeCompareReveal();
    expect(round.status).toBe('finished');
    expect(round.publicState('c').players.every((player) => player.cards?.length === 3)).toBe(true);
  });

  it('detaches comparison projections and drops unrecognized transport data', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'a', 10, deck.concat(deck));
    const summary = round.apply('a', { type: 'compare', targetId: 'b' }).compare!;
    const projected = compareForViewer({ ...summary, visibleCards: { a: deck.slice(0, 3) } } as typeof summary, 'b')!;
    expect(projected).not.toHaveProperty('visibleCards');
    projected.revealOrder[0].playerId = 'tampered';
    expect(summary.revealOrder[0].playerId).toBe('b');
  });

  it('rejects skipped reveal steps and cannot finish a partial reveal', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    const result = round.apply('a', { type: 'compare', targetId: 'b' });
    const first = result.compare!.revealOrder[0]!;
    expect(() => round.revealCard(first.playerId, first.cardIndex + 1)).toThrowError(RuleError);
    expect(() => round.completeCompareReveal()).toThrowError(RuleError);
    round.revealCard(first.playerId, first.cardIndex);
    expect(round.comparePending).toBe(true);
  });

  it('skips reveal animation when both players have already seen their cards', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    round.apply('a', { type: 'see' });
    round.apply('a', { type: 'compare', targetId: 'b' });
    // b has not seen, so three cards still need to be revealed.
    expect(round.lastCompare?.revealOrder).toHaveLength(3);

    // Make both players see before a comparison in a three-player round.
    const three = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'a', 10, deck.concat(deck));
    three.apply('a', { type: 'see' });
    three.apply('a', { type: 'follow' });
    three.apply('b', { type: 'see' });
    const result = three.apply('b', { type: 'compare', targetId: 'a' });
    expect(result.compare?.revealOrder).toHaveLength(0);
    expect(three.comparePending).toBe(true);
    three.completeCompareReveal();
    expect(three.comparePending).toBe(false);
    expect(three.players.find((player) => player.id === 'a')?.cards).toHaveLength(3);
    expect(three.players.find((player) => player.id === 'b')?.cards).toHaveLength(3);
  });

  it('keeps both hands private from spectators at compare start', () => {
    const round = GameRound.start([
      { id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' },
    ], 'a', 10, deck.concat(deck));
    round.apply('a', { type: 'see' });
    round.apply('a', { type: 'follow' });
    round.apply('b', { type: 'follow' });
    round.apply('c', { type: 'follow' });
    round.apply('d', { type: 'fold' });
    round.apply('a', { type: 'compare', targetId: 'b' });
    const state = round.publicState('spectator');
    expect(state.players.find((player) => player.id === 'a')?.cards).toBeUndefined();
    expect(state.players.find((player) => player.id === 'b')?.cards).toBeUndefined();
  });

  it('does not expose a blind compare target hand to the target or spectators in a multiplayer round', () => {
    const round = GameRound.start([
      { id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' },
    ], 'a', 10, deck.concat(deck));
    round.apply('a', { type: 'see' });
    round.apply('a', { type: 'follow' });
    round.apply('b', { type: 'follow' });
    round.apply('c', { type: 'follow' });
    round.apply('d', { type: 'fold' });
    const result = round.apply('a', { type: 'compare', targetId: 'b' });
    expect(result.compare?.open).toBe(false);
    for (const step of result.compare!.revealOrder) round.revealCard(step.playerId, step.cardIndex);
    round.completeCompareReveal();

    expect(round.publicState('a').players.find((player) => player.id === 'b')?.cards).toBeUndefined();
    expect(round.publicState('b').players.find((player) => player.id === 'b')?.cards).toBeUndefined();
    expect(round.publicState('c').players.find((player) => player.id === 'b')?.cards).toBeUndefined();
    expect(round.players.find((player) => player.id === 'b')?.seen).toBe(false);
    expect(round.publicState('b').lastCompare).toBeUndefined();
    expect(round.publicState('c').lastCompare).toBeUndefined();
    expect(round.publicState('a').lastCompare).toBeDefined();
  });

  it('reveals only selected cards outside the turn and doubles subsequent fees', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'a', 10, deck.concat(deck));
    round.apply('b', { type: 'see', cardIndex: 1 });
    expect(round.publicState('b').players[1]?.cards).toEqual([null, deck[4], null]);
    expect(round.currentPlayerId).toBe('a');
    round.apply('a', { type: 'follow' });
    expect(round.apply('b', { type: 'follow' }).charged).toBe(20);
    round.apply('b', { type: 'see', cardIndex: 2 });
    expect(round.publicState('b').players[1]?.cards).toEqual([null, deck[4], deck[5]]);
    round.apply('c', { type: 'follow' });
    round.apply('a', { type: 'follow' });
    expect(round.apply('b', { type: 'compare', targetId: 'a' }).charged).toBe(20);
    for (const step of round.lastCompare!.revealOrder) round.revealCard(step.playerId, step.cardIndex);
    round.completeCompareReveal();
    expect(round.publicState('b').players[1]?.cards).toEqual([null, deck[4], deck[5]]);
  });

  it('rejects invalid see atomically and supports revealing the remaining cards', () => {
    const round = GameRound.start([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'a', 10, deck);
    expect(() => round.apply('b', { type: 'see', cardIndex: 3 })).toThrowError(RuleError);
    expect(round.players[1]?.seen).toBe(false);
    expect(round.publicState('b').players[1]?.cards).toBeUndefined();
    round.apply('b', { type: 'see', cardIndex: 0 });
    round.apply('b', { type: 'see' });
    expect(round.publicState('b').players[1]?.cards).toEqual(deck.slice(3));
  });
});
