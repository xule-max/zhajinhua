import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeck, type Card } from '@zhajinhua/shared';
import { ZhajinhuaSoloGame } from '../../web/src/zhajinhua/solo';
import { HoldemSoloGame } from '../../web/src/holdem/solo';

function zjhDeck(): Card[] {
  const prefix: Card[] = [14, 13, 12, 11, 10].flatMap((rank) => ['spades', 'hearts', 'clubs'].map((suit) => ({ suit, rank } as Card)));
  const used = new Set(prefix.map((card) => `${card.suit}-${card.rank}`));
  return [...prefix, ...createDeck().filter((card) => !used.has(`${card.suit}-${card.rank}`))];
}

function finishZjh(game: ZhajinhuaSoloGame) {
  for (let step = 0; step < 200; step++) {
    const state = game.snapshot();
    if (state.status === 'finished') return state;
    if (!state.round!.comparePending && state.round!.currentPlayerId === game.playerId) {
      game.action({ type: 'compare', targetId: state.round!.players.find((player) => player.id !== game.playerId && !player.folded)!.id });
    } else vi.advanceTimersToNextTimer();
  }
  throw new Error('unfinished test table');
}

function finishHoldem(game: HoldemSoloGame) {
  for (let step = 0; step < 200; step++) {
    const state = game.snapshot();
    if (state.status === 'finished') return state;
    if (state.round!.currentPlayerId === game.playerId) game.action({ type: state.round!.legalActions!.canCheck ? 'check' : 'call' });
    else vi.advanceTimersToNextTimer();
  }
  throw new Error('unfinished test table');
}

function holdemLosingDeck(): Card[] {
  const prefix: Card[] = [
    { suit: 'spades', rank: 14 }, { suit: 'spades', rank: 13 }, { suit: 'spades', rank: 12 }, { suit: 'spades', rank: 11 }, { suit: 'clubs', rank: 2 },
    { suit: 'hearts', rank: 14 }, { suit: 'hearts', rank: 13 }, { suit: 'hearts', rank: 12 }, { suit: 'hearts', rank: 11 }, { suit: 'diamonds', rank: 7 },
    { suit: 'clubs', rank: 3 }, { suit: 'clubs', rank: 14 }, { suit: 'diamonds', rank: 4 }, { suit: 'spades', rank: 9 },
    { suit: 'clubs', rank: 5 }, { suit: 'diamonds', rank: 6 }, { suit: 'clubs', rank: 8 }, { suit: 'hearts', rank: 10 },
  ];
  const keys = new Set(prefix.map((card) => `${card.suit}-${card.rank}`));
  return [...prefix, ...createDeck().filter((card) => !keys.has(`${card.suit}-${card.rank}`))];
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('solo whole-session statistics', () => {
  it('waits for ZJH comparison reveal to finish, then records exactly once across snapshots and rename', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: zjhDeck,
      decide: (view) => ({ type: 'compare', targetId: view.opponents.find((player) => !player.folded)!.id }),
    });
    game.start();
    expect(game.snapshot().sessionSummary!.completedRounds).toBe(0);
    expect(game.snapshot().sessionSummary!.players.every((player) => player.net === 0 && player.roundsPlayed === 0)).toBe(true);
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    expect(game.snapshot().round!.comparePending).toBe(true);
    expect(game.snapshot().sessionSummary!.completedRounds).toBe(0);
    const finished = finishZjh(game);
    expect(finished.sessionSummary!.completedRounds).toBe(1);
    for (const row of finished.sessionSummary!.players) {
      expect(row.roundsPlayed).toBe(1);
      expect(row.net).toBe(finished.round!.players.find((player) => player.id === row.id)!.roundDelta);
    }
    for (let i = 0; i < 5; i++) expect(game.snapshot().sessionSummary).toEqual(finished.sessionSummary);
    const renamed = game.rename('新昵称');
    expect(renamed.sessionSummary!.players[0]).toMatchObject({ name: '新昵称', net: finished.sessionSummary!.players[0].net, roundsPlayed: 1 });
    game.start();
    expect(game.snapshot().sessionSummary!.completedRounds).toBe(1);
    const second = finishZjh(game);
    expect(second.sessionSummary!.completedRounds).toBe(2);
    expect(second.sessionSummary!.players.every((player) => player.roundsPlayed === 2)).toBe(true);
    expect(second.sessionSummary!.players.reduce((sum, player) => sum + player.net, 0)).toBe(0);
    const reset = game.reset().sessionSummary!;
    expect(reset.completedRounds).toBe(0);
    expect(reset.players.every((player) => player.net === 0 && player.roundsPlayed === 0)).toBe(true);
    game.dispose();
  });

  it('keeps Holdem unfinished contributions out of net and preserves completed totals through rename/reset', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1,
      decide: (view) => ({ type: view.legal.canCheck ? 'check' : 'call' }),
    });
    const active = game.start();
    expect(active.round!.pot).toBeGreaterThan(0);
    expect(active.sessionSummary!.players.every((player) => player.net === 0 && player.roundsPlayed === 0)).toBe(true);
    const finished = finishHoldem(game);
    expect(finished.sessionSummary!.completedRounds).toBe(1);
    for (const row of finished.sessionSummary!.players) {
      const player = finished.round!.players.find((candidate) => candidate.id === row.id)!;
      expect(row).toMatchObject({ net: player.roundDelta, totalBuyIn: 2000, rebuyCount: 0, roundsPlayed: 1 });
    }
    for (let i = 0; i < 5; i++) expect(game.snapshot().sessionSummary).toEqual(finished.sessionSummary);
    expect(game.rename('德州新昵称').sessionSummary!.players[0]).toMatchObject({ name: '德州新昵称', net: finished.sessionSummary!.players[0].net, roundsPlayed: 1 });
    const reset = game.reset().sessionSummary!;
    expect(reset.completedRounds).toBe(0);
    expect(reset.players.every((player) => player.net === 0 && player.totalBuyIn === 2000 && player.rebuyCount === 0 && player.roundsPlayed === 0)).toBe(true);
    game.dispose();
  });

  it('records human and bot chip top-ups as buy-in history without changing settled profit', () => {
    const game = new HoldemSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: holdemLosingDeck,
      settings: { initialStack: 40, smallBlind: 10, bigBlind: 20 },
      decide: (view) => ({ type: view.legal.canAllIn ? 'all-in' : view.legal.canCall ? 'call' : 'check' }),
    });
    game.start();
    const finished = finishHoldem(game);
    expect(finished.players[0].stack).toBe(0);
    expect(finished.sessionSummary!.players[0]).toMatchObject({ net: -40, totalBuyIn: 40, rebuyCount: 0, roundsPlayed: 1 });
    const rebought = game.rebuy();
    expect(rebought.sessionSummary!.players[0]).toMatchObject({ net: -40, totalBuyIn: 80, rebuyCount: 1, roundsPlayed: 1 });
    const next = game.start();
    expect(next.sessionSummary!.completedRounds).toBe(1);
    expect(next.sessionSummary!.players.reduce((sum, player) => sum + player.net, 0)).toBe(0);
    for (const player of next.players) expect(next.sessionSummary!.players.find((row) => row.id === player.id)).toMatchObject({ totalBuyIn: player.totalBuyIn, rebuyCount: player.rebuyCount });
    game.dispose();
  });
});
