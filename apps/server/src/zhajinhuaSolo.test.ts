import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeck, nextPlayerAfter } from '@zhajinhua/shared';
import type { Card, GameAction, RoomStateEvent } from '@zhajinhua/shared';
import { ZhajinhuaSoloGame } from '../../web/src/zhajinhua/solo';
import type { ZhajinhuaBotView } from '../../web/src/zhajinhua/bot';

function fixtureDeck(): Card[] {
  const prefix: Card[] = [14, 13, 12, 11, 10].flatMap((rank) => ['spades', 'hearts', 'clubs'].map((suit) => ({ suit, rank } as Card)));
  const used = new Set(prefix.map((card) => `${card.suit}-${card.rank}`));
  return [...prefix, ...createDeck().filter((card) => !used.has(`${card.suit}-${card.rank}`))];
}
function losingHumanDeck(): Card[] {
  const deck = fixtureDeck();
  return [...deck.slice(3, 6), ...deck.slice(0, 3), ...deck.slice(6)];
}
function aggressive(view: ZhajinhuaBotView): GameAction { return { type: 'compare', targetId: view.opponents.find((player) => !player.folded)!.id }; }
function seeded(seed: number): () => number { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
function conservation(state: RoomStateEvent): void {
  expect(state.players.reduce((sum, player) => sum + player.score, 0) + (state.round?.pot ?? 0)).toBe(0);
}
function finish(game: ZhajinhuaSoloGame): RoomStateEvent {
  let steps = 0;
  while (game.snapshot().status === 'active') {
    const state = game.snapshot();
    conservation(state);
    if (!state.round!.comparePending && state.round!.currentPlayerId === game.playerId) {
      const target = state.round!.players.find((player) => player.id !== game.playerId && !player.folded)!;
      game.action({ type: 'compare', targetId: target.id });
    } else vi.advanceTimersToNextTimer();
    if (++steps > 200) throw new Error('练习牌局没有结束');
  }
  conservation(game.snapshot());
  return game.snapshot();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('browser-local Zhajinhua table', () => {
  it('creates a human with four ready bots and no network credentials', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn());
    const state = game.snapshot();
    expect(state).toMatchObject({ hostId: 'solo-zjh-self', status: 'waiting', roundNumber: 0 });
    expect(state.players).toHaveLength(5);
    expect(state.players.every((player) => player.ready && player.connected && player.score === 0)).toBe(true);
    expect(JSON.stringify(state)).not.toMatch(/socketId|resumeToken/);
    game.dispose();
  });

  it('allows partial looks outside the turn, and charges seen players double', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0.2, delayMs: 10, decide: () => ({ type: 'follow' }), deck: fixtureDeck });
    game.start();
    const actor = game.snapshot().round!.currentPlayerId;
    expect(actor).not.toBe(game.playerId);
    game.action({ type: 'see', cardIndex: 1 });
    const partial = game.snapshot().round!.players[0];
    expect(partial.seen).toBe(true);
    expect(partial.hasViewedAll).toBe(false);
    expect(partial.cards).toEqual([null, fixtureDeck()[1], null]);
    expect(game.snapshot().round!.currentPlayerId).toBe(actor);
    game.action({ type: 'see', cardIndex: 2 });
    expect(game.snapshot().round!.players[0].cards![0]).toBeNull();
    game.action({ type: 'see' });
    expect(game.snapshot().round!.players[0].hasViewedAll).toBe(true);
    while (game.snapshot().round!.currentPlayerId !== game.playerId) vi.advanceTimersToNextTimer();
    const before = game.snapshot().players[0].score;
    game.action({ type: 'follow' });
    expect(game.snapshot().players[0].score).toBe(before - 20);
    conservation(game.snapshot());
    game.dispose();
  });

  it('gives bot strategies only visible own cards and public opponent betting state', () => {
    const views: ZhajinhuaBotView[] = [];
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: fixtureDeck,
      decide: (view) => { views.push(view); return !view.self.seen ? { type: 'see' } : aggressive(view); },
    });
    game.start();
    game.action({ type: 'fold' });
    finish(game);
    expect(views.some((view) => !view.self.seen && view.self.cards === undefined)).toBe(true);
    expect(views.some((view) => view.self.seen && view.self.cards?.length === 3)).toBe(true);
    for (const view of views) {
      expect(view.opponents.every((player) => !('cards' in player) && !('handCategory' in player))).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(/deck|lastCompare|winnerId|resumeToken/);
    }
    game.dispose();
  });

  it('completes rounds, conserves scores and deals next after the winner', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: fixtureDeck, decide: aggressive });
    game.start();
    const result = finish(game);
    expect(result.round!.winnerId).toBe(game.playerId);
    expect(result.round!.players.every((player) => player.cards?.length === 3 && player.handCategory && typeof player.roundDelta === 'number')).toBe(true);
    const scores = result.players.map((player) => player.score);
    const second = game.start();
    expect(second.roundNumber).toBe(2);
    expect(second.round!.firstPlayerId).toBe(nextPlayerAfter(result.players.map((player) => player.id), result.round!.winnerId!));
    expect(second.players.map((player) => player.score)).toEqual(scores.map((score) => score - 10));
    finish(game);
    game.dispose();
  });

  it('lets the human start a new hand even when a bot won the previous hand', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: fixtureDeck, decide: aggressive });
    game.start();
    game.action({ type: 'fold' });
    const result = finish(game);
    expect(result.round!.winnerId).not.toBe(game.playerId);
    const next = game.start();
    expect(next.roundNumber).toBe(2);
    expect(next.round!.firstPlayerId).toBe(nextPlayerAfter(result.players.map((player) => player.id), result.round!.winnerId!));
    game.dispose();
  });

  it('sends comparison events in server order and never finishes before all card reveals', () => {
    const events: string[] = [];
    const reveals = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', (state) => events.push(`state:${state.status}`), { random: () => 0, delayMs: 1, deck: losingHumanDeck,
      onCompareDuel: () => events.push('duel'),
      onCompareStart: () => events.push('start'), onCompareRevealCard: (event) => { reveals(event); events.push(`reveal:${event.sequence}`); },
      onCompareFinished: () => events.push('finished'), decide: aggressive,
    });
    game.start();
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    expect(events.slice(-3)).toEqual(['state:active', 'duel', 'start']);
    expect(game.snapshot().round!.comparePending).toBe(true);
    vi.advanceTimersByTime(1649);
    expect(reveals).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reveals).toHaveBeenCalledTimes(1);
    expect(events.slice(-2)).toEqual(['reveal:1', 'state:active']);
    vi.advanceTimersByTime(2 * 650);
    expect(reveals).toHaveBeenCalledTimes(3);
    expect(reveals.mock.calls.every(([event]) => event.playerId === game.playerId && event.total === 3)).toBe(true);
    expect(game.snapshot().round!.comparePending).toBe(true);
    expect(game.snapshot().round!.players.every((player) => player.cards === undefined)).toBe(true);
    vi.advanceTimersByTime(649);
    expect(game.snapshot().round!.comparePending).toBe(true);
    vi.advanceTimersByTime(1);
    expect(game.snapshot().round!.comparePending).toBe(false);
    expect(events.slice(-2)).toEqual(['state:active', 'finished']);
    game.dispose();
  });

  it('waits through the intro and final delay even when both players already saw all cards', () => {
    const starts = vi.fn(), reveals = vi.fn(), ends = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0.2, delayMs: 1, deck: fixtureDeck,
      decide: (view) => !view.self.seen ? { type: 'see' } : { type: 'follow' },
      onCompareStart: starts, onCompareRevealCard: reveals, onCompareFinished: ends,
    });
    game.start();
    game.action({ type: 'see' });
    while (game.snapshot().round!.currentPlayerId !== game.playerId) vi.advanceTimersToNextTimer();
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    expect(starts.mock.calls[0][0].revealOrder).toEqual([]);
    expect(starts.mock.calls[0][0].visibleCards[game.playerId]).toEqual(fixtureDeck().slice(0, 3));
    expect(starts.mock.calls[0][0].visibleCards['solo-zjh-bot-1']).toEqual(fixtureDeck().slice(3, 6));
    vi.advanceTimersByTime(1649);
    expect(game.snapshot().round!.comparePending).toBe(true);
    expect(ends).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(game.snapshot().round!.comparePending).toBe(false);
    expect(ends).toHaveBeenCalledTimes(1);
    expect(reveals).not.toHaveBeenCalled();
    game.dispose();
  });

  it('keeps mixed seen-versus-blind comparisons private to the seen participant', () => {
    const duels = vi.fn(), starts = vi.fn(), reveals = vi.fn(), ends = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0.2, delayMs: 1, deck: fixtureDeck,
      decide: (view) => !view.self.seen ? { type: 'see' } : { type: 'compare', targetId: 'solo-zjh-self' },
      onCompareDuel: duels, onCompareStart: starts, onCompareRevealCard: reveals, onCompareFinished: ends,
    });
    game.start();
    vi.advanceTimersToNextTimer(); // bot one looks
    vi.advanceTimersToNextTimer(); // seen bot compares the blind human
    const pending = game.snapshot();
    expect(pending.round!.comparePending).toBe(true);
    expect(pending.round!.lastCompare).toBeUndefined();
    expect(pending.round!.players[0].seen).toBe(false);
    expect(pending.round!.players[0].cards).toBeUndefined();
    expect(duels).toHaveBeenCalledTimes(1);
    expect(duels).toHaveBeenCalledWith({ initiatorId: 'solo-zjh-bot-1', targetId: game.playerId });
    expect(starts).not.toHaveBeenCalled();
    expect(() => game.action({ type: 'see' })).toThrow();
    vi.advanceTimersByTime(1000 + 3 * 650 + 650);
    expect(game.snapshot().round!.comparePending).toBe(false);
    expect(game.snapshot().round!.players[0].seen).toBe(false);
    expect(game.snapshot().round!.players[0].cards).toBeUndefined();
    expect(reveals).not.toHaveBeenCalled();
    expect(ends).not.toHaveBeenCalled();
    game.dispose();
  });

  it('emits a public bot-to-bot duel without opening a private comparison or revealing cards', () => {
    const duels = vi.fn(), starts = vi.fn(), reveals = vi.fn(), ends = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: fixtureDeck, decide: aggressive,
      onCompareDuel: duels, onCompareStart: starts, onCompareRevealCard: reveals, onCompareFinished: ends,
    });
    game.start();
    game.action({ type: 'fold' });
    vi.advanceTimersToNextTimer();
    expect(duels).toHaveBeenCalledTimes(1);
    expect(duels).toHaveBeenCalledWith({ initiatorId: 'solo-zjh-bot-1', targetId: 'solo-zjh-bot-2' });
    expect(Object.keys(duels.mock.calls[0][0]).sort()).toEqual(['initiatorId', 'targetId']);
    const pending = game.snapshot();
    expect(pending.round!.comparePending).toBe(true);
    expect(pending.round!.players.filter((player) => !player.folded)).toHaveLength(3);
    expect(pending.round!.lastCompare).toBeUndefined();
    expect(pending.round!.players.every((player) => player.cards === undefined && player.handCategory === undefined)).toBe(true);
    vi.advanceTimersByTime(1000 + 3 * 650 + 650);
    expect(game.snapshot().round!.comparePending).toBe(false);
    expect(duels).toHaveBeenCalledTimes(1);
    expect(starts).not.toHaveBeenCalled();
    expect(reveals).not.toHaveBeenCalled();
    expect(ends).not.toHaveBeenCalled();
    expect(game.snapshot().round!.players.every((player) => player.cards === undefined && player.handCategory === undefined)).toBe(true);
    game.dispose();
  });

  it('shows the final two-player opening to the folded human without an early full reveal', () => {
    const duels = vi.fn(), starts = vi.fn(), reveals = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: fixtureDeck, decide: aggressive, onCompareDuel: duels, onCompareStart: starts, onCompareRevealCard: reveals });
    game.start();
    game.action({ type: 'fold' });
    while (!starts.mock.calls.some(([summary]) => summary.open)) vi.advanceTimersToNextTimer();
    expect(game.snapshot().status).toBe('active');
    expect(game.snapshot().round!.players[0].folded).toBe(true);
    expect(game.snapshot().round!.players.every((player) => player.cards === undefined)).toBe(true);
    const last = starts.mock.calls.at(-1)![0];
    expect(last.open).toBe(true);
    expect([last.initiatorId, last.targetId]).not.toContain(game.playerId);
    expect(duels.mock.calls.at(-1)![0]).toEqual({ initiatorId: last.initiatorId, targetId: last.targetId });
    expect(duels).toHaveBeenCalledTimes(3);
    expect(starts).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000 + 6 * 650);
    expect(reveals).toHaveBeenCalledTimes(6);
    expect(game.snapshot().status).toBe('active');
    vi.advanceTimersByTime(650);
    expect(game.snapshot().status).toBe('finished');
    game.dispose();
  });

  it('keeps returned snapshots and comparison payloads detached from engine state', () => {
    const start = vi.fn((summary) => { summary.revealOrder[0].playerId = 'tampered'; });
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, deck: fixtureDeck, onCompareStart: start });
    const initial = game.start();
    initial.players[0].score = -1_000;
    game.action({ type: 'see', cardIndex: 0 });
    const partial = game.snapshot();
    partial.round!.players[0].cards![0] = { suit: 'diamonds', rank: 2 };
    expect(game.snapshot().players[0].score).toBe(-10);
    expect(game.snapshot().round!.players[0].cards![0]).toEqual(fixtureDeck()[0]);
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    const pending = game.snapshot();
    pending.round!.lastCompare!.revealOrder[0].playerId = 'other-tamper';
    expect(game.snapshot().round!.lastCompare!.revealOrder[0].playerId).toBe('solo-zjh-bot-1');
    expect(() => vi.advanceTimersByTime(1000 + 3 * 650 + 650)).not.toThrow();
    game.dispose();
  });

  it('rejects bad actions without phantom events or canceling pending bot thinking', () => {
    const updates = vi.fn(), duels = vi.fn(), starts = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', updates, { random: () => 0.2, delayMs: 10, decide: () => ({ type: 'follow' }), onCompareDuel: duels, onCompareStart: starts });
    game.start();
    const before = game.snapshot();
    const calls = updates.mock.calls.length;
    expect(() => game.action({ type: 'compare', targetId: 'missing' })).toThrow();
    expect(game.snapshot()).toEqual(before);
    expect(updates).toHaveBeenCalledTimes(calls);
    expect(duels).not.toHaveBeenCalled();
    expect(starts).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(10);
    expect(game.snapshot().round!.currentPlayerId).not.toBe(before.round!.currentPlayerId);
    game.dispose();
  });

  it('rejects an unknown comparison target on the human turn without emitting a duel', () => {
    const duels = vi.fn(), starts = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, deck: fixtureDeck, onCompareDuel: duels, onCompareStart: starts });
    const before = game.start();
    expect(before.round!.currentPlayerId).toBe(game.playerId);
    expect(() => game.action({ type: 'compare', targetId: 'missing' })).toThrow();
    expect(game.snapshot()).toEqual(before);
    expect(duels).not.toHaveBeenCalled();
    expect(starts).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    game.dispose();
  });

  it('cancels queued bot duels on reset or disposal and respects reentrant state callbacks', () => {
    for (const operation of ['reset', 'dispose'] as const) {
      const duels = vi.fn(), starts = vi.fn();
      const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0.2, delayMs: 1, deck: fixtureDeck, decide: aggressive, onCompareDuel: duels, onCompareStart: starts });
      game.start();
      game[operation]();
      vi.runAllTimers();
      expect(duels).not.toHaveBeenCalled();
      expect(starts).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      game.dispose();

      let cancelOnCompare = false;
      const reentrant = new ZhajinhuaSoloGame('自己', (state) => {
        if (cancelOnCompare && state.round?.comparePending) {
          cancelOnCompare = false;
          reentrant[operation]();
        }
      }, { random: () => 0, deck: fixtureDeck, onCompareDuel: duels, onCompareStart: starts });
      reentrant.start();
      cancelOnCompare = true;
      reentrant.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
      vi.runAllTimers();
      expect(duels).not.toHaveBeenCalled();
      expect(starts).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      reentrant.dispose();
    }
  });

  it('stops private events and reveal timers when the duel callback resets or disposes the game', () => {
    for (const operation of ['reset', 'dispose'] as const) {
      const starts = vi.fn(), reveals = vi.fn(), ends = vi.fn();
      const duels = vi.fn(() => game[operation]());
      const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, deck: fixtureDeck,
        onCompareDuel: duels, onCompareStart: starts, onCompareRevealCard: reveals, onCompareFinished: ends,
      });
      game.start();
      game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
      vi.runAllTimers();
      expect(duels).toHaveBeenCalledTimes(1);
      expect(duels).toHaveBeenCalledWith({ initiatorId: game.playerId, targetId: 'solo-zjh-bot-1' });
      expect(starts).not.toHaveBeenCalled();
      expect(reveals).not.toHaveBeenCalled();
      expect(ends).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      game.dispose();
    }
  });

  it('falls back from an invalid bot action without trapping the table', () => {
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0.2, delayMs: 1, decide: () => ({ type: 'raise', amount: -1 }) });
    game.start();
    finish(game);
    expect(game.snapshot().status).toBe('finished');
    game.dispose();
  });

  it('stages new rounds so a rejected start never changes scores or the last result', () => {
    let valid = true;
    const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: () => 0, delayMs: 1, deck: () => valid ? fixtureDeck() : [], decide: aggressive });
    game.start();
    const result = finish(game);
    valid = false;
    expect(() => game.start()).toThrow();
    expect(game.snapshot()).toEqual(result);
    expect(vi.getTimerCount()).toBe(0);
    game.dispose();
  });

  it('pauses bot and comparison timers, preserving remaining delay and card order', () => {
    const starts = vi.fn(), reveals = vi.fn(), updates = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', updates, { random: () => 0, deck: losingHumanDeck, onCompareStart: starts, onCompareRevealCard: reveals });
    game.start();
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    vi.advanceTimersByTime(800);
    game.setPaused(true);
    const calls = updates.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    expect(updates).toHaveBeenCalledTimes(calls);
    expect(vi.getTimerCount()).toBe(0);
    expect(() => game.action({ type: 'see' })).toThrow('暂停');
    game.setPaused(false);
    vi.advanceTimersByTime(849);
    expect(reveals).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reveals).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * 650 + 650);
    expect(reveals.mock.calls.map(([event]) => event.sequence)).toEqual([1, 2, 3]);
    expect(game.snapshot().round!.comparePending).toBe(false);
    game.dispose();
  });

  it('suspends bot thinking while hidden and keeps its remaining think delay', () => {
    const updates = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', updates, { random: () => 0.2, delayMs: 1000, decide: () => ({ type: 'follow' }) });
    game.start();
    vi.advanceTimersByTime(400);
    game.setPaused(true);
    const before = game.snapshot();
    vi.advanceTimersByTime(60_000);
    expect(game.snapshot()).toEqual(before);
    game.setPaused(false);
    vi.advanceTimersByTime(599);
    expect(game.snapshot()).toEqual(before);
    vi.advanceTimersByTime(1);
    expect(game.snapshot().round!.currentPlayerId).not.toBe(before.round!.currentPlayerId);
    game.dispose();
  });

  it('finishes natural bot-only hands and continuous following without endless wagering', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const game = new ZhajinhuaSoloGame('自己', vi.fn(), { random: seeded(seed), delayMs: 1 });
      game.start();
      let steps = 0;
      while (game.snapshot().status === 'active') {
        const state = game.snapshot();
        conservation(state);
        if (!state.round!.comparePending && state.round!.currentPlayerId === game.playerId) game.action({ type: seed % 2 ? 'fold' : 'follow' });
        else vi.advanceTimersToNextTimer();
        if (++steps > 250) throw new Error(`机器人没有结束第 ${seed} 个测试牌局`);
      }
      conservation(game.snapshot());
      expect(game.snapshot().round!.winnerId).toBeTruthy();
      game.dispose();
    }
  });

  it('renames during play and cancels all old work on reset, leave and dispose', () => {
    const updates = vi.fn(), reveals = vi.fn(), ends = vi.fn();
    const game = new ZhajinhuaSoloGame('自己', updates, { random: () => 0, deck: fixtureDeck, onCompareRevealCard: reveals, onCompareFinished: ends });
    const first = game.start();
    game.rename('新的名字');
    expect(game.snapshot().round!.players[0].name).toBe('新的名字');
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    expect(vi.getTimerCount()).toBe(3);
    const reset = game.reset();
    expect(reset.roomId).not.toBe(first.roomId);
    expect(reset).toMatchObject({ status: 'waiting', roundNumber: 0, history: [] });
    expect(reset.players.every((player) => player.score === 0)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    game.start();
    game.action({ type: 'compare', targetId: 'solo-zjh-bot-1' });
    game.leave();
    const calls = updates.mock.calls.length;
    vi.runAllTimers();
    expect(updates).toHaveBeenCalledTimes(calls);
    expect(reveals).not.toHaveBeenCalled();
    expect(ends).not.toHaveBeenCalled();
    expect(() => game.start()).toThrow('已退出');
    expect(() => game.rename('名字')).toThrow('已退出');
    expect(() => game.setPaused(false)).toThrow('已退出');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('validates names and gives separately entered practice rooms distinct identities', () => {
    const first = new ZhajinhuaSoloGame('花'.repeat(24), vi.fn());
    const second = new ZhajinhuaSoloGame('自己', vi.fn());
    expect(first.snapshot().roomId).not.toBe(second.snapshot().roomId);
    expect(() => first.rename(' '.repeat(2))).toThrow('1–24');
    expect(() => first.rename('花'.repeat(25))).toThrow('1–24');
    expect(() => new ZhajinhuaSoloGame('', vi.fn())).toThrow('1–24');
    first.dispose();
    second.dispose();
  });
});
