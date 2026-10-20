import { create } from 'zustand'
import { io, type Socket } from 'socket.io-client'
import type { HoldemAck, HoldemAction, HoldemRoomState } from '@zhajinhua/shared'
import { readAccessToken, saveAccessToken, clearAccessToken } from './accessSession'
import { useGameStore } from './gameStore'
import { playSound, stopTransientSounds } from '../audio/sound'
import { HoldemSoloGame } from '../holdem/solo'

interface HoldemSession { roomId: string; playerId: string; resumeToken: string; name: string }
const sessionKey = 'friends-holdem-room-session'
export function readHoldemSession(): HoldemSession | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey) ?? localStorage.getItem(sessionKey) ?? 'null')
    if (['roomId', 'playerId', 'resumeToken', 'name'].every(key => typeof saved?.[key] === 'string' && saved[key])) return saved
  } catch {}
}
function saveSession(session: HoldemSession) {
  try { sessionStorage.setItem(sessionKey, JSON.stringify(session)) } catch {}
  try { localStorage.setItem(sessionKey, JSON.stringify(session)) } catch {}
}
function clearSession() {
  const current = readHoldemSession()
  try {
    if (JSON.parse(localStorage.getItem(sessionKey) ?? 'null')?.playerId === current?.playerId) localStorage.removeItem(sessionKey)
    sessionStorage.setItem(sessionKey, 'null')
  } catch {}
}

interface HoldemStore {
  playMode: 'online' | 'solo'
  presentationEpoch: number
  state?: HoldemRoomState
  playerId?: string
  connectionStatus: 'connecting' | 'connected' | 'error'
  pending: boolean
  error?: string
  notice: string
  connect: () => void
  disconnect: () => void
  createRoom: (name: string) => Promise<void>
  startSolo: (name: string) => Promise<void>
  joinRoom: (roomId: string, name: string) => Promise<void>
  ready: (ready: boolean) => Promise<void>
  start: () => Promise<void>
  action: (action: HoldemAction) => Promise<void>
  rebuy: () => Promise<void>
  rename: (name: string) => Promise<void>
  leave: () => Promise<void>
  reset: () => Promise<void>
  handoverStart: (targetId: string) => Promise<void>
  claimStart: () => Promise<void>
}
let socket: Socket | undefined
let generation = 0
let requestSequence = 0
let activeRequest = 0
let resuming = false
let soloGame: HoldemSoloGame | undefined

async function soloRequest(operation: (game: HoldemSoloGame) => void) {
  const current = useHoldemStore.getState()
  if (!soloGame || current.playMode !== 'solo') throw new Error('单机练习已结束')
  if (current.pending) throw new Error('操作正在处理，请稍候')
  const game = soloGame
  useHoldemStore.setState({ pending: true, error: undefined })
  try {
    await Promise.resolve()
    if (soloGame !== game) throw new Error('单机练习已结束')
    operation(game)
  } catch (error) {
    const message = error instanceof Error ? error.message : '操作失败，请重试'
    useHoldemStore.setState({ error: message })
    throw new Error(message)
  } finally {
    useHoldemStore.setState({ pending: false })
  }
}

function acceptState(state?: HoldemRoomState, silent = false) {
  if (!state || state.mode !== 'texas-holdem') return
  const previous = useHoldemStore.getState().state
  if (previous?.roomId === state.roomId && previous.revision > state.revision) return
  // Broadcast and acknowledgement may contain the same revision. A normal ACK
  // should not retrigger effects; a recovery/rejection is a presentation rebase.
  if (!silent && previous?.roomId === state.roomId && previous.revision === state.revision) return
  if (!silent && !document.hidden && previous?.roomId === state.roomId) {
    const sameHand = previous.roundNumber === state.roundNumber
    if (!sameHand && state.status === 'active') playSound('round-start')
    if (sameHand && previous.status === 'active' && state.round && previous.round) {
      const bettor = state.round.players.find(player => player.contribution > (previous.round!.players.find(old => old.id === player.id)?.contribution ?? player.contribution))
      if (bettor) playSound(state.round.currentBet > previous.round.currentBet ? 'raise' : 'follow')
      const folded = state.round.players.some(player => player.folded && !previous.round!.players.find(old => old.id === player.id)?.folded)
      if (folded) playSound('fold')
      // Card sounds follow the visual deal/reveal schedule in the presentation.
      // Winner sounds are played by the presentation after the final card animation.
    }
  }
  useHoldemStore.setState(current => ({ state, ...(silent ? { presentationEpoch: current.presentationEpoch + 1 } : {}) }))
}

async function request(event: string, payload: unknown = {}): Promise<HoldemAck> {
  const current = useHoldemStore.getState()
  if (!socket?.connected || current.connectionStatus !== 'connected') throw new Error('连接尚未恢复，请稍后重试')
  if (current.pending || resuming) throw new Error('操作正在确认，请稍候')
  const requestId = ++requestSequence
  const requestGeneration = generation
  const requestSocket = socket
  activeRequest = requestId
  useHoldemStore.setState({ pending: true, error: undefined })
  try {
    const result: HoldemAck = await requestSocket.timeout(8000).emitWithAck(event, payload)
    if (generation !== requestGeneration || socket !== requestSocket) throw new Error('连接已变化，请核对当前牌局')
    if (!result?.ok) {
      acceptState(result?.state, true)
      throw new Error(result?.error?.message ?? '操作未成功，请重试')
    }
    acceptState(result.state)
    return result
  } catch (error) {
    const message = error instanceof Error && !error.message.includes('timed out') ? error.message : '操作未确认，请核对牌局；不会自动重复下注'
    if (generation === requestGeneration) useHoldemStore.setState({ error: message })
    throw new Error(message)
  } finally {
    if (activeRequest === requestId) {
      activeRequest = 0
      useHoldemStore.setState({ pending: false })
    }
  }
}

async function enter(event: 'room:create' | 'room:join', name: string, roomId?: string) {
  const result = await request(event, { name, ...(roomId ? { roomId: roomId.trim().toUpperCase() } : {}) })
  if (!result.roomId || !result.playerId || !result.resumeToken || !result.state) throw new Error('房间身份未确认，请重新连接')
  saveSession({ roomId: result.roomId, playerId: result.playerId, resumeToken: result.resumeToken, name })
  useHoldemStore.setState({ playerId: result.playerId, state: result.state, notice: '已进入德州扑克房间' })
}

export const useHoldemStore = create<HoldemStore>((set, get) => ({
  playMode: 'online',
  presentationEpoch: 0,
  connectionStatus: 'connecting', pending: false, notice: '正在连接德州扑克服务器…',
  connect: () => {
    if (get().playMode === 'solo') return
    if (socket) {
      if (!socket.connected) { socket.auth = callback => callback({ accessToken: readAccessToken() }); socket.connect() }
      return
    }
    const origin = import.meta.env.VITE_SOCKET_URL || window.location.origin
    socket = io(`${origin.replace(/\/$/, '')}/holdem`, { auth: callback => callback({ accessToken: readAccessToken() }), autoConnect: false, forceNew: true })
    const currentSocket = socket
    currentSocket.on('access:granted', ({ token }: { token: string }) => {
      saveAccessToken(token)
      currentSocket.auth = { accessToken: token }
    })
    currentSocket.on('connect', async () => {
      generation++
      resuming = false
      set({ presentationEpoch: get().presentationEpoch + 1, connectionStatus: 'connected', error: undefined, notice: '德州扑克服务器已连接' })
      const session = readHoldemSession()
      if (!session) return
      resuming = true
      const restoreGeneration = generation
      set({ playerId: session.playerId, pending: true, notice: '正在恢复原德州扑克房间…' })
      try {
        const result: HoldemAck = await currentSocket.timeout(8000).emitWithAck('room:join', session)
        if (generation !== restoreGeneration) return
        if (!result.ok) {
          if (['ROOM_NOT_FOUND', 'INVALID_SESSION'].includes(result.error?.code ?? '')) {
            clearSession()
            set({ state: undefined, playerId: undefined })
          }
          throw new Error(result.error?.message ?? '原房间恢复失败')
        }
        acceptState(result.state, true)
        set({ notice: '已恢复原房间与筹码' })
      } catch (error) {
        if (generation === restoreGeneration) set({ error: error instanceof Error ? error.message : '原房间恢复超时，请重新连接' })
      } finally {
        if (generation === restoreGeneration) { resuming = false; set({ pending: false }) }
      }
    })
    currentSocket.on('room:state', (state: HoldemRoomState) => acceptState(state, resuming))
    currentSocket.on('disconnect', () => {
      stopTransientSounds()
      generation++
      activeRequest = 0
      resuming = false
      set({ presentationEpoch: get().presentationEpoch + 1, connectionStatus: 'error', pending: false, notice: '连接中断，正在恢复原德州扑克房间…' })
    })
    currentSocket.on('connect_error', (error: Error & { data?: { code?: string } }) => {
      generation++
      activeRequest = 0
      resuming = false
      set({ presentationEpoch: get().presentationEpoch + 1, connectionStatus: 'error', pending: false, error: '无法连接德州扑克服务器，请稍后重试' })
      if (error.data?.code?.startsWith('ACCESS_')) {
        clearAccessToken()
        useGameStore.setState({ accessStatus: 'locked', lastEvent: '访问验证已失效，请重新输入密钥' })
      }
    })
    currentSocket.on('session:replaced', () => {
      stopTransientSounds()
      // The replacement tab still owns the shared recovery identity.
      try { sessionStorage.setItem(sessionKey, 'null') } catch {}
      set({ presentationEpoch: get().presentationEpoch + 1, state: undefined, playerId: undefined, error: '此座位已在另一个页面恢复，请在那个页面继续游戏' })
    })
    currentSocket.connect()
  },
  disconnect: () => {
    const wasSolo = get().playMode === 'solo'
    stopTransientSounds()
    generation++
    activeRequest = 0
    resuming = false
    socket?.removeAllListeners()
    socket?.disconnect()
    socket = undefined
    soloGame?.dispose()
    soloGame = undefined
    set({ presentationEpoch: get().presentationEpoch + 1, playMode: 'online', connectionStatus: 'connecting', pending: false, ...(wasSolo ? { state: undefined, playerId: undefined } : {}) })
  },
  startSolo: async name => {
    if (get().state) throw new Error('请先退出当前牌局')
    if (!name.trim() || name.trim().length > 24) throw new Error('昵称需为 1–24 个字')
    // Preserve the online recovery credential; practice owns no server seat.
    get().disconnect()
    useGameStore.getState().disconnect()
    const game = new HoldemSoloGame(name.trim(), state => {
      if (soloGame === game && get().playMode === 'solo') acceptState(state)
    })
    soloGame = game
    set({ presentationEpoch: get().presentationEpoch + 1, playMode: 'solo', state: game.snapshot(), playerId: game.playerId, connectionStatus: 'connected', pending: false, error: undefined, notice: '单机练习 · 4 位人机' })
    await soloRequest(current => current.start())
  },
  createRoom: name => enter('room:create', name.trim()),
  joinRoom: (roomId, name) => enter('room:join', name.trim(), roomId),
  ready: async ready => { if (get().playMode === 'solo') return; await request('room:ready', { ready }) },
  start: async () => {
    if (get().playMode === 'solo') return soloRequest(game => game.start())
    const state = get().state; await request('room:start', { revision: state?.revision, roundNumber: state?.roundNumber })
  },
  action: async action => {
    const state = get().state
    if (!state?.round || state.status !== 'active') throw new Error('当前没有进行中的牌局')
    if (get().playMode === 'solo') return soloRequest(game => game.action(action))
    await request('game:action', { action, revision: state.revision, roundNumber: state.roundNumber })
  },
  rebuy: async () => {
    const state = get().state
    if (!state) throw new Error('请先进入德州房间')
    if (get().playMode === 'solo') await soloRequest(game => game.rebuy())
    else await request('room:rebuy', { revision: state.revision, roundNumber: state.roundNumber })
    set({ notice: `已补充 ${state.settings.initialStack} 筹码，可参加下一手` })
  },
  rename: async name => {
    if (get().playMode === 'solo') return soloRequest(game => game.rename(name.trim()))
    await request('room:rename', { name: name.trim() })
    const session = readHoldemSession()
    if (session) saveSession({ ...session, name: name.trim() })
  },
  leave: async () => {
    if (get().playMode === 'solo') {
      soloGame?.leave()
      soloGame = undefined
      stopTransientSounds()
      set({ presentationEpoch: get().presentationEpoch + 1, playMode: 'online', state: undefined, playerId: undefined, connectionStatus: 'connecting', pending: false, error: undefined, notice: '已退出单机练习' })
      useGameStore.getState().connect()
      get().connect()
      return
    }
    await request('room:leave')
    clearSession()
    set({ presentationEpoch: get().presentationEpoch + 1, state: undefined, playerId: undefined, error: undefined, notice: '已退出德州扑克房间' })
  },
  reset: async () => {
    if (get().playMode === 'solo') return soloRequest(game => {
      game.reset()
      set({ presentationEpoch: get().presentationEpoch + 1 })
      game.start()
    })
    await request('room:reset')
    set({ presentationEpoch: get().presentationEpoch + 1 })
  },
  handoverStart: async targetId => {
    if (get().playMode === 'solo') throw new Error('单机练习无需交接开局权限')
    await request('room:handover', { targetId })
  },
  claimStart: async () => {
    if (get().playMode === 'solo') throw new Error('单机练习无需接管开局权限')
    await request('room:claim-start')
  },
}))
