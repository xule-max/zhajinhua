import { describe, expect, it } from 'vitest';
import { createDeck, HoldemRound, type Card } from '@zhajinhua/shared';
import { HoldemRoom, holdemBlindPositions, validateHoldemSettings } from './holdemRoom.js';

function table(count = 3) {
  const room = new HoldemRoom('TEST0001', 'host', 'Host');
  for (let i = 1; i < count; i++) room.addPlayer(`Player ${i}`);
  for (const player of room.players) { room.setSocket(player.id, `socket-${player.id}`); room.setReady(player.id, true); }
  return room;
}
function finish(room: HoldemRoom) {
  while (room.round?.status === 'active') room.applyAction(room.round.currentPlayerId!, { type: 'fold' }, room.revision, room.roundNumber);
}
function riggedHeadsUp(room: HoldemRoom) {
  room.startRound(room.hostId);
  const current = room.round!;
  const holes: Card[][] = [
    [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }],
    [{ suit: 'spades', rank: 13 }, { suit: 'hearts', rank: 13 }],
  ];
  const board: Card[] = [{ suit: 'hearts', rank: 2 }, { suit: 'diamonds', rank: 3 }, { suit: 'clubs', rank: 7 }, { suit: 'hearts', rank: 9 }, { suit: 'diamonds', rank: 11 }];
  const used = new Set([...holes.flat(), ...board].map((card) => `${card.suit}-${card.rank}`));
  const remaining = createDeck().filter((card) => !used.has(`${card.suit}-${card.rank}`));
  const order = current.players.filter((player) => player.seat > current.buttonSeat).concat(current.players.filter((player) => player.seat <= current.buttonSeat));
  const prefix: Card[] = [];
  for (let pass = 0; pass < 2; pass++) for (const player of order) prefix.push(holes[player.seat][pass]);
  prefix.push(remaining.shift()!, ...board.slice(0, 3), remaining.shift()!, board[3], remaining.shift()!, board[4]);
  room.round = HoldemRound.start(current.players.map(({ id, name, seat, startStack: stack }) => ({ id, name, seat, stack })), { buttonSeat: current.buttonSeat, smallBlind: room.settings.smallBlind, bigBlind: room.settings.bigBlind, deck: [...prefix, ...remaining] });
}
function finishAllIn(room: HoldemRoom) {
  room.applyAction(room.round!.currentPlayerId!, { type: 'all-in' }, room.revision, room.roundNumber);
  room.applyAction(room.round!.currentPlayerId!, { type: 'call' }, room.revision, room.roundNumber);
}

describe('Holdem room lifecycle and seats', () => {
  it('validates settings without accepting client decks or unsafe numbers', () => {
    expect(validateHoldemSettings()).toEqual({ initialStack: 2000, smallBlind: 10, bigBlind: 20 });
    expect(validateHoldemSettings({ initialStack: 1000 })).toEqual({ initialStack: 1000, smallBlind: 10, bigBlind: 20 });
    for (const settings of [null, [], { initialStack: 1.5 }, { initialStack: Infinity }, { smallBlind: 20, bigBlind: 10 }, { initialStack: 10 }, { deck: [] }]) expect(() => validateHoldemSettings(settings)).toThrow();
  });
  it('keeps fixed seats, fills vacated waiting seats and limits the table to six', () => {
    const room = table(6);
    expect(room.players.map((player) => player.seat)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(() => room.addPlayer('Full')).toThrow();
    room.removePlayer(room.players[2].id);
    expect(room.addPlayer('Replacement').seat).toBe(2);
  });
  it('requires the host and ready online participants, skips offline seats and admits late seats between hands', () => {
    const room = table();
    expect(() => room.startRound(room.players[1].id)).toThrow();
    room.setReady(room.players[1].id, false);
    expect(() => room.startRound(room.hostId)).toThrow();
    room.setReady(room.players[1].id, true);
    room.setSocket(room.players[1].id, undefined);
    room.startRound(room.hostId);
    expect(room.round?.players.map((player) => player.id)).not.toContain(room.players[1].id);
    expect(room.players[1].stack).toBe(2000);
    room.setSocket(room.players[1].id, 'online');
    expect(room.round?.players.map((player) => player.id)).not.toContain(room.players[1].id);
    expect(room.roundNumber).toBe(1);
    expect(() => room.addPlayer('Late')).toThrow();
    expect(() => room.removePlayer(room.players[1].id)).toThrow();
    expect(() => room.reset(room.hostId)).toThrow();
    finish(room);
    const finished = room.round!.publicState();
    const late = room.addPlayer('Late');
    expect(late.ready).toBe(false);
    expect(room.round!.publicState()).toEqual(finished);
    expect(room.players.every((player) => !player.ready)).toBe(true);
    expect(() => room.startRound(room.hostId)).toThrow();
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.roundNumber).toBe(2);
    expect(room.round?.players.map((player) => player.id)).not.toContain(late.id);
  });
  it('uses the next live BB, dead physical seats, and alternates HU big blinds', () => {
    expect(holdemBlindPositions([0, 1, 2, 3, 4, 5], 2)).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 3 });
    expect(holdemBlindPositions([0, 1, 2], 0)).toEqual({ buttonSeat: 2, smallBlindSeat: 0, bigBlindSeat: 1 });
    expect(holdemBlindPositions([0, 1, 2], 1)).toEqual({ buttonSeat: 0, smallBlindSeat: 1, bigBlindSeat: 2 });
    expect(holdemBlindPositions([0, 1, 2], 2)).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 0 });
    expect(holdemBlindPositions([0, 2, 5], 0)).toEqual({ buttonSeat: 5, smallBlindSeat: 0, bigBlindSeat: 2 });
    expect(holdemBlindPositions([0, 3, 5], 0, [0, 1, 2, 3, 4, 5])).toEqual({ buttonSeat: 5, smallBlindSeat: 0, bigBlindSeat: 3 });
    expect(holdemBlindPositions([0, 3, 5], 5, [0, 1, 2, 3, 4, 5])).toEqual({ buttonSeat: 4, smallBlindSeat: 5, bigBlindSeat: 0 });
    expect(holdemBlindPositions([0, 4, 5], 0, [0, 2, 4, 5])).toEqual({ buttonSeat: 5, smallBlindSeat: 0, bigBlindSeat: 4 });
    expect(holdemBlindPositions([1, 5], 1)).toEqual({ buttonSeat: 1, smallBlindSeat: 1, bigBlindSeat: 5 });
    expect(holdemBlindPositions([1, 5], 5)).toEqual({ buttonSeat: 5, smallBlindSeat: 5, bigBlindSeat: 1 });
    expect(holdemBlindPositions([1, 5], 3)).toEqual({ buttonSeat: 1, smallBlindSeat: 1, bigBlindSeat: 5 });
  });
  it('does not skip a live small blind or button when the next UTG seats are eliminated', () => {
    const ring = [0, 1, 2, 3, 4, 5];
    const next = holdemBlindPositions([0, 1, 2, 4, 5], 2, ring, 1);
    expect(next).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 4 });
    expect(holdemBlindPositions([0, 1, 2, 4, 5], next.bigBlindSeat, ring, next.smallBlindSeat)).toEqual({ buttonSeat: 2, smallBlindSeat: 4, bigBlindSeat: 5 });
    expect(holdemBlindPositions([0, 1, 2, 5], 2, ring, 1)).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 5 });
  });
  it('retains the previous blind locations through successive dead SB and dead button hands', () => {
    const ring = [0, 1, 2, 3, 4, 5];
    const next = holdemBlindPositions([0, 3, 4, 5], 2, ring, 1);
    expect(next).toEqual({ buttonSeat: 1, smallBlindSeat: 2, bigBlindSeat: 3 });
    const after = holdemBlindPositions([0, 4, 5], next.bigBlindSeat, ring, next.smallBlindSeat);
    expect(after).toEqual({ buttonSeat: 2, smallBlindSeat: 3, bigBlindSeat: 4 });
    const headsUp = holdemBlindPositions([0, 4], after.bigBlindSeat, ring, after.smallBlindSeat);
    expect(headsUp).toEqual({ buttonSeat: 4, smallBlindSeat: 4, bigBlindSeat: 0 });
    expect(holdemBlindPositions([0, 4], headsUp.bigBlindSeat, ring, headsUp.smallBlindSeat)).toEqual({ buttonSeat: 0, smallBlindSeat: 0, bigBlindSeat: 4 });
  });
  it('skips players without chips, waits for a rebuy rather than declaring an overall winner, and allows host reset', () => {
    const room = table();
    room.players[2].stack = 0;
    room.players[2].ready = false;
    room.startRound(room.hostId);
    expect(room.round?.players).toHaveLength(2);
    finish(room);
    room.players[1].stack = 0;
    room.removePlayer(room.players[2].id);
    expect(room.stateFor()).not.toHaveProperty('tournamentWinnerId');
    expect(room.status).toBe('finished');
    expect(() => room.startRound(room.hostId)).toThrow('至少需要两位有筹码的玩家');
    expect(() => room.reset(room.players[1].id)).toThrow();
    room.reset(room.hostId);
    expect(room.stateFor().status).toBe('waiting');
    expect(room.roundNumber).toBe(0);
    expect(room.players.every((player) => player.stack === 2000 && player.totalBuyIn === 2000 && player.rebuyCount === 0 && !player.ready)).toBe(true);
    expect(room.addPlayer('New match')).toBeTruthy();
  });
  it('credits only a settled zero-stack seat, keeps the finished hand intact, and preserves net losses', () => {
    const room = table(2);
    riggedHeadsUp(room); finishAllIn(room);
    const loser = room.players[1], winner = room.players[0];
    expect(loser.stack).toBe(0); expect(winner.stack).toBe(4000);
    const round = room.round!.publicState(loser.id), other = { ...winner };
    const revision = room.revision;
    room.rebuy(loser.id, revision, room.roundNumber);
    expect(loser).toMatchObject({ stack: 2000, totalBuyIn: 4000, rebuyCount: 1, ready: false });
    expect(loser.stack - loser.totalBuyIn).toBe(-2000);
    expect(winner).toEqual(other);
    expect(room.round!.publicState(loser.id)).toEqual(round);
    expect(room.round!.players.find((player) => player.id === loser.id)).toMatchObject({ stack: 0, roundDelta: -2000, payout: 0 });
    expect(room.revision).toBe(revision + 1);
    expect(room.history.at(-1)?.text).toBe(`${loser.name} 补充 2000 筹码`);
  });
  it('rejects waiting, positive-stack, in-hand all-in, stale, unsafe and duplicate rebuy requests atomically', () => {
    const room = table(2), loser = room.players[1];
    const assertRefused = (id: string, revision = room.revision, hand = room.roundNumber) => {
      const before = room.stateFor(id);
      expect(() => room.rebuy(id, revision, hand)).toThrow();
      expect(room.stateFor(id)).toEqual(before);
    };
    assertRefused(loser.id);
    riggedHeadsUp(room);
    const actor = room.round!.currentPlayerId!;
    room.applyAction(actor, { type: 'all-in' }, room.revision, room.roundNumber);
    expect(room.player(actor).stack).toBe(0); expect(room.status).toBe('active');
    assertRefused(actor);
    room.applyAction(room.round!.currentPlayerId!, { type: 'call' }, room.revision, room.roundNumber);
    assertRefused(room.players[0].id);
    for (const value of [NaN, Infinity, 1.5, -1, room.revision - 1]) assertRefused(loser.id, value);
    assertRefused(loser.id, room.revision, room.roundNumber - 1);
    assertRefused(loser.id, room.revision, NaN);
    const requestRevision = room.revision, hand = room.roundNumber;
    room.rebuy(loser.id, requestRevision, hand);
    assertRefused(loser.id, requestRevision, hand);
    assertRefused(loser.id);
    expect(loser).toMatchObject({ stack: 2000, totalBuyIn: 4000, rebuyCount: 1 });
  });
  it('continues after one survivor with the previous blinds, accepts repeated rebuys, and resets counters', () => {
    const room = table(2);
    riggedHeadsUp(room); finishAllIn(room);
    const oldBB = room.round!.bigBlindId, oldButton = room.round!.buttonSeat;
    const loser = room.players[1];
    room.rebuy(loser.id, room.revision, room.roundNumber);
    expect(() => room.startRound(room.hostId)).toThrow('所有在线且有筹码的玩家');
    for (const player of room.players) room.setReady(player.id, true);
    riggedHeadsUp(room);
    expect(room.roundNumber).toBe(2);
    expect(room.round!.bigBlindId).not.toBe(oldBB);
    expect(room.round!.buttonSeat).not.toBe(oldButton);
    finishAllIn(room);
    expect(loser.stack).toBe(0);
    room.rebuy(loser.id, room.revision, room.roundNumber);
    expect(loser).toMatchObject({ stack: 2000, totalBuyIn: 6000, rebuyCount: 2 });
    expect(loser.stack - loser.totalBuyIn).toBe(-4000);
    expect(room.players.reduce((total, player) => total + player.stack, 0)).toBe(room.players.reduce((total, player) => total + player.totalBuyIn, 0));
    room.reset(room.hostId);
    expect(room.players.every((player) => player.stack === 2000 && player.totalBuyIn === 2000 && player.rebuyCount === 0)).toBe(true);
    expect(room.history).toEqual([]);
    expect(room.roundNumber).toBe(0);
  });
  it('rejects unsafe buy-in accounting without partially crediting chips', () => {
    const room = table(2);
    riggedHeadsUp(room); finishAllIn(room);
    room.players[1].totalBuyIn = Number.MAX_SAFE_INTEGER;
    const before = room.stateFor();
    expect(() => room.rebuy(room.players[1].id, room.revision, room.roundNumber)).toThrow('补充筹码记录已达到上限');
    expect(room.stateFor()).toEqual(before);
  });
  it('preserves the previous blind seats when UTG leaves and keeps the following hand in sequence', () => {
    const room = table(4);
    room.startRound(room.hostId);
    const previousBB = room.round!.players.find((player) => player.id === room.round!.bigBlindId)!.seat;
    const previousSB = room.round!.players.find((player) => player.id === room.round!.smallBlindId)!.seat;
    finish(room);
    const removedSeat = (previousBB + 1) % 4;
    room.removePlayer(room.players.find((player) => player.seat === removedSeat)!.id);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.smallBlindId).toBe(room.players.find((player) => player.seat === previousBB)!.id);
    expect(room.round!.players.find((player) => player.id === room.round!.bigBlindId)!.seat).toBe((previousBB + 2) % 4);
    expect(room.round!.buttonSeat).toBe(previousSB);
    const nextBB = room.round!.players.find((player) => player.id === room.round!.bigBlindId)!.seat;
    finish(room);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.buttonSeat).toBe(previousBB);
    expect(room.round!.players.find((player) => player.id === room.round!.smallBlindId)!.seat).toBe(nextBB);
  });
  it('retains an eliminated old BB as the next dead SB and then as the dead button', () => {
    const room = table(5);
    room.startRound(room.hostId);
    const previousBB = room.round!.players.find((player) => player.id === room.round!.bigBlindId)!.seat;
    const previousSB = room.round!.players.find((player) => player.id === room.round!.smallBlindId)!.seat;
    finish(room);
    room.removePlayer(room.players.find((player) => player.seat === previousBB)!.id);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.smallBlindId).toBeUndefined();
    expect(room.round!.buttonSeat).toBe(previousSB);
    const nextBB = room.round!.players.find((player) => player.id === room.round!.bigBlindId)!.seat;
    finish(room);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.buttonSeat).toBe(previousBB);
    expect(room.round!.players.find((player) => player.id === room.round!.smallBlindId)!.seat).toBe(nextBB);
  });
  it('publishes viewer-specific hands and at most eighty public history records', () => {
    const room = table(2);
    room.startRound(room.hostId);
    const self = room.stateFor(room.hostId), publicState = room.stateFor();
    expect(self.round?.players.find((player) => player.id === room.hostId)?.cards).toHaveLength(2);
    expect(self.round?.players.find((player) => player.id !== room.hostId)?.cards).toBeUndefined();
    expect(publicState.round?.players.every((player) => !player.cards)).toBe(true);
    expect(JSON.stringify(self)).not.toContain(room.players[0].resumeToken);
    expect(self.players[0]).not.toHaveProperty('socketId');
    finish(room);
    for (let i = 0; i < 44; i++) { for (const player of room.players) room.setReady(player.id, true); room.startRound(room.hostId); finish(room); }
    expect(room.history).toHaveLength(80);
    expect(room.history.every((record) => Number.isInteger(record.id) && !record.text.includes('resume'))).toBe(true);
  });

  it('gives a disconnected host a grace period, supports explicit handover and blocks both during a hand', () => {
    let now = 1_000;
    const room = new HoldemRoom('TAKEOVER', 'host', 'Host', undefined, () => now), guest = room.addPlayer('Guest'), third = room.addPlayer('Third');
    for (const player of room.players) { room.setSocket(player.id, `socket-${player.id}`); room.setReady(player.id, true); }
    expect(() => room.transferStart(guest.id, third.id)).toThrow();
    room.transferStart('host', guest.id); expect(room.hostId).toBe(guest.id);
    room.setSocket(guest.id, undefined);
    expect(room.stateFor().starterClaimAt).toBe(31_000);
    expect(() => room.claimStart('host')).toThrow('正在等待');
    now += 30_000; room.claimStart('host');
    expect(room.hostId).toBe('host');
    const offlineStack = guest.stack;
    room.startRound('host');
    expect(room.round?.players.map((player) => player.id)).toEqual(['host', third.id]);
    expect(guest.stack).toBe(offlineStack);
    room.setSocket(guest.id, 'returned');
    expect(room.round?.players.map((player) => player.id)).not.toContain(guest.id);
    expect(() => room.transferStart('host', guest.id)).toThrow('本局结束');
    expect(() => room.claimStart(guest.id)).toThrow('本局结束');
    finish(room);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound('host');
    expect(room.round?.players.map((player) => player.id)).toContain(guest.id);
  });

  it('allows a newcomer to fill a completed-hand seat without inheriting a departed BB small blind or altering settlement', () => {
    const room = table(5); room.startRound(room.hostId);
    const previousBB = room.round!.bigBlindId;
    const oldBBSeat = room.player(previousBB).seat;
    finish(room);
    const settlement = room.round!.publicState();
    room.removePlayer(previousBB);
    const newcomer = room.addPlayer('Newcomer');
    expect(newcomer.seat).toBe(oldBBSeat);
    room.setSocket(newcomer.id, 'newcomer');
    expect(room.round!.publicState()).toEqual(settlement);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.players.find((player) => player.id === newcomer.id)?.startStack).toBe(2000);
    expect(room.round!.smallBlindId).toBeUndefined();
    expect(room.round!.players.find((player) => player.id === room.round!.bigBlindId)?.seat).toBe((oldBBSeat + 1) % 5);
    finish(room);
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.buttonSeat).toBe(oldBBSeat);
  });

  it('keeps heads-up blinds valid after a finished-hand replacement', () => {
    const room = table(2); room.startRound(room.hostId); finish(room);
    const priorBBSeat = room.player(room.round!.bigBlindId).seat;
    const removed = room.players.find((player) => player.id !== room.hostId)!;
    room.removePlayer(removed.id); const newcomer = room.addPlayer('Replacement');
    room.setSocket(newcomer.id, 'new');
    for (const player of room.players) room.setReady(player.id, true);
    room.startRound(room.hostId);
    expect(room.round!.smallBlindId).toBeTruthy();
    expect(room.round!.smallBlindId).not.toBe(room.round!.bigBlindId);
    expect(room.player(room.round!.bigBlindId).seat).not.toBe(priorBBSeat);
    expect(room.player(room.round!.smallBlindId!).seat).toBe(room.round!.buttonSeat);
  });

  it('archives finished results and rebuy counters for departed players, then clears them on reset', () => {
    const room = table(2); riggedHeadsUp(room);
    expect(room.stateFor().sessionSummary?.completedRounds).toBe(0);
    finishAllIn(room);
    const loser = room.players[1]; room.rebuy(loser.id, room.revision, room.roundNumber); room.rename(loser.id, 'Renamed');
    room.removePlayer(loser.id);
    const summary = room.stateFor().sessionSummary!;
    expect(summary.completedRounds).toBe(1);
    expect(summary.players.find((player) => player.id === loser.id)).toMatchObject({ name: 'Renamed', roundsPlayed: 1, wins: 0, net: -2000, biggestLoss: -2000, totalBuyIn: 4000, rebuyCount: 1, present: false });
    expect(summary.players.reduce((total, player) => total + player.net, 0)).toBe(0);
    const cards = JSON.stringify(summary); expect(cards).not.toMatch(/cards|resumeToken|socketId/);
    room.reset(room.hostId);
    expect(room.stateFor().sessionSummary).toMatchObject({ completedRounds: 0, players: [{ id: room.hostId, net: 0, totalBuyIn: 2000, rebuyCount: 0 }] });
  });
});
