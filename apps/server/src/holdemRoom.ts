import { randomInt, randomUUID } from 'node:crypto';
import { createDeck, DEFAULT_HOLDEM_SETTINGS, HoldemRound, RuleError, SessionStatsLedger } from '@zhajinhua/shared';
import type { HoldemAction, HoldemRoomState, HoldemSeatPlayer, HoldemSettings } from '@zhajinhua/shared';

export interface HoldemRoomPlayer extends HoldemSeatPlayer { socketId?: string; resumeToken: string }

export function validateHoldemSettings(value?: unknown): HoldemSettings {
  if (value === undefined) return { ...DEFAULT_HOLDEM_SETTINGS };
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RuleError('INVALID_SETTINGS', '无效的德州房间设置');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['initialStack', 'smallBlind', 'bigBlind'].includes(key))) throw new RuleError('INVALID_SETTINGS', '房间设置包含未知字段');
  const settings = { ...DEFAULT_HOLDEM_SETTINGS, ...input } as HoldemSettings;
  if (![settings.initialStack, settings.smallBlind, settings.bigBlind].every((number) => Number.isSafeInteger(number) && number > 0 && number <= 1_000_000)
    || settings.smallBlind >= settings.bigBlind || settings.bigBlind > settings.initialStack) throw new RuleError('INVALID_SETTINGS', '筹码和盲注需为正整数，且小盲小于大盲、大盲不超过初始筹码');
  return settings;
}

/** Advance the previous blinds; skipped/eliminated UTG seats must not erase a live small blind. */
export function holdemBlindPositions(seats: number[], previousBigBlindSeat?: number, seatOrder?: number[], previousSmallBlindSeat?: number) {
  const alive = [...seats].sort((a, b) => a - b);
  if (alive.length < 2) throw new RuleError('NOT_ENOUGH_PLAYERS', '至少需要两位有筹码的玩家');
  if (previousBigBlindSeat === undefined) {
    const buttonSeat = alive[randomInt(alive.length)];
    const next = (seat: number) => alive.find((candidate) => candidate > seat) ?? alive[0];
    const smallBlindSeat = alive.length === 2 ? buttonSeat : next(buttonSeat);
    return { buttonSeat, smallBlindSeat, bigBlindSeat: next(smallBlindSeat) };
  }
  const bigBlindSeat = alive.find((seat) => seat > previousBigBlindSeat) ?? alive[0];
  if (alive.length === 2) {
    const buttonSeat = alive.find((seat) => seat !== bigBlindSeat)!;
    return { buttonSeat, smallBlindSeat: buttonSeat, bigBlindSeat };
  }
  // The previous BB becomes the SB, even if that player has been eliminated.
  // The previous SB becomes the button. Inferring it from the new BB would skip
  // a live player's SB/button whenever one or more intervening UTG seats bust.
  const ring = [...(seatOrder ?? alive)].sort((a, b) => a - b);
  const previousIndex = ring.indexOf(previousBigBlindSeat);
  const inferredPreviousSmallBlind = previousIndex >= 0
    ? ring[(previousIndex + ring.length - 1) % ring.length]
    : [...ring].reverse().find((seat) => seat < previousBigBlindSeat) ?? ring[ring.length - 1];
  return { buttonSeat: previousSmallBlindSeat ?? inferredPreviousSmallBlind, smallBlindSeat: previousBigBlindSeat, bigBlindSeat };
}

function secureDeck() {
  const deck = createDeck();
  for (let index = deck.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [deck[index], deck[other]] = [deck[other], deck[index]];
  }
  return deck;
}

export class HoldemRoom {
  readonly players: HoldemRoomPlayer[] = [];
  readonly settings: HoldemSettings;
  round?: HoldemRound;
  roundNumber = 0;
  revision = 0;
  history: HoldemRoomState['history'] = [];
  private historySequence = 0;
  private previousBigBlindSeat?: number;
  private previousSmallBlindSeat?: number;
  private previousBigBlindId?: string;
  private tournamentSeats?: number[];
  private readonly offlineSince = new Map<string, number>();
  private readonly stats = new SessionStatsLedger();
  constructor(readonly id: string, public hostId: string, name: string, settings?: unknown, private readonly now: () => number = Date.now) {
    this.settings = validateHoldemSettings(settings);
    this.players.push({ id: hostId, name, seat: 0, stack: this.settings.initialStack, totalBuyIn: this.settings.initialStack, rebuyCount: 0, ready: true, connected: false, resumeToken: randomUUID() });
    this.offlineSince.set(hostId, this.now()); this.stats.ensurePlayer(this.players[0]);
  }
  get status(): HoldemRoomState['status'] { return this.round?.status === 'active' ? 'active' : this.round ? 'finished' : 'waiting'; }
  get starterId(): string { return this.hostId; }
  get starterClaimAt(): number | undefined {
    if (this.status === 'active' || this.players.find((player) => player.id === this.hostId)?.connected) return undefined;
    const since = this.offlineSince.get(this.hostId);
    return since === undefined ? undefined : since + 30_000;
  }
  transferStart(requesterId: string, targetId: string) {
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '请在本局结束后交接房主');
    if (requesterId !== this.hostId) throw new RuleError('NOT_HOST', '仅房主可以交接开局权限');
    const requester = this.player(requesterId), target = this.player(targetId);
    if (!requester.connected || !target.connected) throw new RuleError('PLAYER_OFFLINE', '请选择在线的房间玩家');
    if (requesterId === targetId) throw new RuleError('INVALID_TARGET', '请选择其他在线玩家');
    this.hostId = targetId; this.revision++; this.record(`${requester.name} 将房主交给 ${target.name}`);
  }
  claimStart(requesterId: string) {
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '请在本局结束后接管房主');
    const requester = this.player(requesterId);
    if (!requester.connected) throw new RuleError('PLAYER_OFFLINE', '仅在线玩家可以接管开局权限');
    const claimAt = this.starterClaimAt;
    if (claimAt === undefined) throw new RuleError('STARTER_ONLINE', '当前房主在线，无需接管');
    if (this.now() < claimAt) throw new RuleError('STARTER_GRACE_PERIOD', '请稍候，正在等待房主重连');
    this.hostId = requesterId; this.revision++; this.record(`${requester.name} 接管房主`);
  }
  private record(text: string) { this.history = [...this.history, { id: ++this.historySequence, round: this.roundNumber, text }].slice(-80); }
  player(id: string) {
    const player = this.players.find((candidate) => candidate.id === id);
    if (!player) throw new RuleError('PLAYER_NOT_FOUND', '玩家不在此房间');
    return player;
  }
  addPlayer(name: string) {
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '请等待本手结算后再加入');
    if (this.players.length >= 6) throw new RuleError('ROOM_FULL', '房间最多六位玩家');
    const seat = [0, 1, 2, 3, 4, 5].find((candidate) => !this.players.some((player) => player.seat === candidate))!;
    const player: HoldemRoomPlayer = { id: randomUUID(), name, seat, stack: this.settings.initialStack, totalBuyIn: this.settings.initialStack, rebuyCount: 0, ready: false, connected: false, resumeToken: randomUUID() };
    this.players.push(player); this.offlineSince.set(player.id, this.now()); this.stats.ensurePlayer(player); this.revision++;
    return player;
  }
  setSocket(id: string, socketId?: string) {
    const player = this.player(id);
    if (player.socketId === socketId) return;
    player.socketId = socketId; player.connected = Boolean(socketId);
    if (socketId) this.offlineSince.delete(id); else this.offlineSince.set(id, this.now());
    this.revision++;
  }
  setReady(id: string, ready: boolean) {
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局进行中');
    const player = this.player(id);
    if (player.stack <= 0) throw new RuleError('NO_CHIPS', '筹码已用完，请在本手结算后补充筹码');
    if (player.ready !== ready) { player.ready = ready; this.revision++; }
  }
  rename(id: string, name: string) {
    const player = this.player(id);
    if (player.name === name) return;
    player.name = name; this.stats.ensurePlayer(player);
    const participant = this.round?.players.find((player) => player.id === id);
    if (participant) participant.name = name;
    this.revision++;
  }
  removePlayer(id: string) {
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '请在本局结束后退出房间');
    const index = this.players.findIndex((player) => player.id === id);
    if (index < 0) throw new RuleError('PLAYER_NOT_FOUND', '玩家不在此房间');
    this.stats.ensurePlayer(this.players[index]); this.players.splice(index, 1); this.offlineSince.delete(id);
    if (this.hostId === id && this.players.length) this.hostId = (this.players.find((player) => player.connected) ?? this.players[0]).id;
    this.revision++;
  }
  startRound(requesterId: string) {
    if (requesterId !== this.hostId) throw new RuleError('NOT_HOST', '仅房主可以开局');
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局正在进行');
    const alive = this.players.filter((player) => player.stack > 0 && player.connected);
    if (!this.player(requesterId).connected) throw new RuleError('PLAYER_OFFLINE', '房主需要在线');
    if (alive.length < 2) throw new RuleError('NOT_ENOUGH_PLAYERS', '至少需要两位有筹码的玩家，请等待其他玩家补充筹码并准备');
    if (alive.some((player) => !player.ready)) throw new RuleError('NOT_ALL_READY', '所有在线且有筹码的玩家需要准备');
    const seats = alive.map((player) => player.seat).sort((a, b) => a - b);
    const positions = holdemBlindPositions(seats, this.previousBigBlindSeat, this.tournamentSeats, this.previousSmallBlindSeat);
    // A replacement must not inherit a departed player's small-blind obligation.
    // Keep the physical rotation, passing an empty seat only to the hand engine.
    const smallBlindOccupant = alive.find((player) => player.seat === positions.smallBlindSeat);
    const replacementAtDeadSmallBlind = alive.length > 2 && this.previousBigBlindId !== undefined
      && positions.smallBlindSeat === this.previousBigBlindSeat && smallBlindOccupant && smallBlindOccupant.id !== this.previousBigBlindId;
    const round = HoldemRound.start(alive.map(({ id, name, seat, stack }) => ({ id, name, seat, stack })), { ...positions, smallBlindSeat: replacementAtDeadSmallBlind ? 6 : positions.smallBlindSeat, smallBlind: this.settings.smallBlind, bigBlind: this.settings.bigBlind, deck: secureDeck() });
    this.round = round; this.previousBigBlindSeat = positions.bigBlindSeat; this.previousSmallBlindSeat = positions.smallBlindSeat; this.previousBigBlindId = round.bigBlindId; this.tournamentSeats = [...new Set([...(this.tournamentSeats ?? []), ...seats])].sort((a, b) => a - b);
    this.roundNumber++; this.revision++;
    this.record('本局开始'); this.syncStacks();
    if (round.status === 'finished') this.finishRound();
    return round;
  }
  applyAction(playerId: string, action: HoldemAction, revision: number, roundNumber: number) {
    if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(roundNumber) || revision !== this.revision || roundNumber !== this.roundNumber) throw new RuleError('STALE_ACTION', '牌局状态已更新，请按最新状态操作');
    if (!this.round || this.status !== 'active') throw new RuleError('NO_ACTIVE_ROUND', '当前没有进行中的牌局');
    const player = this.player(playerId), before = this.round.players.find((candidate) => candidate.id === playerId)?.contribution ?? 0;
    this.round.applyAction(playerId, action);
    const after = this.round.players.find((candidate) => candidate.id === playerId)?.contribution ?? 0;
    const amount = Math.max(0, after - before);
    const label = { fold: '弃牌', check: '过牌', call: '跟注', bet: '下注', raise: '加注', 'all-in': '全下' }[action.type];
    this.record(`${player.name} ${label}${amount ? ` ${amount} 筹码` : ''}`);
    this.revision++; this.syncStacks();
    if (this.round.status === 'finished') this.finishRound();
  }
  private syncStacks() { for (const player of this.players) { const participant = this.round?.players.find((candidate) => candidate.id === player.id); if (participant) player.stack = participant.stack; } }
  private finishRound() {
    this.syncStacks();
    if (this.round?.status === 'finished') this.stats.settle(this.roundNumber, this.round.players.map((player) => ({ id: player.id, name: player.name, delta: player.stack - player.startStack, won: this.round!.winnerIds.includes(player.id) })));
    for (const player of this.players) player.ready = false;
    this.record('本局结算完成');
  }
  rebuy(playerId: string, revision: number, roundNumber: number) {
    if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(roundNumber) || revision !== this.revision || roundNumber !== this.roundNumber) throw new RuleError('STALE_ACTION', '牌局状态已更新，请按最新状态操作');
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '请等待本手结算后再补充筹码');
    if (this.status !== 'finished') throw new RuleError('NO_FINISHED_ROUND', '本手结算后才能补充筹码');
    const player = this.player(playerId);
    if (player.stack !== 0) throw new RuleError('REBUY_NOT_AVAILABLE', '仅筹码用完的玩家可以补充筹码');
    const totalBuyIn = player.totalBuyIn + this.settings.initialStack;
    const rebuyCount = player.rebuyCount + 1;
    if (!Number.isSafeInteger(totalBuyIn) || !Number.isSafeInteger(rebuyCount)) throw new RuleError('REBUY_LIMIT', '补充筹码记录已达到上限，请由房主重开整场');
    // Credit the room account only: the completed hand remains an immutable
    // settlement, including its zero stack, payout, cards and round delta.
    player.stack = this.settings.initialStack; player.totalBuyIn = totalBuyIn; player.rebuyCount = rebuyCount; player.ready = false;
    this.stats.ensurePlayer(player);
    this.revision++; this.record(`${player.name} 补充 ${this.settings.initialStack} 筹码`);
  }
  reset(requesterId: string) {
    if (requesterId !== this.hostId) throw new RuleError('NOT_HOST', '仅房主可以重开比赛');
    if (this.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局结束后才能重开比赛');
    for (const player of this.players) { player.stack = this.settings.initialStack; player.totalBuyIn = this.settings.initialStack; player.rebuyCount = 0; player.ready = false; }
    this.round = undefined; this.previousBigBlindSeat = undefined; this.previousSmallBlindSeat = undefined; this.previousBigBlindId = undefined; this.tournamentSeats = undefined; this.roundNumber = 0; this.history = []; this.stats.reset(this.players); this.revision++;
  }
  stateFor(viewerId?: string): HoldemRoomState {
    return { mode: 'texas-holdem', roomId: this.id, hostId: this.hostId, starterId: this.starterId, starterClaimAt: this.starterClaimAt, sessionSummary: this.stats.snapshot(this.players), status: this.status, roundNumber: this.roundNumber, revision: this.revision, settings: { ...this.settings }, players: this.players.map(({ resumeToken: _token, socketId: _socket, ...player }) => ({ ...player })), round: this.round?.publicState(viewerId), history: this.history.map((entry) => ({ ...entry })) };
  }
}

export class HoldemRoomManager {
  readonly rooms = new Map<string, HoldemRoom>();
  createRoom(name: string, settings?: unknown) {
    let id: string;
    do { id = randomUUID().slice(0, 8).toUpperCase(); } while (this.rooms.has(id));
    const room = new HoldemRoom(id, randomUUID(), name, settings);
    this.rooms.set(id, room); return { room, player: room.players[0] };
  }
  get(id: string) { const room = this.rooms.get(id.toUpperCase()); if (!room) throw new RuleError('ROOM_NOT_FOUND', '德州房间不存在'); return room; }
}
