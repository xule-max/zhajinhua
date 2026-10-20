import type { Namespace, Socket } from 'socket.io';
import { RuleError } from '@zhajinhua/shared';
import type { HoldemAck, HoldemAction } from '@zhajinhua/shared';
import type { createAccessGate } from './access.js';
import { HoldemRoomManager, type HoldemRoom } from './holdemRoom.js';

function objectPayload(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RuleError('INVALID_PAYLOAD', '请求格式不正确');
  return value as Record<string, unknown>;
}
function nameFrom(value: unknown, fallback = false) {
  if (fallback && (value === undefined || value === '')) return '玩家';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 24) throw new RuleError('INVALID_NAME', '昵称需为1至24个字符');
  return value.trim();
}
function actionFrom(value: unknown): HoldemAction {
  const action = objectPayload(value);
  if (!['fold', 'check', 'call', 'bet', 'raise', 'all-in'].includes(String(action.type))) throw new RuleError('INVALID_ACTION', '不支持的德州操作');
  const isRaise = action.type === 'bet' || action.type === 'raise';
  if (Object.keys(action).some((key) => !['type', ...(isRaise ? ['to'] : [])].includes(key))) throw new RuleError('INVALID_ACTION', '操作包含未知字段');
  if (isRaise && (!Number.isSafeInteger(action.to) || Number(action.to) <= 0)) throw new RuleError('INVALID_ACTION', '下注总额需为正整数');
  return isRaise ? { type: action.type as 'bet' | 'raise', to: Number(action.to) } : { type: action.type as 'fold' | 'check' | 'call' | 'all-in' };
}

/** All contexts and resume credentials belong only to this namespace. */
export function registerHoldem(namespace: Namespace, authorize: ReturnType<typeof createAccessGate>) {
  const manager = new HoldemRoomManager();
  const contexts = new Map<string, { roomId: string; playerId: string }>();
  const broadcast = (room: HoldemRoom) => {
    for (const player of room.players) if (player.socketId) namespace.to(player.socketId).emit('room:state', room.stateFor(player.id));
  };
  namespace.use((socket, next) => {
    const result = authorize(socket.handshake.auth ?? {}, socket.handshake.address);
    if (result.error) { next(Object.assign(new Error('请输入有效的访问密钥'), { data: { code: result.error } })); return; }
    socket.data.accessToken = result.token; next();
  });
  namespace.on('connection', (socket: Socket) => {
    if (socket.data.accessToken) socket.emit('access:granted', { token: socket.data.accessToken });
    socket.emit('server:ready', { socketId: socket.id, mode: 'texas-holdem' });
    const current = () => {
      const context = contexts.get(socket.id);
      if (!context) throw new RuleError('NOT_IN_ROOM', '请先加入德州房间');
      const room = manager.get(context.roomId), player = room.player(context.playerId);
      if (player.socketId !== socket.id) throw new RuleError('INVALID_SESSION', '房间身份已失效');
      return { room, player };
    };
    const bind = (event: string, handler: (payload: Record<string, unknown>) => HoldemAck) => {
      socket.on(event, (payload: unknown, ack?: (result: HoldemAck) => void) => {
        try { const result = handler(objectPayload(payload)); if (typeof ack === 'function') ack(result); }
        catch (error) {
          const context = contexts.get(socket.id), room = context && manager.rooms.get(context.roomId);
          const state = room && context ? room.stateFor(context.playerId) : undefined;
          if (state) socket.emit('room:state', state);
          if (typeof ack === 'function') ack({ ok: false, error: error instanceof RuleError ? { code: error.code, message: error.message } : { code: 'INTERNAL_ERROR', message: '请求处理失败' }, state });
        }
      });
    };
    bind('room:create', (payload) => {
      if (contexts.has(socket.id)) throw new RuleError('ALREADY_IN_ROOM', '请先退出当前德州房间');
      const { room, player } = manager.createRoom(nameFrom(payload.name, true), payload.settings);
      room.setSocket(player.id, socket.id); contexts.set(socket.id, { roomId: room.id, playerId: player.id }); socket.join(room.id);
      broadcast(room); return { ok: true, roomId: room.id, playerId: player.id, resumeToken: player.resumeToken, state: room.stateFor(player.id) };
    });
    bind('room:join', (payload) => {
      if (typeof payload.roomId !== 'string' || !/^[A-Za-z0-9]{8}$/.test(payload.roomId)) throw new RuleError('INVALID_ROOM_ID', '请输入八位房间号');
      const room = manager.get(payload.roomId), context = contexts.get(socket.id);
      if (context && (context.roomId !== room.id || context.playerId !== payload.playerId)) throw new RuleError('ALREADY_IN_ROOM', '请先退出当前德州房间');
      let player;
      if (payload.playerId !== undefined) {
        if (typeof payload.playerId !== 'string' || typeof payload.resumeToken !== 'string') throw new RuleError('INVALID_SESSION', '恢复身份已失效');
        player = room.players.find((candidate) => candidate.id === payload.playerId && candidate.resumeToken === payload.resumeToken);
        if (!player) throw new RuleError('INVALID_SESSION', '恢复身份已失效');
        if (player.socketId && player.socketId !== socket.id) {
          const old = namespace.sockets.get(player.socketId);
          contexts.delete(player.socketId); old?.emit('session:replaced'); old?.disconnect(false);
        }
      } else player = room.addPlayer(nameFrom(payload.name, true));
      if (player.socketId !== socket.id) room.setSocket(player.id, socket.id);
      contexts.set(socket.id, { roomId: room.id, playerId: player.id }); socket.join(room.id);
      broadcast(room); return { ok: true, roomId: room.id, playerId: player.id, resumeToken: player.resumeToken, state: room.stateFor(player.id) };
    });
    bind('room:ready', (payload) => {
      if (typeof payload.ready !== 'boolean') throw new RuleError('INVALID_PAYLOAD', '准备状态需为布尔值');
      const { room, player } = current(); room.setReady(player.id, payload.ready); broadcast(room); return { ok: true, state: room.stateFor(player.id) };
    });
    bind('room:start', () => { const { room, player } = current(); room.startRound(player.id); broadcast(room); return { ok: true, state: room.stateFor(player.id) }; });
    bind('room:handover', (payload) => {
      if (Object.keys(payload).some((key) => key !== 'targetId') || typeof payload.targetId !== 'string' || !payload.targetId) throw new RuleError('INVALID_PAYLOAD', '请选择有效的在线玩家');
      const { room, player } = current(); room.transferStart(player.id, payload.targetId); broadcast(room); return { ok: true, state: room.stateFor(player.id) };
    });
    bind('room:claim-start', (payload) => {
      if (Object.keys(payload).length) throw new RuleError('INVALID_PAYLOAD', '接管请求包含未知字段');
      const { room, player } = current(); room.claimStart(player.id); broadcast(room); return { ok: true, state: room.stateFor(player.id) };
    });
    bind('room:rename', (payload) => { const { room, player } = current(); room.rename(player.id, nameFrom(payload.name)); broadcast(room); return { ok: true, state: room.stateFor(player.id) }; });
    bind('room:reset', () => { const { room, player } = current(); room.reset(player.id); broadcast(room); return { ok: true, state: room.stateFor(player.id) }; });
    bind('room:rebuy', (payload) => {
      if (Object.keys(payload).some((key) => !['revision', 'roundNumber'].includes(key))) throw new RuleError('INVALID_PAYLOAD', '补充筹码请求包含未知字段');
      const { room, player } = current(); room.rebuy(player.id, payload.revision as number, payload.roundNumber as number);
      broadcast(room); return { ok: true, state: room.stateFor(player.id) };
    });
    bind('room:leave', () => {
      if (!contexts.has(socket.id)) return { ok: true };
      const { room, player } = current(); room.removePlayer(player.id); contexts.delete(socket.id); socket.leave(room.id);
      if (room.players.length) broadcast(room); else manager.rooms.delete(room.id);
      return { ok: true };
    });
    bind('game:action', (payload) => {
      const { room, player } = current();
      room.applyAction(player.id, actionFrom(payload.action), payload.revision as number, payload.roundNumber as number);
      broadcast(room); return { ok: true, state: room.stateFor(player.id) };
    });
    socket.on('disconnect', () => {
      const context = contexts.get(socket.id); contexts.delete(socket.id);
      if (!context) return;
      const room = manager.rooms.get(context.roomId), player = room?.players.find((candidate) => candidate.id === context.playerId);
      if (room && player?.socketId === socket.id) { room.setSocket(player.id, undefined); broadcast(room); }
    });
  });
  return manager;
}
