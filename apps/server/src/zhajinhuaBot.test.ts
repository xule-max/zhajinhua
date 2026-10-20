import { describe, expect, it } from 'vitest';
import { GameRound, createDeck } from '@zhajinhua/shared';
import type { Card } from '@zhajinhua/shared';
import { chooseZhajinhuaBotAction, estimateZhajinhuaStrength, type ZhajinhuaBotView } from '../../web/src/zhajinhua/bot';

const weak: Card[] = [{ suit: 'spades', rank: 7 }, { suit: 'hearts', rank: 4 }, { suit: 'clubs', rank: 2 }];
const strong: Card[] = [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }, { suit: 'clubs', rank: 14 }];
function view(overrides: Partial<ZhajinhuaBotView> = {}): ZhajinhuaBotView {
  return {
    self: { id: 'bot', seen: false, score: -10, contribution: 10 },
    opponents: [{ id: 'self', seen: false, folded: false, score: -10, contribution: 10 }, { id: 'other', seen: true, folded: false, score: -20, contribution: 20 }],
    baseBet: 10, initialBaseBet: 10, pot: 40, turnsTaken: 0, roundTurns: 0,
    ...overrides,
  };
}

describe('fair Zhajinhua practice strategy', () => {
  it('uses an explicit look action instead of receiving unseen cards', () => {
    expect(chooseZhajinhuaBotAction(view(), () => 0.2)).toEqual({ type: 'see' });
    expect(chooseZhajinhuaBotAction(view(), () => 0.9)).toEqual({ type: 'follow' });
  });

  it('folds weak expensive hands and raises strong visible hands', () => {
    expect(chooseZhajinhuaBotAction(view({ self: { id: 'bot', seen: true, cards: weak, score: -10, contribution: 10 }, baseBet: 40 }), () => 0.8)).toEqual({ type: 'fold' });
    expect(chooseZhajinhuaBotAction(view({ self: { id: 'bot', seen: true, cards: strong, score: -10, contribution: 10 } }), () => 0.2)).toEqual({ type: 'raise', amount: 30 });
    expect(estimateZhajinhuaStrength(strong)).toBeGreaterThan(estimateZhajinhuaStrength(weak));
  });

  it('forces a comparison after three paid actions and skips folded targets', () => {
    const current = view({ turnsTaken: 3 });
    current.opponents[1].folded = true;
    expect(chooseZhajinhuaBotAction(current, () => 0.99)).toEqual({ type: 'compare', targetId: 'self' });
    expect(chooseZhajinhuaBotAction(view({ opponents: [current.opponents[0]], turnsTaken: 1 }), () => 0.99)).toEqual({ type: 'compare', targetId: 'self' });
  });

  it('cannot raise the base amount without bound', () => {
    expect(chooseZhajinhuaBotAction(view({ self: { id: 'bot', seen: true, cards: strong, score: -10, contribution: 10 }, baseBet: 80 }), () => 0.2)).toEqual({ type: 'follow' });
  });

  it('sanitizes invalid RNG values and returns actions accepted by the shared engine', () => {
    for (const random of [() => NaN, () => -1, () => 2, () => 0.9]) {
      const round = GameRound.start([{ id: 'bot', name: '机器人' }, { id: 'self', name: '自己' }, { id: 'other', name: '其他' }], 'bot', 10, createDeck());
      const decision = chooseZhajinhuaBotAction(view(), random);
      expect(() => round.apply('bot', decision)).not.toThrow();
    }
  });
});
