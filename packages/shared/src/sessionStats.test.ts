import { describe, expect, it } from 'vitest';
import { SessionStatsLedger } from './sessionStats.js';

describe('completed session statistics', () => {
  it('counts a finished hand once and only sums settled deltas', () => {
    const ledger = new SessionStatsLedger();
    const players = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }];
    expect(ledger.snapshot(players)).toMatchObject({ completedRounds: 0, players: [{ net: 0 }, { net: 0 }] });
    const first = [{ ...players[0], delta: 30, won: true }, { ...players[1], delta: -30, won: false }];
    ledger.settle(1, first);
    ledger.settle(1, first);
    ledger.settle(2, [{ ...players[0], delta: -10, won: false }, { ...players[1], delta: 10, won: true }]);
    expect(ledger.snapshot(players)).toMatchObject({ completedRounds: 2, players: [
      { roundsPlayed: 2, wins: 1, net: 20, biggestWin: 30, biggestLoss: -10 },
      { roundsPlayed: 2, wins: 1, net: -20, biggestWin: 10, biggestLoss: -30 },
    ] });
  });

  it('retains departed participants, records renamed players and separates rebuys from profit', () => {
    const ledger = new SessionStatsLedger();
    ledger.ensurePlayer({ id: 'a', name: '甲', totalBuyIn: 2000, rebuyCount: 0 });
    ledger.settle(1, [{ id: 'a', name: '甲', delta: -2000, won: false }, { id: 'b', name: '乙', delta: 2000, won: true }]);
    const state = ledger.snapshot([{ id: 'a', name: '新昵称', totalBuyIn: 4000, rebuyCount: 1 }, { id: 'c', name: '补位' }]);
    expect(state.players).toEqual([
      { id: 'a', name: '新昵称', roundsPlayed: 1, wins: 0, biggestWin: 0, biggestLoss: -2000, net: -2000, totalBuyIn: 4000, rebuyCount: 1, present: true },
      { id: 'b', name: '乙', roundsPlayed: 1, wins: 1, biggestWin: 2000, biggestLoss: 0, net: 2000, present: false },
      { id: 'c', name: '补位', roundsPlayed: 0, wins: 0, biggestWin: 0, biggestLoss: 0, net: 0, present: true },
    ]);
    state.players[0].net = 999;
    expect(ledger.snapshot([]).players[0].net).toBe(-2000);
    expect(JSON.stringify(state)).not.toMatch(/cards|token/i);
  });

  it('clears the prior session and its hand dedupe on reset', () => {
    const ledger = new SessionStatsLedger();
    ledger.settle(1, [{ id: 'old', name: '旧玩家', delta: 10, won: true }]);
    ledger.reset([{ id: 'new', name: '新玩家' }]);
    expect(ledger.snapshot([])).toMatchObject({ completedRounds: 0, players: [{ id: 'new', net: 0, present: false }] });
    ledger.settle(1, [{ id: 'new', name: '新玩家', delta: -5, won: false }]);
    expect(ledger.snapshot([])).toMatchObject({ completedRounds: 1, players: [{ net: -5, biggestLoss: -5 }] });
  });

  it('rejects malformed settlements without partially changing rows', () => {
    const ledger = new SessionStatsLedger();
    expect(() => ledger.settle(1, [{ id: 'a', name: '甲', delta: 20, won: true }, { id: 'a', name: '甲', delta: -20, won: false }])).toThrow();
    expect(() => ledger.settle(1, [{ id: 'a', name: '甲', delta: NaN, won: true }])).toThrow();
    expect(ledger.snapshot([])).toMatchObject({ completedRounds: 0, players: [] });
  });
});
