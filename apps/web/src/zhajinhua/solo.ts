import { canViewCompareHand, compareForViewer, COMPARE_INTRO_MS, DEFAULT_BASE_BET, GameRound, nextPlayerAfter, RuleError, SessionStatsLedger } from '@zhajinhua/shared';
import type { Card, CompareFinishedEvent, CompareRevealCardEvent, CompareStartEvent, CompareSummary, GameAction, RoomStateEvent } from '@zhajinhua/shared';
import { chooseZhajinhuaBotAction, type ZhajinhuaBotView } from './bot';

export interface ZhajinhuaCompareDuelEvent {
  initiatorId: string;
  targetId: string;
}

export interface ZhajinhuaSoloOptions {
  random?: () => number;
  delayMs?: number | (() => number);
  decide?: (view: ZhajinhuaBotView) => GameAction;
  /** Test fixtures may supply a deck; no strategy ever receives that deck. */
  deck?: () => Card[];
  baseBet?: number;
  /** Public table motion carries participants only, never private comparison data. */
  onCompareDuel?: (event: ZhajinhuaCompareDuelEvent) => void;
  onCompareStart?: (event: CompareStartEvent) => void;
  onCompareRevealCard?: (event: CompareRevealCardEvent) => void;
  onCompareFinished?: (event: CompareFinishedEvent) => void;
}

interface PendingTimer {
  callback: () => void;
  generation: number;
  remaining: number;
  dueAt: number;
  handle?: ReturnType<typeof setTimeout>;
}

const BOT_NAMES = ['青松', '小鹿', '阿诚', '星河'];
const COMPARE_CARD_MS = 650;
const COMPARE_FINISH_MS = 650;
let instanceSequence = 0;

function nameOf(name: string): string {
  const value = name.trim();
  if (!value || value.length > 24) throw new RuleError('INVALID_NAME', '昵称需要 1–24 个字符');
  return value;
}

function copySummary(summary: CompareSummary): CompareSummary {
  return { ...summary, revealOrder: summary.revealOrder.map((step) => ({ ...step })) };
}

/** Browser-owned friend table, using exactly the shared multiplayer rules. */
export class ZhajinhuaSoloGame {
  readonly playerId = 'solo-zjh-self';
  private readonly identity = `${Date.now().toString(36)}-${++instanceSequence}`;
  private matchSequence = 1;
  private readonly players: RoomStateEvent['players'];
  private readonly random: () => number;
  private readonly baseBet: number;
  private round?: GameRound;
  private previousWinnerId?: string;
  private roundNumber = 0;
  private readonly sessionStats = new SessionStatsLedger();
  private history: NonNullable<RoomStateEvent['history']> = [];
  private historySequence = 0;
  private readonly turns = new Map<string, number>();
  private roundTurns = 0;
  private disposed = false;
  private paused = false;
  private generation = 0;
  private timerSequence = 0;
  private botTimer?: number;
  private readonly timers = new Map<number, PendingTimer>();

  constructor(name: string, private readonly onState: (state: RoomStateEvent) => void, private readonly options: ZhajinhuaSoloOptions = {}) {
    this.random = options.random ?? Math.random;
    this.baseBet = options.baseBet ?? DEFAULT_BASE_BET;
    if (!Number.isSafeInteger(this.baseBet) || this.baseBet <= 0) throw new RuleError('INVALID_BASE_BET', '基础注必须是正整数');
    this.players = [nameOf(name), ...BOT_NAMES].map((playerName, seat) => ({
      id: seat === 0 ? this.playerId : `solo-zjh-bot-${seat}`, name: playerName,
      score: 0, ready: true, connected: true,
    }));
  }

  snapshot(): RoomStateEvent {
    const publicRound = this.round?.publicState(this.playerId);
    const round = publicRound ? {
      ...publicRound,
      lastCompare: publicRound.lastCompare ? copySummary(publicRound.lastCompare) : undefined,
      players: publicRound.players.map((player) => ({ ...player, cards: player.cards?.map((card) => card ? { ...card } : null) })),
    } : undefined;
    return {
      roomId: `SOLO-ZJH-${this.identity}-${this.matchSequence}`, hostId: this.playerId,
      status: this.round?.status ?? 'waiting', roundNumber: this.roundNumber,
      players: this.players.map((player) => ({ ...player })),
      round, history: this.history.map((entry) => ({ ...entry })),
      sessionSummary: this.sessionStats.snapshot(this.players),
    };
  }

  start(): RoomStateEvent {
    this.assertRunning();
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局正在进行');
    const ids = this.players.map((player) => player.id);
    const value = this.random();
    const first = this.previousWinnerId ? nextPlayerAfter(ids, this.previousWinnerId)! : ids[Math.floor((Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : 0.5) * ids.length)];
    // Build first: a bad fixture cannot erase timers, balances or round history.
    const round = GameRound.start(this.players.map(({ id, name, score }) => ({ id, name, score })), first, this.baseBet, this.options.deck?.());
    this.cancelTimers();
    this.round = round;
    this.roundNumber++;
    this.roundTurns = 0;
    this.turns.clear();
    this.record('本局开始');
    this.syncScores();
    return this.publishAndSchedule();
  }

  action(action: GameAction): RoomStateEvent {
    this.assertRunning();
    const result = this.apply(this.playerId, action);
    const state = this.publishAndSchedule();
    if (result.compare) this.scheduleCompare(result.compare);
    return state;
  }

  rename(name: string): RoomStateEvent {
    this.assertOpen();
    const normalized = nameOf(name);
    this.players[0].name = normalized;
    const participant = this.round?.players.find((player) => player.id === this.playerId);
    if (participant) participant.name = normalized;
    return this.publishAndSchedule();
  }

  reset(): RoomStateEvent {
    this.assertOpen();
    this.cancelTimers();
    for (const player of this.players) player.score = 0;
    this.round = undefined;
    this.previousWinnerId = undefined;
    this.roundNumber = 0;
    this.roundTurns = 0;
    this.turns.clear();
    this.history = [];
    this.historySequence = 0;
    this.matchSequence++;
    this.sessionStats.reset(this.players);
    return this.publishAndSchedule();
  }

  /** Background tabs keep their current comparison and thinking delays. */
  setPaused(paused: boolean): void {
    this.assertOpen();
    if (paused === this.paused) return;
    this.paused = paused;
    for (const [id, timer] of this.timers) {
      if (paused) {
        if (timer.handle !== undefined) clearTimeout(timer.handle);
        timer.handle = undefined;
        timer.remaining = Math.max(0, timer.dueAt - Date.now());
      } else this.armTimer(id, timer);
    }
  }

  leave(): void { this.dispose(); }
  dispose(): void { this.disposed = true; this.cancelTimers(); }

  private assertOpen(): void {
    if (this.disposed) throw new RuleError('SOLO_CLOSED', '单机牌局已退出');
  }

  private assertRunning(): void {
    this.assertOpen();
    if (this.paused) throw new RuleError('SOLO_PAUSED', '牌局已暂停，请回到页面后继续');
  }

  private record(text: string): void {
    this.history = [...this.history, { id: ++this.historySequence, round: this.roundNumber, text }].slice(-60);
  }

  private syncScores(): void {
    for (const player of this.players) {
      const participant = this.round?.players.find((candidate) => candidate.id === player.id);
      if (participant) player.score = participant.score;
    }
    if (this.round?.status === 'finished' && !this.round.comparePending && this.round.winnerId) {
      this.previousWinnerId = this.round.winnerId;
      this.sessionStats.settle(this.roundNumber, this.round.players.map((player) => ({
        id: player.id, name: player.name, won: player.id === this.round!.winnerId,
        delta: (player.id === this.round!.winnerId ? this.round!.lastPot ?? 0 : 0) - player.contribution,
      })));
    }
  }

  private apply(playerId: string, action: GameAction): ReturnType<GameRound['apply']> {
    if (!this.round) throw new RuleError('NO_ROUND', '当前没有进行中的牌局');
    const result = this.round.apply(playerId, action);
    // Invalid requests never cancel work or emit a comparison event.
    if (action.type !== 'see') {
      this.roundTurns++;
      this.turns.set(playerId, (this.turns.get(playerId) ?? 0) + 1);
    }
    const player = this.players.find((candidate) => candidate.id === playerId)!;
    if (action.type === 'follow') this.record(`${player.name} 跟注 ${result.charged} 分`);
    if (action.type === 'raise') this.record(`${player.name} 加注至基础注 ${this.round.baseBet}，投入 ${result.charged} 分`);
    if (action.type === 'fold') this.record(`${player.name} 弃牌`);
    if (action.type === 'compare') this.record(`${player.name} 发起${result.compare?.open ? '开牌' : '比牌'}，投入 ${result.charged} 分`);
    this.syncScores();
    return result;
  }

  private publishAndSchedule(): RoomStateEvent {
    const state = this.snapshot();
    this.onState(state);
    this.scheduleBot();
    return state;
  }

  private botView(playerId: string): ZhajinhuaBotView {
    const publicRound = this.round!.publicState(playerId);
    const self = publicRound.players.find((player) => player.id === playerId)!;
    const visible = self.cards?.filter((card): card is Card => Boolean(card));
    return {
      self: { id: self.id, seen: self.seen, score: self.score, contribution: self.contribution, cards: visible?.length === 3 ? visible.map((card) => ({ ...card })) : undefined },
      opponents: publicRound.players.filter((player) => player.id !== playerId).map(({ id, seen, folded, score, contribution }) => ({ id, seen, folded, score, contribution })),
      baseBet: publicRound.baseBet, initialBaseBet: this.baseBet, pot: publicRound.pot,
      turnsTaken: this.turns.get(playerId) ?? 0, roundTurns: this.roundTurns,
    };
  }

  private scheduleBot(): void {
    this.cancelTimer(this.botTimer);
    this.botTimer = undefined;
    const actorId = this.round?.currentPlayerId;
    if (this.disposed || this.round?.status !== 'active' || this.round.comparePending || !actorId || actorId === this.playerId) return;
    const round = this.round;
    const requested = typeof this.options.delayMs === 'function' ? this.options.delayMs() : this.options.delayMs ?? 800 + this.random() * 600;
    this.botTimer = this.scheduleTimer(Number.isFinite(requested) ? Math.max(1, requested) : 1000, () => {
      this.botTimer = undefined;
      if (this.round !== round || round.status !== 'active' || round.comparePending || round.currentPlayerId !== actorId) return;
      const view = this.botView(actorId);
      let result: ReturnType<GameRound['apply']>;
      try {
        const action = this.options.decide ? this.options.decide(view) : chooseZhajinhuaBotAction(view, this.random);
        result = this.apply(actorId, action);
      } catch {
        // Invalid custom strategies cannot strand the table or bypass rules.
        const target = round.players.find((player) => player.id !== actorId && !player.folded);
        result = this.apply(actorId, target ? { type: 'compare', targetId: target.id } : { type: 'fold' });
      }
      this.publishAndSchedule();
      if (result.compare) this.scheduleCompare(result.compare);
    });
  }

  private scheduleCompare(summary: CompareSummary): void {
    const round = this.round;
    if (this.disposed || !round?.comparePending || round.lastCompare !== summary) return;
    this.options.onCompareDuel?.({ initiatorId: summary.initiatorId, targetId: summary.targetId });
    if (this.disposed || this.round !== round) return;
    const viewerSummary = compareForViewer(summary, this.playerId);
    if (viewerSummary) {
      const visibleCards = Object.fromEntries([summary.initiatorId, summary.targetId]
        .map((id) => round.players.find((player) => player.id === id))
        .filter((player): player is NonNullable<typeof player> => Boolean(player?.seen && canViewCompareHand(summary, this.playerId, player.id)))
        .map((player) => [player.id, player.cards.map((card) => ({ ...card }))]));
      this.options.onCompareStart?.({ ...copySummary(viewerSummary), visibleCards });
    }
    if (this.disposed || this.round !== round) return;
    const complete = () => {
      if (this.round !== round || !round.comparePending) return;
      round.completeCompareReveal();
      this.syncScores();
      this.publishAndSchedule();
      if (viewerSummary && !this.disposed && this.round === round) this.options.onCompareFinished?.({ winnerId: summary.winnerId, loserId: summary.loserId });
    };
    if (summary.revealOrder.length === 0) {
      this.scheduleTimer(COMPARE_INTRO_MS + COMPARE_FINISH_MS, complete);
      return;
    }
    summary.revealOrder.forEach((step, index) => {
      this.scheduleTimer(COMPARE_INTRO_MS + (index + 1) * COMPARE_CARD_MS, () => {
        if (this.round !== round || !round.comparePending) return;
        const card = round.revealCard(step.playerId, step.cardIndex);
        if (viewerSummary && canViewCompareHand(summary, this.playerId, step.playerId)) {
          const viewerIndex = viewerSummary.revealOrder.findIndex((visibleStep) => visibleStep.playerId === step.playerId && visibleStep.cardIndex === step.cardIndex);
          if (viewerIndex >= 0) this.options.onCompareRevealCard?.({ ...card, ...step, sequence: viewerIndex + 1, total: viewerSummary.revealOrder.length });
        }
        if (this.disposed || this.round !== round) return;
        this.onState(this.snapshot());
        if (!this.disposed && this.round === round && index === summary.revealOrder.length - 1) this.scheduleTimer(COMPARE_FINISH_MS, complete);
      });
    });
  }

  private scheduleTimer(delay: number, callback: () => void): number {
    const id = ++this.timerSequence;
    const timer: PendingTimer = { callback, generation: this.generation, remaining: delay, dueAt: Date.now() + delay };
    this.timers.set(id, timer);
    if (!this.paused) this.armTimer(id, timer);
    return id;
  }

  private armTimer(id: number, timer: PendingTimer): void {
    timer.dueAt = Date.now() + timer.remaining;
    timer.handle = setTimeout(() => {
      this.timers.delete(id);
      if (this.disposed || this.paused || timer.generation !== this.generation) return;
      timer.callback();
    }, timer.remaining);
  }

  private cancelTimer(id?: number): void {
    if (id === undefined) return;
    const timer = this.timers.get(id);
    if (timer?.handle !== undefined) clearTimeout(timer.handle);
    this.timers.delete(id);
  }

  private cancelTimers(): void {
    this.generation++;
    for (const timer of this.timers.values()) if (timer.handle !== undefined) clearTimeout(timer.handle);
    this.timers.clear();
    this.botTimer = undefined;
  }
}
