import { createDeck, shuffleDeck, type Card } from './cards.js';
import { RuleError } from './game.js';
import { compareHoldemHands, evaluateHoldemHand, validateHoldemCards, type HoldemHandEvaluation } from './holdemCards.js';
import type { HoldemAction, HoldemLegalActions, HoldemPot, HoldemPublicRound, HoldemRoundPlayer, HoldemStreet } from './holdemTypes.js';

export interface HoldemStartPlayer { id: string; name: string; seat: number; stack: number }
export interface HoldemStartOptions {
  buttonSeat: number; smallBlind: number; bigBlind: number; deck?: Card[];
  /** Physical blind seats supplied by the room's dead-button rotation. An empty SB seat posts nothing. */
  smallBlindSeat?: number; bigBlindSeat?: number;
}
export interface RawHoldemRoundPlayer extends HoldemRoundPlayer { cards: Card[] }

function whole(value: number, minimum = 0): boolean { return Number.isSafeInteger(value) && value >= minimum; }
function secureRandom(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const value = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % max;
}

/** Server-authoritative no-limit hold'em. The supplied deck is dealt from index zero. */
export class HoldemRound {
  readonly players: RawHoldemRoundPlayer[];
  readonly buttonSeat: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  readonly smallBlindId?: string;
  readonly bigBlindId: string;
  status: 'active' | 'finished' = 'active';
  street: HoldemStreet = 'preflop';
  currentPlayerId?: string;
  currentBet: number;
  board: Card[] = [];
  winnerIds: string[] = [];
  pots: HoldemPot[] = [];
  showdown = false;
  private readonly deck: Card[];
  private cursor = 0;
  private lastFullRaise: number;
  private pending = new Set<string>();
  private actedAt = new Map<string, number>();

  static start(players: HoldemStartPlayer[], options: HoldemStartOptions): HoldemRound {
    return new HoldemRound(players, options);
  }

  private constructor(input: HoldemStartPlayer[], options: HoldemStartOptions) {
    if (input.length < 2 || input.length > 10) throw new RuleError('INVALID_PLAYERS', '德州扑克需要二至十名有筹码的玩家');
    if (input.some((player) => !player.id || !whole(player.seat) || !whole(player.stack, 1)) ||
      new Set(input.map((player) => player.id)).size !== input.length || new Set(input.map((player) => player.seat)).size !== input.length ||
      !Number.isSafeInteger(input.reduce((sum, player) => sum + player.stack, 0))) throw new RuleError('INVALID_PLAYERS', '玩家座位和筹码必须有效且不重复');
    if (!whole(options.buttonSeat) || !whole(options.smallBlind, 1) || !whole(options.bigBlind, 1) || options.smallBlind > options.bigBlind ||
      (options.smallBlindSeat !== undefined && !whole(options.smallBlindSeat)) || (options.bigBlindSeat !== undefined && !whole(options.bigBlindSeat))) {
      throw new RuleError('INVALID_BLINDS', '盲注和按钮座位设置无效');
    }
    this.buttonSeat = options.buttonSeat;
    this.smallBlind = options.smallBlind;
    this.bigBlind = options.bigBlind;
    this.currentBet = options.bigBlind;
    this.lastFullRaise = options.bigBlind;
    this.players = [...input].sort((a, b) => a.seat - b.seat).map((player) => ({ ...player, startStack: player.stack, streetBet: 0, contribution: 0, folded: false, allIn: false, cards: [] }));
    this.deck = (options.deck ?? shuffleDeck(createDeck(), secureRandom)).map((card) => ({ ...card }));
    validateHoldemCards(this.deck);
    if (this.deck.length < this.players.length * 2 + 8) throw new RuleError('INVALID_DECK', '牌堆不足以完成底牌和三次烧牌发牌');

    const order = this.clockwise(this.buttonSeat);
    const defaultSmallBlind = this.players.length === 2 ? this.players.find((player) => player.seat === this.buttonSeat) : order[0];
    if (this.players.length === 2 && !defaultSmallBlind) throw new RuleError('INVALID_BUTTON', '单挑时按钮必须属于存活玩家');
    const smallBlind = options.smallBlindSeat === undefined ? defaultSmallBlind : this.players.find((player) => player.seat === options.smallBlindSeat);
    const bigBlind = options.bigBlindSeat === undefined ? (this.players.length === 2 ? order[0] : order[1]) : this.players.find((player) => player.seat === options.bigBlindSeat);
    if (!bigBlind || smallBlind?.id === bigBlind.id || (this.players.length === 2 && (smallBlind?.seat !== this.buttonSeat || bigBlind.seat === this.buttonSeat))) {
      throw new RuleError('INVALID_BLINDS', '大小盲注位置无效');
    }
    this.smallBlindId = smallBlind?.id;
    this.bigBlindId = bigBlind.id;
    // Heads-up: the big blind receives the first card and the button receives the last.
    for (let pass = 0; pass < 2; pass += 1) for (const player of order) player.cards.push(this.draw());
    if (smallBlind) this.commit(smallBlind, Math.min(smallBlind.stack, this.smallBlind));
    this.commit(bigBlind, Math.min(bigBlind.stack, this.bigBlind));
    this.pending = new Set(this.players.filter((player) => player.stack > 0).map((player) => player.id));
    this.advance(bigBlind.seat);
  }

  get pot(): number { return this.status === 'finished' ? 0 : this.players.reduce((sum, player) => sum + player.contribution, 0); }
  get minRaiseTo(): number { return this.currentBet + this.lastFullRaise; }

  private clockwise(after: number): RawHoldemRoundPlayer[] {
    return [...this.players.filter((player) => player.seat > after), ...this.players.filter((player) => player.seat <= after)];
  }
  private draw(): Card { return { ...this.deck[this.cursor++] }; }
  private live(): RawHoldemRoundPlayer[] { return this.players.filter((player) => !player.folded); }
  private withChips(): RawHoldemRoundPlayer[] { return this.live().filter((player) => player.stack > 0); }
  private callTarget(player: RawHoldemRoundPlayer): number {
    // With only one player able to bet, no dry side pot may be created against all-ins.
    return this.withChips().length === 1 ? Math.max(0, ...this.live().filter((other) => other.id !== player.id).map((other) => other.streetBet)) : this.currentBet;
  }
  private raiseRight(player: RawHoldemRoundPlayer): boolean {
    const previous = this.actedAt.get(player.id);
    return this.withChips().length >= 2 && (previous === undefined || this.currentBet - previous >= this.lastFullRaise);
  }
  private commit(player: RawHoldemRoundPlayer, amount: number): void {
    player.stack -= amount; player.streetBet += amount; player.contribution += amount; player.allIn = player.stack === 0;
  }

  legalActions(playerId: string): HoldemLegalActions | undefined {
    const player = this.players.find((candidate) => candidate.id === playerId);
    if (this.status !== 'active' || this.currentPlayerId !== playerId || !player || player.folded || player.stack <= 0) return;
    const owed = Math.max(0, this.callTarget(player) - player.streetBet);
    const maxRaiseTo = player.streetBet + player.stack;
    const right = this.raiseRight(player);
    return {
      canFold: true, canCheck: owed === 0, canCall: owed > 0,
      canRaise: right && maxRaiseTo >= this.minRaiseTo,
      canAllIn: (owed > 0 && maxRaiseTo <= this.callTarget(player)) || (right && maxRaiseTo > this.currentBet),
      callAmount: Math.min(player.stack, owed), minRaiseTo: this.minRaiseTo, maxRaiseTo,
    };
  }

  applyAction(playerId: string, action: HoldemAction): void {
    if (this.status !== 'active') throw new RuleError('ROUND_FINISHED', '本局已结束');
    const player = this.players.find((candidate) => candidate.id === playerId);
    if (!player || player.folded || player.stack <= 0) throw new RuleError('PLAYER_CANNOT_ACT', '玩家不能执行当前操作');
    if (this.currentPlayerId !== playerId) throw new RuleError('NOT_YOUR_TURN', '尚未轮到你操作');
    const legal = this.legalActions(playerId)!;
    if (!action || typeof action !== 'object') throw new RuleError('INVALID_ACTION', '操作无效');
    if (action.type === 'fold') player.folded = true;
    else if (action.type === 'check') {
      if (!legal.canCheck) throw new RuleError('CANNOT_CHECK', '面对下注时不能过牌');
    } else if (action.type === 'call') {
      if (!legal.canCall) throw new RuleError('CANNOT_CALL', '当前无需跟注，请选择过牌');
      this.commit(player, legal.callAmount);
    } else if (action.type === 'bet' || action.type === 'raise' || action.type === 'all-in') {
      if (action.type === 'bet' && this.currentBet !== 0) throw new RuleError('INVALID_BET', '已有下注，请使用加注');
      if (action.type === 'raise' && this.currentBet === 0) throw new RuleError('INVALID_RAISE', '当前没有下注，请使用下注');
      const to = action.type === 'all-in' ? legal.maxRaiseTo : action.to;
      if (!whole(to, 1) || to > legal.maxRaiseTo || to <= player.streetBet) throw new RuleError('INVALID_AMOUNT', '下注总额必须为合法整数且不能超过筹码');
      if (to <= this.currentBet) {
        if (action.type !== 'all-in' || !legal.canAllIn) throw new RuleError('INVALID_RAISE', '加注必须高于当前下注');
        this.commit(player, to - player.streetBet);
      } else {
        if (!this.raiseRight(player)) throw new RuleError('RAISE_NOT_REOPENED', '当前不能再次加注');
        if (to < this.minRaiseTo && to !== legal.maxRaiseTo) throw new RuleError('RAISE_TOO_SMALL', `最低加注至 ${this.minRaiseTo}`);
        const increment = to - this.currentBet;
        this.commit(player, to - player.streetBet);
        if (increment >= this.lastFullRaise) this.lastFullRaise = increment;
        this.currentBet = to;
        for (const other of this.withChips()) if (other.id !== player.id && other.streetBet < this.currentBet) this.pending.add(other.id);
      }
    } else throw new RuleError('INVALID_ACTION', '未知操作');
    this.actedAt.set(player.id, this.currentBet);
    this.pending.delete(player.id);
    this.advance(player.seat);
  }

  /** A lone unmatched top wager is returned before pots are built, including an all-in overcall. */
  private refundUncalled(): void {
    const ordered = [...this.players].sort((a, b) => b.streetBet - a.streetBet);
    const top = ordered[0];
    const refund = top.streetBet - (ordered[1]?.streetBet ?? 0);
    if (refund <= 0) return;
    top.stack += refund; top.streetBet -= refund; top.contribution -= refund; top.allIn = top.stack === 0;
  }

  private advance(afterSeat: number): void {
    while (this.status === 'active') {
      const live = this.live();
      if (live.length === 1) {
        this.refundUncalled();
        this.finish(false);
        return;
      }
      for (const id of this.pending) {
        const player = this.players.find((candidate) => candidate.id === id)!;
        if (player.folded || player.stack <= 0) this.pending.delete(id);
      }
      const able = this.withChips();
      if (able.length <= 1) {
        this.pending.clear();
        const lone = able[0];
        if (lone && this.callTarget(lone) > lone.streetBet) this.pending.add(lone.id);
      }
      const next = this.clockwise(afterSeat).find((player) => this.pending.has(player.id));
      if (next) { this.currentPlayerId = next.id; return; }
      this.currentPlayerId = undefined;
      this.refundUncalled();
      if (this.street === 'river') { this.finish(true); return; }
      this.street = this.street === 'preflop' ? 'flop' : this.street === 'flop' ? 'turn' : 'river';
      this.draw(); // One burn card before each community-card street.
      for (let count = this.street === 'flop' ? 3 : 1; count > 0; count -= 1) this.board.push(this.draw());
      this.currentBet = 0;
      this.lastFullRaise = this.bigBlind;
      this.actedAt.clear();
      for (const player of this.players) player.streetBet = 0;
      this.pending = new Set(this.withChips().map((player) => player.id));
      afterSeat = this.buttonSeat;
    }
  }

  private buildPots(): HoldemPot[] {
    const levels = [...new Set(this.players.map((player) => player.contribution).filter((amount) => amount > 0))].sort((a, b) => a - b);
    let previous = 0;
    return levels.map((level) => {
      const contributed = this.players.filter((player) => player.contribution >= level);
      const amount = (level - previous) * contributed.length;
      previous = level;
      return { amount, eligibleIds: contributed.filter((player) => !player.folded).map((player) => player.id), winnerIds: [] };
    });
  }

  private finish(showdown: boolean): void {
    this.showdown = showdown;
    this.status = 'finished';
    this.currentPlayerId = undefined;
    this.pending.clear();
    if (showdown) this.street = 'showdown';
    const evaluations = new Map<string, HoldemHandEvaluation>();
    for (const player of this.live()) {
      if (showdown) {
        const evaluation = evaluateHoldemHand([...player.cards, ...this.board]);
        evaluations.set(player.id, evaluation);
        player.handCategory = evaluation.categoryName;
        player.bestHand = evaluation.cards;
      }
    }
    this.pots = this.buildPots();
    const paid = new Map(this.players.map((player) => [player.id, 0]));
    for (const pot of this.pots) {
      const eligible = showdown ? this.players.filter((player) => pot.eligibleIds.includes(player.id)) : this.live();
      if (!eligible.length) throw new RuleError('INVALID_POT', '边池缺少可争夺玩家');
      let winners = [eligible[0]];
      for (const player of eligible.slice(1)) {
        const comparison = compareHoldemHands(evaluations.get(player.id)!, evaluations.get(winners[0].id)!);
        if (comparison > 0) winners = [player];
        else if (comparison === 0) winners.push(player);
      }
      winners = this.clockwise(this.buttonSeat).filter((player) => winners.some((winner) => winner.id === player.id));
      pot.winnerIds = winners.map((player) => player.id);
      const share = Math.floor(pot.amount / winners.length);
      const remainder = pot.amount % winners.length;
      winners.forEach((player, index) => paid.set(player.id, paid.get(player.id)! + share + (index < remainder ? 1 : 0)));
    }
    this.winnerIds = this.clockwise(this.buttonSeat).filter((player) => paid.get(player.id)! > 0).map((player) => player.id);
    for (const player of this.players) {
      player.payout = paid.get(player.id)!;
      player.stack += player.payout;
      player.roundDelta = player.stack - player.startStack;
    }
  }

  publicState(viewerId?: string): HoldemPublicRound {
    const players: HoldemRoundPlayer[] = this.players.map((player) => {
      const { cards, bestHand, handCategory, payout, roundDelta, ...publicPlayer } = player;
      const visible = player.id === viewerId || (this.showdown && !player.folded);
      return {
        ...publicPlayer,
        ...(visible ? { cards: cards.map((card) => ({ ...card })) } : {}),
        ...(this.status === 'finished' ? { payout, roundDelta } : {}),
        ...(this.showdown && !player.folded ? { handCategory, bestHand: bestHand?.map((card) => ({ ...card })) } : {}),
      };
    });
    return {
      status: this.status, street: this.street, buttonSeat: this.buttonSeat, smallBlindId: this.smallBlindId, bigBlindId: this.bigBlindId,
      currentPlayerId: this.currentPlayerId, smallBlind: this.smallBlind, bigBlind: this.bigBlind, board: this.board.map((card) => ({ ...card })),
      pot: this.pot, currentBet: this.currentBet, minRaiseTo: this.minRaiseTo, players,
      winnerIds: [...this.winnerIds], pots: (this.status === 'finished' ? this.pots : this.buildPots()).map((pot) => ({ ...pot, eligibleIds: [...pot.eligibleIds], winnerIds: [...pot.winnerIds] })),
      legalActions: viewerId ? this.legalActions(viewerId) : undefined, showdown: this.showdown,
    };
  }
}
