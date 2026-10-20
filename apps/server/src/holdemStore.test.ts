import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HoldemRoomState } from '@zhajinhua/shared';

vi.mock('../../web/src/audio/sound', () => ({ playSound: vi.fn(), stopTransientSounds: vi.fn() }));
vi.mock('../../web/src/store/gameStore', () => ({ useGameStore: { setState: vi.fn(), getState: () => ({ disconnect: vi.fn(), connect: vi.fn() }) } }));
const transport = vi.hoisted(() => ({
  handlers: {} as Record<string, (...args: any[]) => any>, calls: [] as Array<{ event: string; payload: any; resolve: (result: any) => void; reject: (error: Error) => void }>,
  connected: true, options: undefined as any, url: '', timeouts: [] as number[],
}));
vi.mock('../../web/node_modules/socket.io-client/build/esm-debug/index.js', () => ({ io: (url: string, options: any) => {
  transport.url = url; transport.options = options;
  return {
    auth: options.auth, get connected() { return transport.connected; }, connect: vi.fn(), disconnect: vi.fn(), removeAllListeners: vi.fn(),
    on: (event: string, callback: (...args: any[]) => any) => { transport.handlers[event] = callback; },
    timeout(ms: number) { transport.timeouts.push(ms); return this; },
    emitWithAck: (event: string, payload: any) => new Promise((resolve, reject) => transport.calls.push({ event, payload, resolve, reject })),
  };
} }));
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear() };
}
const local = storage(), session = storage();
vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', session);
vi.stubGlobal('window', { location: { origin: 'http://localhost:3000' } });
vi.stubGlobal('document', { hidden: false });
vi.stubEnv('VITE_SOCKET_URL', 'http://localhost:3000');
const { useHoldemStore, readHoldemSession } = await import('../../web/src/store/holdemStore');
const { playSound } = await import('../../web/src/audio/sound');
const recovery = { roomId: 'TEXAS001', playerId: 'self', resumeToken: 'private-token', name: '自己' };
function room(revision = 1): HoldemRoomState {
  return {
    mode: 'texas-holdem', roomId: 'TEXAS001', hostId: 'self', status: 'active', roundNumber: 1, revision,
    settings: { initialStack: 2000, smallBlind: 10, bigBlind: 20 }, history: [],
    players: [{ id: 'self', name: '自己', seat: 0, stack: 1990, ready: true, connected: true, totalBuyIn: 2000, rebuyCount: 0 }],
    round: { status: 'active', street: 'preflop', buttonSeat: 0, smallBlindId: 'self', bigBlindId: 'other', currentPlayerId: 'self', smallBlind: 10, bigBlind: 20, board: [], pot: 30, currentBet: 20, minRaiseTo: 40, players: [], winnerIds: [], pots: [], showdown: false },
  };
}
beforeEach(async () => {
  useHoldemStore.getState().disconnect(); local.clear(); session.clear();
  transport.calls = []; transport.timeouts = []; transport.handlers = {}; transport.connected = true;
  useHoldemStore.setState({ state: undefined, playerId: undefined, pending: false, error: undefined });
  useHoldemStore.getState().connect(); await transport.handlers.connect();
  vi.clearAllMocks();
});

describe('holdem client identity and confirmed actions', () => {
  it('plays solo without a server request and preserves the online recovery identity', async () => {
    local.setItem('friends-holdem-room-session', JSON.stringify(recovery));
    const saved = local.getItem('friends-holdem-room-session');
    await useHoldemStore.getState().startSolo('练习玩家');
    const current = useHoldemStore.getState();
    const originalRoomId = current.state!.roomId;
    const soloEpoch = current.presentationEpoch;
    expect(current.playMode).toBe('solo');
    expect(current.connectionStatus).toBe('connected');
    expect(current.state).toMatchObject({ status: 'active', hostId: 'solo-self', roundNumber: 1 });
    expect(current.state!.players).toHaveLength(5);
    expect(current.playerId).toBe('solo-self');
    expect(transport.calls).toHaveLength(0);
    expect(local.getItem('friends-holdem-room-session')).toBe(saved);
    await current.rename('新练习昵称');
    expect(useHoldemStore.getState().state!.players[0].name).toBe('新练习昵称');
    await current.reset();
    expect(useHoldemStore.getState().state!.roundNumber).toBe(1);
    expect(useHoldemStore.getState().state!.roomId).not.toBe(originalRoomId);
    expect(useHoldemStore.getState().presentationEpoch).toBeGreaterThan(soloEpoch);
    expect(local.getItem('friends-holdem-room-session')).toBe(saved);
    await current.leave();
    expect(useHoldemStore.getState().state).toBeUndefined();
    expect(useHoldemStore.getState().playMode).toBe('online');
    expect(local.getItem('friends-holdem-room-session')).toBe(saved);
    expect(transport.calls).toHaveLength(0);
  });
  it('disposes solo timers when disconnected and rejects a new table over an existing one', async () => {
    await useHoldemStore.getState().startSolo('练习玩家');
    await expect(useHoldemStore.getState().startSolo('第二桌')).rejects.toThrow('先退出');
    useHoldemStore.getState().disconnect();
    expect(useHoldemStore.getState().state).toBeUndefined();
    expect(useHoldemStore.getState().playMode).toBe('online');
    await expect(useHoldemStore.getState().action({ type: 'check' })).rejects.toThrow('没有进行');
  });
  it('uses a separate namespace and recovery key, sharing only the access token', async () => {
    useHoldemStore.getState().disconnect();
    local.setItem('zhajinhua-access-token', 'authorized-token');
    local.setItem('zhajinhua-room-session', JSON.stringify({ ...recovery, roomId: 'ZJH00001' }));
    useHoldemStore.getState().connect(); await transport.handlers.connect();
    expect(transport.url).toBe('http://localhost:3000/holdem');
    const authPayload = vi.fn();
    transport.options.auth(authPayload);
    expect(authPayload).toHaveBeenCalledWith({ accessToken: 'authorized-token' });
    expect(transport.calls).toHaveLength(0);
    const created = useHoldemStore.getState().createRoom('自己');
    transport.calls[0].resolve({ ok: true, ...recovery, state: room() }); await created;
    expect(readHoldemSession()).toEqual(recovery);
    expect(JSON.parse(local.getItem('zhajinhua-room-session')!).roomId).toBe('ZJH00001');
  });
  it('reads a late root authorization token at the namespace handshake rather than at socket creation', () => {
    useHoldemStore.getState().disconnect();
    local.removeItem('zhajinhua-access-token');
    useHoldemStore.getState().connect();
    const handshake = transport.options.auth;
    expect(typeof handshake).toBe('function');
    local.setItem('zhajinhua-access-token', 'late-authorized-token');
    const payload = vi.fn();
    handshake(payload);
    expect(payload).toHaveBeenCalledWith({ accessToken: 'late-authorized-token' });
  });
  it('locks duplicate wagers and includes the authoritative hand and revision', async () => {
    useHoldemStore.setState({ state: room(7), playerId: 'self' });
    const first = useHoldemStore.getState().action({ type: 'raise', to: 40 });
    await expect(useHoldemStore.getState().action({ type: 'raise', to: 40 })).rejects.toThrow('正在确认');
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toMatchObject({ event: 'game:action', payload: { action: { type: 'raise', to: 40 }, revision: 7, roundNumber: 1 } });
    expect(useHoldemStore.getState().state!.players[0].stack).toBe(1990);
    transport.calls[0].resolve({ ok: true, state: room(8) }); await first;
    expect(useHoldemStore.getState().pending).toBe(false);
  });
  it('adopts the server state on rejection and rejects older late snapshots', async () => {
    useHoldemStore.setState({ state: room(2) });
    const epoch = useHoldemStore.getState().presentationEpoch;
    const wager = useHoldemStore.getState().action({ type: 'call' });
    transport.calls[0].resolve({ ok: false, error: { code: 'STALE_ACTION', message: '状态已更新' }, state: room(4) });
    await expect(wager).rejects.toThrow('状态已更新');
    transport.handlers['room:state'](room(3));
    expect(useHoldemStore.getState().state!.revision).toBe(4);
    expect(useHoldemStore.getState().presentationEpoch).toBe(epoch + 1);
    expect(useHoldemStore.getState().pending).toBe(false);
  });
  it('never repeats uncertain timed-out actions', async () => {
    useHoldemStore.setState({ state: room() });
    const wager = useHoldemStore.getState().action({ type: 'all-in' });
    transport.calls[0].reject(new Error('operation timed out'));
    await expect(wager).rejects.toThrow('不会自动重复下注');
    expect(transport.calls).toHaveLength(1); expect(transport.timeouts).toEqual([8000]);
    expect(useHoldemStore.getState().state!.players[0].stack).toBe(1990);
  });
  it('credits a rebuy only after confirmation and locks duplicate requests', async () => {
    const busted = room(7);
    busted.status = 'finished'; busted.round!.status = 'finished';
    busted.players[0].stack = 0; busted.players[0].ready = false;
    useHoldemStore.setState({ state: busted, playerId: 'self' });
    const rebuy = useHoldemStore.getState().rebuy();
    await expect(useHoldemStore.getState().rebuy()).rejects.toThrow('正在确认');
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toMatchObject({ event: 'room:rebuy', payload: { revision: 7, roundNumber: 1 } });
    expect(useHoldemStore.getState().state).toBe(busted);
    const replenished = structuredClone(busted);
    replenished.revision++;
    Object.assign(replenished.players[0], { stack: 2000, totalBuyIn: 4000, rebuyCount: 1 });
    transport.handlers['room:state'](replenished);
    transport.calls[0].resolve({ ok: true, state: structuredClone(replenished) });
    await rebuy;
    expect(useHoldemStore.getState().state).toBe(replenished);
    expect(replenished.players[0].stack - replenished.players[0].totalBuyIn).toBe(-2000);
    expect(replenished.round).toEqual(busted.round);
    expect(useHoldemStore.getState().pending).toBe(false);
    expect(playSound).not.toHaveBeenCalled();
  });
  it('preserves the rebuy ledger on rejection or a lost acknowledgment without retrying', async () => {
    const busted = room(9);
    busted.status = 'finished'; busted.round!.status = 'finished'; busted.players[0].stack = 0;
    useHoldemStore.setState({ state: busted, playerId: 'self' });
    const epoch = useHoldemStore.getState().presentationEpoch;
    const denied = useHoldemStore.getState().rebuy();
    transport.calls[0].resolve({ ok: false, state: structuredClone(busted), error: { code: 'STALE_ACTION', message: '牌局已更新' } });
    await expect(denied).rejects.toThrow('牌局已更新');
    expect(useHoldemStore.getState().state!.players[0]).toMatchObject({ stack: 0, totalBuyIn: 2000, rebuyCount: 0 });
    expect(useHoldemStore.getState().presentationEpoch).toBe(epoch + 1);
    const uncertain = useHoldemStore.getState().rebuy();
    const credited = structuredClone(busted);
    credited.revision++;
    Object.assign(credited.players[0], { stack: 2000, totalBuyIn: 4000, rebuyCount: 1 });
    transport.handlers['room:state'](credited);
    transport.calls[1].reject(new Error('operation timed out'));
    await expect(uncertain).rejects.toThrow('不会自动重复');
    expect(useHoldemStore.getState().state).toBe(credited);
    expect(transport.calls).toHaveLength(2);
    expect(useHoldemStore.getState().pending).toBe(false);
  });
  it('keeps identity on rejected leave and clears it only after confirmed leave', async () => {
    local.setItem('friends-holdem-room-session', JSON.stringify(recovery));
    useHoldemStore.setState({ state: room(), playerId: 'self' });
    const rejected = useHoldemStore.getState().leave();
    transport.calls[0].resolve({ ok: false, error: { code: 'ROUND_ACTIVE', message: '本局进行中' } });
    await expect(rejected).rejects.toThrow('本局进行中'); expect(readHoldemSession()).toEqual(recovery);
    const leaving = useHoldemStore.getState().leave(); transport.calls[1].resolve({ ok: true }); await leaving;
    expect(readHoldemSession()).toBeUndefined(); expect(useHoldemStore.getState().state).toBeUndefined();
  });
  it('restores the private seat instead of creating a new one', async () => {
    local.setItem('friends-holdem-room-session', JSON.stringify(recovery));
    const restoring = transport.handlers.connect();
    const connectedEpoch = useHoldemStore.getState().presentationEpoch;
    expect(transport.calls[0]).toMatchObject({ event: 'room:join', payload: recovery });
    expect(useHoldemStore.getState().pending).toBe(true);
    transport.calls[0].resolve({ ok: true, state: room(9) }); await restoring;
    expect(useHoldemStore.getState().playerId).toBe('self'); expect(useHoldemStore.getState().state!.revision).toBe(9);
    expect(useHoldemStore.getState().pending).toBe(false);
    expect(useHoldemStore.getState().presentationEpoch).toBe(connectedEpoch + 1);
  });
  it('clears expired rooms and does not erase the replacement tab identity', async () => {
    local.setItem('friends-holdem-room-session', JSON.stringify(recovery));
    const restoring = transport.handlers.connect();
    transport.calls[0].resolve({ ok: false, error: { code: 'ROOM_NOT_FOUND', message: '房间已失效' } }); await restoring;
    expect(readHoldemSession()).toBeUndefined(); expect(useHoldemStore.getState().state).toBeUndefined();
    local.setItem('friends-holdem-room-session', JSON.stringify(recovery)); session.removeItem('friends-holdem-room-session');
    transport.handlers['session:replaced']();
    expect(readHoldemSession()).toBeUndefined(); expect(local.getItem('friends-holdem-room-session')).not.toBeNull();
  });
  it('ignores an acknowledgment after disconnect without mutating a recovered room', async () => {
    useHoldemStore.setState({ state: room(1) });
    const wager = useHoldemStore.getState().action({ type: 'call' });
    transport.handlers.disconnect(); useHoldemStore.setState({ state: room(6) });
    transport.calls[0].resolve({ ok: true, state: room(2) }); await expect(wager).rejects.toThrow('连接已变化');
    expect(useHoldemStore.getState().state!.revision).toBe(6); expect(useHoldemStore.getState().pending).toBe(false);
  });

  it('does not accept an equal broadcast or ACK twice, preserving the accepted object', async () => {
    const previous = room(7);
    previous.round!.players = [{ id: 'self', name: '自己', seat: 0, stack: 1990, startStack: 2000, contribution: 10, streetBet: 10, folded: false, allIn: false }];
    useHoldemStore.setState({ state: previous });
    const epoch = useHoldemStore.getState().presentationEpoch;
    const wager = useHoldemStore.getState().action({ type: 'call' });
    const broadcast = structuredClone(previous);
    broadcast.revision = 8;
    broadcast.round!.players[0].contribution = 20;
    broadcast.round!.players[0].streetBet = 20;
    transport.handlers['room:state'](broadcast);
    transport.handlers['room:state'](structuredClone(broadcast));
    transport.calls[0].resolve({ ok: true, state: structuredClone(broadcast) });
    await wager;
    expect(useHoldemStore.getState().state).toBe(broadcast);
    expect(useHoldemStore.getState().presentationEpoch).toBe(epoch);
    expect(playSound).toHaveBeenCalledTimes(1);
  });

  it('rebases presentation after an equal-revision rejection, but skips stale rebases', async () => {
    useHoldemStore.setState({ state: room(4) });
    const epoch = useHoldemStore.getState().presentationEpoch;
    const equal = useHoldemStore.getState().action({ type: 'call' });
    transport.calls[0].resolve({ ok: false, state: room(4), error: { message: '请求被拒绝' } });
    await expect(equal).rejects.toThrow('请求被拒绝');
    expect(useHoldemStore.getState().presentationEpoch).toBe(epoch + 1);
    const stale = useHoldemStore.getState().action({ type: 'call' });
    transport.calls[1].resolve({ ok: false, state: room(3), error: { message: '请求过期' } });
    await expect(stale).rejects.toThrow('请求过期');
    expect(useHoldemStore.getState().presentationEpoch).toBe(epoch + 1);
    expect(useHoldemStore.getState().state!.revision).toBe(4);
    expect(playSound).not.toHaveBeenCalled();
  });

  it('invalidates presentation on disconnect, reconnect, replacement, and explicit cleanup', async () => {
    let epoch = useHoldemStore.getState().presentationEpoch;
    transport.handlers.disconnect();
    expect(useHoldemStore.getState().presentationEpoch).toBe(++epoch);
    await transport.handlers.connect();
    expect(useHoldemStore.getState().presentationEpoch).toBe(++epoch);
    transport.handlers['session:replaced']();
    expect(useHoldemStore.getState().presentationEpoch).toBe(++epoch);
    useHoldemStore.getState().disconnect();
    expect(useHoldemStore.getState().presentationEpoch).toBe(++epoch);
  });
});
