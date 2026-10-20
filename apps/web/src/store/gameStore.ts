import { create } from 'zustand'
import { io, type Socket } from 'socket.io-client'
import { canViewCompareHand, compareForViewer, COMPARE_INTRO_MS } from '@zhajinhua/shared'
import type { GameAction, SessionSummary } from '@zhajinhua/shared'
import { ZhajinhuaSoloGame } from '../zhajinhua/solo'
import { playSound, stopTransientSounds } from '../audio/sound'
import { roomSounds } from '../audio/roomSounds'
import { readRoomSession, saveRoomSession, clearRoomSession } from './roomSession'
import { readAccessToken, saveAccessToken, clearAccessToken } from './accessSession'
import type { CompareRevealCardEvent, CompareStartEvent, RoomStateEvent } from '@zhajinhua/shared'

export type Suit = 'spade' | 'club' | 'heart' | 'diamond'
export type CardRank = 'A' | 'K' | 'Q' | 'J' | '10' | '9' | '8' | '7' | '6' | '5' | '4' | '3' | '2'
export type CardPhase = 'hidden' | 'peeking' | 'revealed'

export interface PlayingCard {
  id: string
  suit: Suit
  rank: CardRank
  phase: CardPhase
}

export interface Player {
  connected?: boolean
  participating?: boolean
  id: string
  name: string
  initials: string
  score: number
  state: '闷牌' | '已看牌' | '已弃牌'
  seat: 'top' | 'left' | 'right' | 'bottom' | 'far-left' | 'far-right'
  accent: string
  isSelf?: boolean
  ready?: boolean
  handCategory?: string
}

export type ConnectionStatus = 'mock' | 'connecting' | 'connected' | 'error'
export type PendingAction = 'follow' | 'raise' | 'fold' | 'compare' | 'ready' | 'start'

export interface LobbyPlayer {
  connected?: boolean
  /** Completed-hand total; active wagers still in the pot are not losses yet. */
  cumulativeScore?: number
  roundDelta?: number
  id: string
  name: string
  score: number
  ready: boolean
  handCategory?: string
  cards?: PlayingCard[]
}

export interface CompareState {
  intro?: boolean
  initiatorSeen: boolean
  targetSeen: boolean
  initiatorId: string
  targetId: string
  winnerId: string
  loserId: string
  initiatorCategory: string
  targetCategory: string
  open: boolean
  revealOrder: Array<{ playerId: string; cardIndex: number }>
  revealed: number
  total: number
  cards: Record<string, PlayingCard[]>
  finished?: boolean
}

export interface GameState {
  playMode: 'online' | 'solo'
  history: Array<{ id: number; round: number; text: string }>
  resumeEpoch: number
  accessStatus: 'checking' | 'locked' | 'granted'
  unlockAccess: (key: string) => void
  pendingAction?: PendingAction
  /** Charged requests stay disabled until an uncertain result is resynchronized. */
  actionSyncing: boolean
  betMotion?: { id: number; playerId: string; amount: number; action: 'follow' | 'raise'; previousPot: number; pot: number }
  actionNotice?: { id: number; playerId: string; text: string }
  roomCode: string
  round: number
  revision: number
  starterId?: string
  starterClaimAt?: number
  sessionSummary?: SessionSummary
  participating: boolean
  /** Player id who starts the current round (the seat after last round's winner). */
  firstPlayerId?: string
  pot: number
  currentBet: number
  currentPlayerId: string
  isStarted: boolean
  isComparing: boolean
  comparePending: boolean
  /** Keep server-revealed cards face down until the local reveal animation reaches them. */
  handRevealAnimation: boolean
  hand: PlayingCard[]
  players: Player[]
  lastEvent: string
  connectionStatus: ConnectionStatus
  roomId?: string
  playerId?: string
  hostId?: string
  roundWinnerId?: string
  inRoom: boolean
  isOnline: boolean
  lobbyPlayers: LobbyPlayer[]
  roomStatus: 'waiting' | 'active' | 'finished'
  compare?: CompareState
  /** Public avatar animation, containing no cards or comparison outcome. */
  compareDuel?: { id: number; initiatorId: string; targetId: string }
  connect: () => void
  disconnect: () => void
  createRoom: (name: string) => void
  startSolo: (name: string) => Promise<void>
  resetSolo: () => void
  joinRoom: (roomId: string, name: string) => void
  leaveRoom: () => Promise<void>
  toggleReady: (ready?: boolean) => void
  startRoom: () => void
  renamePlayer: (name: string) => Promise<void>
  handoverStart: (targetId: string) => Promise<void>
  claimStart: () => Promise<void>
  revealHand: () => void
  peekCard: (index: number) => void
  setCardPhase: (index: number, phase: CardPhase) => void
  follow: () => void
  raise: (amount: number) => void
  fold: () => void
  startCompare: (targetId?: string) => void
  finishCompare: () => void
  setLastEvent: (message: string) => void
}

const demoHand: PlayingCard[] = [
  { id: 'h-1', suit: 'spade', rank: 'A', phase: 'hidden' },
  { id: 'h-2', suit: 'spade', rank: 'K', phase: 'hidden' },
  { id: 'h-3', suit: 'spade', rank: 'Q', phase: 'hidden' },
]

const demoPlayers: Player[] = [
  { id: 'mina', name: '米娜', initials: '米', score: 268, state: '已看牌', seat: 'top', accent: '#c09363' },
  { id: 'logan', name: '洛根', initials: '洛', score: -86, state: '闷牌', seat: 'far-left', accent: '#607ba8' },
  { id: 'xiaoyu', name: '小宇', initials: '宇', score: 142, state: '闷牌', seat: 'left', accent: '#966ca2' },
  { id: 'jiayi', name: '嘉怡', initials: '嘉', score: 86, state: '闷牌', seat: 'right', accent: '#4a9b91' },
  { id: 'alex', name: 'Alex', initials: 'A', score: 34, state: '闷牌', seat: 'far-right', accent: '#6d896f' },
  { id: 'you', name: '你', initials: '你', score: 0, state: '闷牌', seat: 'bottom', accent: '#c69c58', isSelf: true },
]

const mockMode = import.meta.env.VITE_MOCK === 'true'
const socketUrl = mockMode ? undefined : (import.meta.env.VITE_SOCKET_URL || (typeof window !== 'undefined' ? window.location.origin : undefined))
const onlineMode = Boolean(socketUrl)
let socket: Socket | undefined
let soloGame: ZhajinhuaSoloGame | undefined
let removeVisibilityListener: (() => void) | undefined
const REVEAL_STAGGER_MS = 470
const REVEAL_DURATION_MS = 650

const seatsByPlayerCount: Record<number, Player['seat'][]> = {
  1: ['bottom'],
  2: ['bottom', 'top'],
  3: ['bottom', 'far-left', 'far-right'],
  4: ['bottom', 'left', 'top', 'right'],
  5: ['bottom', 'left', 'far-left', 'far-right', 'right'],
  6: ['bottom', 'left', 'far-left', 'top', 'far-right', 'right'],
}
const accents = ['#c09363', '#607ba8', '#966ca2', '#4a9b91', '#6d896f', '#c69c58']

function displayRank(rank: number): CardRank {
  const labels: Record<number, CardRank> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2' }
  return labels[rank] ?? '2'
}

function displaySuit(suit: string): Suit {
  return ({ spades: 'spade', clubs: 'club', hearts: 'heart', diamonds: 'diamond' } as Record<string, Suit>)[suit] ?? 'spade'
}

function mapCard(card: { suit: string; rank: number }, phase: CardPhase = 'hidden', id = `${card.suit}-${card.rank}`): PlayingCard {
  return { id, suit: displaySuit(card.suit), rank: displayRank(card.rank), phase }
}

function placeholderCard(index: number): PlayingCard {
  return { ...demoHand[index % demoHand.length], id: `placeholder-${index}`, phase: 'hidden' }
}

function mergeHandFromServer(localHand: PlayingCard[], serverCards: NonNullable<RoomStateEvent['round']>['players'][number]['cards'] | undefined, animating = false): PlayingCard[] {
  if (!serverCards) return [0, 1, 2].map(placeholderCard)

  return [0, 1, 2].map((index) => {
    const serverCard = serverCards[index]
    if (!serverCard) {
      return placeholderCard(index)
    }
    const id = `${serverCard.suit}-${serverCard.rank}-${index}`
    const local = localHand[index]
    const mapped = mapCard(serverCard, 'revealed', id)
    if (animating) return { ...mapped, phase: local?.phase ?? 'hidden' }
    return mapped
  })
}

let revealGeneration = 0
let compareGeneration = 0
let duelSequence = 0
let duelTimer: ReturnType<typeof setTimeout> | undefined
let previousSoundState: RoomStateEvent | undefined
let betMotionSequence = 0
let actionNoticeSequence = 0
let actionGeneration = 0
let connectionGeneration = 0
let activeAction: { generation: number; roomId?: string; playerId?: string; round: number; kind: PendingAction; message: string; confirmedMessage?: string } | undefined

const actionNames: Record<PendingAction, string> = { follow: '跟注', raise: '加注', fold: '弃牌', compare: '比牌', ready: '准备状态', start: '开局' }
type ActionAcknowledgement = { ok: boolean; state?: RoomStateEvent; error?: { code?: string; message: string } }
let requestSequence = 0
const requestPrefix = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

function onlinePayload(payload: unknown, state = useGameStore.getState()) {
  return { ...(payload as object), roundNumber: state.round, revision: state.revision, requestId: `${requestPrefix}-${++requestSequence}` }
}

/** This ordered, authenticated read follows the uncertain packet; it never resends it. */
function resyncAction(message: string): void {
  const requestSocket = socket
  const state = useGameStore.getState()
  if (!requestSocket?.connected || state.playMode === 'solo') return
  const generation = connectionGeneration
  useGameStore.setState({ actionSyncing: true, lastEvent: `${message}，正在同步牌局…` })
  requestSocket.timeout(5000).emit('room:sync', {}, (error: Error | null, result?: ActionAcknowledgement) => {
    const current = useGameStore.getState()
    if (socket !== requestSocket || connectionGeneration !== generation || current.roomId !== state.roomId || current.playerId !== state.playerId) return
    if (error || !result?.ok || !result.state) {
      useGameStore.setState({ lastEvent: '牌局状态尚未确认，请刷新重连后继续操作' })
      return
    }
    acceptRoomState(result.state)
    useGameStore.setState({ actionSyncing: false, lastEvent: '已同步最新牌局，请核对后继续操作' })
  })
}

function changeStartControl(event: 'room:handover' | 'room:claim-start', payload: object): Promise<void> {
  return new Promise((resolve, reject) => {
    const state = useGameStore.getState()
    const requestSocket = socket
    if (state.playMode === 'solo' || !requestSocket?.connected || state.connectionStatus !== 'connected') { reject(new Error('服务器未连接，请稍后再试')); return }
    if (state.pendingAction || state.actionSyncing) { reject(new Error('操作正在确认，请稍后再试')); return }
    const generation = connectionGeneration
    requestSocket.timeout(8000).emit(event, payload, (error: Error | null, result?: ActionAcknowledgement) => {
      const current = useGameStore.getState()
      if (socket !== requestSocket || generation !== connectionGeneration || current.roomId !== state.roomId || current.playerId !== state.playerId) { reject(new Error('房间连接已变化，请核对当前房间')); return }
      if (result?.state) acceptRoomState(result.state)
      if (error || !result?.ok) {
        if (error) resyncAction('开局权限确认超时')
        reject(new Error(result?.error?.message ?? '开局权限修改未确认，请核对当前房间'))
        return
      }
      resolve()
    })
  })
}

function cancelPendingAction(): void {
  actionGeneration += 1
  activeAction = undefined
}

function cancelCompareDuel(): void {
  if (duelTimer !== undefined) clearTimeout(duelTimer)
  duelTimer = undefined
  useGameStore.setState({ compareDuel: undefined })
}

function acceptCompareDuel(event: { initiatorId: string; targetId: string }): void {
  if (typeof document !== 'undefined' && document.hidden) return
  cancelCompareDuel()
  const id = ++duelSequence
  // Copy only public participant IDs, never the private comparison summary.
  useGameStore.setState({ compareDuel: { id, initiatorId: event.initiatorId, targetId: event.targetId } })
  duelTimer = setTimeout(() => {
    if (useGameStore.getState().compareDuel?.id === id) cancelCompareDuel()
  }, COMPARE_INTRO_MS)
}

function actionEvent(message: string): string {
  if (!activeAction) return message
  activeAction.confirmedMessage = message
  return activeAction.message
}

/** A timeout is uncertain, so charged actions are never automatically retried. */
function submitAction(kind: PendingAction, event: string, payload: unknown): void {
  const state = useGameStore.getState()
  if (state.pendingAction || state.actionSyncing || (['follow', 'raise', 'fold', 'compare'].includes(kind) && (state.handRevealAnimation || state.comparePending || state.isComparing))) return
  if (state.playMode === 'solo') {
    if (!soloGame) return
    useGameStore.setState({ pendingAction: kind })
    try {
      if (event === 'room:start') soloGame.start()
      else if (event === 'game:action') soloGame.action(payload as GameAction)
    } catch (error) {
      useGameStore.setState({ lastEvent: error instanceof Error ? error.message : '操作失败，请重试' })
    } finally { useGameStore.setState({ pendingAction: undefined }) }
    return
  }
  if (!socket?.connected || state.connectionStatus !== 'connected') {
    useGameStore.setState({ lastEvent: '服务器连接尚未恢复，请稍后操作' })
    return
  }
  const requestSocket = socket
  const request = { generation: ++actionGeneration, roomId: state.roomId, playerId: state.playerId, round: state.round, kind, message: `正在提交${actionNames[kind]}…`, confirmedMessage: undefined as string | undefined }
  activeAction = request
  useGameStore.setState({ pendingAction: kind, lastEvent: request.message })
  const versionedPayload = event === 'game:action' || event === 'room:start' ? onlinePayload(payload, state) : payload
  requestSocket.timeout(8000).emit(event, versionedPayload, (error: Error | null, result?: ActionAcknowledgement) => {
    const current = useGameStore.getState()
    if (activeAction !== request || request.generation !== actionGeneration || socket !== requestSocket || current.roomId !== request.roomId || current.playerId !== request.playerId || current.round !== request.round) return
    if (result?.state) acceptRoomState(result.state)
    activeAction = undefined
    if (error || !result?.ok) {
      if (result?.error?.code === 'ROOM_NOT_FOUND' || result?.error?.code === 'NOT_IN_ROOM' || result?.error?.code === 'INVALID_SESSION') {
        cancelCompareDuel()
        cancelPendingAction()
        clearRoomSession()
        previousSoundState = undefined
        revealGeneration += 1
        compareGeneration += 1
        useGameStore.setState({ pendingAction: undefined, actionSyncing: false, revision: 0, starterId: undefined, starterClaimAt: undefined, sessionSummary: undefined, participating: false, inRoom: false, roomId: undefined, playerId: undefined, compare: undefined, isComparing: false, comparePending: false, handRevealAnimation: false, betMotion: undefined, actionNotice: undefined, lastEvent: '原房间已失效，请重新创建或加入房间' })
      } else useGameStore.setState({ pendingAction: undefined, lastEvent: error ? `${actionNames[kind]}确认超时，请先核对牌局状态，避免重复提交` : result?.error?.message ?? `${actionNames[kind]}未成功，请重试` })
      if (error) resyncAction(`${actionNames[kind]}确认超时`)
      return
    }
    useGameStore.setState({ pendingAction: undefined, lastEvent: request.confirmedMessage ?? `${actionNames[kind]}已确认` })
  })
}

function requestSee(cardIndex?: number): void {
  const state = useGameStore.getState()
  if ((state.playMode !== 'solo' && !socket?.connected) || state.pendingAction || state.actionSyncing || !state.participating || state.handRevealAnimation || state.roomStatus !== 'active' || state.comparePending || state.isComparing) return
  const self = state.players.find((player) => player.isSelf)
  if (!self || self.state === '已弃牌') return
  const indexes = state.hand.flatMap((card, index) => card.phase === 'hidden' && (cardIndex === undefined || cardIndex === index) ? [index] : [])
  if (!indexes.length) return
  const generation = ++revealGeneration
  useGameStore.setState({ handRevealAnimation: true, lastEvent: '正在看牌…' })
  const requestSocket = socket
  const connection = connectionGeneration
  const confirmed = (error: Error | null, result?: ActionAcknowledgement) => {
    if (generation !== revealGeneration) return
    if (state.playMode !== 'solo' && (socket !== requestSocket || connection !== connectionGeneration || useGameStore.getState().roomId !== state.roomId || useGameStore.getState().round !== state.round)) return
    if (error || !result?.ok) {
      useGameStore.setState((current) => ({ hand: current.hand.map((card, index) => ({ ...card, phase: state.hand[index]?.phase ?? 'hidden' })), handRevealAnimation: false, lastEvent: result?.error?.message ?? '看牌确认超时' }))
      if (result?.state) acceptRoomState(result.state)
      if (error) resyncAction('看牌确认超时')
      return
    }
    if (result.state) acceptRoomState(result.state)
    indexes.forEach((index, offset) => {
      window.setTimeout(() => {
        if (generation !== revealGeneration) return
        const card = useGameStore.getState().hand[index]
        if (card && !card.id.startsWith('placeholder-')) {
          playSound('card-flip')
          useGameStore.getState().setCardPhase(index, 'revealed')
        }
      }, offset * REVEAL_STAGGER_MS)
    })
    window.setTimeout(() => {
      if (generation !== revealGeneration) return
      if (useGameStore.getState().hand.every((card) => card.phase === 'revealed')) playSound('card-peek')
      useGameStore.setState({ handRevealAnimation: false })
    }, (indexes.length - 1) * REVEAL_STAGGER_MS + REVEAL_DURATION_MS)
  }
  if (state.playMode === 'solo') {
    try {
      if (!soloGame) throw new Error('单机练习已结束')
      soloGame.action({ type: 'see', cardIndex })
      confirmed(null, { ok: true })
    } catch (error) {
      confirmed(null, { ok: false, error: { message: error instanceof Error ? error.message : '看牌失败，请重试' } })
    }
  } else socket!.timeout(5000).emit('game:action', onlinePayload({ type: 'see', cardIndex }, state), confirmed)
}

function mapRoomState(state: RoomStateEvent, viewerId: string | undefined): Partial<GameState> {
  const round = state.round
  const viewerIndex = Math.max(0, state.players.findIndex((player) => player.id === viewerId))
  const orderedPlayers = state.players.map((player, index) => ({
    connected: player.connected,
    participating: Boolean(round?.players.some((roundPlayer) => roundPlayer.id === player.id)),
    id: player.id,
    name: player.name,
    initials: player.name.slice(0, 1),
    score: player.score,
    state: round?.players.find((roundPlayer) => roundPlayer.id === player.id)?.folded ? '已弃牌' as const : round?.players.find((roundPlayer) => roundPlayer.id === player.id)?.seen ? '已看牌' as const : '闷牌' as const,
    seat: seatsByPlayerCount[state.players.length][(index - viewerIndex + state.players.length) % state.players.length],
    accent: accents[index % accents.length],
    isSelf: player.id === viewerId,
    ready: player.ready,
    handCategory: round?.players.find((roundPlayer) => roundPlayer.id === player.id)?.handCategory,
  }))
  const selfRound = round?.players.find((player) => player.id === viewerId)
  return {
    round: state.roundNumber ?? 0,
    revision: state.revision ?? 0,
    starterId: state.starterId,
    starterClaimAt: state.starterClaimAt,
    sessionSummary: state.sessionSummary,
    participating: Boolean(selfRound),
    roomId: state.roomId,
    hostId: state.hostId,
    roundWinnerId: round?.winnerId,
    roomStatus: state.status,
    inRoom: true,
    lobbyPlayers: state.players.map(({ id, name, score, ready, connected }) => ({
      id,
      name,
      score,
      cumulativeScore: score + (state.status === 'active' ? round?.players.find((roundPlayer) => roundPlayer.id === id)?.contribution ?? 0 : 0),
      ready,
      connected,
      roundDelta: state.status === 'finished' ? round?.players.find((roundPlayer) => roundPlayer.id === id)?.roundDelta : undefined,
      handCategory: round?.players.find((roundPlayer) => roundPlayer.id === id)?.handCategory,
      cards: state.status === 'finished' ? round?.players.find((roundPlayer) => roundPlayer.id === id)?.cards?.flatMap((card, index) => card ? [mapCard(card, 'revealed', `${id}-${index}`)] : []) : undefined,
    })),
    players: orderedPlayers,
    isStarted: state.status === 'active',
    roomCode: state.roomId,
    history: state.history ?? [],
    pot: round?.pot ?? 0,
    currentBet: round?.baseBet ?? 10,
    firstPlayerId: round?.firstPlayerId,
    currentPlayerId: round?.currentPlayerId ?? '',
    hand: selfRound ? selfRound.cards?.map((card, index) => card ? mapCard(card, 'revealed', `${card.suit}-${card.rank}-${index}`) : placeholderCard(index)) ?? demoHand.map((card) => ({ ...card, phase: 'hidden' })) : [],
    lastEvent: state.status === 'waiting' ? '等待房主开始游戏' : round?.currentPlayerId === viewerId ? '轮到你操作' : '等待其他玩家操作',
  }
}

function acceptRoomState(state: RoomStateEvent): void {
  if (typeof document !== 'undefined' && document.hidden) return
  const current = useGameStore.getState()
  if (state.roomId === current.roomId && state.revision !== undefined && state.revision < current.revision) return
  const viewerId = useGameStore.getState().playerId
  const previous = previousSoundState
  const sameRound = previous?.roomId === state.roomId && previous.roundNumber === state.roundNumber
  const sounds = roomSounds(sameRound || previous?.status !== 'active' ? previous : undefined, state, viewerId)
  const bettor = sounds.some((sound) => sound === 'follow' || sound === 'raise')
    ? state.round?.players.find((player) => player.contribution > (previousSoundState?.round?.players.find((old) => old.id === player.id)?.contribution ?? player.contribution))
    : undefined
  const betAction = sounds.includes('raise') ? 'raise' as const : 'follow' as const
  const betMotion = bettor ? { id: ++betMotionSequence, playerId: bettor.id, amount: bettor.contribution - previous!.round!.players.find((player) => player.id === bettor.id)!.contribution, action: betAction, previousPot: previous!.round!.pot, pot: state.round!.pot } : undefined
  const folded = sameRound && previous?.status === 'active' && previous.round && state.round && !previous.round.comparePending && !state.round.comparePending
    ? state.round.players.find((player) => { const old = previous.round!.players.find((old) => old.id === player.id); return player.folded && old && !old.folded })
    : undefined
  const actionNotice = betMotion
    ? { id: ++actionNoticeSequence, playerId: betMotion.playerId, text: `${betAction === 'raise' ? '加注' : '跟注'} ${betMotion.amount}` }
    : folded ? { id: ++actionNoticeSequence, playerId: folded.id, text: '弃牌' } : undefined
  for (const sound of sounds) playSound(sound)
  previousSoundState = state
  const patch = mapRoomState(state, viewerId)
  const roomChanged = state.roomId !== useGameStore.getState().roomId
  const roundChanged = (state.roundNumber ?? 0) !== useGameStore.getState().round
  const reset = roomChanged || roundChanged || state.status !== useGameStore.getState().roomStatus
  if (roomChanged || roundChanged) {
    // room:start broadcasts the new round before its acknowledgement.
    if (activeAction?.kind === 'start' && !roomChanged && useGameStore.getState().roomStatus !== 'active' && state.status === 'active' && (state.roundNumber ?? 0) === activeAction.round + 1) activeAction.round = state.roundNumber ?? 0
    else cancelPendingAction()
  }
  if (reset) revealGeneration += 1
  if (reset && state.status !== 'finished') {
    compareGeneration += 1
    cancelCompareDuel()
  }
  useGameStore.setState((current) => ({
    ...patch,
    pendingAction: activeAction?.kind,
    lastEvent: actionEvent(patch.lastEvent ?? ''),
    actionNotice: roomChanged || roundChanged ? undefined : actionNotice ?? current.actionNotice,
    betMotion: reset ? undefined : betMotion ?? current.betMotion,
    comparePending: state.round?.comparePending ?? false,
    handRevealAnimation: reset ? false : current.handRevealAnimation,
    ...(reset && state.status !== 'finished' ? { compare: undefined, isComparing: false } : {}),
    hand: patch.participating ? mergeHandFromServer(reset ? [] : current.hand, state.round?.players.find((player) => player.id === viewerId)?.cards, !reset && current.handRevealAnimation) : [],
  }))
}

function acceptCompareStart(summary: CompareStartEvent): void {
  if (typeof document !== 'undefined' && document.hidden) return
  const viewerId = useGameStore.getState().playerId
  const { visibleCards: incomingCards, ...rawSummary } = summary
  const viewerSummary = compareForViewer(rawSummary, viewerId)
  if (!viewerSummary) return
  // Solo emits a separate public duel for every comparison; online private
  // events continue to supply the participant animation as before.
  if (useGameStore.getState().playMode !== 'solo') acceptCompareDuel(summary)
  const generation = ++compareGeneration
  const visibleCards = Object.fromEntries(Object.entries(incomingCards ?? {}).filter(([playerId]) => {
    const seen = playerId === viewerSummary.initiatorId ? viewerSummary.initiatorSeen : playerId === viewerSummary.targetId && viewerSummary.targetSeen
    return seen && canViewCompareHand(viewerSummary, viewerId, playerId)
  }).map(([playerId, cards]) => [
    playerId,
    cards.map((card, index) => mapCard(card, 'revealed', `compare-${playerId}-${index}`)),
  ]))
  useGameStore.setState({
    isComparing: true,
    compare: { ...viewerSummary, intro: true, revealed: 0, total: viewerSummary.revealOrder.length, cards: visibleCards, finished: false },
    lastEvent: actionEvent('比牌开始，正在揭晓牌面…'),
  })
  window.setTimeout(() => {
    if (generation !== compareGeneration) return
    useGameStore.setState((state) => ({ compare: state.compare ? { ...state.compare, intro: false } : undefined }))
  }, COMPARE_INTRO_MS)
}

function acceptCompareReveal(event: CompareRevealCardEvent): void {
  const current = useGameStore.getState()
  const compare = current.compare
  if (!compare || compare.finished || (typeof document !== 'undefined' && document.hidden)) return
  const next = compare.revealOrder[compare.revealed]
  if (!canViewCompareHand(compare, current.playerId, event.playerId) || !next || next.playerId !== event.playerId || next.cardIndex !== event.cardIndex || event.sequence !== compare.revealed + 1) return
  playSound('compare-reveal')
  useGameStore.setState((state) => {
    const previous = state.compare?.cards[event.playerId] ?? []
    const cards = { ...(state.compare?.cards ?? {}) }
    cards[event.playerId] = [...previous.filter((card) => card.id !== `compare-${event.playerId}-${event.cardIndex}`), mapCard(event, 'revealed', `compare-${event.playerId}-${event.cardIndex}`)].sort((a, b) => a.id.localeCompare(b.id))
    return { compare: state.compare ? { ...state.compare, cards, revealed: state.compare.revealed + 1, total: state.compare.revealOrder.length } : state.compare, lastEvent: actionEvent('牌面正在逐张亮起…') }
  })
}

function acceptCompareFinished(): void {
  useGameStore.setState((state) => ({
    compare: state.compare ? { ...state.compare, finished: true } : state.compare,
    lastEvent: actionEvent('比牌结束，请点击关闭查看结果'),
  }))
  // Let the human read a solo result before another bot replaces the panel.
  if (useGameStore.getState().playMode === 'solo' && useGameStore.getState().isComparing) soloGame?.setPaused(true)
}

export const useGameStore = create<GameState>((set, get) => ({
  playMode: 'online',
  actionSyncing: false,
  history: [],
  resumeEpoch: 0,
  accessStatus: onlineMode ? 'checking' : 'granted',
  unlockAccess: (key) => {
    if (!socket) get().connect()
    if (!socket) return
    set({ accessStatus: 'checking', lastEvent: '正在验证密钥…' })
    socket.auth = { accessKey: key }
    socket.connect()
  },
  roomCode: '8KQ7',
  round: onlineMode ? 0 : 1,
  revision: 0,
  participating: !onlineMode,
  firstPlayerId: 'mina',
  pot: 120,
  currentBet: 20,
  currentPlayerId: 'you',
  isStarted: true,
  isComparing: false,
  comparePending: false,
  handRevealAnimation: false,
  connectionStatus: onlineMode ? 'connecting' : 'mock',
  roomId: onlineMode ? undefined : '8KQ7',
  playerId: onlineMode ? undefined : 'you',
  hostId: onlineMode ? undefined : 'you',
  inRoom: !onlineMode,
  isOnline: onlineMode,
  lobbyPlayers: demoPlayers.map(({ id, name, score, ready = true }) => ({ id, name, score, ready })),
  roomStatus: onlineMode ? 'waiting' : 'active',
  hand: demoHand,
  players: demoPlayers,
  lastEvent: '轮到你操作',
  compare: undefined,
  connect: () => {
    if (get().playMode === 'solo' || !socketUrl || socket) return
    set({ connectionStatus: 'connecting' })
    socket = io(socketUrl, { transports: ['websocket'], auth: { accessToken: readAccessToken() } })
    const currentSocket = socket
    const acceptsOnlineEvents = () => socket === currentSocket && get().playMode === 'online'
    if (typeof document !== 'undefined') {
      const visibility = () => {
        if (document.hidden) {
          cancelCompareDuel()
          cancelPendingAction()
          connectionGeneration += 1
          set({ pendingAction: undefined, actionSyncing: false, actionNotice: undefined })
          socket?.disconnect()
        } else if (get().accessStatus === 'granted') {
          previousSoundState = undefined
          set((state) => ({ resumeEpoch: state.resumeEpoch + 1 }))
          socket?.connect()
        }
      }
      document.addEventListener('visibilitychange', visibility)
      removeVisibilityListener = () => document.removeEventListener('visibilitychange', visibility)
    }
    socket.on('access:granted', ({ token }: { token: string }) => {
      if (!acceptsOnlineEvents()) return
      saveAccessToken(token)
      if (socket) socket.auth = { accessToken: token }
      // Direct hold'em links must not mount their namespace before this token
      // is stored. Socket.IO's connect packet can precede access:granted.
      set({ accessStatus: 'granted' })
    })
    socket.on('connect', () => {
      if (!acceptsOnlineEvents()) return
      cancelCompareDuel()
      const generation = ++connectionGeneration
      cancelPendingAction()
      const waitingForAccessGrant = typeof currentSocket.auth === 'object' && Boolean(currentSocket.auth.accessKey)
      set({ pendingAction: undefined, actionSyncing: false, actionNotice: undefined, betMotion: undefined, accessStatus: waitingForAccessGrant ? 'checking' : 'granted', connectionStatus: 'connected', lastEvent: '已连接牌局服务器' })
      const saved = readRoomSession()
      if (!saved) return
      set({ connectionStatus: 'connecting', playerId: saved.playerId, roomId: saved.roomId, lastEvent: '正在恢复原房间…' })
      socket?.timeout(8000).emit('room:join', saved, (error: Error | null, result?: { ok: boolean; state?: RoomStateEvent; error?: { code: string; message: string } }) => {
        if (!acceptsOnlineEvents() || generation !== connectionGeneration || get().roomId !== saved.roomId || get().playerId !== saved.playerId) return
        if (error) { set({ connectionStatus: 'error', lastEvent: '恢复房间超时，请刷新重试' }); return }
        set({ connectionStatus: 'connected' })
        if (!result?.ok) {
          if (result?.error?.code === 'ROOM_NOT_FOUND' || result?.error?.code === 'INVALID_SESSION') clearRoomSession()
          cancelPendingAction()
          set({ pendingAction: undefined, actionSyncing: false, revision: 0, starterId: undefined, starterClaimAt: undefined, sessionSummary: undefined, participating: false, actionNotice: undefined, inRoom: false, roomId: undefined, playerId: undefined, compare: undefined, isComparing: false, lastEvent: '原房间已失效，请重新创建或加入房间' })
          return
        }
        if (result.state) {
          previousSoundState = result.state
          set((state) => ({ ...mapRoomState(result.state!, saved.playerId), pendingAction: undefined, actionNotice: undefined, resumeEpoch: state.resumeEpoch + 1, compare: undefined, isComparing: false, comparePending: result.state!.round?.comparePending ?? false, betMotion: undefined, handRevealAnimation: false }))
        }
      })
    })
    socket.on('session:replaced', () => {
      if (!acceptsOnlineEvents()) return
      cancelCompareDuel()
      stopTransientSounds()
      cancelPendingAction()
      connectionGeneration += 1
      compareGeneration += 1
      revealGeneration += 1
      set({ pendingAction: undefined, actionSyncing: false, revision: 0, starterId: undefined, starterClaimAt: undefined, sessionSummary: undefined, participating: false, actionNotice: undefined, betMotion: undefined, handRevealAnimation: false, inRoom: false, isComparing: false, compare: undefined, lastEvent: '此座位已在另一个页面恢复，请在那个页面继续游戏' })
    })
    socket.on('connect_error', (error: Error & { data?: { code?: string } }) => {
      if (!acceptsOnlineEvents()) return
      cancelCompareDuel()
      cancelPendingAction()
      connectionGeneration += 1
      set({ pendingAction: undefined, actionSyncing: false, actionNotice: undefined })
      if (error.data?.code?.startsWith('ACCESS_')) {
        clearAccessToken()
        if (socket) socket.auth = {}
        set({ accessStatus: 'locked', connectionStatus: 'error', lastEvent: error.data.code === 'ACCESS_RATE_LIMIT' ? '尝试过于频繁，请一分钟后重试' : error.data.code === 'ACCESS_DENIED' ? '密钥不正确，请重新输入' : '请输入访问密钥' })
      } else set({ connectionStatus: 'error', lastEvent: '无法连接服务器，请稍后重试' })
    })
    socket.on('disconnect', () => {
      if (!acceptsOnlineEvents()) return
      cancelCompareDuel()
      stopTransientSounds()
      cancelPendingAction()
      connectionGeneration += 1
      previousSoundState = undefined
      revealGeneration += 1
      compareGeneration += 1
      set({ pendingAction: undefined, actionSyncing: false, actionNotice: undefined, connectionStatus: 'error', handRevealAnimation: false, isComparing: false, compare: undefined, betMotion: undefined, lastEvent: '连接已断开，正在等待重连' })
    })
    socket.on('room:state', (state: RoomStateEvent) => { if (acceptsOnlineEvents()) acceptRoomState(state) })
    socket.on('compare:start', (summary: CompareStartEvent) => { if (acceptsOnlineEvents()) acceptCompareStart(summary) })
    socket.on('compare:reveal-card', (event: CompareRevealCardEvent) => { if (acceptsOnlineEvents()) acceptCompareReveal(event) })
    socket.on('compare:finished', () => { if (acceptsOnlineEvents()) acceptCompareFinished() })
  },
  disconnect: () => {
    const wasSolo = get().playMode === 'solo'
    cancelCompareDuel()
    stopTransientSounds()
    cancelPendingAction()
    connectionGeneration += 1
    removeVisibilityListener?.()
    removeVisibilityListener = undefined
    previousSoundState = undefined
    compareGeneration += 1
    revealGeneration += 1
    soloGame?.dispose()
    soloGame = undefined
    const oldSocket = socket
    socket = undefined
    oldSocket?.removeAllListeners?.()
    oldSocket?.disconnect()
    set({ pendingAction: undefined, actionSyncing: false, actionNotice: undefined, betMotion: undefined, connectionStatus: onlineMode ? 'connecting' : 'mock', handRevealAnimation: false,
      ...(wasSolo ? { playMode: 'online', isOnline: onlineMode, inRoom: false, roomId: undefined, roomCode: '', playerId: undefined, hostId: undefined, roundWinnerId: undefined, round: 0, revision: 0, starterId: undefined, starterClaimAt: undefined, sessionSummary: undefined, participating: false, roomStatus: 'waiting', lobbyPlayers: [], players: [], hand: [], history: [], pot: 0, currentPlayerId: '', firstPlayerId: undefined, isStarted: false, compare: undefined, isComparing: false, comparePending: false, resumeEpoch: get().resumeEpoch + 1 } : {}),
    })
  },
  startSolo: async (name) => {
    if (get().inRoom) throw new Error('请先退出当前牌局')
    const game = new ZhajinhuaSoloGame(name, state => {
      if (soloGame === game && get().playMode === 'solo') acceptRoomState(state)
    }, {
      onCompareDuel: event => { if (soloGame === game) acceptCompareDuel(event) },
      onCompareStart: summary => { if (soloGame === game) acceptCompareStart(summary) },
      onCompareRevealCard: event => { if (soloGame === game) acceptCompareReveal(event) },
      onCompareFinished: () => { if (soloGame === game) acceptCompareFinished() },
    })
    // A local practice table never replaces or clears an online recovery identity.
    get().disconnect()
    soloGame = game
    const snapshot = game.snapshot()
    previousSoundState = snapshot
    set({ ...mapRoomState(snapshot, game.playerId), playMode: 'solo', isOnline: true, playerId: game.playerId, connectionStatus: 'connected', pendingAction: undefined, actionNotice: undefined, betMotion: undefined, compare: undefined, isComparing: false, comparePending: false, handRevealAnimation: false, lastEvent: '单机练习 · 4 位人机' })
    if (typeof document !== 'undefined') {
      const visibility = () => {
        if (soloGame !== game) return
        game.setPaused(document.hidden || Boolean(get().isComparing && get().compare?.finished))
        if (document.hidden) {
          cancelCompareDuel()
          stopTransientSounds()
          revealGeneration++
          set({ handRevealAnimation: false, betMotion: undefined, actionNotice: undefined })
        } else {
          const current = game.snapshot()
          previousSoundState = current
          set({ ...mapRoomState(current, game.playerId), comparePending: current.round?.comparePending ?? false, resumeEpoch: get().resumeEpoch + 1 })
        }
      }
      document.addEventListener('visibilitychange', visibility)
      removeVisibilityListener = () => document.removeEventListener('visibilitychange', visibility)
      game.setPaused(document.hidden)
    }
    try { game.start() } catch (error) {
      get().disconnect()
      get().connect()
      throw error
    }
  },
  resetSolo: () => {
    if (get().playMode !== 'solo' || !soloGame) return
    if (typeof document !== 'undefined' && document.hidden) return
    cancelCompareDuel()
    stopTransientSounds()
    cancelPendingAction()
    compareGeneration++
    revealGeneration++
    previousSoundState = undefined
    set({ pendingAction: undefined, compare: undefined, isComparing: false, comparePending: false, handRevealAnimation: false, betMotion: undefined, actionNotice: undefined })
    soloGame.setPaused(false)
    soloGame.reset()
    soloGame.start()
  },
  createRoom: (name) => {
    if (get().playMode === 'solo') return
    cancelPendingAction()
    set({ pendingAction: undefined, actionNotice: undefined })
    if (!socket) return set({ lastEvent: '请先连接服务器' })
    const currentSocket = socket
    const generation = connectionGeneration
    socket.emit('room:create', { name }, (result: { ok: boolean; roomId: string; playerId: string; resumeToken: string; error?: { message: string } }) => {
      if (socket !== currentSocket || generation !== connectionGeneration || get().playMode === 'solo') return
      if (!result.ok) set({ lastEvent: result.error?.message ?? '创建房间失败' })
      else { saveRoomSession({ roomId: result.roomId, playerId: result.playerId, resumeToken: result.resumeToken, name }); set({ roomId: result.roomId, playerId: result.playerId, inRoom: true }) }
    })
  },
  joinRoom: (roomId, name) => {
    if (get().playMode === 'solo') return
    cancelPendingAction()
    set({ pendingAction: undefined, actionNotice: undefined })
    if (!socket) return set({ lastEvent: '请先连接服务器' })
    const saved = readRoomSession()
    const normalized = roomId.trim().toUpperCase()
    const currentSocket = socket
    const generation = connectionGeneration
    socket.emit('room:join', { ...(saved?.roomId === normalized ? saved : {}), roomId: normalized, name }, (result: { ok: boolean; roomId: string; playerId: string; resumeToken: string; error?: { message: string } }) => {
      if (socket !== currentSocket || generation !== connectionGeneration || get().playMode === 'solo') return
      if (!result.ok) set({ lastEvent: result.error?.message ?? '加入房间失败' })
      else { saveRoomSession({ roomId: result.roomId, playerId: result.playerId, resumeToken: result.resumeToken, name }); set({ roomId: result.roomId, playerId: result.playerId, inRoom: true }) }
    })
  },
  leaveRoom: () => new Promise((resolve, reject) => {
    if (get().playMode === 'solo') {
      get().disconnect()
      set({ lastEvent: '已退出单机练习' })
      get().connect()
      resolve()
      return
    }
    if (!socket?.connected) { reject(new Error('连接尚未恢复，请稍后退出')); return }
    if (get().pendingAction || get().actionSyncing) { reject(new Error('操作正在确认，请稍后退出')); return }
    const generation = connectionGeneration
    const { roomId, playerId } = get()
    socket.timeout(8000).emit('room:leave', {}, (error: Error | null, result?: { ok: boolean; error?: { message: string } }) => {
      if (generation !== connectionGeneration || get().roomId !== roomId || get().playerId !== playerId) { reject(new Error('房间连接已变化，请核对当前房间')); return }
      if (error || !result?.ok) { reject(new Error(result?.error?.message ?? '退出未确认，请重试')); return }
      clearRoomSession()
      cancelCompareDuel()
      previousSoundState = undefined
      cancelPendingAction()
      connectionGeneration += 1
      compareGeneration += 1
      revealGeneration += 1
      set({ pendingAction: undefined, actionSyncing: false, revision: 0, starterId: undefined, starterClaimAt: undefined, sessionSummary: undefined, participating: false, actionNotice: undefined, inRoom: false, roomId: undefined, playerId: undefined, hostId: undefined, roundWinnerId: undefined, round: 0, roomStatus: 'waiting', lobbyPlayers: [], players: [], hand: [], compare: undefined, comparePending: false, isComparing: false, betMotion: undefined, handRevealAnimation: false, lastEvent: '已退出房间' })
      resolve()
    })
  }),
  toggleReady: (ready) => {
    if (get().playMode === 'solo') return
    const nextReady = ready ?? !get().lobbyPlayers.find((player) => player.id === get().playerId)?.ready
    if (!get().isOnline) {
      set((state) => ({ lobbyPlayers: state.lobbyPlayers.map((player) => player.id === state.playerId ? { ...player, ready: nextReady } : player) }))
      return
    }
    submitAction('ready', 'room:ready', { ready: nextReady })
  },
  startRoom: () => {
    submitAction('start', 'room:start', {})
  },
  handoverStart: (targetId) => changeStartControl('room:handover', { targetId }),
  claimStart: () => changeStartControl('room:claim-start', {}),
  renamePlayer: (name) => new Promise((resolve, reject) => {
    if (get().playMode === 'solo') {
      try {
        if (!soloGame) throw new Error('单机练习已结束')
        soloGame.rename(name)
        resolve()
      } catch (error) { reject(error) }
      return
    }
    if (!socket?.connected) { reject(new Error('服务器未连接，请稍后再试')); return }
    const currentSocket = socket
    const generation = connectionGeneration
    socket.timeout(8000).emit('room:rename', { name }, (error: Error | null, result?: { ok: boolean; error?: { message: string } }) => {
      if (socket !== currentSocket || generation !== connectionGeneration || get().playMode === 'solo') { reject(new Error('牌局已变化，请核对当前昵称')); return }
      if (error || !result?.ok) { reject(new Error(result?.error?.message ?? '改名失败，请重试')); return }
      const saved = readRoomSession()
      if (saved) saveRoomSession({ ...saved, name: name.trim() })
      resolve()
    })
  }),
  revealHand: () => {
    if (get().isOnline) {
      requestSee()
      return
    }
    set({ lastEvent: '正在看牌…' })
    get().hand.forEach((_, index) => {
      window.setTimeout(() => get().peekCard(index), index * 470)
    })
    window.setTimeout(() => {
      set((state) => ({
        players: state.players.map((player) => player.isSelf ? { ...player, state: '已看牌' } : player),
        lastEvent: '你已看牌，当前跟注 40 分',
      }))
    }, 1750)
  },
  peekCard: (index) => {
    if (get().isOnline) {
      requestSee(index)
      return
    }
    set((state) => ({
      hand: state.hand.map((card, cardIndex) => cardIndex === index ? { ...card, phase: 'peeking' } : card),
      players: state.players.map((player) => player.isSelf ? { ...player, state: '已看牌' } : player),
      lastEvent: `第 ${index + 1} 张牌正在翻开`,
    }))
    window.setTimeout(() => get().setCardPhase(index, 'revealed'), 480)
  },
  setCardPhase: (index, phase) => {
    const wasComplete = get().hand.every((card) => card.phase === 'revealed')
    set((state) => ({ hand: state.hand.map((card, cardIndex) => cardIndex === index ? { ...card, phase } : card) }))
    if (!get().isOnline && !wasComplete && get().hand.every((card) => card.phase === 'revealed')) playSound('card-peek')
  },
  follow: () => {
    if (get().isOnline) {
      submitAction('follow', 'game:action', { type: 'follow' })
      return
    }
    const self = get().players.find((player) => player.isSelf)
    const cost = self?.state === '已看牌' ? get().currentBet * 2 : get().currentBet
    set((state) => ({
      pot: state.pot + cost,
      players: state.players.map((player) => player.isSelf ? { ...player, score: player.score - cost } : player),
      currentPlayerId: 'mina',
      lastEvent: `你跟牌 ${cost} 分，等待米娜操作`,
    }))
  },
  raise: (amount) => {
    if (get().isOnline) {
      submitAction('raise', 'game:action', { type: 'raise', amount })
      return
    }
    const self = get().players.find((player) => player.isSelf)
    const cost = self?.state === '已看牌' ? amount * 2 : amount
    set((state) => ({
      currentBet: amount,
      pot: state.pot + cost,
      players: state.players.map((player) => player.isSelf ? { ...player, score: player.score - cost } : player),
      currentPlayerId: 'mina',
      lastEvent: `你加注至 ${amount} 分`,
    }))
  },
  fold: () => {
    if (get().isOnline) {
      submitAction('fold', 'game:action', { type: 'fold' })
      return
    }
    set((state) => ({
      players: state.players.map((player) => player.isSelf ? { ...player, state: '已弃牌' } : player),
      currentPlayerId: 'mina',
      lastEvent: '你已弃牌，等待下一局',
    }))
  },
  startCompare: (targetId = 'mina') => {
    if (get().isOnline) {
      submitAction('compare', 'game:action', { type: 'compare', targetId })
      return
    }
    set({ isComparing: true, lastEvent: `正在与 ${targetId === 'mina' ? '米娜' : '对手'} 比牌…` })
  },
  finishCompare: () => {
    set({ isComparing: false, lastEvent: '比牌结束，胜者继续操作' })
    if (get().playMode === 'solo') soloGame?.setPaused(typeof document !== 'undefined' && document.hidden)
  },
  setLastEvent: (message) => set({ lastEvent: message }),
}))
