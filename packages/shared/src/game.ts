import { Card, compareHands, evaluateHand, shuffleDeck } from './cards.js';

export const DEFAULT_BASE_BET = 10;
export const COMPARE_INTRO_MS = 1000;

export type RoundStatus = 'active' | 'finished';
export type ActionType = 'see' | 'follow' | 'raise' | 'compare' | 'fold';

export interface PlayerSnapshot {
  id: string;
  name: string;
  score?: number;
}

export interface RoundPlayer extends PlayerSnapshot {
  score: number;
  cards: Card[];
  seen: boolean;
  folded: boolean;
  contribution: number;
}

export interface CompareSummary {
  initiatorSeen: boolean;
  targetSeen: boolean;
  initiatorId: string;
  targetId: string;
  winnerId: string;
  loserId: string;
  initiatorCategory: string;
  targetCategory: string;
  /** True when only these two players remained, so the reveal is public opening. */
  open: boolean;
  /** Order in which cards should be revealed by the client. */
  revealOrder: Array<{ playerId: string; cardIndex: number }>;
}

export function canViewCompare(summary: CompareSummary, viewerId?: string): boolean {
  if (summary.open) return true;
  if (viewerId !== summary.initiatorId && viewerId !== summary.targetId) return false;
  if (summary.initiatorSeen === summary.targetSeen) return true;
  return viewerId === summary.initiatorId ? summary.initiatorSeen : summary.targetSeen;
}

/** Seeing the comparison result does not necessarily authorize seeing either hand. */
export function canViewCompareHand(summary: CompareSummary, viewerId: string | undefined, ownerId: string): boolean {
  if (!canViewCompare(summary, viewerId)) return false;
  if (ownerId !== summary.initiatorId && ownerId !== summary.targetId) return false;
  if (summary.open) return true;
  if (!summary.initiatorSeen && !summary.targetSeen) return viewerId === summary.loserId && ownerId === viewerId;
  return true;
}

/** A detached, viewer-specific summary; never copy unrecognized transport fields. */
export function compareForViewer(summary: CompareSummary, viewerId?: string): CompareSummary | undefined {
  if (!canViewCompare(summary, viewerId)) return undefined;
  return {
    initiatorId: summary.initiatorId,
    targetId: summary.targetId,
    initiatorSeen: summary.initiatorSeen,
    targetSeen: summary.targetSeen,
    winnerId: summary.winnerId,
    loserId: summary.loserId,
    open: summary.open,
    initiatorCategory: canViewCompareHand(summary, viewerId, summary.initiatorId) ? summary.initiatorCategory : '未亮牌',
    targetCategory: canViewCompareHand(summary, viewerId, summary.targetId) ? summary.targetCategory : '未亮牌',
    revealOrder: summary.revealOrder.filter((step) => canViewCompareHand(summary, viewerId, step.playerId)).map((step) => ({ ...step })),
  };
}

export interface PublicRoundPlayer extends Omit<RoundPlayer, 'cards'> {
  roundDelta?: number;
  hasViewedAll?: boolean;
  cards?: Array<Card | null>;
  /** Exposed once the round is over, so the result screen can show every hand. */
  handCategory?: string;
}

export interface PublicRoundState {
  status: RoundStatus;
  baseBet: number;
  pot: number;
  firstPlayerId: string;
  currentPlayerId?: string;
  winnerId?: string;
  lastPot?: number;
  lastCompare?: CompareSummary;
  /** True while the server is revealing a comparison result. */
  comparePending?: boolean;
  players: PublicRoundPlayer[];
}

export type GameAction =
  | { type: 'see'; cardIndex?: number }
  | { type: 'follow' }
  | { type: 'raise'; amount: number }
  | { type: 'compare'; targetId: string }
  | { type: 'fold' };

export class RuleError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

function activePlayers(players: readonly RoundPlayer[]): RoundPlayer[] {
  return players.filter((player) => !player.folded);
}

function nextActivePlayerId(players: readonly RoundPlayer[], currentId: string): string | undefined {
  const index = players.findIndex((player) => player.id === currentId);
  if (index < 0 || !players.some((player) => !player.folded)) return undefined;
  for (let offset = 1; offset <= players.length; offset += 1) {
    const candidate = players[(index + offset) % players.length];
    if (candidate && !candidate.folded) return candidate.id;
  }
  return undefined;
}

/** Seat immediately after winner, used as the first player of the next round. */
export function nextPlayerAfter(playerIds: readonly string[], winnerId: string): string | undefined {
  const index = playerIds.indexOf(winnerId);
  if (index < 0 || playerIds.length === 0) return undefined;
  return playerIds[(index + 1) % playerIds.length];
}

export class GameRound {
  readonly players: RoundPlayer[];
  readonly firstPlayerId: string;
  baseBet: number;
  status: RoundStatus = 'active';
  pot = 0;
  currentPlayerId: string | undefined;
  winnerId: string | undefined;
  lastPot: number | undefined;
  lastCompare: CompareSummary | undefined;
  comparePending = false;
  private readonly revealedCards = new Map<string, Set<number>>();
  private readonly compareRevealedCards = new Map<string, Set<number>>();
  private pendingRevealOrder: CompareSummary['revealOrder'] = [];
  private revealCursor = 0;

  private constructor(players: RoundPlayer[], firstPlayerId: string, baseBet: number) {
    this.players = players;
    this.firstPlayerId = firstPlayerId;
    this.baseBet = baseBet;
    this.currentPlayerId = firstPlayerId;
  }

  static start(
    snapshots: readonly PlayerSnapshot[],
    firstPlayerId: string,
    baseBet = DEFAULT_BASE_BET,
    deck: readonly Card[] = shuffleDeck(),
  ): GameRound {
    if (snapshots.length < 2) throw new RuleError('NOT_ENOUGH_PLAYERS', 'At least two players are required');
    if (!Number.isSafeInteger(baseBet) || baseBet <= 0) throw new RuleError('INVALID_BASE_BET', 'Base bet must be a positive integer');
    if (!snapshots.some((player) => player.id === firstPlayerId)) throw new RuleError('INVALID_FIRST_PLAYER', 'First player is not in the round');
    if (deck.length < snapshots.length * 3) throw new RuleError('INVALID_DECK', 'Deck does not contain enough cards');
    const players: RoundPlayer[] = snapshots.map((snapshot, playerIndex) => {
      const cards = deck.slice(playerIndex * 3, playerIndex * 3 + 3);
      const score = snapshot.score ?? 0;
      return { ...snapshot, score, cards, seen: false, folded: false, contribution: baseBet };
    });
    const round = new GameRound(players, firstPlayerId, baseBet);
    // The opening ante is always the base amount, regardless of whether a player later looks at cards.
    round.pot = baseBet * players.length;
    for (const player of players) player.score -= baseBet;
    return round;
  }

  private getPlayer(id: string): RoundPlayer {
    const player = this.players.find((candidate) => candidate.id === id);
    if (!player) throw new RuleError('PLAYER_NOT_FOUND', `Player ${id} is not in this round`);
    return player;
  }

  private requireTurn(id: string): RoundPlayer {
    if (this.status !== 'active') throw new RuleError('ROUND_FINISHED', 'This round has finished');
    if (this.comparePending) throw new RuleError('COMPARE_REVEAL_PENDING', 'Wait for the comparison reveal to finish');
    const player = this.getPlayer(id);
    if (player.folded) throw new RuleError('PLAYER_FOLDED', 'Folded players cannot act');
    if (this.currentPlayerId !== id) throw new RuleError('NOT_YOUR_TURN', 'It is not this player\'s turn');
    return player;
  }

  private charge(player: RoundPlayer, baseAmount: number): number {
    const amount = baseAmount * (player.seen ? 2 : 1);
    player.score -= amount;
    player.contribution += amount;
    this.pot += amount;
    return amount;
  }

  private finishIfOneRemains(): boolean {
    const remaining = activePlayers(this.players);
    if (remaining.length !== 1) return false;
    const winner = remaining[0];
    this.status = 'finished';
    this.winnerId = winner.id;
    this.lastPot = this.pot;
    winner.score += this.pot;
    this.pot = 0;
    this.currentPlayerId = undefined;
    return true;
  }

  apply(playerId: string, action: GameAction): { charged: number; compare?: CompareSummary; winnerId?: string } {
    if (action.type === 'see') {
      if (this.status !== 'active') throw new RuleError('ROUND_FINISHED', 'This round has finished');
      if (this.comparePending) throw new RuleError('COMPARE_REVEAL_PENDING', 'Wait for the comparison reveal to finish');
      const player = this.getPlayer(playerId);
      if (player.folded) throw new RuleError('PLAYER_FOLDED', 'Folded players cannot act');
      if (action.cardIndex === undefined) this.revealAllCards(player.id);
      else this.revealPlayerCard(player.id, action.cardIndex);
      player.seen = true;
      return { charged: 0 };
    }
    const player = this.requireTurn(playerId);
    if (action.type === 'follow') {
      const charged = this.charge(player, this.baseBet);
      this.currentPlayerId = nextActivePlayerId(this.players, player.id);
      return { charged };
    }
    if (action.type === 'raise') {
      if (!Number.isSafeInteger(action.amount) || action.amount <= this.baseBet) {
        throw new RuleError('INVALID_RAISE', 'Raise amount must be a larger positive integer than the current base bet');
      }
      // The base bet remains at the new raise amount for the rest of the round.
      this.baseBet = action.amount;
      const charged = this.charge(player, action.amount);
      this.currentPlayerId = nextActivePlayerId(this.players, player.id);
      return { charged };
    }
    if (action.type === 'fold') {
      player.folded = true;
      this.currentPlayerId = nextActivePlayerId(this.players, player.id);
      this.finishIfOneRemains();
      return { charged: 0, winnerId: this.winnerId };
    }
    if (action.targetId === player.id) throw new RuleError('INVALID_COMPARE_TARGET', 'A player cannot compare with themselves');
    const target = this.getPlayer(action.targetId);
    if (target.folded) throw new RuleError('INVALID_COMPARE_TARGET', 'Target player has folded');
    const charged = this.charge(player, this.baseBet);
    const initiatorEvaluation = evaluateHand(player.cards);
    const targetEvaluation = evaluateHand(target.cards);
    const open = activePlayers(this.players).length === 2;
    const result = compareHands(initiatorEvaluation, targetEvaluation);
    const winner = result >= 0 ? player : target;
    const loser = winner.id === player.id ? target : player;
    loser.folded = true;
    const revealOrder = !open && !player.seen && !target.seen
      ? loser.cards.map((_, cardIndex) => ({ playerId: loser.id, cardIndex }))
      : this.buildRevealOrder(player, target);
    const summary: CompareSummary = {
      initiatorSeen: player.seen,
      targetSeen: target.seen,
      initiatorId: player.id,
      targetId: target.id,
      winnerId: winner.id,
      loserId: loser.id,
      initiatorCategory: initiatorEvaluation.categoryName,
      targetCategory: targetEvaluation.categoryName,
      open,
      revealOrder,
    };
    this.compareRevealedCards.clear();
    for (const participant of [player, target]) {
      if (participant.seen) this.compareRevealedCards.set(participant.id, new Set([0, 1, 2]));
    }
    this.lastCompare = summary;
    this.pendingRevealOrder = revealOrder;
    this.revealCursor = 0;
    this.comparePending = true;
    this.currentPlayerId = winner.id;
    return { charged, compare: summary, winnerId: this.winnerId };
  }

  private buildRevealOrder(initiator: RoundPlayer, target: RoundPlayer): CompareSummary['revealOrder'] {
    if (initiator.seen && target.seen) {
      return [];
    }
    if (initiator.seen && !target.seen) {
      return target.cards.map((_, cardIndex) => ({ playerId: target.id, cardIndex }));
    }
    if (!initiator.seen && target.seen) {
      return initiator.cards.map((_, cardIndex) => ({ playerId: initiator.id, cardIndex }));
    }
    return [0, 1, 2].flatMap((cardIndex) => [
      { playerId: initiator.id, cardIndex },
      { playerId: target.id, cardIndex },
    ]);
  }

  private revealAllCards(playerId: string): void {
    this.revealedCards.set(playerId, new Set([0, 1, 2]));
  }

  private revealPlayerCard(playerId: string, cardIndex: number): void {
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex > 2) {
      throw new RuleError('CARD_NOT_FOUND', 'Card index is out of range');
    }
    const player = this.getPlayer(playerId);
    const indexes = this.revealedCards.get(player.id) ?? new Set<number>();
    indexes.add(cardIndex);
    this.revealedCards.set(player.id, indexes);
  }

  /** Reveal one card for the server-driven comparison animation. */
  revealCard(playerId: string, cardIndex: number): Card {
    if (!this.lastCompare || !this.comparePending) throw new RuleError('NO_PENDING_COMPARE', 'There is no comparison reveal in progress');
    const expected = this.pendingRevealOrder[this.revealCursor];
    if (!expected || expected.playerId !== playerId || expected.cardIndex !== cardIndex) {
      throw new RuleError('INVALID_REVEAL_ORDER', 'Cards must be revealed in server order');
    }
    const player = this.getPlayer(playerId);
    const card = this.getPlayer(playerId).cards[cardIndex];
    if (!card) throw new RuleError('CARD_NOT_FOUND', 'Card index is out of range');
    const indexes = this.compareRevealedCards.get(player.id) ?? new Set<number>();
    indexes.add(cardIndex);
    this.compareRevealedCards.set(player.id, indexes);
    this.revealCursor += 1;
    return { ...card };
  }

  /** Allow the winner to act again once all comparison cards are visible. */
  completeCompareReveal(): void {
    if (this.comparePending && this.revealCursor < this.pendingRevealOrder.length) {
      throw new RuleError('COMPARE_REVEAL_PENDING', 'All comparison cards must be revealed first');
    }
    this.comparePending = false;
    this.pendingRevealOrder = [];
    this.revealCursor = 0;
    this.finishIfOneRemains();
  }

  getCardForReveal(playerId: string, cardIndex: number): Card {
    const indexes = this.compareRevealedCards.get(playerId);
    if (!indexes?.has(cardIndex)) throw new RuleError('CARD_NOT_REVEALED', 'This card is not revealed yet');
    const card = this.getPlayer(playerId).cards[cardIndex];
    if (!card) throw new RuleError('CARD_NOT_FOUND', 'Card index is out of range');
    return { ...card };
  }

  publicState(viewerId?: string): PublicRoundState {
    return {
      status: this.status,
      baseBet: this.baseBet,
      pot: this.pot,
      firstPlayerId: this.firstPlayerId,
      currentPlayerId: this.currentPlayerId,
      winnerId: this.winnerId,
      lastPot: this.lastPot,
      lastCompare: this.lastCompare ? compareForViewer(this.lastCompare, viewerId) : undefined,
      comparePending: this.comparePending,
      players: this.players.map((player) => {
        const { cards, ...snapshot } = player;
        const publicPlayer = { ...snapshot, hasViewedAll: this.revealedCards.get(player.id)?.size === 3 };
        const visibleIndexes = this.status === 'finished'
          ? new Set(cards.map((_, index) => index))
          : player.id === viewerId && player.seen
            ? this.revealedCards.get(player.id)
            : undefined;
        const visibleCards = visibleIndexes?.size
          ? cards.map((card, index) => visibleIndexes.has(index) ? { ...card } : null)
          : undefined;
        const result = visibleCards ? { ...publicPlayer, cards: visibleCards } : publicPlayer;
        return this.status === 'finished'
          ? { ...result, handCategory: evaluateHand(cards).categoryName, roundDelta: (player.id === this.winnerId ? this.lastPot ?? 0 : 0) - player.contribution }
          : result;
      }),
    };
  }
}
