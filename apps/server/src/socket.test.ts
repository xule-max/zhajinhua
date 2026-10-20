import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { io as connect, type Socket } from '../../web/node_modules/socket.io-client/build/esm/index.js';
import { GameRound } from '@zhajinhua/shared';
import type { Card, CompareStartEvent, CompareRevealCardEvent, RoomStateEvent } from '@zhajinhua/shared';

let server: typeof import('./main.js');
let url: string;
const clients: Socket[] = [];
const seats = new Map<Socket, { roomId: string; playerId: string }>();

beforeAll(async () => {
  process.env.PORT = '0';
  process.env.GAME_ACCESS_KEY = 'socket-test-private-key';
  server = await import('./main.js');
  if (!server.httpServer.listening) await new Promise<void>((resolve) => server.httpServer.once('listening', resolve));
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('Missing server address');
  url = `http://localhost:${address.port}`;
});

afterAll(async () => {
  for (const client of clients) client.disconnect();
  await new Promise<void>((resolve) => server.io.close(() => resolve()));
});

async function client() {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, auth: { accessKey: 'socket-test-private-key' } });
  clients.push(socket);
  await new Promise<void>((resolve) => socket.once('connect', resolve));
  return socket;
}

async function request(socket: Socket, event: string, payload = {}) {
  if (event === 'game:action' || event === 'room:start') {
    const seat = seats.get(socket)!;
    const room = server.rooms.get(seat.roomId);
    payload = { ...payload, roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
  }
  const result = await socket.timeout(3000).emitWithAck(event, payload);
  if (result.ok && (event === 'room:create' || event === 'room:join')) seats.set(socket, { roomId: result.roomId, playerId: result.playerId });
  return result;
}

async function table(count: number) {
  const sockets = await Promise.all(Array.from({ length: count }, client));
  const host = await request(sockets[0], 'room:create', { name: 'Host' });
  const ids = [host.playerId];
  for (const socket of sockets.slice(1)) {
    const guest = await request(socket, 'room:join', { roomId: host.roomId, name: 'Guest' });
    ids.push(guest.playerId);
  }
  const room = server.rooms.get(host.roomId);
  room.round = GameRound.start(room.players, ids[0]);
  room.roundNumber = 1;
  return { sockets, ids, room };
}

describe('Socket.IO card privacy', () => {
  it('requires action metadata and rejects delayed packets even after the turn cycles back', async () => {
    const { sockets, ids, room } = await table(2);
    const stale = { type: 'follow', roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    for (const payload of [{ type: 'follow' }, { ...stale, revision: -1 }, { ...stale, requestId: 'short' }]) {
      expect((await sockets[0].timeout(3000).emitWithAck('game:action', payload)).error.code).toBe('INVALID_REQUEST');
    }
    await request(sockets[0], 'game:action', { type: 'follow' });
    await request(sockets[1], 'game:action', { type: 'follow' });
    expect(room.round?.currentPlayerId).toBe(ids[0]);
    const before = room.stateFor(ids[0]);
    const rejected = await sockets[0].timeout(3000).emitWithAck('game:action', stale);
    expect(rejected.error.code).toBe('STALE_STATE');
    expect(rejected.state).toEqual(before);
    expect(room.stateFor(ids[0])).toEqual(before);
  });

  it('deduplicates charged packets, detects changed payloads and safely synchronizes a lost ACK', async () => {
    const { sockets, ids, room } = await table(2);
    const payload = { type: 'follow', roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    // Intentionally omit the ACK callback to simulate an accepted request whose response was lost.
    sockets[0].emit('game:action', payload);
    const synced = await request(sockets[0], 'room:sync');
    expect(synced.ok).toBe(true);
    expect(synced.state.round.pot).toBe(30);
    expect(synced.state.round.currentPlayerId).toBe(ids[1]);
    const score = room.players[0].score;
    const duplicate = await sockets[0].timeout(3000).emitWithAck('game:action', payload);
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });
    expect(duplicate).not.toHaveProperty('charged');
    expect(duplicate).not.toHaveProperty('compare');
    expect(room.players[0].score).toBe(score);
    const changed = await sockets[0].timeout(3000).emitWithAck('game:action', { ...payload, type: 'raise', amount: 30 });
    expect(changed.error.code).toBe('REQUEST_ID_REUSED');
    await request(sockets[1], 'game:action', { type: 'follow' });
    expect((await sockets[0].timeout(3000).emitWithAck('game:action', payload)).duplicate).toBe(true);
    expect(room.players[0].score).toBe(score);
    const unseated = await client();
    expect((await request(unseated, 'room:sync')).error.code).toBe('NOT_IN_ROOM');
  });

  it('rejects stale packets across rounds and prevents a delayed start from opening another hand', async () => {
    const { sockets, ids, room } = await table(2);
    const oldAction = { type: 'follow', roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    await request(sockets[0], 'game:action', { type: 'fold' });
    for (const id of ids) room.setReady(id, true);
    const starter = sockets[ids.indexOf(room.starterId!)];
    const start = { roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    expect((await starter.timeout(3000).emitWithAck('room:start', start)).ok).toBe(true);
    const before = room.stateFor(ids[0]);
    expect((await sockets[0].timeout(3000).emitWithAck('game:action', oldAction)).error.code).toBe('STALE_STATE');
    expect(room.stateFor(ids[0])).toEqual(before);
    await request(sockets[ids.indexOf(room.round!.currentPlayerId!)], 'game:action', { type: 'fold' });
    const finished = room.stateFor(ids[0]);
    expect((await starter.timeout(3000).emitWithAck('room:start', start)).duplicate).toBe(true);
    expect((await starter.timeout(3000).emitWithAck('room:start', { ...start, requestId: randomUUID() })).error.code).toBe('STALE_STATE');
    expect(room.stateFor(ids[0])).toEqual(finished);
  });

  it('binds explicit starting-right handover without changing the host identity or scores', async () => {
    const host = await client();
    const created = await request(host, 'room:create', { name: 'Host' });
    const guest = await client();
    const joined = await request(guest, 'room:join', { roomId: created.roomId, name: 'Guest' });
    expect((await request(guest, 'room:handover', { targetId: joined.playerId })).ok).toBe(false);
    const result = await request(host, 'room:handover', { targetId: joined.playerId });
    expect(result.ok).toBe(true);
    expect(result.state.starterId).toBe(joined.playerId);
    expect(result.state.hostId).toBe(created.playerId);
    expect(result.state.players.map((player: { score: number }) => player.score)).toEqual([0, 0]);
    expect((await request(host, 'room:claim-start')).ok).toBe(false);
  });

  it('releases the request ledger on a score reset while the new revision rejects old packets', async () => {
    const { sockets, ids, room } = await table(2);
    const original = { type: 'see', cardIndex: 0, roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    expect((await sockets[0].timeout(3000).emitWithAck('game:action', original)).ok).toBe(true);
    expect((await sockets[0].timeout(3000).emitWithAck('game:action', original)).duplicate).toBe(true);
    await request(sockets[0], 'game:action', { type: 'fold' });
    const reset = await request(sockets[0], 'room:reset');
    expect(reset.ok).toBe(true);
    expect(reset.state.roundNumber).toBe(original.roundNumber);
    expect(reset.state.revision).toBeGreaterThan(original.revision);
    const stale = await sockets[0].timeout(3000).emitWithAck('game:action', original);
    expect(stale.error.code).toBe('STALE_STATE');
    expect(stale.duplicate).toBeUndefined();
    for (const id of ids) room.setReady(id, true);
    // Reusing the old id with a fresh version would fail if the old ledger or
    // its capacity remained. A reset starts a fresh ledger without resetting versions.
    const started = await sockets[0].timeout(3000).emitWithAck('room:start', { roundNumber: room.roundNumber, revision: room.revision, requestId: original.requestId });
    expect(started.ok).toBe(true);
    expect(started.state.status).toBe('active');
    expect(started.state.roundNumber).toBe(original.roundNumber + 1);
  });
  it('leaves a waiting room, transfers hosting, rejects the old identity and removes empty rooms', async () => {
    const host = await client();
    const created = await request(host, 'room:create', { name: 'Host' });
    const guest = await client();
    const joined = await request(guest, 'room:join', { roomId: created.roomId, name: 'Guest' });
    expect((await request(host, 'room:leave')).ok).toBe(true);
    const room = server.rooms.get(created.roomId);
    expect(room.players.map((player) => player.id)).toEqual([joined.playerId]);
    expect(room.hostId).toBe(joined.playerId);
    expect((await request(host, 'room:leave')).ok).toBe(true);
    expect((await request(host, 'room:join', { roomId: created.roomId, playerId: created.playerId, resumeToken: created.resumeToken })).ok).toBe(false);
    expect((await request(guest, 'room:leave')).ok).toBe(true);
    expect(server.rooms.rooms.has(created.roomId)).toBe(false);
  });

  it('rejects leaving during a round and accepts it after settlement', async () => {
    const { sockets, ids, room } = await table(2);
    const before = room.stateFor(ids[0]);
    expect((await request(sockets[0], 'room:leave')).error.code).toBe('ROUND_ACTIVE');
    expect(room.stateFor(ids[0])).toEqual(before);
    await request(sockets[0], 'game:action', { type: 'fold' });
    expect((await request(sockets[0], 'room:leave')).ok).toBe(true);
    expect(room.players.map((player) => player.id)).toEqual([ids[1]]);
  });
  it('broadcasts offline and restored presence without changing seat, score or turn', async () => {
    const original = await client();
    const created = await request(original, 'room:create', { name: 'Host' });
    const observer = await client();
    await request(observer, 'room:join', { roomId: created.roomId, name: 'Observer' });
    const room = server.rooms.get(created.roomId);
    room.round = GameRound.start(room.players, created.playerId);
    await request(original, 'game:action', { type: 'see', cardIndex: 0 });
    const before = room.stateFor(created.playerId);
    const presence = (connected: boolean) => new Promise<RoomStateEvent>((resolve, reject) => {
      const timer = setTimeout(() => { observer.off('room:state', listener); reject(new Error('Presence broadcast timed out')); }, 3000);
      const listener = (state: RoomStateEvent) => {
        if (state.players.find((player) => player.id === created.playerId)?.connected !== connected) return;
        clearTimeout(timer);
        observer.off('room:state', listener);
        resolve(state);
      };
      observer.on('room:state', listener);
    });
    const offline = presence(false);
    original.disconnect();
    const disconnected = await offline;
    expect(disconnected.players[0].connected).toBe(false);
    expect(disconnected.players[0].score).toBe(before.players[0].score);
    expect(disconnected.round?.currentPlayerId).toBe(created.playerId);
    expect(disconnected.players[0]).not.toHaveProperty('socketId');
    const resumed = await client();
    const online = presence(true);
    await request(resumed, 'room:join', { roomId: created.roomId, playerId: created.playerId, resumeToken: created.resumeToken });
    const restored = await online;
    expect(restored.players[0].connected).toBe(true);
    expect(restored.players).toHaveLength(2);
    expect(restored.round?.currentPlayerId).toBe(created.playerId);
  });
  it.each([undefined, 'wrong'])('blocks room actions without the valid access key: %s', async (accessKey) => {
    const blocked = connect(url, { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth: { accessKey } });
    clients.push(blocked);
    const failure = new Promise<any>((resolve) => blocked.once('connect_error', resolve));
    const count = server.rooms.rooms.size;
    blocked.emit('room:create', { name: 'Unauthorized' });
    blocked.connect();
    expect((await failure).data.code).toBe(accessKey ? 'ACCESS_DENIED' : 'ACCESS_REQUIRED');
    expect(blocked.connected).toBe(false);
    expect(server.rooms.rooms.size).toBe(count);
    blocked.disconnect();
  });
  it('restores a private seat with scores and renames it during a round', async () => {
    const original = await client();
    const created = await request(original, 'room:create', { name: 'Original' });
    const guest = await client();
    await request(guest, 'room:join', { roomId: created.roomId, name: 'Guest' });
    const room = server.rooms.get(created.roomId);
    room.round = GameRound.start(room.players, created.playerId);
    await request(original, 'game:action', { type: 'follow' });
    const score = room.players[0].score;
    const resumed = await client();
    expect((await request(resumed, 'room:join', { roomId: created.roomId, playerId: created.playerId, name: 'Stolen' })).ok).toBe(false);
    const restored = await request(resumed, 'room:join', { roomId: created.roomId, playerId: created.playerId, resumeToken: created.resumeToken, name: 'Old name' });
    expect(restored.ok).toBe(true);
    expect(restored.playerId).toBe(created.playerId);
    expect(restored.state.players[0].score).toBe(score);
    expect(restored.state.players[0].name).toBe('Original');
    expect(restored.state.players).toHaveLength(2);
    expect(JSON.stringify(restored.state)).not.toContain(created.resumeToken);
    expect((await request(resumed, 'room:rename', { name: '新昵称' })).ok).toBe(true);
    expect(room.players[0].name).toBe('新昵称');
    expect(room.round.players[0].name).toBe('新昵称');
    expect(room.players[0].score).toBe(score);
    expect((await request(resumed, 'room:rename', { name: ' ' })).ok).toBe(false);
    expect(room.players[0].socketId).toBe(resumed.id);
  });
  it('sends private comparison events only to the initiator and keeps target blind', async () => {
    const { sockets, ids, room } = await table(3);
    const events: string[][] = sockets.map(() => []);
    const states: RoomStateEvent[][] = sockets.map(() => []);
    sockets.forEach((socket, index) => {
      socket.onAny((event) => { if (event.startsWith('compare:')) events[index].push(event); });
      socket.on('room:state', (state) => states[index].push(state));
    });
    await request(sockets[0], 'game:action', { type: 'see', cardIndex: 0 });
    const finished = new Promise<void>((resolve) => sockets[0].once('compare:finished', () => resolve()));
    const versionedCompare = { type: 'compare', targetId: ids[1], roundNumber: room.roundNumber, revision: room.revision, requestId: randomUUID() };
    const compared = await sockets[0].timeout(3000).emitWithAck('game:action', versionedCompare);
    expect(compared.state.round.lastCompare).toBeDefined();
    expect(compared.state.round.players[1].cards).toBeUndefined();
    const repeated = await sockets[0].timeout(3000).emitWithAck('game:action', versionedCompare);
    expect(repeated.duplicate).toBe(true);
    expect(repeated.compare).toBeUndefined();
    const privateSync = await request(sockets[1], 'room:sync');
    expect(privateSync.state.round.lastCompare).toBeUndefined();
    expect(privateSync.state.round.players[1].cards).toBeUndefined();
    await finished;
    expect(events[0]).toEqual(['compare:start', 'compare:reveal-card', 'compare:reveal-card', 'compare:reveal-card', 'compare:finished']);
    expect(events[1]).toEqual([]);
    expect(events[2]).toEqual([]);
    for (const index of [1, 2]) {
      for (const state of states[index].filter((state) => state.round)) {
        expect(state.round?.lastCompare).toBeUndefined();
        expect(state.round?.players.every((player) => !player.cards)).toBe(true);
      }
    }
    expect(room.round?.players[1].seen).toBe(false);
    expect(room.stateFor(ids[0]).round?.players[0].cards?.filter(Boolean)).toHaveLength(1);
  }, 10000);

  it('waits for the final flip before sending finished state to every client', async () => {
    const { sockets, ids } = await table(3);
    await request(sockets[0], 'game:action', { type: 'fold' });
    const states: RoomStateEvent[] = [];
    let finalCardTime = 0;
    let finishedTime = 0;
    sockets[0].on('compare:start', (event) => {
      expect(event.initiatorId).toBe(ids[1]);
      expect(event.targetId).toBe(ids[2]);
    });
    sockets[0].on('compare:reveal-card', (event) => { if (event.sequence === event.total) finalCardTime = Date.now(); });
    sockets[0].on('room:state', (state) => {
      states.push(state);
      if (state.status === 'finished') finishedTime = Date.now();
    });
    const finished = new Promise<void>((resolve) => sockets[0].once('compare:finished', () => resolve()));
    await request(sockets[1], 'game:action', { type: 'compare', targetId: ids[2] });
    await finished;
    expect(finalCardTime).toBeGreaterThan(0);
    expect(finishedTime - finalCardTime).toBeGreaterThanOrEqual(550);
    expect(states.filter((state) => state.status === 'active').every((state) => state.round?.players.every((player) => !player.cards && !player.handCategory))).toBe(true);
    expect(states.at(-1)?.round?.players.every((player) => player.cards?.length === 3)).toBe(true);
  }, 10000);

  it.each([false, true])('only reveals the loser own hand in ordinary blind comparison (initiator loses: %s)', async (initiatorLoses) => {
    const { sockets, ids, room } = await table(3);
    const strong: Card[] = [{ rank: 14, suit: 'spades' }, { rank: 14, suit: 'clubs' }, { rank: 14, suit: 'hearts' }];
    const weak: Card[] = [{ rank: 2, suit: 'diamonds' }, { rank: 5, suit: 'clubs' }, { rank: 7, suit: 'hearts' }];
    room.round = GameRound.start(room.players, ids[0], 10, [...(initiatorLoses ? [...weak, ...strong] : [...strong, ...weak]), ...weak]);
    const loserIndex = initiatorLoses ? 0 : 1;
    const winnerIndex = 1 - loserIndex;
    const starts: CompareStartEvent[][] = sockets.map(() => []);
    const reveals: CompareRevealCardEvent[][] = sockets.map(() => []);
    const states: RoomStateEvent[][] = sockets.map(() => []);
    sockets.forEach((socket, index) => {
      socket.on('compare:start', (payload) => starts[index].push(payload));
      socket.on('compare:reveal-card', (payload) => reveals[index].push(payload));
      socket.on('room:state', (payload) => states[index].push(payload));
    });
    const startReady = Promise.all([0, 1].map((index) => new Promise<void>((resolve) => sockets[index].once('compare:start', () => resolve()))));
    const finished = Promise.all([0, 1].map((index) => new Promise<void>((resolve) => sockets[index].once('compare:finished', () => resolve()))));
    const result = await request(sockets[0], 'game:action', { type: 'compare', targetId: ids[1] });
    await startReady;
    expect(result.ok).toBe(true);
    expect(result.compare.open).toBe(false);
    expect(result.compare.loserId).toBe(ids[loserIndex]);
    expect(result.compare.revealOrder).toHaveLength(initiatorLoses ? 3 : 0);
    expect(result.compare[initiatorLoses ? 'targetCategory' : 'initiatorCategory']).toBe('未亮牌');
    for (const index of [0, 1]) {
      expect(starts[index]).toHaveLength(1);
      expect(starts[index][0].visibleCards).toEqual({});
      const sync = await request(sockets[index], 'room:sync');
      const { visibleCards: _preloaded, ...startSummary } = starts[index][0];
      expect(sync.state.round.lastCompare).toEqual(startSummary);
      expect(sync.state.round.players.every((player: { cards?: Card[]; handCategory?: string }) => !player.cards && !player.handCategory)).toBe(true);
    }
    await finished;
    expect(reveals[winnerIndex]).toEqual([]);
    expect(reveals[2]).toEqual([]);
    expect(starts[2]).toEqual([]);
    expect(reveals[loserIndex].map((event) => [event.playerId, event.cardIndex, event.rank, event.suit, event.sequence, event.total])).toEqual(
      weak.map((card, index) => [ids[loserIndex], index, card.rank, card.suit, index + 1, 3]),
    );
    expect(states[winnerIndex].some((state) => state.round?.lastCompare)).toBe(true);
    for (const state of states[winnerIndex].filter((state) => state.round)) {
      expect(state.round?.lastCompare).toMatchObject({ initiatorCategory: '未亮牌', targetCategory: '未亮牌', revealOrder: [] });
      expect(state.round?.players.every((player) => !player.cards && !player.handCategory)).toBe(true);
    }
    for (const state of states[2]) expect(state.round?.lastCompare).toBeUndefined();
    expect(room.round!.status).toBe('active');
    expect(room.round!.players.every((player) => !player.seen)).toBe(true);
    const winnerSync = await request(sockets[winnerIndex], 'room:sync');
    expect(winnerSync.state.round.lastCompare).toMatchObject({ initiatorCategory: '未亮牌', targetCategory: '未亮牌', revealOrder: [] });
    expect((await request(sockets[winnerIndex], 'game:action', { type: 'follow' })).charged).toBe(10);
  }, 10000);

  it.each([[false, false], [true, true], [false, true], [true, false]])('routes comparison for seen states %s/%s consistently across events, state and ack', async (initiatorSeen, targetSeen) => {
    const { sockets, ids, room } = await table(3);
    if (initiatorSeen) await request(sockets[0], 'game:action', { type: 'see' });
    if (targetSeen) await request(sockets[1], 'game:action', { type: 'see' });
    const received: string[][] = sockets.map(() => []);
    sockets.forEach((socket, index) => socket.onAny((event) => { if (event.startsWith('compare:')) received[index].push(event); }));
    const allowed = initiatorSeen === targetSeen ? [0, 1] : [initiatorSeen ? 0 : 1];
    let firstReveal = 0;
    sockets[allowed[0]].once('compare:reveal-card', () => { firstReveal = Date.now(); });
    const finished = Promise.all(allowed.map((index) => new Promise<void>((resolve) => sockets[index].once('compare:finished', () => resolve()))));
    const started = Date.now();
    const result = await request(sockets[0], 'game:action', { type: 'compare', targetId: ids[1] });
    expect(Boolean(result.compare)).toBe(allowed.includes(0));
    expect(room.round?.comparePending).toBe(true);
    for (const index of [0, 1, 2]) expect(Boolean(room.stateFor(ids[index]).round?.lastCompare)).toBe(allowed.includes(index));
    await finished;
    for (const index of [0, 1, 2]) {
      if (allowed.includes(index)) {
        expect(received[index][0]).toBe('compare:start');
        expect(received[index].at(-1)).toBe('compare:finished');
      } else expect(received[index]).toEqual([]);
    }
    if (firstReveal) expect(firstReveal - started).toBeGreaterThanOrEqual(1500);
    expect(room.round?.players[0].seen).toBe(initiatorSeen);
    expect(room.round?.players[1].seen).toBe(targetSeen);
  }, 10000);

  it('returns authoritative state on rejected see without mutating seen', async () => {
    const { sockets, ids } = await table(2);
    const states: RoomStateEvent[] = [];
    sockets[1].on('room:state', (state) => states.push(state));
    const rejected = await request(sockets[1], 'game:action', { type: 'see', cardIndex: 9 });
    expect(rejected.ok).toBe(false);
    expect(states.at(-1)?.round?.players.find((player) => player.id === ids[1])?.seen).toBe(false);
    const accepted = await request(sockets[1], 'game:action', { type: 'see', cardIndex: 1 });
    expect(accepted.ok).toBe(true);
    expect(states.at(-1)?.round?.players.find((player) => player.id === ids[1])?.cards?.filter(Boolean)).toHaveLength(1);
  });
});
