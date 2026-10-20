import { randomInt, randomUUID } from 'node:crypto';
import {
  DEFAULT_BASE_BET,
  GameAction,
  GameRound,
  PlayerSnapshot,
  PublicRoundState,
  RuleError,
  SessionStatsLedger,
  type SessionSummary,
} from '@zhajinhua/shared';

export interface RoomPlayer extends PlayerSnapshot {
  connected?: boolean;
  score: number;
  ready: boolean;
  socketId?: string;
}

export interface WaitingRoomState {
  history: Array<{ id: number; round: number; text: string }>;
  roundNumber: number;
  roomId: string;
  hostId: string;
  revision: number;
  starterId: string;
  starterClaimAt?: number;
  sessionSummary: SessionSummary;
  status: 'waiting';
  players: RoomPlayer[];
}

export interface RoomState {
  history: Array<{ id: number; round: number; text: string }>;
  roundNumber: number;
  roomId: string;
  hostId: string;
  revision: number;
  starterId: string;
  starterClaimAt?: number;
  sessionSummary: SessionSummary;
  status: 'waiting' | 'active' | 'finished';
  players: RoomPlayer[];
  round?: PublicRoundState;
}

export class GameRoom {
  readonly id: string;
  hostId: string;
  readonly players: RoomPlayer[] = [];
  round: GameRound | undefined;
  roundNumber = 0;
  revision = 0;
  history: Array<{ id: number; round: number; text: string }> = [];
  private historySequence = 0;
  private record(text: string): void {
    this.history = [...this.history, { id: ++this.historySequence, round: this.roundNumber, text }].slice(-60);
  }
  private previousWinnerId: string | undefined;
  private delegatedStarterId: string | undefined;
  private readonly offlineSince = new Map<string, number>();
  private readonly stats = new SessionStatsLedger();

  constructor(id: string = randomUUID(), hostId: string, hostName: string, private readonly now: () => number = Date.now) {
    this.id = id;
    this.hostId = hostId;
    this.players.push({ id: hostId, name: hostName, score: 0, ready: true });
    this.offlineSince.set(hostId, this.now());
    this.stats.ensurePlayer(this.players[0]);
  }

  get starterId(): string {
    return this.delegatedStarterId ?? (this.round?.status === 'finished' ? this.previousWinnerId ?? this.hostId : this.hostId);
  }

  get starterClaimAt(): number | undefined {
    if (this.round?.status === 'active' || this.players.find((player) => player.id === this.starterId)?.socketId) return undefined;
    const since = this.offlineSince.get(this.starterId);
    return since === undefined ? undefined : since + 30_000;
  }

  transferStart(requesterId: string, targetId: string): void {
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '请在本局结束后交接开局权限');
    if (requesterId !== this.starterId) throw new RuleError('NOT_ROUND_STARTER', '仅当前开局人可以交接权限');
    const requester = this.players.find((player) => player.id === requesterId);
    const target = this.players.find((player) => player.id === targetId);
    if (!requester?.socketId || !target?.socketId) throw new RuleError('PLAYER_OFFLINE', '请选择在线的房间玩家');
    if (requesterId === targetId) throw new RuleError('INVALID_TARGET', '请选择其他在线玩家');
    this.delegatedStarterId = targetId;
    this.revision++;
    this.record(`${requester.name} 将开局权限交给 ${target.name}`);
  }

  claimStart(requesterId: string): void {
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '请在本局结束后接管开局权限');
    const requester = this.players.find((player) => player.id === requesterId);
    if (!requester?.socketId) throw new RuleError('PLAYER_OFFLINE', '仅在线玩家可以接管开局权限');
    const claimAt = this.starterClaimAt;
    if (claimAt === undefined) throw new RuleError('STARTER_ONLINE', '当前开局人在线，无需接管');
    if (this.now() < claimAt) throw new RuleError('STARTER_GRACE_PERIOD', '请稍候，正在等待开局人重连');
    this.delegatedStarterId = requesterId;
    this.revision++;
    this.record(`${requester.name} 接管开局权限`);
  }

  addPlayer(name: string, requestedId?: string): RoomPlayer {
    const existing = requestedId ? this.players.find((player) => player.id === requestedId) : undefined;
    if (existing) {
      if (name) this.renamePlayer(existing.id, name);
      return existing;
    }
    if (this.players.length >= 6) throw new RuleError('ROOM_FULL', 'A room can have at most six players');
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', 'New players must wait until the current round finishes');
    const player: RoomPlayer = { id: randomUUID(), name: name.trim().slice(0, 24) || '玩家', score: 0, ready: false };
    this.players.push(player);
    this.stats.ensurePlayer(player);
    this.offlineSince.set(player.id, this.now());
    this.revision++;
    return player;
  }

  removePlayer(playerId: string): void {
    if (this.round && this.round.status === 'active') throw new RuleError('ROUND_ACTIVE', 'Players cannot leave during an active round');
    const index = this.players.findIndex((player) => player.id === playerId);
    if (index < 0) throw new RuleError('PLAYER_NOT_FOUND', 'Player is not in this room');
    const wasStarter = this.starterId === playerId;
    this.stats.ensurePlayer(this.players[index]);
    this.players.splice(index, 1);
    this.offlineSince.delete(playerId);
    if (this.previousWinnerId === playerId) this.previousWinnerId = undefined;
    if (this.hostId === playerId && this.players[0]) this.hostId = (this.players.find((player) => player.socketId) ?? this.players[0]).id;
    if (this.delegatedStarterId === playerId) this.delegatedStarterId = undefined;
    if (wasStarter && !this.players.find((player) => player.id === this.starterId)?.socketId) {
      this.delegatedStarterId = this.players.find((player) => player.socketId)?.id;
    }
    this.revision++;
  }

  setSocket(playerId: string, socketId: string | undefined): void {
    const player = this.players.find((candidate) => candidate.id === playerId);
    if (player && player.socketId !== socketId) {
      player.socketId = socketId;
      if (socketId) this.offlineSince.delete(playerId);
      else this.offlineSince.set(playerId, this.now());
      this.revision++;
    }
  }

  renamePlayer(playerId: string, name: string): void {
    const player = this.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new RuleError('PLAYER_NOT_FOUND', 'Player is not in this room');
    if (player.name === name) return;
    player.name = name;
    this.stats.ensurePlayer(player);
    const participant = this.round?.players.find((candidate) => candidate.id === playerId);
    if (participant) participant.name = name;
    this.revision++;
  }

  setReady(playerId: string, ready: boolean): void {
    const player = this.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new RuleError('PLAYER_NOT_FOUND', 'Player is not in this room');
    if (player.ready !== ready) { player.ready = ready; this.revision++; }
  }

  startRound(requesterId: string, baseBet = DEFAULT_BASE_BET): GameRound {
    const starterId = this.starterId;
    if (requesterId !== starterId) throw new RuleError('NOT_ROUND_STARTER', this.round ? 'Only the winner can start the next round' : 'Only the host can start the first round');
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', 'A round is already active');
    const participants = this.players.filter((player) => player.socketId);
    if (!participants.some((player) => player.id === requesterId)) throw new RuleError('PLAYER_OFFLINE', '开局人需要在线');
    if (participants.length < 2) throw new RuleError('NOT_ENOUGH_PLAYERS', 'At least two online players are required');
    if (participants.some((player) => !player.ready)) throw new RuleError('NOT_ALL_READY', 'All online players must be ready');
    const seatIds = this.players.map((player) => player.id);
    const winnerSeat = this.previousWinnerId ? seatIds.indexOf(this.previousWinnerId) : -1;
    const first = winnerSeat >= 0
      ? [...seatIds.slice(winnerSeat + 1), ...seatIds.slice(0, winnerSeat + 1)].find((id) => participants.some((player) => player.id === id))
      : participants[randomInt(participants.length)]?.id;
    if (!first) throw new RuleError('INVALID_FIRST_PLAYER', 'Could not determine first player');
    const snapshots: PlayerSnapshot[] = participants.map(({ id, name, score }) => ({ id, name, score }));
    this.round = GameRound.start(snapshots, first, baseBet);
    this.roundNumber += 1;
    this.delegatedStarterId = undefined;
    this.revision++;
    this.record('本局开始');
    this.syncScoresFromRound();
    return this.round;
  }

  applyAction(playerId: string, action: GameAction): ReturnType<GameRound['apply']> {
    if (!this.round) throw new RuleError('NO_ROUND', 'There is no active round');
    const result = this.round.apply(playerId, action);
    this.revision++;
    const name = this.players.find((player) => player.id === playerId)?.name ?? '玩家';
    if (action.type === 'follow') this.record(`${name} 跟注 ${result.charged} 分`);
    if (action.type === 'raise') this.record(`${name} 加注至基础注 ${this.round.baseBet}，投入 ${result.charged} 分`);
    if (action.type === 'fold') this.record(`${name} 弃牌`);
    if (action.type === 'compare') this.record(`${name} 发起${result.compare?.open ? '开牌' : '比牌'}，投入 ${result.charged} 分`);
    this.syncScoresFromRound();
    if (this.round.status === 'finished' && this.round.winnerId) this.previousWinnerId = this.round.winnerId;
    this.recordSettlement();
    return result;
  }

  private recordSettlement(): void {
    if (this.round?.status !== 'finished') return;
    const round = this.round;
    this.stats.settle(this.roundNumber, round.players.map((player) => ({
      id: player.id, name: player.name, won: player.id === round.winnerId,
      delta: (player.id === round.winnerId ? round.lastPot ?? 0 : 0) - player.contribution,
    })));
  }

  /** Keep room-level scores in sync while a round is active as well as after it settles. */
  private syncScoresFromRound(): void {
    if (!this.round) return;
    for (const player of this.players) {
      const roundPlayer = this.round.players.find((candidate) => candidate.id === player.id);
      if (roundPlayer) player.score = roundPlayer.score;
    }
  }

  revealCompareCard(playerId: string, cardIndex: number) {
    if (!this.round) throw new RuleError('NO_ROUND', 'There is no active round');
    const card = this.round.revealCard(playerId, cardIndex);
    this.revision++;
    return card;
  }

  completeCompareReveal(): void {
    if (!this.round?.comparePending) return;
    this.round.completeCompareReveal();
    this.revision++;
    this.syncScoresFromRound();
    if (this.round?.status === 'finished' && this.round.winnerId) this.previousWinnerId = this.round.winnerId;
    this.recordSettlement();
  }

  waitingState(): WaitingRoomState {
    return {
      history: this.history.map((entry) => ({ ...entry })),
      roundNumber: this.roundNumber,
      roomId: this.id,
      hostId: this.hostId,
      revision: this.revision,
      starterId: this.starterId,
      starterClaimAt: this.starterClaimAt,
      sessionSummary: this.stats.snapshot(this.players),
      status: 'waiting',
      players: this.players.map(({ socketId, ...player }) => ({ ...player, connected: Boolean(socketId) })),
    };
  }

  stateFor(viewerId?: string): RoomState {
    return {
      history: this.history.map((entry) => ({ ...entry })),
      roundNumber: this.roundNumber,
      roomId: this.id,
      hostId: this.hostId,
      revision: this.revision,
      starterId: this.starterId,
      starterClaimAt: this.starterClaimAt,
      sessionSummary: this.stats.snapshot(this.players),
      status: this.round?.status === 'active' ? 'active' : this.round ? 'finished' : 'waiting',
      players: this.players.map(({ socketId, ...player }) => ({ ...player, connected: Boolean(socketId) })),
      round: this.round?.publicState(viewerId),
    };
  }

  resetScores(requesterId: string): void {
    if (requesterId !== this.hostId) throw new RuleError('NOT_HOST', 'Only the host can reset scores');
    if (this.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', 'Finish the active round first');
    for (const player of this.players) player.score = 0;
    this.previousWinnerId = undefined;
    this.delegatedStarterId = undefined;
    this.round = undefined;
    this.stats.reset(this.players);
    this.revision++;
  }
}

export class RoomManager {
  readonly rooms = new Map<string, GameRoom>();
  createRoom(name: string): { room: GameRoom; player: RoomPlayer } {
    const playerId = randomUUID();
    const room = new GameRoom(randomUUID().slice(0, 8).toUpperCase(), playerId, name);
    this.rooms.set(room.id, room);
    return { room, player: room.players[0] };
  }
  get(roomId: string): GameRoom {
    const room = this.rooms.get(roomId.toUpperCase());
    if (!room) throw new RuleError('ROOM_NOT_FOUND', 'Room does not exist');
    return room;
  }
  join(roomId: string, name: string, playerId?: string): { room: GameRoom; player: RoomPlayer } {
    const room = this.get(roomId);
    const player = room.addPlayer(name, playerId);
    return { room, player };
  }
}
