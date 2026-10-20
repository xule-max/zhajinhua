import { compareHoldemHands, createDeck, evaluateHoldemHand, shuffleDeck } from '@zhajinhua/shared';
import type { Card, HoldemAction, HoldemLegalActions, HoldemStreet } from '@zhajinhua/shared';

/** Deliberately contains no opponent hole cards, burn cards or undealt deck. */
export interface HoldemBotView {
  self: { id: string; seat: number; cards: Card[]; stack: number; streetBet: number; contribution: number };
  opponents: Array<{ id: string; seat: number; stack: number; streetBet: number; contribution: number; folded: boolean; allIn: boolean }>;
  board: Card[];
  street: HoldemStreet;
  pot: number;
  currentBet: number;
  bigBlind: number;
  buttonSeat: number;
  legal: HoldemLegalActions;
}

function randomUnit(random: () => number): number {
  const value = random();
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : 0.5;
}

/** Sample unknown cards, rather than consult the actual cards held by opponents. */
export function estimateHoldemEquity(view: HoldemBotView, random: () => number = Math.random, trials = 28): number {
  const opponents = view.opponents.filter((player) => !player.folded).length;
  if (opponents === 0) return 1;
  const known = new Set([...view.self.cards, ...view.board].map((card) => `${card.suit}-${card.rank}`));
  const unknown = createDeck().filter((card) => !known.has(`${card.suit}-${card.rank}`));
  let equity = 0;
  const samples = Math.max(1, Math.min(100, Math.floor(trials)));
  for (let sample = 0; sample < samples; sample++) {
    const draw = shuffleDeck(unknown, (max) => Math.floor(randomUnit(random) * max));
    let cursor = 0;
    const board = [...view.board];
    while (board.length < 5) board.push(draw[cursor++]);
    const own = evaluateHoldemHand([...view.self.cards, ...board]);
    let ties = 1, beaten = false;
    for (let opponent = 0; opponent < opponents; opponent++) {
      const other = evaluateHoldemHand([draw[cursor++], draw[cursor++], ...board]);
      const comparison = compareHoldemHands(own, other);
      if (comparison < 0) { beaten = true; break; }
      if (comparison === 0) ties++;
    }
    if (!beaten) equity += 1 / ties;
  }
  return equity / samples;
}

/** Pot odds, estimated equity and modest seat-specific aggression; always legal. */
export function chooseHoldemBotAction(view: HoldemBotView, random: () => number = Math.random): HoldemAction {
  const { legal } = view;
  const equity = estimateHoldemEquity(view, random);
  const liveCount = view.opponents.filter((player) => !player.folded).length + 1;
  const aggression = [0.5, 0.36, 0.61, 0.44, 0.55][view.self.seat % 5];
  const variation = randomUnit(random);
  const potOdds = legal.callAmount / Math.max(1, view.pot + legal.callAmount);
  const strength = equity + (variation - 0.5) * 0.12;
  const baseline = 1 / liveCount;
  const bluff = variation > 0.96 && legal.callAmount < Math.max(view.bigBlind * 2, view.pot / 5);
  const valueRaise = strength > Math.max(baseline + 0.14, 0.48) && variation < aggression;

  if (legal.canRaise && (valueRaise || bluff)) {
    const wager = Math.ceil(Math.max(view.bigBlind * 2, view.pot * (strength > 0.78 ? 0.85 : 0.55)) / view.bigBlind) * view.bigBlind;
    const target = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, view.currentBet + wager));
    return { type: view.currentBet === 0 ? 'bet' : 'raise', to: target };
  }
  if (legal.canAllIn && strength > 0.8 && legal.maxRaiseTo < Math.max(view.pot * 1.2, view.bigBlind * 8)) return { type: 'all-in' };
  if (legal.canCheck) return { type: 'check' };
  if (legal.canCall && (strength > potOdds + 0.035 || (legal.callAmount <= view.bigBlind && strength > baseline * 0.65))) return { type: 'call' };
  return { type: 'fold' };
}
