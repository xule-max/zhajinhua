import { beforeEach, describe, expect, it, vi } from 'vitest'
import { playSound, stopTransientSounds } from '../../web/src/audio/sound'
import { GameRoom } from './room.js'
vi.mock('../../web/src/audio/sound', () => ({ playSound: vi.fn(), stopTransientSounds: vi.fn() }))

const transport = vi.hoisted(() => ({ handlers: {} as Record<string, (...args: any[]) => void>, ack: undefined as undefined | ((...args: any[]) => void), connected: true, calls: [] as Array<{ name: string; payload: unknown; ack: (...args: any[]) => void }>, timeouts: [] as number[] }))
vi.mock('../../web/node_modules/socket.io-client/build/esm-debug/index.js', () => ({ io: () => ({
  get connected() { return transport.connected },
  connect: vi.fn(),
  on: (name: string, handler: (...args: any[]) => void) => { transport.handlers[name] = handler },
  timeout(ms: number) { transport.timeouts.push(ms); return this },
  emit: (name: string, payload: unknown, ack: (...args: any[]) => void) => { transport.ack = ack; transport.calls.push({ name, payload, ack }) },
  disconnect: () => {},
}) }))

vi.stubEnv('VITE_SOCKET_URL', 'http://localhost:3000')
vi.stubGlobal('window', globalThis)
const { useGameStore } = await import('../../web/src/store/gameStore')

const cards = [{ rank: 2, suit: 'spades' }, { rank: 3, suit: 'hearts' }, { rank: 4, suit: 'clubs' }]
function state(visible: Array<typeof cards[number] | null> | undefined, seen = false) {
  return {
    roomId: 'ROOM', hostId: 'self', status: 'active',
    players: [{ id: 'self', name: 'Self', score: -10, ready: true }],
    round: { status: 'active', currentPlayerId: 'other', baseBet: 10, pot: 20, players: [{ id: 'self', seen, folded: false, cards: visible }] },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  useGameStore.getState().disconnect()
  transport.connected = true
  transport.calls = []
  transport.timeouts = []
  useGameStore.setState({ playerId: 'self', roomId: 'ROOM', roomStatus: 'active', connectionStatus: 'connected', isOnline: true, isComparing: false, comparePending: false })
  useGameStore.getState().connect()
  useGameStore.setState({ connectionStatus: 'connected' })
  transport.handlers['room:state'](state(undefined))
})

describe('confirmed actions', () => {
  it('waits for the access token event before opening another game after key validation', () => {
    useGameStore.getState().unlockAccess('test-only-valid-access-key')
    transport.handlers.connect()
    expect(useGameStore.getState().connectionStatus).toBe('connected')
    expect(useGameStore.getState().accessStatus).toBe('checking')
    transport.handlers['access:granted']({ token: 'test-only-authorized-token' })
    expect(useGameStore.getState().accessStatus).toBe('granted')
  })
  it('keeps cumulative ranking totals unchanged by active wagers and adopts the completed room result', () => {
    const room = new GameRoom('RANK0001', 'self', 'Self')
    const other = room.addPlayer('Other')
    room.setSocket('self', 'self-socket')
    room.setSocket(other.id, 'other-socket')
    room.players[0].score = 150
    other.score = -150
    room.setReady(other.id, true)
    room.startRound('self')
    const expectOpeningTotals = () => {
      transport.handlers['room:state'](room.stateFor('self'))
      expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual([150, -150])
    }
    expectOpeningTotals()
    room.applyAction(room.round!.currentPlayerId!, { type: 'follow' })
    expectOpeningTotals()
    room.applyAction(room.round!.currentPlayerId!, { type: 'fold' })
    transport.handlers['room:state'](room.stateFor('self'))
    expect(useGameStore.getState().roomStatus).toBe('finished')
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual(room.players.map(player => player.score))
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).not.toEqual([150, -150])
    // A recovered snapshot produces the same completed totals without a local baseline.
    useGameStore.setState({ lobbyPlayers: [] })
    transport.handlers['room:state'](room.stateFor('self'))
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual(room.players.map(player => player.score))
  })
  it('cancels transient sounds when the connection or recovered seat is lost', () => {
    vi.mocked(stopTransientSounds).mockClear()
    transport.handlers.disconnect()
    expect(stopTransientSounds).toHaveBeenCalledTimes(1)
    transport.handlers['session:replaced']()
    expect(stopTransientSounds).toHaveBeenCalledTimes(2)
    useGameStore.getState().disconnect()
    expect(stopTransientSounds).toHaveBeenCalledTimes(3)
  })
  it.each([
    ['follow', () => useGameStore.getState().follow(), 'game:action', { type: 'follow' }],
    ['raise', () => useGameStore.getState().raise(30), 'game:action', { type: 'raise', amount: 30 }],
    ['fold', () => useGameStore.getState().fold(), 'game:action', { type: 'fold' }],
    ['compare', () => useGameStore.getState().startCompare('other'), 'game:action', { type: 'compare', targetId: 'other' }],
    ['ready', () => useGameStore.getState().toggleReady(false), 'room:ready', { ready: false }],
    ['start', () => useGameStore.getState().startRoom(), 'room:start', {}],
  ] as const)('locks %s until its acknowledgement without buffering duplicate actions', (kind, action, event, payload) => {
    action()
    expect(useGameStore.getState().pendingAction).toBe(kind)
    const message = useGameStore.getState().lastEvent
    action()
    useGameStore.getState().follow()
    useGameStore.getState().peekCard(0)
    expect(transport.calls).toHaveLength(1)
    expect(transport.calls[0]).toMatchObject({ name: event, payload })
    expect(transport.timeouts).toEqual([8000])
    transport.handlers['room:state'](state(undefined))
    expect(useGameStore.getState().pendingAction).toBe(kind)
    expect(useGameStore.getState().lastEvent).toBe(message)
    transport.ack!(null, { ok: true })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().lastEvent).toBe('等待其他玩家操作')
  })

  it('keeps preparation server-authoritative on rejection', () => {
    useGameStore.getState().toggleReady(false)
    expect(useGameStore.getState().lobbyPlayers[0].ready).toBe(true)
    transport.ack!(null, { ok: false, error: { message: '当前不能取消准备' } })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().lobbyPlayers[0].ready).toBe(true)
    expect(useGameStore.getState().lastEvent).toBe('当前不能取消准备')
  })

  it('resynchronizes uncertain timeouts and never automatically retries a charged action', () => {
    useGameStore.getState().raise(30)
    transport.ack!(new Error('timeout'))
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().actionSyncing).toBe(true)
    expect(useGameStore.getState().lastEvent).toContain('确认超时')
    expect(transport.calls.map(call => call.name)).toEqual(['game:action', 'room:sync'])
    useGameStore.getState().follow()
    vi.runAllTimers()
    expect(transport.calls).toHaveLength(2)
    transport.ack!(null, { ok: true, state: { ...state(undefined), revision: 4, roundNumber: 1 } })
    expect(useGameStore.getState().revision).toBe(4)
    expect(useGameStore.getState().actionSyncing).toBe(false)
    useGameStore.getState().follow()
    expect(transport.calls[2]).toMatchObject({ name: 'game:action', payload: { roundNumber: 1, revision: 4 } })
  })

  it('ignores acknowledgements from a disconnected connection and keeps the new request pending', () => {
    useGameStore.getState().follow()
    const stale = transport.ack!
    transport.handlers.disconnect()
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    transport.handlers.connect()
    useGameStore.getState().raise(30)
    const message = useGameStore.getState().lastEvent
    stale(null, { ok: false, error: { message: 'Old rejection' } })
    expect(useGameStore.getState().pendingAction).toBe('raise')
    expect(useGameStore.getState().lastEvent).toBe(message)
    transport.ack!(null, { ok: true })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
  })

  it('drops old acknowledgements when the room or round changes', () => {
    useGameStore.getState().follow()
    const oldRoom = transport.ack!
    transport.handlers['room:state']({ ...state(undefined), roomId: 'NEW_ROOM' })
    const newRoomMessage = useGameStore.getState().lastEvent
    oldRoom(null, { ok: false, error: { message: 'Old room rejection' } })
    expect(useGameStore.getState().lastEvent).toBe(newRoomMessage)
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    useGameStore.getState().follow()
    const oldRound = transport.ack!
    transport.handlers['room:state']({ ...state(undefined), roomId: 'NEW_ROOM', roundNumber: 2 })
    const newRoundMessage = useGameStore.getState().lastEvent
    oldRound(new Error('timeout'))
    expect(useGameStore.getState().lastEvent).toBe(newRoundMessage)
    expect(useGameStore.getState().pendingAction).toBeUndefined()
  })

  it('retains the start confirmation while the new round broadcasts before the ack', () => {
    transport.handlers['room:state']({ ...state(undefined), status: 'finished', roundNumber: 1 })
    useGameStore.getState().startRoom()
    const message = useGameStore.getState().lastEvent
    transport.handlers['room:state']({ ...state(undefined), roundNumber: 2 })
    expect(useGameStore.getState().round).toBe(2)
    expect(useGameStore.getState().pendingAction).toBe('start')
    expect(useGameStore.getState().lastEvent).toBe(message)
    transport.ack!(null, { ok: true })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().lastEvent).toBe('等待其他玩家操作')
  })

  it('rejects disconnected actions without changing scores or emitting buffered requests', () => {
    transport.connected = false
    const before = useGameStore.getState()
    before.follow()
    before.raise(30)
    before.fold()
    before.startCompare('other')
    expect(transport.calls).toHaveLength(0)
    expect(useGameStore.getState().pot).toBe(before.pot)
    expect(useGameStore.getState().players).toBe(before.players)
    expect(useGameStore.getState().lastEvent).toContain('连接尚未恢复')
  })

  it('clears invalid rooms and ignores later results from the same request', () => {
    useGameStore.getState().follow()
    const ack = transport.ack!
    ack(null, { ok: false, error: { code: 'ROOM_NOT_FOUND', message: 'Missing' } })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().inRoom).toBe(false)
    expect(useGameStore.getState().roomId).toBeUndefined()
    const message = useGameStore.getState().lastEvent
    ack(null, { ok: true })
    expect(useGameStore.getState().lastEvent).toBe(message)
  })

  it('cannot replay an expired action after a confirmed room exit', async () => {
    useGameStore.getState().follow()
    const expired = transport.ack!
    expired(new Error('timeout'))
    transport.ack!(null, { ok: true, state: state(undefined) })
    const leaving = useGameStore.getState().leaveRoom()
    transport.ack!(null, { ok: true })
    await leaving
    expired(null, { ok: false, error: { message: 'Stale rejection' } })
    expect(useGameStore.getState().inRoom).toBe(false)
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().actionNotice).toBeUndefined()
    expect(useGameStore.getState().lastEvent).toBe('已退出房间')
  })

  it('clears pending actions on an explicit disconnect and seat replacement', () => {
    useGameStore.getState().follow()
    const disconnected = transport.ack!
    useGameStore.getState().disconnect()
    disconnected(null, { ok: true })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    useGameStore.getState().connect()
    useGameStore.setState({ connectionStatus: 'connected' })
    useGameStore.getState().raise(30)
    const replaced = transport.ack!
    transport.handlers['session:replaced']()
    const message = useGameStore.getState().lastEvent
    replaced(null, { ok: false, error: { message: 'Old rejection' } })
    expect(useGameStore.getState().pendingAction).toBeUndefined()
    expect(useGameStore.getState().lastEvent).toBe(message)
    expect(useGameStore.getState().inRoom).toBe(false)
  })

  it('only emits fold notices for confirmed voluntary folds, including the final fold', () => {
    const initial = state(undefined)
    transport.handlers['room:state']({ ...initial, roundNumber: 1 })
    const folded = { ...initial, roundNumber: 1, status: 'finished', round: { ...initial.round, players: initial.round.players.map((player) => ({ ...player, folded: true })) } }
    transport.handlers['room:state'](folded)
    const notice = useGameStore.getState().actionNotice
    expect(notice).toMatchObject({ playerId: 'self', text: '弃牌' })
    transport.handlers['room:state'](folded)
    expect(useGameStore.getState().actionNotice).toBe(notice)
    transport.handlers.disconnect()
    transport.handlers['room:state'](folded)
    expect(useGameStore.getState().actionNotice).toBeUndefined()
    transport.handlers['room:state']({ ...initial, roundNumber: 2 })
    transport.handlers['room:state']({ ...initial, roundNumber: 2, round: { ...initial.round, comparePending: true } })
    transport.handlers['room:state']({ ...folded, roundNumber: 2 })
    expect(useGameStore.getState().actionNotice).toBeUndefined()
  })
})

describe('server-authoritative hand reveal', () => {
  it('versions each independent action and ignores older room snapshots', () => {
    transport.handlers['room:state']({ ...state(undefined), roundNumber: 3, revision: 17 })
    useGameStore.getState().follow()
    const first = transport.calls[0].payload as { requestId: string }
    expect(first).toMatchObject({ type: 'follow', roundNumber: 3, revision: 17 })
    expect(first.requestId.length).toBeGreaterThanOrEqual(16)
    transport.ack!(null, { ok: true, state: { ...state(undefined), roundNumber: 3, revision: 18 } })
    transport.handlers['room:state']({ ...state(undefined), roundNumber: 2, revision: 16, players: [{ id: 'self', name: 'Stale', score: -999, ready: true }] })
    expect(useGameStore.getState().revision).toBe(18)
    expect(useGameStore.getState().round).toBe(3)
    expect(useGameStore.getState().players[0].name).toBe('Self')
    useGameStore.getState().peekCard(1)
    const next = transport.calls[1].payload as { requestId: string }
    expect(next).toMatchObject({ type: 'see', cardIndex: 1, roundNumber: 3, revision: 18 })
    expect(next.requestId).not.toBe(first.requestId)
  })
  it('recovers a lost see acknowledgement using only the authorized single card', () => {
    useGameStore.getState().peekCard(1)
    transport.handlers['room:state']({ ...state([null, cards[1], null], true), revision: 1 })
    transport.ack!(new Error('timeout'))
    expect(useGameStore.getState().handRevealAnimation).toBe(false)
    expect(useGameStore.getState().actionSyncing).toBe(true)
    expect(transport.calls.map(call => call.name)).toEqual(['game:action', 'room:sync'])
    transport.ack!(null, { ok: true, state: { ...state([null, cards[1], null], true), revision: 1 } })
    vi.runAllTimers()
    expect(useGameStore.getState().hand.map(card => card.phase)).toEqual(['hidden', 'revealed', 'hidden'])
    expect(useGameStore.getState().players[0].state).toBe('已看牌')
    expect(useGameStore.getState().actionSyncing).toBe(false)
    expect(playSound).not.toHaveBeenCalledWith('card-peek')
  })
  it('maps starting controls and excludes retained offline seats from the new hand', async () => {
    const snapshot = { ...state(undefined), starterId: 'self', starterClaimAt: 1000, sessionSummary: { completedHands: 0, players: [] }, players: [{ id: 'self', name: 'Self', score: 100, ready: true }, { id: 'other', name: 'Other', score: 0, ready: true }], round: { ...state(undefined).round, players: [{ id: 'other', seen: false, folded: false, cards: undefined }] } }
    transport.handlers['room:state'](snapshot)
    expect(useGameStore.getState()).toMatchObject({ starterId: 'self', starterClaimAt: 1000, participating: false, hand: [] })
    expect(useGameStore.getState().players.find(player => player.id === 'self')?.participating).toBe(false)
    useGameStore.getState().peekCard(0)
    expect(transport.calls).toHaveLength(0)
    const handover = useGameStore.getState().handoverStart('other')
    expect(transport.calls[0]).toMatchObject({ name: 'room:handover', payload: { targetId: 'other' } })
    transport.ack!(null, { ok: true, state: { ...snapshot, starterId: 'other' } })
    await handover
    expect(useGameStore.getState().starterId).toBe('other')
    const claim = useGameStore.getState().claimStart()
    transport.ack!(null, { ok: false, error: { message: '尚未到接手时间' } })
    await expect(claim).rejects.toThrow('尚未到接手时间')
  })
  it('maps the authoritative round number rather than keeping a demo counter', () => {
    transport.handlers['room:state']({ ...state(undefined), roundNumber: 1 })
    expect(useGameStore.getState().round).toBe(1)
    transport.handlers['room:state']({ ...state(undefined), roundNumber: 2 })
    expect(useGameStore.getState().round).toBe(2)
  })
  it('keeps room state on leave rejection and clears it only after server confirmation', async () => {
    const denied = useGameStore.getState().leaveRoom()
    transport.ack!(null, { ok: false, error: { message: '本局进行中' } })
    await expect(denied).rejects.toThrow('本局进行中')
    expect(useGameStore.getState().inRoom).toBe(true)
    const confirmed = useGameStore.getState().leaveRoom()
    transport.ack!(null, { ok: true })
    await confirmed
    expect(useGameStore.getState().inRoom).toBe(false)
    expect(useGameStore.getState().playerId).toBeUndefined()
    expect(useGameStore.getState().round).toBe(0)
  })
  it('maps presence and keeps round profit separate from cumulative score', () => {
    const initial = state(cards, true)
    const settled = { ...initial, status: 'finished', players: initial.players.map((player) => ({ ...player, connected: false, score: 130 })), round: { ...initial.round, status: 'finished', players: initial.round.players.map((player) => ({ ...player, roundDelta: 20 })) } }
    transport.handlers['room:state'](settled)
    expect(useGameStore.getState().players[0].connected).toBe(false)
    expect(useGameStore.getState().lobbyPlayers[0]).toMatchObject({ connected: false, score: 130, roundDelta: 20 })
    transport.handlers['room:state']({ ...settled, players: settled.players.map((player) => ({ ...player, connected: true })) })
    expect(useGameStore.getState().players[0].connected).toBe(true)
    expect(useGameStore.getState().lobbyPlayers[0].roundDelta).toBe(20)
    transport.handlers['room:state'](initial)
    expect(useGameStore.getState().lobbyPlayers[0].roundDelta).toBeUndefined()
  })
  it('locks the lobby on authentication rejection and unlocks after connection', () => {
    transport.handlers.connect_error({ data: { code: 'ACCESS_DENIED' } })
    expect(useGameStore.getState().accessStatus).toBe('locked')
    expect(useGameStore.getState().lastEvent).toBe('密钥不正确，请重新输入')
    transport.handlers.connect_error({ data: { code: 'ACCESS_RATE_LIMIT' } })
    expect(useGameStore.getState().lastEvent).toContain('一分钟')
    transport.handlers.connect()
    expect(useGameStore.getState().accessStatus).toBe('granted')
  })
  it('animates confirmed follow and raise amounts once, excluding comparisons and reconnects', () => {
    const snapshot = (contribution: number, baseBet = 10, comparePending = false) => {
      const initial = state(undefined)
      return { ...initial, round: { ...initial.round, pot: contribution + 10, baseBet, comparePending, players: initial.round.players.map((player) => ({ ...player, contribution })) } }
    }
    transport.handlers['room:state'](snapshot(10))
    transport.handlers['room:state'](snapshot(20))
    const follow = useGameStore.getState().betMotion!
    expect(follow).toMatchObject({ playerId: 'self', amount: 10, action: 'follow', previousPot: 20, pot: 30 })
    expect(useGameStore.getState().actionNotice).toMatchObject({ playerId: 'self', text: '跟注 10' })
    transport.handlers['room:state'](snapshot(20))
    expect(useGameStore.getState().betMotion).toBe(follow)
    transport.handlers['room:state'](snapshot(60, 20))
    const raise = useGameStore.getState().betMotion!
    expect(raise).toMatchObject({ playerId: 'self', amount: 40, action: 'raise', previousPot: 30, pot: 70 })
    expect(raise.id).not.toBe(follow.id)
    transport.handlers['room:state'](snapshot(100, 20, true))
    expect(useGameStore.getState().betMotion).toBe(raise)
    transport.handlers.disconnect()
    transport.handlers['room:state'](snapshot(120, 20))
    expect(useGameStore.getState().betMotion).toBeUndefined()
    transport.handlers['room:state']({ ...snapshot(120), status: 'finished' })
    expect(useGameStore.getState().betMotion).toBeUndefined()
  })
  it('keeps settlement hands hidden until finished and clears them for the next round', () => {
    const snapshot = state(cards, true)
    snapshot.players.push({ id: 'folded', name: 'Folded', score: -10, ready: true })
    snapshot.round.players.push({ id: 'folded', seen: false, folded: true, cards })
    transport.handlers['room:state'](snapshot)
    expect(useGameStore.getState().lobbyPlayers.every((player) => player.cards === undefined)).toBe(true)
    transport.handlers['room:state']({ ...snapshot, status: 'finished', round: { ...snapshot.round, status: 'finished' } })
    for (const player of useGameStore.getState().lobbyPlayers) {
      expect(player.cards?.map((card) => [card.rank, card.suit])).toEqual([['2', 'spade'], ['3', 'heart'], ['4', 'club']])
    }
    transport.handlers['room:state'](state(undefined))
    expect(useGameStore.getState().lobbyPlayers[0].cards).toBeUndefined()
  })
  it.each([
    [2, ['bottom', 'top']],
    [3, ['bottom', 'far-left', 'far-right']],
    [4, ['bottom', 'left', 'top', 'right']],
    [5, ['bottom', 'left', 'far-left', 'far-right', 'right']],
    [6, ['bottom', 'left', 'far-left', 'top', 'far-right', 'right']],
  ] as const)('arranges %i players symmetrically around each viewer and keeps folded seats stable', (count, seats) => {
    const players = ['host', 'guest', 'self', 'fourth', 'fifth', 'sixth'].slice(0, count).map((id) => ({ id, name: id, score: 0, ready: true }))
    for (const viewer of players) {
      useGameStore.setState({ playerId: viewer.id })
      transport.handlers['room:state']({ ...state(undefined), players })
      const mapped = useGameStore.getState().players
      expect(mapped.find((player) => player.isSelf)?.id).toBe(viewer.id)
      expect(mapped.find((player) => player.isSelf)?.seat).toBe('bottom')
      expect(new Set(mapped.map((player) => player.seat)).size).toBe(count)
      expect(mapped.map((player) => player.id)).toEqual(players.map((player) => player.id))
      const viewerIndex = players.indexOf(viewer)
      const relativeOrder = [...mapped.slice(viewerIndex), ...mapped.slice(0, viewerIndex)]
      expect(relativeOrder.map((player) => player.seat)).toEqual(seats)
      const snapshot = state(undefined)
      transport.handlers['room:state']({ ...snapshot, players, round: { ...snapshot.round, players: players.map((player) => ({ id: player.id, folded: player.id !== viewer.id, seen: false })) } })
      expect(useGameStore.getState().players.map((player) => player.seat)).toEqual(mapped.map((player) => player.seat))
    }
  })

  it('shows the duel before the comparison and cancels it on a new round', () => {
    const summary = {
      initiatorId: 'other', targetId: 'third', initiatorSeen: false, targetSeen: false,
      winnerId: 'third', loserId: 'other', initiatorCategory: '单牌', targetCategory: '对子',
      open: true, revealOrder: [{ playerId: 'other', cardIndex: 0 }],
    }
    transport.handlers['compare:start'](summary)
    expect(useGameStore.getState().isComparing).toBe(true)
    expect(useGameStore.getState().compare?.intro).toBe(true)
    expect(useGameStore.getState().compare?.initiatorId).toBe('other')
    expect(useGameStore.getState().compare?.targetId).toBe('third')
    vi.advanceTimersByTime(999)
    expect(useGameStore.getState().compare?.intro).toBe(true)
    vi.advanceTimersByTime(1)
    expect(useGameStore.getState().compare?.intro).toBe(false)
    transport.handlers['compare:start'](summary)
    transport.handlers['room:state']({ ...state(cards), status: 'finished' })
    transport.handlers['room:state'](state(undefined))
    vi.runAllTimers()
    expect(useGameStore.getState().compare).toBeUndefined()
    expect(useGameStore.getState().isComparing).toBe(false)
  })

  it.each([true, false])('defends both-blind comparison payloads when the local player wins: %s', wins => {
    const summary = { initiatorId: 'self', targetId: 'other', initiatorSeen: false, targetSeen: false,
      winnerId: wins ? 'self' : 'other', loserId: wins ? 'other' : 'self', initiatorCategory: '单牌', targetCategory: '对子', open: false,
      revealOrder: [0, 1, 2].flatMap(cardIndex => [{ playerId: 'self', cardIndex }, { playerId: 'other', cardIndex }]),
      visibleCards: { self: cards, other: cards, intruder: cards } }
    transport.handlers['compare:start'](summary)
    expect(useGameStore.getState().compare!.cards).toEqual({})
    expect(useGameStore.getState().compare!.total).toBe(wins ? 0 : 3)
    expect(useGameStore.getState().compare!.targetCategory).toBe('未亮牌')
    expect(useGameStore.getState().compare!.initiatorCategory).toBe(wins ? '未亮牌' : '单牌')
    for (const [index, card] of cards.entries()) {
      transport.handlers['compare:reveal-card']({ ...card, playerId: 'other', cardIndex: index, sequence: index + 1, total: 6 })
      transport.handlers['compare:reveal-card']({ ...card, playerId: 'self', cardIndex: index, sequence: index + 1, total: 6 })
    }
    const result = useGameStore.getState().compare!
    expect(result.cards.other).toBeUndefined()
    expect(result.cards.intruder).toBeUndefined()
    expect(result.cards.self?.length ?? 0).toBe(wins ? 0 : 3)
    expect(result.revealed).toBe(wins ? 0 : 3)
    expect(result.total).toBe(wins ? 0 : 3)
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
    transport.handlers['compare:finished']()
    expect(useGameStore.getState().compare!.finished).toBe(true)
    expect(useGameStore.getState().players[0].state).toBe('闷牌')
  })

  it('ignores ordinary private comparisons for spectators but keeps all six final-opening reveals', () => {
    useGameStore.setState({ compare: undefined, isComparing: false })
    const summary = { initiatorId: 'other', targetId: 'third', initiatorSeen: false, targetSeen: false,
      winnerId: 'other', loserId: 'third', initiatorCategory: '单牌', targetCategory: '对子', open: false,
      revealOrder: [0, 1, 2].flatMap(cardIndex => [{ playerId: 'other', cardIndex }, { playerId: 'third', cardIndex }]),
      visibleCards: { other: cards, third: cards } }
    transport.handlers['compare:start'](summary)
    expect(useGameStore.getState().compare).toBeUndefined()
    transport.handlers['compare:start']({ ...summary, open: true })
    expect(useGameStore.getState().compare!.cards).toEqual({})
    summary.revealOrder.forEach((step, index) => transport.handlers['compare:reveal-card']({ ...cards[step.cardIndex], ...step, sequence: index + 1, total: 6 }))
    expect(useGameStore.getState().compare!.cards.other).toHaveLength(3)
    expect(useGameStore.getState().compare!.cards.third).toHaveLength(3)
    expect(useGameStore.getState().compare!.revealed).toBe(6)
  })

  it('flips one card off-turn and leaves the remaining cards clickable', () => {
    useGameStore.getState().peekCard(1)
    expect(useGameStore.getState().players[0].state).toBe('闷牌')
    transport.handlers['room:state'](state([null, cards[1], null], true))
    expect(useGameStore.getState().hand.map((card) => card.phase)).toEqual(['hidden', 'hidden', 'hidden'])
    transport.ack!(null, { ok: true })
    vi.runAllTimers()
    expect(useGameStore.getState().hand.map((card) => card.phase)).toEqual(['hidden', 'revealed', 'hidden'])
    useGameStore.getState().peekCard(2)
    transport.handlers['room:state'](state([null, cards[1], cards[2]], true))
    transport.ack!(null, { ok: true })
    vi.runAllTimers()
    expect(useGameStore.getState().hand.map((card) => card.phase)).toEqual(['hidden', 'revealed', 'revealed'])
    expect(playSound).not.toHaveBeenCalledWith('card-peek')
    useGameStore.getState().revealHand()
    transport.handlers['room:state'](state(cards, true))
    transport.ack!(null, { ok: true })
    vi.runAllTimers()
    expect(useGameStore.getState().hand.every((card) => card.phase === 'revealed')).toBe(true)
    expect(vi.mocked(playSound).mock.calls.filter(([event]) => event === 'card-peek')).toHaveLength(1)
  })

  it('does not flip every card when placeholders become real cards', () => {
    useGameStore.getState().revealHand()
    transport.handlers['room:state'](state(cards, true))
    transport.ack!(null, { ok: true })
    vi.advanceTimersByTime(0)
    expect(useGameStore.getState().hand.map((card) => card.phase)).toEqual(['revealed', 'hidden', 'hidden'])
    transport.handlers['room:state'](state(cards, true))
    expect(useGameStore.getState().hand.map((card) => card.phase)).toEqual(['revealed', 'hidden', 'hidden'])
    vi.runAllTimers()
  })

  it('restores a rejected request without leaving a timer or seen flag', () => {
    useGameStore.getState().peekCard(0)
    transport.handlers['room:state'](state(undefined))
    transport.ack!(null, { ok: false, error: { message: 'Rejected' } })
    vi.runAllTimers()
    expect(useGameStore.getState().hand.every((card) => card.phase === 'hidden')).toBe(true)
    expect(useGameStore.getState().players[0].state).toBe('闷牌')
    expect(useGameStore.getState().handRevealAnimation).toBe(false)
    expect(playSound).not.toHaveBeenCalledWith('card-peek')
  })

  it('cancels delayed flips when the round is replaced', () => {
    useGameStore.getState().revealHand()
    transport.handlers['room:state'](state(cards, true))
    transport.ack!(null, { ok: true })
    vi.advanceTimersByTime(0)
    transport.handlers['room:state']({ ...state(cards, true), status: 'finished' })
    transport.handlers['room:state'](state(undefined))
    vi.runAllTimers()
    expect(useGameStore.getState().hand.every((card) => card.phase === 'hidden')).toBe(true)
  })
})

it('drops hidden-page updates and removes visibility handlers when disconnected', () => {
  let visibility: (() => void) | undefined
  const remove = vi.fn()
  const page = { hidden: false, addEventListener: (_: string, handler: () => void) => { visibility = handler }, removeEventListener: remove }
  vi.stubGlobal('document', page)
  try {
    useGameStore.getState().disconnect()
    useGameStore.getState().connect()
    useGameStore.setState({ accessStatus: 'granted', compare: undefined })
    const epoch = useGameStore.getState().resumeEpoch
    page.hidden = true
    visibility!()
    transport.handlers['room:state']({ ...state(cards), history: [{ id: 1, round: 1, text: 'hidden update' }] })
    expect(useGameStore.getState().history).not.toEqual([{ id: 1, round: 1, text: 'hidden update' }])
    transport.handlers['compare:reveal-card']({ playerId: 'self', cardIndex: 0, rank: 2, suit: 'spades', sequence: 1, total: 3 })
    expect(useGameStore.getState().compare).toBeUndefined()
    expect(playSound).not.toHaveBeenCalledWith('compare-reveal')
    page.hidden = false
    visibility!()
    expect(useGameStore.getState().resumeEpoch).toBe(epoch + 1)
    useGameStore.getState().disconnect()
    expect(remove).toHaveBeenCalledWith('visibilitychange', visibility)
  } finally { vi.stubGlobal('document', undefined) }
})
