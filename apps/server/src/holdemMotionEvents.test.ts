import { describe, expect, it } from 'vitest';
import { HoldemRound, createDeck, type Card, type HoldemRoomState, type HoldemRoundPlayer } from '@zhajinhua/shared';
import { describeHoldemTransition, holdemPayoutRecipients, holdemPayoutTransfers } from '../../web/src/holdem/motionEvents';

function player(id: string, contribution = 0): HoldemRoundPlayer {
  return { id, name: id, seat: id === 'a' ? 0 : 1, stack: 2000 - contribution, startStack: 2000, streetBet: contribution, contribution, folded: false, allIn: false };
}
function room(revision = 1): HoldemRoomState {
  return {
    mode: 'texas-holdem', roomId: 'ROOM-1', hostId: 'a', status: 'active', roundNumber: 1, revision,
    settings: { initialStack: 2000, smallBlind: 10, bigBlind: 20 }, players: [], history: [],
    round: { status: 'active', street: 'preflop', buttonSeat: 0, smallBlindId: 'a', bigBlindId: 'b', currentPlayerId: 'a', smallBlind: 10, bigBlind: 20, board: [], pot: 30, currentBet: 20, minRaiseTo: 40, players: [player('a', 10), player('b', 20)], winnerIds: [], pots: [], showdown: false },
  };
}
const empty = { newHand: false, bets: [], folds: [], boardAdded: 0, finished: false };

describe('holdem presentation transition classification', () => {
  it('does not replay initial, recovered different-room, equal, or older snapshots', () => {
    const previous = room(5);
    expect(describeHoldemTransition(undefined, previous)).toEqual(empty);
    expect(describeHoldemTransition(previous, undefined)).toEqual(empty);
    expect(describeHoldemTransition(previous, { ...room(6), roomId: 'RECOVERED' })).toEqual(empty);
    expect(describeHoldemTransition(previous, structuredClone(previous))).toEqual(empty);
    expect(describeHoldemTransition(previous, room(4))).toEqual(empty);
    expect(describeHoldemTransition(previous, { ...room(6), status: 'waiting', round: undefined })).toEqual(empty);
  });

  it('describes a waiting table starting a hand, including its blind bets', () => {
    const previous = { ...room(0), status: 'waiting' as const, round: undefined, roundNumber: 0 };
    expect(describeHoldemTransition(previous, room())).toEqual({
      ...empty, newHand: true, bets: [{ id: 'a', amount: 10 }, { id: 'b', amount: 20 }],
    });
  });

  it('starts each next hand from zero contributions, without old folds', () => {
    const previous = room(8);
    previous.status = 'finished'; previous.round!.status = 'finished';
    previous.round!.players[0].folded = true;
    previous.round!.players[0].contribution = 300;
    const next = { ...room(9), roundNumber: 2 };
    next.round!.players[0].allIn = true;
    expect(describeHoldemTransition(previous, next)).toEqual({
      ...empty, newHand: true, bets: [{ id: 'a', amount: 10, allIn: true }, { id: 'b', amount: 20 }],
    });
  });

  it('deals and runs out a live hand that finishes immediately in the blinds, but never replays its recovery', () => {
    const previous = { ...room(0), status: 'waiting' as const, round: undefined, roundNumber: 0 };
    const round = HoldemRound.start([
      { id: 'a', name: 'a', seat: 0, stack: 10 },
      { id: 'b', name: 'b', seat: 1, stack: 20 },
    ], { buttonSeat: 0, smallBlind: 10, bigBlind: 20 });
    expect(round.status).toBe('finished');
    const next = { ...room(), status: 'finished' as const, round: round.publicState() };
    const transition = describeHoldemTransition(previous, next);
    expect(transition.newHand).toBe(true);
    expect(transition.finished).toBe(true);
    expect(transition.boardAdded).toBe(5);
    expect(transition.bets.reduce((sum, bet) => sum + bet.amount, 0)).toBe(20);
    expect(describeHoldemTransition(undefined, next)).toEqual(empty);
  });

  it('uses contributions across a street reset rather than street wagers', () => {
    const previous = room();
    const next = room(2);
    next.round!.street = 'flop';
    next.round!.board = [{ rank: 2, suit: 'clubs' }, { rank: 8, suit: 'hearts' }, { rank: 13, suit: 'spades' }];
    next.round!.players[0].contribution = 20;
    next.round!.players.forEach(participant => { participant.streetBet = 0; });
    expect(describeHoldemTransition(previous, next)).toEqual({ ...empty, bets: [{ id: 'a', amount: 10 }], boardAdded: 3 });
    expect(previous.round!.players[0].streetBet).toBe(10);
  });

  it('retains the final bet and board runout on active to finished', () => {
    const previous = room();
    const next = room(2);
    next.status = 'finished'; next.round!.status = 'finished'; next.round!.showdown = true;
    next.round!.players[0].contribution = 2000; next.round!.players[0].allIn = true;
    next.round!.board = [{ rank: 2, suit: 'clubs' }, { rank: 3, suit: 'clubs' }, { rank: 4, suit: 'clubs' }, { rank: 5, suit: 'clubs' }, { rank: 6, suit: 'clubs' }];
    expect(describeHoldemTransition(previous, next)).toEqual({ ...empty, bets: [{ id: 'a', amount: 1990, allIn: true }], boardAdded: 5, finished: true });
  });

  it('classifies a finishing fold without carrying any card or private data', () => {
    const previous = room();
    const next = room(2);
    next.status = 'finished'; next.round!.status = 'finished';
    next.round!.players[0].folded = true;
    next.round!.players[0].cards = [{ rank: 14, suit: 'hearts' }, { rank: 14, suit: 'spades' }];
    const transition = describeHoldemTransition(previous, next);
    expect(transition).toEqual({ ...empty, folds: ['a'], finished: true });
    expect(JSON.stringify(transition)).not.toMatch(/cards|hearts|spades|rank/);
    expect(describeHoldemTransition(next, { ...structuredClone(next), revision: 3 })).toEqual(empty);
  });

  it('never animates refunded contributions as a negative bet', () => {
    const previous = room();
    previous.round!.players[0].contribution = 100;
    const next = room(2);
    next.round!.players[0].contribution = 40;
    expect(describeHoldemTransition(previous, next)).toEqual(empty);
  });

  it('discards the prior solo match when its reset changes room identity', () => {
    const previous = { ...room(10), roomId: 'SOLO-1' };
    const next = { ...room(12), roomId: 'SOLO-2' };
    expect(describeHoldemTransition(previous, next)).toEqual(empty);
  });
});

describe('holdem payout presentation recipients', () => {
  it('splits every pot separately and awards odd chips in the supplied winner order', () => {
    const pots = [
      { amount: 211, eligibleIds: ['c', 'a', 'b'], winnerIds: ['a', 'b', 'c'] },
      { amount: 150, eligibleIds: ['a', 'c'], winnerIds: ['a'] },
    ];
    const unchanged = structuredClone(pots);
    expect(holdemPayoutTransfers(pots)).toEqual([
      [{ id: 'a', amount: 71 }, { id: 'b', amount: 70 }, { id: 'c', amount: 70 }],
      [{ id: 'a', amount: 150 }],
    ]);
    expect(holdemPayoutTransfers(pots).flat().reduce((sum, transfer) => sum + transfer.amount, 0)).toBe(361);
    expect(holdemPayoutRecipients(pots)).toEqual([{ id: 'a', amount: 221 }, { id: 'b', amount: 70 }, { id: 'c', amount: 70 }]);
    expect(pots).toEqual(unchanged);
  });

  it('omits empty or invalid pots and never treats eligible contenders as winners', () => {
    expect(holdemPayoutTransfers([
      { amount: 0, eligibleIds: ['a'], winnerIds: ['a'] },
      { amount: -1, eligibleIds: ['a'], winnerIds: ['a'] },
      { amount: 1.5, eligibleIds: ['a'], winnerIds: ['a'] },
      { amount: 40, eligibleIds: [], winnerIds: [] },
      { amount: 40, eligibleIds: ['a', 'b'], winnerIds: [] },
    ])).toEqual([]);
    expect(holdemPayoutTransfers([])).toEqual([]);
  });

  it('matches actual shared-engine payouts for tied main and side pots with independent odd chips', () => {
    const holes: Card[][] = [
      [{ rank: 2, suit: 'spades' }, { rank: 3, suit: 'spades' }],
      [{ rank: 4, suit: 'hearts' }, { rank: 5, suit: 'hearts' }],
      [{ rank: 6, suit: 'diamonds' }, { rank: 7, suit: 'diamonds' }],
      [{ rank: 8, suit: 'clubs' }, { rank: 9, suit: 'clubs' }],
    ];
    const board: Card[] = [14, 13, 12, 11, 10].map(rank => ({ rank: rank as Card['rank'], suit: 'spades' }));
    const used = new Set([...holes.flat(), ...board].map(card => `${card.suit}-${card.rank}`));
    const remaining = createDeck().filter(card => !used.has(`${card.suit}-${card.rank}`));
    const prefix: Card[] = [];
    for (let pass = 0; pass < 2; pass++) for (const seat of [1, 2, 3, 0]) prefix.push(holes[seat][pass]);
    prefix.push(remaining.shift()!, ...board.slice(0, 3), remaining.shift()!, board[3], remaining.shift()!, board[4]);
    const round = HoldemRound.start([100, 100, 22, 100].map((stack, seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, stack })), { buttonSeat: 0, smallBlind: 10, bigBlind: 20, deck: [...prefix, ...remaining] });
    round.applyAction('p3', { type: 'raise', to: 41 });
    round.applyAction('p0', { type: 'call' });
    round.applyAction('p1', { type: 'call' });
    round.applyAction('p2', { type: 'call' });
    round.applyAction('p1', { type: 'check' });
    round.applyAction('p3', { type: 'fold' });
    round.applyAction('p0', { type: 'check' });
    let actions = 0;
    while (round.status === 'active') {
      const actor = round.currentPlayerId!;
      round.applyAction(actor, { type: round.legalActions(actor)!.canCheck ? 'check' : 'call' });
      if (++actions > 20) throw new Error('Fixture did not finish');
    }
    const publicRound = round.publicState();
    expect(publicRound.players.find(participant => participant.id === 'p3')!.cards).toBeUndefined();
    expect(publicRound.pots.map(pot => pot.amount)).toEqual([88, 57]);
    const transfers = holdemPayoutTransfers(publicRound.pots);
    expect(transfers).toEqual([
      [{ id: 'p1', amount: 30 }, { id: 'p2', amount: 29 }, { id: 'p0', amount: 29 }],
      [{ id: 'p1', amount: 29 }, { id: 'p0', amount: 28 }],
    ]);
    for (const participant of publicRound.players) {
      const delivered = transfers.flat().filter(transfer => transfer.id === participant.id).reduce((sum, transfer) => sum + transfer.amount, 0);
      expect(delivered).toBe(participant.payout);
      expect(holdemPayoutRecipients(publicRound.pots).find(recipient => recipient.id === participant.id)?.amount ?? 0).toBe(participant.payout);
    }
    expect(new Set(holdemPayoutRecipients(publicRound.pots).map(recipient => recipient.id)).size).toBe(holdemPayoutRecipients(publicRound.pots).length);
    expect(transfers.flat().reduce((sum, transfer) => sum + transfer.amount, 0)).toBe(publicRound.pots.reduce((sum, pot) => sum + pot.amount, 0));
    expect(JSON.stringify(transfers)).not.toMatch(/cards|rank|suit|bestHand/);
  });
});
