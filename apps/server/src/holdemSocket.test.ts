import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server } from 'socket.io';
import { io as connect, type Socket } from '../../web/node_modules/socket.io-client/build/esm/index.js';
import type { HoldemAck, HoldemRoomState } from '@zhajinhua/shared';
import { createDeck, HoldemRound, type Card } from '@zhajinhua/shared';
import { createAccessGate } from './access.js';
import { registerHoldem } from './holdemSocket.js';
import type { HoldemRoom, HoldemRoomManager } from './holdemRoom.js';

const privateKey = 'holdem-test-private-key';
const clients: Socket[] = [];
let io: Server, url: string, manager: HoldemRoomManager;
const rootContexts = new Set<string>();

beforeAll(async () => {
  const http = createServer(); io = new Server(http);
  const authorize = createAccessGate(privateKey, true);
  io.use((socket, next) => {
    const result = authorize(socket.handshake.auth, socket.handshake.address);
    if (result.error) return next(Object.assign(new Error(result.error), { data: { code: result.error } }));
    socket.data.accessToken = result.token; next();
  });
  // A minimal root mode proves events and identities cannot cross namespaces.
  io.on('connection', (socket) => {
    socket.emit('access:granted', { token: socket.data.accessToken });
    socket.on('room:create', (_payload, ack) => { rootContexts.add(socket.id); ack({ ok: true, mode: 'zhajinhua' }); });
    socket.on('game:action', (payload, ack) => ack({ ok: rootContexts.has(socket.id) && payload.type === 'follow', mode: 'zhajinhua' }));
  });
  manager = registerHoldem(io.of('/holdem'), authorize);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('Missing address');
  url = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  clients.forEach((socket) => socket.disconnect());
  await new Promise<void>((resolve) => io.close(() => resolve()));
});
async function client(auth: Record<string, unknown> = { accessKey: privateKey }, namespace = '/holdem') {
  const socket = connect(url + namespace, { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('connect_error', reject); socket.connect(); });
  return socket;
}
async function request(socket: Socket, event: string, payload: unknown = {}): Promise<HoldemAck> { return socket.timeout(3000).emitWithAck(event, payload); }
async function table(count = 3) {
  const sockets = await Promise.all(Array.from({ length: count }, () => client()));
  const host = await request(sockets[0], 'room:create', { name: 'Host' });
  const ids = [host.playerId!], credentials = [host];
  for (const socket of sockets.slice(1)) {
    const joined = await request(socket, 'room:join', { roomId: host.roomId, name: 'Guest' });
    ids.push(joined.playerId!); credentials.push(joined);
    expect((await request(socket, 'room:ready', { ready: true })).ok).toBe(true);
  }
  expect((await request(sockets[0], 'room:start')).ok).toBe(true);
  return { sockets, ids, credentials, room: manager.get(host.roomId!) };
}
function riggedHeadsUp(room: HoldemRoom) {
  const current = room.round!;
  const holes: Card[][] = [
    [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }],
    [{ suit: 'spades', rank: 13 }, { suit: 'hearts', rank: 13 }],
  ];
  const board: Card[] = [{ suit: 'hearts', rank: 2 }, { suit: 'diamonds', rank: 3 }, { suit: 'clubs', rank: 7 }, { suit: 'hearts', rank: 9 }, { suit: 'diamonds', rank: 11 }];
  const used = new Set([...holes.flat(), ...board].map((card) => `${card.suit}-${card.rank}`));
  const remaining = createDeck().filter((card) => !used.has(`${card.suit}-${card.rank}`));
  const order = current.players.filter((player) => player.seat > current.buttonSeat).concat(current.players.filter((player) => player.seat <= current.buttonSeat));
  const prefix: Card[] = [];
  for (let pass = 0; pass < 2; pass++) for (const player of order) prefix.push(holes[player.seat][pass]);
  prefix.push(remaining.shift()!, ...board.slice(0, 3), remaining.shift()!, board[3], remaining.shift()!, board[4]);
  room.round = HoldemRound.start(current.players.map(({ id, name, seat, startStack: stack }) => ({ id, name, seat, stack })), { buttonSeat: current.buttonSeat, smallBlind: room.settings.smallBlind, bigBlind: room.settings.bigBlind, deck: [...prefix, ...remaining] });
}

describe('Texas Holdem namespace authorization and privacy', () => {
  it.each([undefined, 'wrong-private-key'])('rejects unauthenticated namespace connections: %s', async (accessKey) => {
    const socket = connect(url + '/holdem', { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth: { accessKey } });
    clients.push(socket);
    const count = manager.rooms.size;
    const rejected = new Promise<any>((resolve) => socket.once('connect_error', resolve));
    socket.emit('room:create', { name: 'Intruder' }); socket.connect();
    expect((await rejected).data.code).toBe(accessKey ? 'ACCESS_DENIED' : 'ACCESS_REQUIRED');
    expect(socket.connected).toBe(false); expect(manager.rooms.size).toBe(count); socket.disconnect();
  });
  it('shares the access token with root mode while isolating room identities and actions', async () => {
    const root = connect(url, { transports: ['websocket'], forceNew: true, autoConnect: false, auth: { accessKey: privateKey } }); clients.push(root);
    const token = new Promise<string>((resolve) => root.once('access:granted', ({ token }) => resolve(token))); root.connect();
    const holdem = await client({ accessToken: await token });
    expect((await request(root, 'room:create')).ok).toBe(true);
    expect((await request(holdem, 'game:action', { type: 'follow' })).error?.code).toBe('NOT_IN_ROOM');
    const created = await request(holdem, 'room:create', { name: 'Separate' });
    const before = manager.get(created.roomId!).stateFor(created.playerId);
    expect((await request(root, 'game:action', { action: { type: 'fold' }, revision: 0, roundNumber: 0 })).ok).toBe(false);
    expect((await request(root, 'game:action', { type: 'follow' })).ok).toBe(true);
    expect(manager.get(created.roomId!).stateFor(created.playerId)).toEqual(before);
  });
  it('rejects client decks/settings and does not let a socket abandon one room for another', async () => {
    const first = await client(), other = await client();
    const count = manager.rooms.size;
    expect((await request(first, 'room:create', { settings: { deck: [] } })).error?.code).toBe('INVALID_SETTINGS');
    expect(manager.rooms.size).toBe(count);
    const own = await request(first, 'room:create', { name: 'Own' });
    const foreign = await request(other, 'room:create', { name: 'Other' });
    expect((await request(first, 'room:create')).error?.code).toBe('ALREADY_IN_ROOM');
    expect((await request(first, 'room:join', { roomId: foreign.roomId, name: 'Switch' })).error?.code).toBe('ALREADY_IN_ROOM');
    expect(manager.get(own.roomId!).players).toHaveLength(1);
  });
  it('keeps broadcasts and acknowledgments private and rejects malformed/out-of-turn actions atomically', async () => {
    const { sockets, ids, room } = await table();
    const received: HoldemRoomState[] = [];
    sockets[1].on('room:state', (state) => received.push(state));
    const response = await request(sockets[0], 'room:rename', { name: 'Renamed' });
    expect(response.state?.round?.players.find((player) => player.id === ids[0])?.cards).toHaveLength(2);
    expect(response.state?.round?.players.filter((player) => player.id !== ids[0]).every((player) => !player.cards)).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
    expect(received.at(-1)?.round?.players.find((player) => player.id === ids[1])?.cards).toHaveLength(2);
    expect(received.at(-1)?.round?.players.filter((player) => player.id !== ids[1]).every((player) => !player.cards)).toBe(true);
    const before = room.stateFor();
    for (const action of [{ type: 'raise', to: NaN }, { type: 'see' }, { type: 'fold', deck: [] }, { type: 'raise', to: Number.MAX_SAFE_INTEGER }]) {
      const actor = sockets[ids.indexOf(room.round!.currentPlayerId!)];
      expect((await request(actor, 'game:action', { action, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(false);
      expect(room.stateFor()).toEqual(before);
    }
    const wrong = sockets[ids.findIndex((id) => id !== room.round!.currentPlayerId)];
    const refused = await request(wrong, 'game:action', { action: { type: 'fold' }, revision: room.revision, roundNumber: room.roundNumber });
    expect(refused.ok).toBe(false); expect(refused.state?.revision).toBe(room.revision); expect(room.stateFor()).toEqual(before);
  });
  it('rejects duplicate/stale action acknowledgments without charging twice', async () => {
    const { sockets, ids, room } = await table();
    const actor = sockets[ids.indexOf(room.round!.currentPlayerId!)];
    const payload = { action: { type: 'call' }, revision: room.revision, roundNumber: room.roundNumber };
    const first = await request(actor, 'game:action', payload); expect(first.ok).toBe(true);
    const after = room.stateFor();
    const duplicate = await request(actor, 'game:action', payload);
    expect(duplicate.error?.code).toBe('STALE_ACTION'); expect(duplicate.state?.revision).toBe(after.revision); expect(room.stateFor()).toEqual(after);
    expect((await request(actor, 'game:action', { ...payload, revision: room.revision, roundNumber: room.roundNumber - 1 })).error?.code).toBe('STALE_ACTION');
    expect(room.stateFor()).toEqual(after);
  });
  it('authorizes fixed-amount post-settlement rebuys, broadcasts counters, rejects duplicates, and preserves them across recovery', async () => {
    const { sockets, ids, credentials, room } = await table(2);
    riggedHeadsUp(room);
    const outsider = await client();
    expect((await request(outsider, 'room:rebuy', { revision: room.revision, roundNumber: room.roundNumber })).error?.code).toBe('NOT_IN_ROOM');
    let actor = sockets[ids.indexOf(room.round!.currentPlayerId!)];
    expect((await request(actor, 'game:action', { action: { type: 'all-in' }, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(true);
    const beforeAllIn = room.stateFor();
    const refusedAllIn = await request(actor, 'room:rebuy', { revision: room.revision, roundNumber: room.roundNumber });
    expect(refusedAllIn.error?.code).toBe('ROUND_ACTIVE');
    expect(refusedAllIn.state).toEqual(room.stateFor(ids[sockets.indexOf(actor)]));
    expect(room.stateFor()).toEqual(beforeAllIn);
    actor = sockets[ids.indexOf(room.round!.currentPlayerId!)];
    expect((await request(actor, 'game:action', { action: { type: 'call' }, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(true);
    expect(room.player(ids[1]).stack).toBe(0);
    const hand = room.round!.publicState(ids[1]), winner = { ...room.players[0] };
    const payload = { revision: room.revision, roundNumber: room.roundNumber };
    expect((await request(sockets[0], 'room:rebuy', payload)).error?.code).toBe('REBUY_NOT_AVAILABLE');
    for (const extra of [{ amount: 999999 }, { playerId: ids[0] }, { totalBuyIn: 0 }, { rebuyCount: -1 }]) {
      expect((await request(sockets[1], 'room:rebuy', { ...payload, ...extra })).error?.code).toBe('INVALID_PAYLOAD');
      expect(room.player(ids[1]).stack).toBe(0);
    }
    for (const invalid of [{}, { ...payload, revision: payload.revision - 1 }, { ...payload, roundNumber: 0 }, { ...payload, revision: 1.5 }]) {
      const refused = await request(sockets[1], 'room:rebuy', invalid);
      expect(refused.error?.code).toBe('STALE_ACTION'); expect(refused.state?.revision).toBe(room.revision);
    }
    const broadcast = new Promise<HoldemRoomState>((resolve) => sockets[0].once('room:state', resolve));
    const credited = await request(sockets[1], 'room:rebuy', payload);
    expect(credited.ok).toBe(true);
    expect(credited.state?.players.find((player) => player.id === ids[1])).toMatchObject({ stack: 2000, totalBuyIn: 4000, rebuyCount: 1, ready: false });
    expect((await broadcast).players.find((player) => player.id === ids[1])).toMatchObject({ stack: 2000, totalBuyIn: 4000, rebuyCount: 1 });
    expect(room.players[0]).toEqual(winner);
    expect(credited.state?.round).toEqual(hand);
    const after = room.stateFor(ids[1]);
    const duplicate = await request(sockets[1], 'room:rebuy', payload);
    expect(duplicate.error?.code).toBe('STALE_ACTION'); expect(duplicate.state).toEqual(after); expect(room.stateFor(ids[1])).toEqual(after);
    expect((await request(sockets[1], 'room:rebuy', { revision: room.revision, roundNumber: room.roundNumber })).error?.code).toBe('REBUY_NOT_AVAILABLE');
    const offline = new Promise<void>((resolve) => io.of('/holdem').sockets.get(sockets[1].id!)!.once('disconnect', () => resolve()));
    sockets[1].disconnect(); await offline;
    const reconnect = await client();
    const restored = await request(reconnect, 'room:join', { roomId: room.id, playerId: ids[1], resumeToken: credentials[1].resumeToken });
    expect(restored.ok).toBe(true);
    expect(restored.state?.players.find((player) => player.id === ids[1])).toMatchObject({ stack: 2000, totalBuyIn: 4000, rebuyCount: 1 });
    expect(restored.state?.round).toEqual(hand);
    for (const player of restored.state!.players) { expect(player).not.toHaveProperty('resumeToken'); expect(player).not.toHaveProperty('socketId'); }
    expect(JSON.stringify(restored.state)).not.toContain(credentials[1].resumeToken);
    const previousBB = room.round!.bigBlindId;
    expect((await request(sockets[0], 'room:ready', { ready: true })).ok).toBe(true);
    expect((await request(reconnect, 'room:ready', { ready: true })).ok).toBe(true);
    const continued = await request(sockets[0], 'room:start');
    expect(continued.ok).toBe(true); expect(continued.state?.roundNumber).toBe(2);
    expect(continued.state?.round?.bigBlindId).not.toBe(previousBB);
    expect(continued.state).not.toHaveProperty('tournamentWinnerId');
    expect(continued.state?.round?.players.find((player) => player.id === ids[1])?.cards).toBeUndefined();
    const resumedActor = room.round!.currentPlayerId === ids[0] ? sockets[0] : reconnect;
    expect((await request(resumedActor, 'game:action', { action: { type: 'fold' }, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(true);
    const reset = await request(sockets[0], 'room:reset');
    expect(reset.ok).toBe(true);
    expect(reset.state?.players.every((player) => player.stack === 2000 && player.totalBuyIn === 2000 && player.rebuyCount === 0)).toBe(true);
  });
  it('rejects rebuy before any completed hand without changing room accounts', async () => {
    const socket = await client(), created = await request(socket, 'room:create', { name: 'Waiting' });
    const room = manager.get(created.roomId!);
    const before = room.stateFor(created.playerId);
    const refused = await request(socket, 'room:rebuy', { revision: room.revision, roundNumber: room.roundNumber });
    expect(refused.error?.code).toBe('NO_FINISHED_ROUND'); expect(refused.state).toEqual(before);
    expect(room.stateFor(created.playerId)).toEqual(before);
  });
  it('restores the same offline seat/chips with a private token and replaces only the old namespace socket', async () => {
    const { sockets, ids, credentials, room } = await table(2);
    const root = sockets[0].io.socket('/', { auth: { accessKey: privateKey } }); clients.push(root);
    if (!root.connected) await new Promise<void>((resolve, reject) => { root.once('connect', resolve); root.once('connect_error', reject); root.connect(); });
    expect((await request(root, 'room:create')).ok).toBe(true);
    const before = room.stateFor(ids[0]), seat = room.players[0].seat;
    const thief = await client();
    expect((await request(thief, 'room:join', { roomId: room.id, playerId: ids[0], resumeToken: credentials[1].resumeToken })).error?.code).toBe('INVALID_SESSION');
    expect(room.players[0].socketId).toBe(sockets[0].id);
    const replacement = await client();
    const replaced = new Promise<void>((resolve) => sockets[0].once('session:replaced', () => resolve()));
    const restored = await request(replacement, 'room:join', { roomId: room.id, playerId: ids[0], resumeToken: credentials[0].resumeToken, name: 'Stolen rename' });
    await replaced;
    expect(root.connected).toBe(true);
    expect((await request(root, 'game:action', { type: 'follow' })).ok).toBe(true);
    expect(restored.ok).toBe(true); expect(room.players[0].name).toBe('Host'); expect(room.players[0].seat).toBe(seat);
    expect(restored.state?.players.map((player) => player.stack)).toEqual(before.players.map((player) => player.stack));
    expect(restored.state?.round?.currentPlayerId).toBe(before.round?.currentPlayerId);
    expect(restored.state?.round?.players.find((player) => player.id === ids[0])?.cards).toEqual(before.round?.players.find((player) => player.id === ids[0])?.cards);
    const offline = new Promise<void>((resolve) => io.of('/holdem').sockets.get(replacement.id!)!.once('disconnect', () => resolve()));
    replacement.disconnect(); await offline;
    expect(room.players[0].connected).toBe(false);
    const reconnect = await client();
    const resumed = await request(reconnect, 'room:join', { roomId: room.id, playerId: ids[0], resumeToken: credentials[0].resumeToken });
    expect(resumed.state?.players).toHaveLength(2); expect(room.players[0].connected).toBe(true);
    expect(JSON.stringify(resumed.state)).not.toContain(credentials[0].resumeToken);
  });
  it('supports formal leave/host transfer/removal, denies active leave/new seats, and permits host reset', async () => {
    const first = await client(), second = await client();
    const created = await request(first, 'room:create', { name: 'Host' });
    const joined = await request(second, 'room:join', { roomId: created.roomId, name: 'Guest' });
    expect((await request(first, 'room:leave')).ok).toBe(true);
    const waiting = manager.get(created.roomId!); expect(waiting.hostId).toBe(joined.playerId);
    expect((await request(first, 'room:leave')).ok).toBe(true);
    expect((await request(first, 'room:join', { roomId: created.roomId, playerId: created.playerId, resumeToken: created.resumeToken })).error?.code).toBe('INVALID_SESSION');
    expect((await request(second, 'room:leave')).ok).toBe(true); expect(manager.rooms.has(created.roomId!)).toBe(false);
    const { sockets, ids, room } = await table(2);
    expect((await request(sockets[0], 'room:leave')).error?.code).toBe('ROUND_ACTIVE');
    expect((await request(sockets[0], 'room:reset')).error?.code).toBe('ROUND_ACTIVE');
    const late = await client();
    expect((await request(late, 'room:join', { roomId: room.id, name: 'Late' })).error?.code).toBe('ROUND_ACTIVE');
    const actor = sockets[ids.indexOf(room.round!.currentPlayerId!)];
    expect((await request(actor, 'game:action', { action: { type: 'fold' }, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(true);
    expect((await request(sockets[1], 'room:reset')).error?.code).toBe('NOT_HOST');
    expect((await request(sockets[0], 'room:reset')).ok).toBe(true);
    expect(room.stateFor().status).toBe('waiting'); expect(room.players.every((player) => player.stack === 2000 && !player.ready)).toBe(true);
    expect((await request(late, 'room:join', { roomId: room.id, name: 'New match' })).ok).toBe(true);
  });

  it('broadcasts explicit handover, rejects malformed or premature claims and admits a late player only between hands', async () => {
    const host = await client(), guest = await client(), late = await client();
    const created = await request(host, 'room:create', { name: 'Host' });
    const joined = await request(guest, 'room:join', { roomId: created.roomId, name: 'Guest' });
    const room = manager.get(created.roomId!);
    expect((await request(guest, 'room:handover', { targetId: created.playerId })).error?.code).toBe('NOT_HOST');
    for (const payload of [{}, { targetId: 1 }, { targetId: joined.playerId, unknown: true }]) expect((await request(host, 'room:handover', payload)).error?.code).toBe('INVALID_PAYLOAD');
    expect((await request(guest, 'room:claim-start')).error?.code).toBe('STARTER_ONLINE');
    expect((await request(host, 'room:handover', { targetId: joined.playerId })).ok).toBe(true);
    expect(room.hostId).toBe(joined.playerId);
    expect((await request(guest, 'room:ready', { ready: true })).ok).toBe(true);
    expect((await request(guest, 'room:start')).ok).toBe(true);
    expect((await request(guest, 'room:handover', { targetId: created.playerId })).error?.code).toBe('ROUND_ACTIVE');
    expect((await request(host, 'room:claim-start')).error?.code).toBe('ROUND_ACTIVE');
    expect((await request(late, 'room:join', { roomId: room.id, name: 'Late' })).error?.code).toBe('ROUND_ACTIVE');
    const actor = room.round!.currentPlayerId === created.playerId ? host : guest;
    expect((await request(actor, 'game:action', { action: { type: 'fold' }, revision: room.revision, roundNumber: room.roundNumber })).ok).toBe(true);
    const completed = room.round!.publicState();
    const newcomer = await request(late, 'room:join', { roomId: room.id, name: 'Late' });
    expect(newcomer.ok).toBe(true);
    expect(newcomer.state?.players.find((player) => player.id === newcomer.playerId)).toMatchObject({ ready: false, stack: 2000 });
    expect(room.round!.publicState()).toEqual(completed);
    expect(newcomer.state?.sessionSummary?.completedRounds).toBe(1);
    expect(newcomer.state?.sessionSummary?.players.find((player) => player.id === newcomer.playerId)?.roundsPlayed).toBe(0);
    const offline = new Promise<void>((resolve) => io.of('/holdem').sockets.get(guest.id!)!.once('disconnect', () => resolve()));
    guest.disconnect(); await offline;
    expect((await request(host, 'room:claim-start')).error?.code).toBe('STARTER_GRACE_PERIOD');
    expect((await request(host, 'room:claim-start', { targetId: created.playerId })).error?.code).toBe('INVALID_PAYLOAD');
    expect(room.players.find((player) => player.id === joined.playerId)).toMatchObject({ connected: false });
  });
});
