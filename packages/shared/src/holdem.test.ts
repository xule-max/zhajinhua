import { describe, expect, it } from 'vitest';
import { createDeck, type Card, type Rank, type Suit } from './cards.js';
import { HoldemRound, type HoldemStartPlayer } from './holdem.js';

function cards(text: string): Card[] {
  const suits: Record<string, Suit> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
  const faces: Record<string, number> = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
  return text.split(' ').map((label) => ({ suit: suits[label.at(-1)!], rank: (faces[label.slice(0, -1)] ?? Number(label.slice(0, -1))) as Rank }));
}
function players(stacks: number[] = [1000, 1000, 1000]): HoldemStartPlayer[] { return stacks.map((stack, seat) => ({ id: `p${seat}`, name: `玩家${seat}`, seat, stack })); }
function start(stacks: number[] = [1000, 1000, 1000], buttonSeat = 0): HoldemRound {
  return HoldemRound.start(players(stacks), { buttonSeat, smallBlind: 10, bigBlind: 20, deck: createDeck() });
}
function conserved(round: HoldemRound): void {
  expect(round.players.reduce((sum, player) => sum + player.stack, 0) + round.pot).toBe(round.players.reduce((sum, player) => sum + player.startStack, 0));
  expect(round.players.every((player) => Number.isSafeInteger(player.stack) && player.stack >= 0)).toBe(true);
}
function passiveStreet(round: HoldemRound): void {
  const street = round.street;
  let steps = 0;
  while (round.status === 'active' && round.street === street) {
    const id = round.currentPlayerId!;
    const legal = round.legalActions(id)!;
    round.applyAction(id, { type: legal.canCheck ? 'check' : 'call' });
    conserved(round);
    if (++steps > 20) throw new Error('betting failed to progress');
  }
}
function passiveFinish(round: HoldemRound): void { while (round.status === 'active') passiveStreet(round); }
function rigged(stacks: number[], hands: string[], board: string, buttonSeat = 0): HoldemRound {
  const holes = hands.map(cards);
  const community = cards(board);
  const used = new Set([...holes.flat(), ...community].map((card) => `${card.suit}-${card.rank}`));
  const remaining = createDeck().filter((card) => !used.has(`${card.suit}-${card.rank}`));
  const order = [...stacks.keys()].filter((seat) => seat > buttonSeat).concat([...stacks.keys()].filter((seat) => seat <= buttonSeat));
  const prefix: Card[] = [];
  for (let pass = 0; pass < 2; pass += 1) for (const seat of order) prefix.push(holes[seat][pass]);
  prefix.push(remaining.shift()!, ...community.slice(0, 3), remaining.shift()!, community[3], remaining.shift()!, community[4]);
  return HoldemRound.start(players(stacks), { buttonSeat, smallBlind: 10, bigBlind: 20, deck: [...prefix, ...remaining] });
}

describe('holdem betting and streets', () => {
  it('posts blinds, starts UTG and gives the big blind its option', () => {
    const round = start([1000, 1000, 1000, 1000]);
    expect(round.smallBlindId).toBe('p1'); expect(round.bigBlindId).toBe('p2'); expect(round.currentPlayerId).toBe('p3');
    round.applyAction('p3', { type: 'call' }); round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'call' });
    expect(round.street).toBe('preflop'); expect(round.currentPlayerId).toBe('p2');
    expect(round.legalActions('p2')).toMatchObject({ canCheck: true, canRaise: true, minRaiseTo: 40 });
    round.applyAction('p2', { type: 'check' });
    expect(round.street).toBe('flop'); expect(round.currentPlayerId).toBe('p1'); conserved(round);
  });
  it('deals heads-up BB first, button last, with correct action on each street', () => {
    const round = start([1000, 1000]); const deck = createDeck();
    expect(round.smallBlindId).toBe('p0'); expect(round.bigBlindId).toBe('p1'); expect(round.currentPlayerId).toBe('p0');
    expect(round.players[1].cards).toEqual([deck[0], deck[2]]); expect(round.players[0].cards).toEqual([deck[1], deck[3]]);
    round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'check' });
    expect(round.currentPlayerId).toBe('p1');
    passiveFinish(round); conserved(round);
  });
  it('burns one card before flop, turn and river', () => {
    const round = start(); const deck = createDeck();
    passiveStreet(round); expect(round.board).toEqual(deck.slice(7, 10));
    passiveStreet(round); expect(round.board).toEqual([...deck.slice(7, 10), deck[11]]);
    passiveStreet(round); expect(round.board).toEqual([...deck.slice(7, 10), deck[11], deck[13]]);
    passiveStreet(round); expect(round.status).toBe('finished'); expect(round.street).toBe('showdown'); conserved(round);
  });
  it('supports physical dead SB/button seats supplied by the room', () => {
    const round = HoldemRound.start([{ id: 'a', name: 'a', seat: 0, stack: 100 }, { id: 'b', name: 'b', seat: 2, stack: 100 }, { id: 'c', name: 'c', seat: 4, stack: 100 }], { buttonSeat: 5, smallBlindSeat: 1, bigBlindSeat: 2, smallBlind: 10, bigBlind: 20, deck: createDeck() });
    expect(round.smallBlindId).toBeUndefined(); expect(round.bigBlindId).toBe('b'); expect(round.currentPlayerId).toBe('c'); expect(round.pot).toBe(20);
  });
  it('keeps nominal full BB bring-in when a short BB faces multiple stacks', () => {
    const round = start([1000, 1000, 5]);
    expect(round.currentBet).toBe(20); expect(round.legalActions('p0')).toMatchObject({ callAmount: 20, minRaiseTo: 40 });
    round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'call' });
    expect(round.pot).toBe(45); expect(round.street).toBe('flop'); conserved(round);
  });
  it('does not force a full BB overcall when only one stack can still act', () => {
    const round = start([1000, 5]);
    expect(round.status).toBe('finished'); expect(round.pots.reduce((sum, pot) => sum + pot.amount, 0)).toBe(10); conserved(round);
  });
  it('rejects illegal amounts and actions without mutating state', () => {
    const round = start(); const snapshot = JSON.stringify(round.publicState('p0'));
    for (const to of [-1, 0, 25, 39, 1001, 1.5, NaN, Infinity]) {
      expect(() => round.applyAction('p0', { type: 'raise', to })).toThrow();
      expect(JSON.stringify(round.publicState('p0'))).toBe(snapshot);
    }
    expect(() => round.applyAction('p1', { type: 'fold' })).toThrow();
    expect(() => round.applyAction('p0', { type: 'check' })).toThrow();
    expect(() => round.applyAction('p0', { type: 'bet', to: 40 })).toThrow();
  });
  it('uses the last full raise increment rather than the bet total', () => {
    const round = start(); round.applyAction('p0', { type: 'raise', to: 80 });
    expect(round.legalActions('p1')?.minRaiseTo).toBe(140);
    round.applyAction('p1', { type: 'raise', to: 200 });
    expect(round.legalActions('p2')?.minRaiseTo).toBe(320); conserved(round);
  });
  it('short all-in does not reopen a prior caller but BB retains its unacted option', () => {
    const round = start([1000, 30, 1000]);
    round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'all-in' });
    expect(round.legalActions('p2')).toMatchObject({ canRaise: true, minRaiseTo: 50 });
    round.applyAction('p2', { type: 'call' });
    expect(round.currentPlayerId).toBe('p0'); expect(round.legalActions('p0')).toMatchObject({ canRaise: false, canAllIn: false, callAmount: 10 });
    expect(() => round.applyAction('p0', { type: 'raise', to: 50 })).toThrow();
    round.applyAction('p0', { type: 'call' }); expect(round.street).toBe('flop'); conserved(round);
  });
  it('cumulative short all-ins reopen only players facing a full increment', () => {
    // Acting order p3, p4, p0, p1, p2. Two short increments of 10 reach one full 20 raise.
    const round = start([1000, 40, 1000, 1000, 30]);
    round.applyAction('p3', { type: 'call' }); round.applyAction('p4', { type: 'all-in' });
    round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'all-in' }); round.applyAction('p2', { type: 'call' });
    expect(round.currentPlayerId).toBe('p3'); expect(round.legalActions('p3')).toMatchObject({ canRaise: true, minRaiseTo: 60 });
    round.applyAction('p3', { type: 'call' });
    expect(round.currentPlayerId).toBe('p0'); expect(round.legalActions('p0')).toMatchObject({ canRaise: false, callAmount: 10 }); conserved(round);
  });
  it('full raise reopens previous players and preserves the new minimum', () => {
    const round = start([1000, 30, 1000]);
    round.applyAction('p0', { type: 'call' }); round.applyAction('p1', { type: 'all-in' }); round.applyAction('p2', { type: 'raise', to: 50 });
    expect(round.legalActions('p0')).toMatchObject({ canRaise: true, minRaiseTo: 70 });
  });
  it('short opening all-in can be called but needs a full raise increment', () => {
    const round = start([1000, 25, 1000]); passiveStreet(round);
    round.applyAction('p1', { type: 'all-in' });
    expect(round.currentBet).toBe(5); expect(round.legalActions('p2')).toMatchObject({ callAmount: 5, minRaiseTo: 25 });
    expect(() => round.applyAction('p2', { type: 'raise', to: 20 })).toThrow();
    round.applyAction('p2', { type: 'raise', to: 25 }); conserved(round);
  });
  it('a checked player is not reopened by a short opening wager', () => {
    const round = start([1000, 1000, 25, 1000]); passiveStreet(round);
    round.applyAction('p1', { type: 'check' }); round.applyAction('p2', { type: 'all-in' });
    expect(round.legalActions('p3')).toMatchObject({ canRaise: true, minRaiseTo: 25 });
    round.applyAction('p3', { type: 'call' }); round.applyAction('p0', { type: 'call' });
    expect(round.legalActions('p1')).toMatchObject({ canRaise: false, canAllIn: false, callAmount: 5 });
    expect(() => round.applyAction('p1', { type: 'raise', to: 25 })).toThrow();
    round.applyAction('p1', { type: 'call' }); expect(round.street).toBe('turn'); conserved(round);
  });
  it('lone stack facing all-ins may only call or fold, then auto runs out', () => {
    const round = start([100, 500]);
    round.applyAction('p0', { type: 'all-in' });
    expect(round.legalActions('p1')).toMatchObject({ canRaise: false, canAllIn: false, callAmount: 80 });
    expect(() => round.applyAction('p1', { type: 'raise', to: 200 })).toThrow();
    round.applyAction('p1', { type: 'call' }); expect(round.status).toBe('finished'); expect(round.board).toHaveLength(5); conserved(round);
  });
});

describe('holdem settlement and privacy', () => {
  it('returns an uncalled bet to the bettor and awards only the contested pot', () => {
    const round = start([1000, 1000]); round.applyAction('p0', { type: 'raise', to: 500 }); round.applyAction('p1', { type: 'fold' });
    expect(round.status).toBe('finished'); expect(round.showdown).toBe(false); expect(round.board).toHaveLength(0);
    expect(round.players[0].contribution).toBe(20); expect(round.players[0].stack).toBe(1020);
    expect(round.pots).toEqual([{ amount: 40, eligibleIds: ['p0'], winnerIds: ['p0'] }]); conserved(round);
    expect(() => round.applyAction('p0', { type: 'check' })).toThrow();
  });
  it('awards distinct main and side pots and returns the unmatched tail', () => {
    const round = rigged([50, 100, 200], ['As Ah', 'Ks Kh', 'Qs Qh'], '2c 3d 7h 8s 9c');
    round.applyAction('p0', { type: 'all-in' }); round.applyAction('p1', { type: 'all-in' }); round.applyAction('p2', { type: 'call' });
    expect(round.status).toBe('finished'); expect(round.pots.map((pot) => [pot.amount, pot.winnerIds])).toEqual([[150, ['p0']], [100, ['p1']]]);
    expect(round.players.map((player) => player.stack)).toEqual([150, 100, 100]); conserved(round);
  });
  it('refunds a bigger preflop shove after a shorter call', () => {
    const round = rigged([200, 50], ['Ks Kh', 'As Ah'], '2c 3d 7h 8s 9c');
    round.applyAction('p0', { type: 'all-in' }); round.applyAction('p1', { type: 'call' });
    expect(round.players.map((player) => player.contribution)).toEqual([50, 50]);
    expect(round.players.map((player) => player.stack)).toEqual([150, 100]); conserved(round);
  });
  it('splits a board tie without using suit, including odd chips left of button', () => {
    const round = rigged([100, 100, 100], ['2s 3s', '4h 5h', '6d 7d'], 'As Ks Qs Js Ts');
    round.applyAction('p0', { type: 'raise', to: 41 }); round.applyAction('p1', { type: 'call' }); round.applyAction('p2', { type: 'call' });
    round.applyAction('p1', { type: 'check' }); round.applyAction('p2', { type: 'fold' }); round.applyAction('p0', { type: 'check' });
    passiveFinish(round);
    expect(round.pots).toEqual([{ amount: 123, eligibleIds: ['p0', 'p1'], winnerIds: ['p1', 'p0'] }]);
    expect(round.players.map((player) => player.stack)).toEqual([120, 121, 59]);
    conserved(round);
  });
  it('splits main and side pots separately with their own odd chips', () => {
    const round = rigged([100, 100, 22, 100], ['2s 3s', '4h 5h', '6d 7d', '8c 9c'], 'As Ks Qs Js Ts');
    round.applyAction('p3', { type: 'raise', to: 41 }); round.applyAction('p0', { type: 'call' });
    round.applyAction('p1', { type: 'call' }); round.applyAction('p2', { type: 'call' });
    round.applyAction('p1', { type: 'check' }); round.applyAction('p3', { type: 'fold' }); round.applyAction('p0', { type: 'check' });
    passiveFinish(round);
    expect(round.pots.map((pot) => [pot.amount, pot.winnerIds])).toEqual([[88, ['p1', 'p2', 'p0']], [57, ['p1', 'p0']]]);
    expect(round.players.map((player) => player.payout)).toEqual([57, 59, 29, 0]);
    conserved(round);
  });
  it('accepts an all-in undercall and refunds everything no opponent can match', () => {
    const round = rigged([7, 10, 100], ['As Ah', 'Ks Kh', 'Qs Qh'], '2c 3d 7h 8s 9c');
    expect(round.legalActions('p0')).toMatchObject({ canCall: true, canAllIn: true, callAmount: 7, canRaise: false });
    round.applyAction('p0', { type: 'all-in' });
    expect(round.status).toBe('finished'); expect(round.players.map((player) => player.contribution)).toEqual([7, 10, 10]);
    expect(round.pots.map((pot) => pot.amount)).toEqual([21, 6]); conserved(round);
  });
  it('hides other hole cards, categories and best hands while active', () => {
    const round = start(); const view = round.publicState('p0');
    expect(view.players[0].cards).toHaveLength(2);
    expect(view.players[1].cards).toBeUndefined(); expect(view.players[2].cards).toBeUndefined();
    expect(view.players.every((player) => !player.bestHand && !player.handCategory && player.payout === undefined)).toBe(true);
    expect(round.publicState().players.every((player) => !player.cards)).toBe(true);
    const ownCard = view.players[0].cards![0]; (ownCard as { rank: Rank }).rank = 14;
    expect(round.players[0].cards[0].rank).not.toBe(14);
  });
  it('reveals live showdown hands but keeps folded hands private', () => {
    const round = start(); round.applyAction('p0', { type: 'fold' }); passiveFinish(round);
    const spectator = round.publicState();
    expect(spectator.showdown).toBe(true); expect(spectator.players[0].cards).toBeUndefined(); expect(spectator.players[0].bestHand).toBeUndefined();
    expect(spectator.players[1].cards).toHaveLength(2); expect(spectator.players[2].bestHand).toHaveLength(5);
    expect(round.publicState('p0').players[0].cards).toHaveLength(2); conserved(round);
  });
  it('does not expose winner hole cards after everyone folds', () => {
    const round = start(); round.applyAction('p0', { type: 'fold' }); round.applyAction('p1', { type: 'fold' });
    expect(round.publicState().players.every((player) => !player.cards && !player.handCategory && !player.bestHand)).toBe(true);
    expect(round.publicState('p2').players[2].cards).toHaveLength(2); conserved(round);
  });
  it('rejects invalid stacks, blinds, duplicate seats, and a fouled deck', () => {
    expect(() => start([0, 100])).toThrow(); expect(() => start([1.5, 100])).toThrow();
    expect(() => HoldemRound.start(players(), { buttonSeat: 0, smallBlind: 30, bigBlind: 20 })).toThrow();
    expect(() => HoldemRound.start([{ ...players()[0] }, { ...players()[1], seat: 0 }], { buttonSeat: 0, smallBlind: 10, bigBlind: 20 })).toThrow();
    const bad = createDeck(); bad[1] = bad[0];
    expect(() => HoldemRound.start(players(), { buttonSeat: 0, smallBlind: 10, bigBlind: 20, deck: bad })).toThrow();
  });
  it('conserves chips through randomized legal betting, short blinds, folds and all-ins', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const stacks = Array.from({ length: 2 + seed % 5 }, (_, index) => 1 + (seed * 31 + index * 47) % 250);
      const round = start(stacks, seed % stacks.length);
      let count = 0;
      while (round.status === 'active') {
        const id = round.currentPlayerId!; const legal = round.legalActions(id)!;
        if (count % 7 === 0 && legal.canAllIn) round.applyAction(id, { type: 'all-in' });
        else if (count % 5 === 0 && legal.canRaise) round.applyAction(id, { type: round.currentBet === 0 ? 'bet' : 'raise', to: legal.minRaiseTo });
        else if (count % 11 === 0) round.applyAction(id, { type: 'fold' });
        else round.applyAction(id, { type: legal.canCheck ? 'check' : 'call' });
        conserved(round);
        if (++count > 100) throw new Error('round failed to terminate');
      }
      expect(round.players.reduce((sum, player) => sum + (player.roundDelta ?? 0), 0)).toBe(0);
    }
  });
});
