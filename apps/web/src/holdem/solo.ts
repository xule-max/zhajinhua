import { DEFAULT_HOLDEM_SETTINGS, HoldemRound, RuleError, SessionStatsLedger, createDeck, shuffleDeck } from '@zhajinhua/shared';
import type { Card, HoldemAction, HoldemRoomState, HoldemSeatPlayer, HoldemSettings } from '@zhajinhua/shared';
import { chooseHoldemBotAction, type HoldemBotView } from './bot';

export interface HoldemSoloOptions {
  random?: () => number;
  delayMs?: number | (() => number);
  decide?: (view: HoldemBotView) => HoldemAction;
  /** Deterministic fixtures may supply a deck; bot decisions never receive it. */
  deck?: () => Card[];
  settings?: HoldemSettings;
}

const BOT_NAMES = ['青松', '小鹿', '阿诚', '星河'];

function normalizedName(name: string): string {
  const normalized = name.trim();
  if (!normalized || normalized.length > 24) throw new RuleError('INVALID_NAME', '昵称需要 1–24 个字符');
  return normalized;
}

export function soloBlindPositions(seats: number[], previousBigBlindSeat: number | undefined, previousSmallBlindSeat: number | undefined, seatOrder: number[], random: () => number) {
  const alive = [...seats].sort((a, b) => a - b);
  if (alive.length < 2) throw new RuleError('NOT_ENOUGH_PLAYERS', '至少需要两位有筹码的玩家，请等待补码');
  if (previousBigBlindSeat === undefined) {
    const value = Math.max(0, Math.min(0.999999999, random()));
    const buttonSeat = alive[Math.floor(value * alive.length)];
    const next = (seat: number) => alive.find((candidate) => candidate > seat) ?? alive[0];
    const smallBlindSeat = alive.length === 2 ? buttonSeat : next(buttonSeat);
    return { buttonSeat, smallBlindSeat, bigBlindSeat: next(smallBlindSeat) };
  }
  const bigBlindSeat = alive.find((seat) => seat > previousBigBlindSeat) ?? alive[0];
  if (alive.length === 2) {
    const buttonSeat = alive.find((seat) => seat !== bigBlindSeat)!;
    return { buttonSeat, smallBlindSeat: buttonSeat, bigBlindSeat };
  }
  const ring = [...seatOrder].sort((a, b) => a - b);
  const previousIndex = ring.indexOf(previousBigBlindSeat);
  const inferredSmallBlind = ring[(previousIndex + ring.length - 1) % ring.length];
  return { buttonSeat: previousSmallBlindSeat ?? inferredSmallBlind, smallBlindSeat: previousBigBlindSeat, bigBlindSeat };
}

/** Browser-owned single-player table. A disposed table can never act again. */
export class HoldemSoloGame {
  readonly playerId = 'solo-self';
  private readonly settings: HoldemSettings;
  private readonly players: HoldemSeatPlayer[];
  private round?: HoldemRound;
  private matchSequence = 1;
  private roundNumber = 0;
  private readonly sessionStats = new SessionStatsLedger();
  private revision = 0;
  private previousBigBlindSeat?: number;
  private previousSmallBlindSeat?: number;
  private history: HoldemRoomState['history'] = [];
  private historySequence = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private timerGeneration = 0;
  private disposed = false;
  private readonly random: () => number;

  constructor(name: string, private readonly onState: (state: HoldemRoomState) => void, private readonly options: HoldemSoloOptions = {}) {
    this.settings = { ...(options.settings ?? DEFAULT_HOLDEM_SETTINGS) };
    this.random = options.random ?? Math.random;
    this.players = [normalizedName(name), ...BOT_NAMES].map((playerName, seat) => ({
      id: seat === 0 ? this.playerId : `solo-bot-${seat}`, name: playerName, seat,
      stack: this.settings.initialStack, totalBuyIn: this.settings.initialStack, rebuyCount: 0, ready: true, connected: true,
    }));
  }

  snapshot(): HoldemRoomState {
    return {
      mode: 'texas-holdem', roomId: `SOLO-${this.matchSequence}`, hostId: this.playerId,
      status: this.round?.status ?? 'waiting', roundNumber: this.roundNumber, revision: this.revision,
      settings: { ...this.settings }, players: this.players.map((player) => ({ ...player })),
      round: this.round?.publicState(this.playerId),
      history: this.history.map((entry) => ({ ...entry })),
      sessionSummary: this.sessionStats.snapshot(this.players),
    };
  }

  start(): HoldemRoomState {
    this.assertOpen();
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局正在进行');
    if (this.players[0].stack === 0) throw new RuleError('NO_CHIPS', '筹码用完，请先补充筹码再开始下一手');
    // Stage bot top-ups so a rejected start never changes balances or buy-in history.
    const toppedUp = this.players.map((player) => player.id !== this.playerId && player.stack === 0
      ? { ...player, stack: this.settings.initialStack, totalBuyIn: player.totalBuyIn + this.settings.initialStack, rebuyCount: player.rebuyCount + 1 }
      : { ...player });
    const alive = toppedUp.filter((player) => player.stack > 0);
    const positions = soloBlindPositions(alive.map((player) => player.seat), this.previousBigBlindSeat, this.previousSmallBlindSeat, this.players.map((player) => player.seat), this.random);
    const round = HoldemRound.start(alive.map(({ id, name, seat, stack }) => ({ id, name, seat, stack })), {
      ...positions, smallBlind: this.settings.smallBlind, bigBlind: this.settings.bigBlind,
      deck: this.options.deck?.() ?? shuffleDeck(createDeck()),
    });
    this.cancelTimer();
    for (let index = 0; index < this.players.length; index++) {
      if (toppedUp[index].rebuyCount !== this.players[index].rebuyCount) {
        Object.assign(this.players[index], toppedUp[index]);
        this.record(`${this.players[index].name} 补充 ${this.settings.initialStack} 筹码`);
      }
    }
    this.round = round;
    this.previousBigBlindSeat = positions.bigBlindSeat;
    this.previousSmallBlindSeat = positions.smallBlindSeat;
    this.roundNumber++;
    this.revision++;
    this.record('本局开始');
    this.syncStacks();
    return this.publishAndSchedule();
  }

  rebuy(): HoldemRoomState {
    this.assertOpen();
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '请等本手结算后再补充筹码');
    const self = this.players[0];
    if (this.round?.status !== 'finished' || self.stack !== 0) throw new RuleError('REBUY_UNAVAILABLE', '本手结算后筹码用完才可补码');
    self.stack = this.settings.initialStack;
    self.totalBuyIn += this.settings.initialStack;
    self.rebuyCount++;
    self.ready = true;
    this.revision++;
    this.record(`${self.name} 补充 ${this.settings.initialStack} 筹码`);
    return this.publishAndSchedule();
  }

  action(action: HoldemAction): HoldemRoomState {
    this.assertOpen();
    this.apply(this.playerId, action);
    return this.publishAndSchedule();
  }

  rename(name: string): HoldemRoomState {
    this.assertOpen();
    const normalized = normalizedName(name);
    this.players[0].name = normalized;
    const participant = this.round?.players.find((player) => player.id === this.playerId);
    if (participant) participant.name = normalized;
    this.revision++;
    return this.publishAndSchedule();
  }

  reset(): HoldemRoomState {
    this.assertOpen();
    this.cancelTimer();
    for (const player of this.players) {
      player.stack = this.settings.initialStack;
      player.totalBuyIn = this.settings.initialStack;
      player.rebuyCount = 0;
      player.ready = true;
    }
    this.round = undefined;
    this.matchSequence++;
    this.roundNumber = 0;
    this.previousBigBlindSeat = undefined;
    this.previousSmallBlindSeat = undefined;
    this.history = [];
    this.historySequence = 0;
    this.revision++;
    this.sessionStats.reset(this.players);
    return this.publishAndSchedule();
  }

  leave(): void { this.dispose(); }
  dispose(): void { this.disposed = true; this.cancelTimer(); }

  private assertOpen() {
    if (this.disposed) throw new RuleError('SOLO_CLOSED', '单机牌局已退出');
  }

  private record(text: string) {
    this.history = [...this.history, { id: ++this.historySequence, round: this.roundNumber, text }].slice(-80);
  }

  private syncStacks() {
    for (const player of this.players) {
      const participant = this.round?.players.find((candidate) => candidate.id === player.id);
      if (participant) player.stack = participant.stack;
    }
    if (this.round?.status === 'finished') {
      this.sessionStats.settle(this.roundNumber, this.round.players.map((player) => ({
        id: player.id, name: player.name, delta: player.roundDelta ?? player.stack - player.startStack,
        won: this.round!.winnerIds.includes(player.id),
      })));
    }
  }

  private apply(playerId: string, action: HoldemAction) {
    if (!this.round || this.round.status !== 'active') throw new RuleError('NO_ACTIVE_ROUND', '当前没有进行中的牌局');
    const actor = this.round.players.find((player) => player.id === playerId);
    const before = actor?.contribution ?? 0;
    this.round.applyAction(playerId, action);
    this.cancelTimer();
    const amount = Math.max(0, (actor?.contribution ?? 0) - before);
    const label = { fold: '弃牌', check: '过牌', call: '跟注', bet: '下注', raise: '加注', 'all-in': '全下' }[action.type];
    this.record(`${actor!.name} ${label}${amount ? ` ${amount} 筹码` : ''}`);
    this.revision++;
    this.syncStacks();
    if (this.snapshot().status === 'finished') this.record('本局结算完成');
  }

  private botView(playerId: string): HoldemBotView {
    const publicRound = this.round!.publicState(playerId);
    const self = publicRound.players.find((player) => player.id === playerId)!;
    return {
      self: { id: self.id, seat: self.seat, cards: self.cards!, stack: self.stack, streetBet: self.streetBet, contribution: self.contribution },
      opponents: publicRound.players.filter((player) => player.id !== playerId).map(({ id, seat, stack, streetBet, contribution, folded, allIn }) => ({ id, seat, stack, streetBet, contribution, folded, allIn })),
      board: publicRound.board, street: publicRound.street, pot: publicRound.pot,
      currentBet: publicRound.currentBet, bigBlind: publicRound.bigBlind, buttonSeat: publicRound.buttonSeat, legal: publicRound.legalActions!,
    };
  }

  private cancelTimer() {
    this.timerGeneration++;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private publishAndSchedule(): HoldemRoomState {
    const state = this.snapshot();
    this.onState(state);
    this.scheduleBot();
    return state;
  }

  private scheduleBot() {
    this.cancelTimer();
    const actorId = this.round?.currentPlayerId;
    if (this.disposed || this.round?.status !== 'active' || !actorId || actorId === this.playerId) return;
    const generation = this.timerGeneration;
    const requested = typeof this.options.delayMs === 'function' ? this.options.delayMs() : this.options.delayMs ?? 800 + this.random() * 600;
    const delay = Number.isFinite(requested) ? Math.max(1, requested) : 1000;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.disposed || generation !== this.timerGeneration || this.round?.currentPlayerId !== actorId) return;
      const view = this.botView(actorId);
      try {
        const action = this.options.decide ? this.options.decide(view) : chooseHoldemBotAction(view, this.random);
        this.apply(actorId, action);
      } catch {
        // A bad custom strategy cannot strand the table or circumvent engine rules.
        const legal = this.round?.legalActions(actorId);
        if (!legal) return;
        this.apply(actorId, { type: legal.canCheck ? 'check' : legal.canCall ? 'call' : 'fold' });
      }
      this.publishAndSchedule();
    }, delay);
  }
}
