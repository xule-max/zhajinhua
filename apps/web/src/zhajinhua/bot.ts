import { evaluateHand } from '@zhajinhua/shared';
import type { Card, GameAction } from '@zhajinhua/shared';

/** Only visible own cards and public betting information reach a bot strategy. */
export interface ZhajinhuaBotView {
  self: { id: string; seen: boolean; cards?: Card[]; score: number; contribution: number };
  opponents: Array<{ id: string; seen: boolean; folded: boolean; score: number; contribution: number }>;
  baseBet: number;
  initialBaseBet: number;
  pot: number;
  /** Paid actions already taken by this bot, excluding looking at cards. */
  turnsTaken: number;
  roundTurns: number;
}

function unit(random: () => number): number {
  const value = random();
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : 0.5;
}

/** A modest hand-strength estimate, with no access to actual opponent cards. */
export function estimateZhajinhuaStrength(cards: readonly Card[]): number {
  const hand = evaluateHand(cards);
  const high = hand.tiebreak[0];
  switch (hand.category) {
    case 'three-of-a-kind': return 0.99;
    case 'straight-flush': return 0.94;
    case 'flush': return 0.83 + (high - 2) / 120;
    case 'straight': return 0.73 + (high - 3) / 110;
    case 'pair': return 0.47 + (high - 2) / 48;
    default: return 0.12 + (high - 2) / 34;
  }
}

/** Bots mix blind play, value bets and folds, then compare to finish the hand. */
export function chooseZhajinhuaBotAction(view: ZhajinhuaBotView, random: () => number = Math.random): GameAction {
  const opponents = view.opponents.filter((player) => !player.folded);
  if (opponents.length === 0) return { type: 'fold' };
  const variation = unit(random);
  const compare = (): GameAction => ({ type: 'compare', targetId: opponents[Math.floor(unit(random) * opponents.length)].id });

  // Blind bots do not receive cards. Looking is an explicit engine action.
  if (!view.self.seen && variation < 0.66) return { type: 'see' };
  if (view.self.seen && view.self.cards?.length !== 3) return { type: 'see' };

  const strength = view.self.cards ? estimateZhajinhuaStrength(view.self.cards) : 0.48;
  const expensive = view.baseBet > view.initialBaseBet * 3;
  if (view.self.seen && strength < 0.42 && (expensive || variation < 0.58)) return { type: 'fold' };

  // This bounds bot-only play even with an RNG that keeps choosing to follow.
  if (view.turnsTaken >= 3 || (opponents.length === 1 && (view.turnsTaken >= 1 || view.roundTurns >= 5))) return compare();
  if (view.turnsTaken >= 1 && (variation > 0.7 || strength > 0.9)) return compare();
  if (view.self.seen && strength > 0.6 && variation < 0.45 && view.baseBet < view.initialBaseBet * 8) {
    const amount = view.baseBet + view.initialBaseBet * (strength > 0.85 ? 2 : 1);
    if (Number.isSafeInteger(amount)) return { type: 'raise', amount };
  }
  return { type: 'follow' };
}
