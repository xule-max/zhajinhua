import http from 'node:http';
import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { canViewCompare, canViewCompareHand, compareForViewer, COMPARE_INTRO_MS, GameAction, RuleError } from '@zhajinhua/shared';
import type { CompareStartEvent } from '@zhajinhua/shared';
import { GameRoom, RoomManager } from './room.js';
import { createAccessGate } from './access.js';
import { registerHoldem } from './holdemSocket.js';

const app = express();
app.use(cors());
app.use(express.json());
app.get('/health', (_request, response) => response.json({ ok: true, service: 'zhajinhua-server' }));

const httpServer = http.createServer(app);
const configuredOrigins = process.env.CORS_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean);
const io = new Server(httpServer, {
  cors: { origin: configuredOrigins?.length ? configuredOrigins : true, credentials: true },
});
const rooms = new RoomManager();
const socketContext = new Map<string, { roomId: string; playerId: string }>();
const resumeTokens = new Map<string, string>();
const authorize = createAccessGate(process.env.GAME_ACCESS_KEY, process.env.NODE_ENV === 'production');
const holdemRooms = registerHoldem(io.of('/holdem'), authorize);
io.use((socket, next) => {
  const result = authorize(socket.handshake.auth ?? {}, socket.handshake.address);
  if (result.error) {
    const error = Object.assign(new Error('请输入有效的访问密钥'), { data: { code: result.error } });
    next(error);
    return;
  }
  socket.data.accessToken = result.token;
  next();
});

function emitRoom(room: GameRoom): void {
  for (const player of room.players) {
    if (player.socketId) io.to(player.socketId).emit('room:state', room.stateFor(player.id));
  }
}

function errorMessage(error: unknown): { code: string; message: string } {
  if (error instanceof RuleError) return { code: error.code, message: error.message };
  return { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : 'Unknown error' };
}

// Retain every accepted request in the current and previous round. Once a round
// is older than that, its version can no longer authorize a mutation. We reject
// new requests at the cap instead of evicting a charged action with an uncertain ACK.
const acceptedRequests = new Map<string, Map<string, Map<string, { fingerprint: string; roundNumber: number }>>>();
const MAX_REQUESTS_PER_PLAYER = 4096;
type RequestVersion = { roundNumber: number; revision: number; requestId: string };

function requestVersion(payload: unknown): RequestVersion {
  if (!payload || typeof payload !== 'object') throw new RuleError('INVALID_REQUEST', '操作信息不完整，请同步牌局后重试');
  const value = payload as Partial<RequestVersion>;
  if (!Number.isSafeInteger(value.roundNumber) || value.roundNumber! < 0 || !Number.isSafeInteger(value.revision) || value.revision! < 0
    || typeof value.requestId !== 'string' || !/^[A-Za-z0-9:_-]{16,128}$/.test(value.requestId)) {
    throw new RuleError('INVALID_REQUEST', '操作信息不完整，请刷新页面后重试');
  }
  return value as RequestVersion;
}

function gameAction(payload: unknown): GameAction {
  const value = payload as Record<string, unknown>;
  switch (value.type) {
    case 'see':
      if (value.cardIndex !== undefined && !Number.isSafeInteger(value.cardIndex)) throw new RuleError('INVALID_ACTION', '看牌位置无效');
      return value.cardIndex === undefined ? { type: 'see' } : { type: 'see', cardIndex: value.cardIndex as number };
    case 'follow': return { type: 'follow' };
    case 'fold': return { type: 'fold' };
    case 'raise':
      if (!Number.isSafeInteger(value.amount)) throw new RuleError('INVALID_ACTION', '加注积分无效');
      return { type: 'raise', amount: value.amount as number };
    case 'compare':
      if (typeof value.targetId !== 'string' || value.targetId.length > 128) throw new RuleError('INVALID_ACTION', '比牌玩家无效');
      return { type: 'compare', targetId: value.targetId };
    default: throw new RuleError('INVALID_ACTION', '未知操作');
  }
}

function actionReceipt(room: GameRoom, playerId: string, version: RequestVersion, action: GameAction | 'start') {
  let ledger = acceptedRequests.get(room.id);
  if (!ledger) { ledger = new Map(); acceptedRequests.set(room.id, ledger); }
  let requests = ledger.get(playerId);
  if (!requests) { requests = new Map(); ledger.set(playerId, requests); }
  for (const [id, accepted] of requests) if (accepted.roundNumber < room.roundNumber - 1) requests.delete(id);
  const fingerprint = JSON.stringify({ roundNumber: version.roundNumber, action });
  const accepted = requests.get(version.requestId);
  if (accepted) {
    if (accepted.fingerprint !== fingerprint) throw new RuleError('REQUEST_ID_REUSED', '此操作编号已用于其他请求，请同步牌局后重试');
    return { duplicate: true, commit: () => {} };
  }
  if (version.roundNumber !== room.roundNumber || version.revision !== room.revision) throw new RuleError('STALE_STATE', '牌局已更新，本次操作未执行，请核对后再操作');
  if ([...requests.values()].filter((entry) => entry.roundNumber === room.roundNumber).length >= MAX_REQUESTS_PER_PLAYER) throw new RuleError('REQUEST_LIMIT', '本局操作过于频繁，请等待下一局');
  return { duplicate: false, commit: () => requests!.set(version.requestId, { fingerprint, roundNumber: version.roundNumber }) };
}

function compareRecipients(room: GameRoom, summary: CompareStartEvent): string[] {
  return room.players.filter((player) => canViewCompare(summary, player.id))
    .flatMap((player) => player.socketId ? [player.socketId] : []);
}

function scheduleCompareReveal(room: GameRoom, summary: CompareStartEvent): void {
  const round = room.round;
  if (!round) return;
  for (const viewer of room.players) {
    if (!viewer.socketId) continue;
    const privateSummary = compareForViewer(summary, viewer.id);
    if (!privateSummary) continue;
    const visibleCards = Object.fromEntries(
      round.players.filter((player) => player.seen && canViewCompareHand(summary, viewer.id, player.id))
        .map((player) => [player.id, player.cards.map((card) => ({ ...card }))]),
    );
    io.to(viewer.socketId).emit('compare:start', { ...privateSummary, visibleCards });
  }

  const order = summary.revealOrder;
  if (order.length === 0) {
    setTimeout(() => {
      if (room.round !== round) return;
      room.completeCompareReveal();
      emitRoom(room);
      for (const socketId of compareRecipients(room, summary)) io.to(socketId).emit('compare:finished', { winnerId: summary.winnerId, loserId: summary.loserId });
    }, COMPARE_INTRO_MS + 650);
    return;
  }

  order.forEach((step, index) => {
    setTimeout(() => {
      // A host reset or a new round can replace the round while timers are pending.
      if (room.round !== round) return;
      try {
        const card = room.revealCompareCard(step.playerId, step.cardIndex);
        for (const viewer of room.players) {
          if (!viewer.socketId || !canViewCompareHand(summary, viewer.id, step.playerId)) continue;
          const privateOrder = compareForViewer(summary, viewer.id)!.revealOrder;
          io.to(viewer.socketId).emit('compare:reveal-card', {
            ...card,
            playerId: step.playerId,
            cardIndex: step.cardIndex,
            sequence: privateOrder.findIndex((candidate) => candidate.playerId === step.playerId && candidate.cardIndex === step.cardIndex) + 1,
            total: privateOrder.length,
          });
        }
        emitRoom(room);
        if (index === order.length - 1) {
          setTimeout(() => {
            if (room.round !== round) return;
            room.completeCompareReveal();
            emitRoom(room);
            for (const socketId of compareRecipients(room, summary)) io.to(socketId).emit('compare:finished', { winnerId: summary.winnerId, loserId: summary.loserId });
          }, 650);
        }
      } catch (error) {
        console.error('compare reveal failed', error);
      }
    }, COMPARE_INTRO_MS + (index + 1) * 650);
  });
}

io.on('connection', (socket) => {
  if (socket.data.accessToken) socket.emit('access:granted', { token: socket.data.accessToken });
  socket.emit('server:ready', { socketId: socket.id });

  socket.on('room:create', (payload: { name?: string } = {}, ack?: (result: unknown) => void) => {
    try {
      const name = String(payload.name ?? '').trim().slice(0, 24) || '玩家';
      const { room, player } = rooms.createRoom(name);
      room.setSocket(player.id, socket.id);
      socket.join(room.id);
      socketContext.set(socket.id, { roomId: room.id, playerId: player.id });
      const resumeToken = randomUUID();
      resumeTokens.set(player.id, resumeToken);
      const result = { ok: true, roomId: room.id, playerId: player.id, resumeToken, state: room.stateFor(player.id) };
      ack?.(result);
      socket.emit('room:state', result.state);
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:join', (payload: { roomId?: string; name?: string; playerId?: string; resumeToken?: string } = {}, ack?: (result: unknown) => void) => {
    try {
      if (payload.playerId) {
        const existing = rooms.get(String(payload.roomId ?? '')).players.find((player) => player.id === payload.playerId);
        if (!existing || !payload.resumeToken || resumeTokens.get(existing.id) !== payload.resumeToken) throw new RuleError('INVALID_SESSION', '房间身份已失效，请重新加入');
        if (existing.socketId && existing.socketId !== socket.id) {
          const oldSocket = io.sockets.sockets.get(existing.socketId);
          oldSocket?.emit('session:replaced');
          oldSocket?.disconnect(true);
        }
        payload.name = existing.name;
      }
      const { room, player } = rooms.join(String(payload.roomId ?? ''), String(payload.name ?? ''), payload.playerId);
      room.setSocket(player.id, socket.id);
      socket.join(room.id);
      socketContext.set(socket.id, { roomId: room.id, playerId: player.id });
      const resumeToken = resumeTokens.get(player.id) ?? randomUUID();
      resumeTokens.set(player.id, resumeToken);
      const result = { ok: true, roomId: room.id, playerId: player.id, resumeToken, state: room.stateFor(player.id) };
      ack?.(result);
      emitRoom(room);
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:ready', (payload: { ready?: boolean } = {}, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', 'Join a room first');
      const room = rooms.get(context.roomId); room.setReady(context.playerId, payload.ready !== false); emitRoom(room); ack?.({ ok: true });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:rename', (payload: { name?: string } = {}, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id);
      if (!context) throw new RuleError('NOT_IN_ROOM', '请先加入房间');
      const name = String(payload.name ?? '').trim();
      if (!name || name.length > 24) throw new RuleError('INVALID_NAME', '昵称需为1至24个字符');
      const room = rooms.get(context.roomId);
      room.renamePlayer(context.playerId, name);
      emitRoom(room);
      ack?.({ ok: true, state: room.stateFor(context.playerId) });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:leave', (_payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id);
      if (!context) { ack?.({ ok: true }); return; }
      const room = rooms.get(context.roomId);
      if (room.round?.status === 'active') throw new RuleError('ROUND_ACTIVE', '本局进行中，请在本局结束后退出房间');
      room.removePlayer(context.playerId);
      resumeTokens.delete(context.playerId);
      acceptedRequests.get(room.id)?.delete(context.playerId);
      socketContext.delete(socket.id);
      socket.leave(room.id);
      if (room.players.length) emitRoom(room);
      else { rooms.rooms.delete(room.id); acceptedRequests.delete(room.id); }
      ack?.({ ok: true });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:sync', (_payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', '请先加入房间');
      const state = rooms.get(context.roomId).stateFor(context.playerId);
      socket.emit('room:state', state);
      ack?.({ ok: true, state });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:handover', (payload: { targetId?: string } = {}, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', '请先加入房间');
      const room = rooms.get(context.roomId);
      if (typeof payload.targetId !== 'string') throw new RuleError('PLAYER_NOT_FOUND', '请选择接手开局的玩家');
      room.transferStart(context.playerId, payload.targetId);
      emitRoom(room);
      ack?.({ ok: true, state: room.stateFor(context.playerId) });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:claim-start', (_payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', '请先加入房间');
      const room = rooms.get(context.roomId);
      room.claimStart(context.playerId);
      emitRoom(room);
      ack?.({ ok: true, state: room.stateFor(context.playerId) });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('room:start', (payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', 'Join a room first');
      const room = rooms.get(context.roomId);
      const receipt = actionReceipt(room, context.playerId, requestVersion(payload), 'start');
      if (receipt.duplicate) { ack?.({ ok: true, duplicate: true, state: room.stateFor(context.playerId) }); return; }
      room.startRound(context.playerId);
      receipt.commit();
      emitRoom(room);
      ack?.({ ok: true, state: room.stateFor(context.playerId) });
    } catch (error) {
      const context = socketContext.get(socket.id);
      const state = context && rooms.rooms.get(context.roomId)?.stateFor(context.playerId);
      if (state) socket.emit('room:state', state);
      ack?.({ ok: false, error: errorMessage(error), state });
    }
  });

  socket.on('game:action', (payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', 'Join a room first');
      const room = rooms.get(context.roomId);
      const version = requestVersion(payload);
      const action = gameAction(payload);
      const receipt = actionReceipt(room, context.playerId, version, action);
      if (receipt.duplicate) { ack?.({ ok: true, duplicate: true, state: room.stateFor(context.playerId) }); return; }
      const result = room.applyAction(context.playerId, action);
      receipt.commit();
      emitRoom(room);
      if (result.compare) scheduleCompareReveal(room, result.compare);
      ack?.({ ok: true, ...result, state: room.stateFor(context.playerId), compare: result.compare ? compareForViewer(result.compare, context.playerId) : undefined });
    } catch (error) {
      const context = socketContext.get(socket.id);
      const room = context && rooms.rooms.get(context.roomId);
      const state = room && context ? room.stateFor(context.playerId) : undefined;
      if (state) socket.emit('room:state', state);
      ack?.({ ok: false, error: errorMessage(error), state });
    }
  });

  socket.on('room:reset', (_payload: unknown, ack?: (result: unknown) => void) => {
    try {
      const context = socketContext.get(socket.id); if (!context) throw new RuleError('NOT_IN_ROOM', 'Join a room first');
      const room = rooms.get(context.roomId);
      room.resetScores(context.playerId);
      // resetScores advances the revision, so discarded receipts cannot make
      // delayed packets valid; releasing the ledger also releases this round's cap.
      acceptedRequests.delete(room.id);
      emitRoom(room);
      ack?.({ ok: true, state: room.stateFor(context.playerId) });
    } catch (error) { ack?.({ ok: false, error: errorMessage(error) }); }
  });

  socket.on('disconnect', () => {
    const context = socketContext.get(socket.id); if (!context) return;
    const room = rooms.rooms.get(context.roomId);
    if (room?.players.find((player) => player.id === context.playerId)?.socketId === socket.id) {
      room.setSocket(context.playerId, undefined);
      emitRoom(room);
    }
    socketContext.delete(socket.id);
  });
});

const port = Number(process.env.PORT ?? 3000);
httpServer.listen(port, () => console.log(`zhajinhua server listening on :${port}`));

export { app, httpServer, io, rooms, holdemRooms };
