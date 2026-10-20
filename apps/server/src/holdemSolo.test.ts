import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeck } from '@zhajinhua/shared';
import type { Card, HoldemAction, HoldemRoomState } from '@zhajinhua/shared';
import { HoldemSoloGame, soloBlindPositions } from '../../web/src/holdem/solo';
import { chooseHoldemBotAction, estimateHoldemEquity, type HoldemBotView } from '../../web/src/holdem/bot';

function passive(view: HoldemBotView): HoldemAction { return { type: view.legal.canCheck ? 'check' : 'call' }; }
function seeded(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
function conserved(state: HoldemRoomState) {
  expect(state.players.reduce((sum, player) => sum + player.stack, 0) + (state.round?.pot ?? 0)).toBe(state.players.reduce((sum, player) => sum + player.totalBuyIn, 0));
}
function allIn(view: HoldemBotView): HoldemAction { return { type: view.legal.canAllIn ? 'all-in' : view.legal.canCall ? 'call' : 'check' }; }
function losingDeck(): Card[] {
  // Button at seat zero: bot one receives AA, while the human receives 2/7.
  const prefix: Card[] = [
    { suit: 'spades', rank: 14 }, { suit: 'spades', rank: 13 }, { suit: 'spades', rank: 12 }, { suit: 'spades', rank: 11 }, { suit: 'clubs', rank: 2 },
    { suit: 'hearts', rank: 14 }, { suit: 'hearts', rank: 13 }, { suit: 'hearts', rank: 12 }, { suit: 'hearts', rank: 11 }, { suit: 'diamonds', rank: 7 },
    { suit: 'clubs', rank: 3 }, { suit: 'clubs', rank: 14 }, { suit: 'diamonds', rank: 4 }, { suit: 'spades', rank: 9 },
    { suit: 'clubs', rank: 5 }, { suit: 'diamonds', rank: 6 }, { suit: 'clubs', rank: 8 }, { suit: 'hearts', rank: 10 },
  ];
  const keys = new Set(prefix.map((card) => `${card.suit}-${card.rank}`));
  return [...prefix, ...createDeck().filter((card) => !keys.has(`${card.suit}-${card.rank}`))];
}
function allInGame() {
  return new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0,
    settings: { initialStack: 40, smallBlind: 10, bigBlind: 20 }, deck: losingDeck,
    decide: allIn,
  });
}
function finish(game: HoldemSoloGame, human: (state: HoldemRoomState) => HoldemAction = (state) => ({ type: state.round!.legalActions!.canCheck ? 'check' : 'call' })) {
  let steps = 0;
  while (game.snapshot().status === 'active') {
    const state = game.snapshot();
    conserved(state);
    if (state.round!.currentPlayerId === game.playerId) game.action(human(state));
    else vi.advanceTimersToNextTimer();
    if (++steps > 200) throw new Error('单机牌局未完成');
  }
  conserved(game.snapshot());
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('browser-local hold’em and fair bots', () => {
  it('creates one human and four ready bots without a network identity', () => {
    const game = new HoldemSoloGame('自己', vi.fn());
    const state = game.snapshot();
    expect(state).toMatchObject({ roomId: 'SOLO-1', hostId: 'solo-self', status: 'waiting', roundNumber: 0 });
    expect(state.players).toHaveLength(5);
    expect(state.players[0]).toMatchObject({ id: game.playerId, name: '自己', stack: 2000, totalBuyIn: 2000, rebuyCount: 0 });
    expect(state.players.every((player) => player.ready && player.connected)).toBe(true);
    expect(JSON.stringify(state)).not.toMatch(/socketId|resumeToken/);
    game.dispose();
  });

  it('lets a player check, completes all four streets and rotates blinds', () => {
    const updates = vi.fn();
    const game = new HoldemSoloGame('自己', updates, { decide: passive, delayMs: 10, random: () => 0 });
    game.start();
    const first = game.snapshot().round!;
    finish(game);
    const settled = game.snapshot();
    expect(settled.round).toMatchObject({ status: 'finished', showdown: true });
    expect(settled.round!.board).toHaveLength(5);
    expect(settled.round!.players.reduce((sum, player) => sum + player.roundDelta!, 0)).toBe(0);
    expect(updates.mock.calls.some(([state]) => state.history.some((entry: { text: string }) => entry.text.includes('自己 过牌')))).toBe(true);
    const next = game.start().round!;
    expect(next.bigBlindId).not.toBe(first.bigBlindId);
    expect(next.smallBlindId).toBe(first.bigBlindId);
    game.dispose();
  });

  it('passes the bot only its own cards and public information', () => {
    const views: HoldemBotView[] = [];
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0, decide: (view) => { views.push(view); return passive(view); } });
    game.start();
    finish(game);
    expect(views.length).toBeGreaterThan(5);
    for (const view of views) {
      expect(view.self.cards).toHaveLength(2);
      expect(view.opponents.every((opponent) => !('cards' in opponent) && !('bestHand' in opponent))).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(/deck|cursor|burn|resumeToken/);
      expect(view.legal).toBeDefined();
    }
    game.dispose();
  });

  it('keeps snapshots private and detached, including after a human folds', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0, decide: passive });
    const first = game.start();
    expect(first.round!.players.filter((player) => player.cards)).toHaveLength(1);
    first.players[0].stack = -100;
    first.round!.players[0].cards![0] = { suit: 'diamonds', rank: 2 };
    expect(game.snapshot().players[0].stack).toBeGreaterThan(0);
    while (game.snapshot().round!.currentPlayerId !== game.playerId) vi.advanceTimersToNextTimer();
    game.action({ type: 'fold' });
    finish(game);
    const self = game.snapshot().round!.players.find((player) => player.id === game.playerId)!;
    expect(self.folded).toBe(true);
    expect(self.cards).toHaveLength(2);
    expect(self.handCategory).toBeUndefined();
    game.dispose();
  });

  it('rejects bad human actions atomically and safely falls back from invalid bot decisions', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0.6, decide: () => ({ type: 'raise', to: -1 }) });
    game.start();
    while (game.snapshot().round!.currentPlayerId !== game.playerId) vi.advanceTimersToNextTimer();
    const before = game.snapshot();
    expect(() => game.action({ type: 'raise', to: 100_000 })).toThrow();
    expect(game.snapshot()).toEqual(before);
    finish(game);
    expect(game.snapshot().status).toBe('finished');
    game.dispose();
  });

  it('cancels all bot work when leaving, resetting or disposing', () => {
    const updates = vi.fn();
    const game = new HoldemSoloGame('自己', updates, { delayMs: 1000, random: () => 0, decide: passive });
    game.start();
    expect(vi.getTimerCount()).toBe(1);
    game.reset();
    expect(game.snapshot().status).toBe('waiting');
    expect(vi.getTimerCount()).toBe(0);
    game.start();
    game.leave();
    const calls = updates.mock.calls.length;
    vi.runAllTimers();
    expect(updates).toHaveBeenCalledTimes(calls);
    expect(() => game.start()).toThrow('已退出');
    expect(() => game.action({ type: 'fold' })).toThrow('已退出');
    expect(() => game.rebuy()).toThrow('已退出');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('renames the human during a hand and restores every stack on reset', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0, decide: passive });
    game.start();
    game.rename('新的名字');
    expect(game.snapshot().round!.players.find((player) => player.id === game.playerId)!.name).toBe('新的名字');
    finish(game);
    game.reset();
    expect(game.snapshot().players.every((player) => player.stack === 2000 && player.totalBuyIn === 2000 && player.rebuyCount === 0)).toBe(true);
    expect(game.snapshot().roundNumber).toBe(0);
    expect(game.snapshot().history).toEqual([]);
    game.dispose();
  });

  it('gives a reset match a new room identity even when the hand number repeats', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0, decide: passive });
    const first = game.start();
    expect(first.roundNumber).toBe(1);
    const reset = game.reset();
    expect(reset.roomId).not.toBe(first.roomId);
    expect(reset.roundNumber).toBe(0);
    const restarted = game.start();
    expect(restarted.roundNumber).toBe(1);
    expect(restarted.roomId).toBe(reset.roomId);
    expect(restarted.roomId).not.toBe(first.roomId);
    game.dispose();
  });

  it('uses the same 24-character name validation as multiplayer', () => {
    const name = '德'.repeat(24);
    const game = new HoldemSoloGame(name, vi.fn());
    expect(game.snapshot().players[0].name).toBe(name);
    expect(() => game.rename('州'.repeat(25))).toThrow('1–24');
    expect(game.snapshot().players[0].name).toBe(name);
    expect(() => new HoldemSoloGame('', vi.fn())).toThrow('1–24');
    game.dispose();
  });

  it('rebuy restores the human only after settlement and leaves finished hands unchanged', () => {
    const game = allInGame();
    expect(() => game.rebuy()).toThrow('结算后');
    game.start();
    finish(game, () => ({ type: 'all-in' }));
    const settled = game.snapshot();
    expect(settled.players[0].stack).toBe(0);
    expect(settled.players.filter((player) => player.stack > 0)).toHaveLength(1);
    expect(settled).not.toHaveProperty('tournamentWinnerId');
    expect(() => game.start()).toThrow('请先补充');
    expect(game.snapshot()).toEqual(settled);
    const replenished = game.rebuy();
    expect(replenished.players[0]).toMatchObject({ id: game.playerId, name: '自己', seat: 0, stack: 40, totalBuyIn: 80, rebuyCount: 1, ready: true });
    expect(replenished.round).toEqual(settled.round);
    expect(replenished.roundNumber).toBe(settled.roundNumber);
    expect(replenished.history.slice(0, -1)).toEqual(settled.history);
    expect(replenished.players.slice(1)).toEqual(settled.players.slice(1));
    expect(replenished.players[0].stack - replenished.players[0].totalBuyIn).toBe(-40);
    conserved(replenished);
    expect(() => game.rebuy()).toThrow('用完');
    expect(game.snapshot()).toEqual(replenished);
    const next = game.start();
    expect(next.players).toHaveLength(5);
    expect(next.round!.players).toHaveLength(5);
    expect(next.round!.players.some((player) => player.id === game.playerId)).toBe(true);
    expect(next.round!.smallBlindId).toBe(settled.round!.bigBlindId);
    const revision = next.revision;
    vi.advanceTimersToNextTimer();
    expect(game.snapshot().revision).toBeGreaterThan(revision);
    conserved(game.snapshot());
    game.dispose();
  });

  it('never treats an active all-in as eligible for rebuy', () => {
    const game = allInGame();
    game.start();
    while (game.snapshot().round!.currentPlayerId !== game.playerId) vi.advanceTimersToNextTimer();
    const allInState = game.action({ type: 'all-in' });
    expect(allInState.status).toBe('active');
    expect(allInState.players[0].stack).toBe(0);
    expect(() => game.rebuy()).toThrow('结算后');
    expect(game.snapshot()).toEqual(allInState);
    finish(game);
    conserved(game.snapshot());
    game.dispose();
  });

  it('restores busted bots only on the next successful start and keeps exactly four bots', () => {
    const game = allInGame();
    game.start();
    finish(game, () => ({ type: 'all-in' }));
    const settled = game.snapshot();
    const bustedBots = settled.players.slice(1).filter((player) => player.stack === 0);
    expect(bustedBots).toHaveLength(3);
    game.rebuy();
    expect(game.snapshot().players.slice(1)).toEqual(settled.players.slice(1));
    const next = game.start();
    for (const bot of bustedBots) {
      expect(next.players.find((player) => player.id === bot.id)).toMatchObject({ totalBuyIn: 80, rebuyCount: 1 });
      expect(next.round!.players.find((player) => player.id === bot.id)?.startStack).toBe(40);
    }
    expect(next.players.map(({ id, name, seat }) => ({ id, name, seat }))).toEqual(settled.players.map(({ id, name, seat }) => ({ id, name, seat })));
    expect(next.players.slice(1)).toHaveLength(4);
    conserved(next);
    game.dispose();
  });

  it('does not charge automatic bot buy-ins when a supplied deck rejects the next start', () => {
    let invalid = false;
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: () => 0,
      settings: { initialStack: 40, smallBlind: 10, bigBlind: 20 }, deck: () => invalid ? [] : losingDeck(), decide: allIn });
    game.start();
    finish(game, () => ({ type: 'all-in' }));
    game.rebuy();
    const before = game.snapshot();
    invalid = true;
    expect(() => game.start()).toThrow();
    expect(game.snapshot()).toEqual(before);
    expect(vi.getTimerCount()).toBe(0);
    invalid = false;
    const next = game.start();
    expect(next.roundNumber).toBe(2);
    expect(next.round!.smallBlindId).toBe(before.round!.bigBlindId);
    conserved(next);
    game.dispose();
  });

  it('supports repeated rebuys and resets every buy-in counter without losing the nickname', () => {
    const game = allInGame();
    game.rename('继续玩');
    for (let hand = 1; hand <= 3; hand++) {
      game.start();
      finish(game, () => ({ type: 'all-in' }));
      expect(game.snapshot().players[0].stack).toBe(0);
      const rejoined = game.rebuy();
      expect(rejoined.players[0]).toMatchObject({ name: '继续玩', totalBuyIn: 40 * (hand + 1), rebuyCount: hand });
      conserved(rejoined);
    }
    const reset = game.reset();
    expect(reset.players[0].name).toBe('继续玩');
    expect(reset.players.every((player) => player.stack === 40 && player.totalBuyIn === 40 && player.rebuyCount === 0)).toBe(true);
    expect(reset.history).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    conserved(reset);
    game.dispose();
  });

  it('handles eliminated seats with the same dead-button and heads-up rotation', () => {
    expect(soloBlindPositions([0, 1, 2, 4], 2, 1, [0, 1, 2, 3, 4], () => 0)).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 4 });
    expect(soloBlindPositions([0, 1, 4], 2, 1, [0, 1, 2, 3, 4], () => 0)).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 4 });
    expect(soloBlindPositions([0, 4], 2, 1, [0, 1, 2, 3, 4], () => 0)).toEqual({ buttonSeat: 0, smallBlindSeat: 0, bigBlindSeat: 4 });
  });

  it('runs the actual equity strategy through several complete hands with conserved chips', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { delayMs: 1, random: seeded(3459) });
    for (let hand = 0; hand < 4; hand++) {
      if (game.snapshot().players[0].stack === 0) game.rebuy();
      game.start();
      finish(game);
    }
    expect(game.snapshot().roundNumber).toBeGreaterThan(0);
    game.dispose();
  }, 20_000);
});

describe('equity estimate and bot choices', () => {
  const royal: HoldemBotView = {
    self: { id: 'bot', seat: 2, cards: [{ suit: 'spades', rank: 14 }, { suit: 'spades', rank: 13 }], stack: 100, streetBet: 0, contribution: 20 },
    opponents: [{ id: 'other', seat: 0, stack: 100, streetBet: 20, contribution: 40, folded: false, allIn: false }],
    board: [{ suit: 'spades', rank: 12 }, { suit: 'spades', rank: 11 }, { suit: 'spades', rank: 10 }, { suit: 'clubs', rank: 2 }, { suit: 'diamonds', rank: 3 }],
    street: 'river', pot: 60, currentBet: 20, bigBlind: 20, buttonSeat: 1,
    legal: { canFold: true, canCall: true, canCheck: false, canRaise: true, canAllIn: true, callAmount: 20, minRaiseTo: 40, maxRaiseTo: 100 },
  };
  it('recognizes a guaranteed winning hand and makes a legal value raise', () => {
    expect(estimateHoldemEquity(royal, seeded(7), 20)).toBe(1);
    const action = chooseHoldemBotAction(royal, () => 0.1);
    expect(action.type).toBe('raise');
    if (action.type === 'raise') expect(action.to).toBeGreaterThanOrEqual(royal.legal.minRaiseTo);
  });
  it('checks without inventing an unavailable raise or all-in', () => {
    const view = { ...royal, currentBet: 0, legal: { ...royal.legal, canCheck: true, canRaise: false, canAllIn: false, callAmount: 0 } };
    expect(chooseHoldemBotAction(view, () => 0.1)).toEqual({ type: 'check' });
  });
});
