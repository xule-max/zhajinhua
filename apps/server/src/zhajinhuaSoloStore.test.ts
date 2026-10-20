import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoomStateEvent } from '@zhajinhua/shared'

vi.mock('../../web/src/audio/sound', () => ({ playSound: vi.fn(), stopTransientSounds: vi.fn() }))
const transport = vi.hoisted(() => ({
  connected: false,
  handlers: {} as Record<string, (...args: any[]) => any>,
  calls: [] as Array<{ event: string; payload: any; ack: (...args: any[]) => void }>,
  constructors: 0,
  disconnects: 0,
}))
const fixture = vi.hoisted(() => ({ botMode: 'normal' as 'normal' | 'target-self' | 'target-bot' | 'target-bot-seen', humanWins: true }))
vi.mock('../../web/node_modules/socket.io-client/build/esm-debug/index.js', () => ({ io: () => {
  transport.constructors++
  return {
    get connected() { return transport.connected }, auth: {},
    connect: vi.fn(), disconnect: () => { transport.disconnects++ },
    removeAllListeners: vi.fn(),
    on: (event: string, callback: (...args: any[]) => any) => { transport.handlers[event] = callback },
    timeout() { return this },
    emit: (event: string, payload: any, ack: (...args: any[]) => void) => { transport.calls.push({ event, payload, ack }) },
  }
} }))

// The real browser engine runs with reproducible cards and long bot delays. The
// store still receives the same private state and timed comparison events as UI.
vi.mock('../../web/src/zhajinhua/solo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../web/src/zhajinhua/solo')>()
  const { createDeck } = await import('@zhajinhua/shared')
  const { chooseZhajinhuaBotAction } = await import('../../web/src/zhajinhua/bot')
  const deck = () => {
    const own = fixture.humanWins
      ? [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }, { suit: 'clubs', rank: 14 }] as const
      : [{ suit: 'spades', rank: 2 }, { suit: 'hearts', rank: 4 }, { suit: 'clubs', rank: 7 }] as const
    return [...own, ...createDeck().filter(card => !own.some(ownCard => ownCard.suit === card.suit && ownCard.rank === card.rank))]
  }
  return { ...actual, ZhajinhuaSoloGame: class extends actual.ZhajinhuaSoloGame {
    constructor(name: string, onState: any, options: any = {}) {
      super(name, onState, { ...options, random: () => 0, delayMs: 10_000, deck,
        decide: view => {
          if (fixture.botMode === 'target-self') return view.self.seen ? { type: 'compare', targetId: 'solo-zjh-self' } : { type: 'see' }
          if (fixture.botMode === 'target-bot' || fixture.botMode === 'target-bot-seen') {
            if (fixture.botMode === 'target-bot-seen' && !view.self.seen) return { type: 'see' }
            const target = view.opponents.find(player => !player.folded && player.id !== 'solo-zjh-self')
            return target ? { type: 'compare', targetId: target.id } : { type: 'compare', targetId: 'solo-zjh-self' }
          }
          return chooseZhajinhuaBotAction(view, () => 0)
        },
      })
    }
  } }
})

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key), clear: () => values.clear(),
  }
}
const local = storage(), session = storage()
const listeners = new Map<string, () => void>()
const fakeDocument = { hidden: false,
  addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
  removeEventListener: (name: string, callback: () => void) => { if (listeners.get(name) === callback) listeners.delete(name) },
}
vi.stubGlobal('localStorage', local)
vi.stubGlobal('sessionStorage', session)
vi.stubGlobal('window', globalThis)
vi.stubGlobal('document', fakeDocument)
vi.stubEnv('VITE_SOCKET_URL', 'http://localhost:3000')
const { useGameStore } = await import('../../web/src/store/gameStore')
const { playSound } = await import('../../web/src/audio/sound')
const recovery = { roomId: 'ONLINE01', playerId: 'online-self', resumeToken: 'private-token', name: '在线玩家' }

beforeEach(() => {
  vi.useFakeTimers()
  useGameStore.getState().disconnect()
  vi.clearAllTimers()
  local.clear(); session.clear(); listeners.clear()
  fakeDocument.hidden = false
  fixture.botMode = 'normal'
  fixture.humanWins = true
  transport.calls = []; transport.handlers = {}; transport.connected = false; transport.constructors = 0; transport.disconnects = 0
  useGameStore.setState({ playMode: 'online', inRoom: false, roomId: undefined, playerId: undefined,
    accessStatus: 'locked', connectionStatus: 'error', pendingAction: undefined,
    compare: undefined, compareDuel: undefined, isComparing: false, comparePending: false, handRevealAnimation: false,
    lobbyPlayers: [], players: [], hand: [], history: [], roomStatus: 'waiting', round: 0,
  })
  vi.clearAllMocks()
})
afterEach(() => { useGameStore.getState().disconnect(); vi.clearAllTimers(); vi.useRealTimers() })

function self() { return useGameStore.getState().players.find(player => player.isSelf)! }
function completeComparison() {
  let steps = 0
  while (!useGameStore.getState().compare?.finished) {
    vi.advanceTimersToNextTimer()
    if (++steps > 20) throw new Error('比牌动画未完成')
  }
}

describe('browser-local zhajinhua integration', () => {
  it('starts one human and four bots without a connection or access key and preserves online recovery', async () => {
    local.setItem('zhajinhua-room-session', JSON.stringify(recovery))
    session.setItem('zhajinhua-room-session', JSON.stringify(recovery))
    local.setItem('zhajinhua-access-token', 'online-token')
    await useGameStore.getState().startSolo('练习玩家')
    const current = useGameStore.getState()
    expect(current).toMatchObject({ playMode: 'solo', inRoom: true, isOnline: true, roomStatus: 'active', round: 1, playerId: 'solo-zjh-self' })
    expect(current.players).toHaveLength(5)
    expect(current.players.every(player => player.connected !== false)).toBe(true)
    expect(self()).toMatchObject({ name: '练习玩家', state: '闷牌', score: -10 })
    expect(current.hand).toHaveLength(3)
    expect(current.hand.every(card => card.phase === 'hidden' && card.id.startsWith('placeholder-'))).toBe(true)
    expect(current.lobbyPlayers.map(player => player.cumulativeScore)).toEqual([0, 0, 0, 0, 0])
    expect(transport.calls).toHaveLength(0)
    expect(transport.constructors).toBe(0)
    expect(local.getItem('zhajinhua-room-session')).toBe(JSON.stringify(recovery))
    expect(session.getItem('zhajinhua-room-session')).toBe(JSON.stringify(recovery))
    expect(local.getItem('zhajinhua-access-token')).toBe('online-token')
  })

  it('ignores old online restores and events while practicing and never reconnects the socket', async () => {
    local.setItem('zhajinhua-room-session', JSON.stringify(recovery))
    useGameStore.getState().connect()
    transport.connected = true
    transport.handlers.connect()
    const restoring = transport.calls.at(-1)!
    expect(restoring.event).toBe('room:join')
    const stale = { ...transport.handlers }
    await useGameStore.getState().startSolo('练习玩家')
    const current = useGameStore.getState()
    const online: RoomStateEvent = { roomId: recovery.roomId, hostId: recovery.playerId, status: 'waiting', roundNumber: 0, players: [{ id: recovery.playerId, name: '在线玩家', score: 999, ready: true }] }
    restoring.ack(null, { ok: true, state: online })
    stale['room:state'](online)
    stale.disconnect()
    stale['session:replaced']()
    stale.connect()
    stale.connect_error(Object.assign(new Error('denied'), { data: { code: 'ACCESS_DENIED' } }))
    stale['compare:finished']()
    useGameStore.getState().connect()
    expect(useGameStore.getState()).toMatchObject({ playMode: 'solo', inRoom: true, roomId: current.roomId, round: 1, playerId: current.playerId, roomStatus: 'active' })
    expect(useGameStore.getState().players).toEqual(current.players)
    expect(transport.constructors).toBe(1)
    expect(transport.calls).toHaveLength(1)
  })

  it('allows off-turn individual peeks, preserves hidden cards and plays the peek cue only on the third card', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    expect(useGameStore.getState().currentPlayerId).not.toBe(self().id)
    vi.mocked(playSound).mockClear()
    for (let index = 0; index < 3; index++) {
      useGameStore.getState().peekCard(index)
      vi.advanceTimersByTime(650)
      expect(self().state).toBe('已看牌')
      expect(useGameStore.getState().hand.map(card => card.phase)).toEqual([0, 1, 2].map(i => i <= index ? 'revealed' : 'hidden'))
      expect(useGameStore.getState().hand.filter(card => card.id.startsWith('placeholder-'))).toHaveLength(2 - index)
      expect(vi.mocked(playSound).mock.calls.filter(([event]) => event === 'card-peek')).toHaveLength(index === 2 ? 1 : 0)
    }
    expect(vi.mocked(playSound).mock.calls.filter(([event]) => event === 'card-flip')).toHaveLength(3)
    expect(transport.calls).toHaveLength(0)
  })

  it('keeps scores, pot, and settled ranking totals unchanged on a rejected raise', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    const before = useGameStore.getState()
    before.raise(before.currentBet)
    const after = useGameStore.getState()
    expect(after.pendingAction).toBeUndefined()
    expect(after.pot).toBe(before.pot)
    expect(after.currentBet).toBe(before.currentBet)
    expect(after.players).toEqual(before.players)
    expect(after.lobbyPlayers).toEqual(before.lobbyPlayers)
    expect(after.lastEvent).not.toContain('正在提交')
    expect(transport.calls).toHaveLength(0)
  })

  it('doubles follow and compare fees after even one card is seen without prematurely counting wagers as losses', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().peekCard(0)
    vi.advanceTimersByTime(650)
    vi.mocked(playSound).mockClear()
    useGameStore.getState().startCompare(useGameStore.getState().players.find(player => !player.isSelf)!.id)
    expect(self().score).toBe(-30)
    expect(useGameStore.getState().pot).toBe(70)
    expect(useGameStore.getState().compare!.total).toBe(3)
    expect(useGameStore.getState().hand.map(card => card.phase)).toEqual(['revealed', 'hidden', 'hidden'])
    completeComparison()
    useGameStore.getState().finishCompare()
    useGameStore.getState().follow()
    expect(self().score).toBe(-50)
    expect(useGameStore.getState().pot).toBe(90)
    expect(useGameStore.getState().betMotion).toMatchObject({ playerId: self().id, amount: 20, action: 'follow' })
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual([0, 0, 0, 0, 0])
    expect(vi.mocked(playSound).mock.calls.filter(([event]) => event === 'follow')).toHaveLength(1)
  })

  it.each([true, false])('reveals only the blind loser own hand while a blind winner sees no cards (human wins: %s)', async humanWins => {
    fixture.humanWins = humanWins
    await useGameStore.getState().startSolo('练习玩家')
    const other = useGameStore.getState().players.find(player => !player.isSelf)!
    useGameStore.getState().startCompare(other.id)
    expect(useGameStore.getState().compare).toMatchObject({ intro: true, open: false, revealed: 0, finished: false, cards: {} })
    expect(useGameStore.getState().comparePending).toBe(true)
    expect(self().state).toBe(humanWins ? '闷牌' : '已弃牌')
    vi.advanceTimersByTime(999)
    expect(useGameStore.getState().compare!.revealed).toBe(0)
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
    completeComparison()
    expect(useGameStore.getState().compare!.cards[other.id]).toBeUndefined()
    expect(useGameStore.getState().compare!.cards[self().id]?.length ?? 0).toBe(humanWins ? 0 : 3)
    expect(useGameStore.getState().compare!.total).toBe(humanWins ? 0 : 3)
    expect(useGameStore.getState().compare!.targetCategory).toBe('未亮牌')
    expect(useGameStore.getState().compare!.initiatorCategory).toBe(humanWins ? '未亮牌' : '单牌')
    expect(self().state).toBe(humanWins ? '闷牌' : '已弃牌')
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual([0, 0, 0, 0, 0])
  })

  it('starts only one public avatar duel when the same solo comparison also opens a private popup', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    const starts: number[] = []
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.compareDuel && state.compareDuel.id !== previous.compareDuel?.id) starts.push(state.compareDuel.id)
    })
    try {
      useGameStore.getState().startCompare('solo-zjh-bot-1')
      expect(starts).toHaveLength(1)
      expect(useGameStore.getState()).toMatchObject({ isComparing: true, comparePending: true })
      expect(useGameStore.getState().compareDuel).toMatchObject({ initiatorId: self().id, targetId: 'solo-zjh-bot-1' })
      vi.advanceTimersByTime(1000)
      expect(useGameStore.getState().compareDuel).toBeUndefined()
      expect(useGameStore.getState().compare!.intro).toBe(false)
      expect(starts).toHaveLength(1)
    } finally { unsubscribe() }
  })

  it('does not show a popup or reveal the blind human hand when a seen bot compares against it in a multiplayer hand', async () => {
    fixture.botMode = 'target-self'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(10_000)
    expect(useGameStore.getState().players.find(player => player.id === useGameStore.getState().currentPlayerId)!.state).toBe('已看牌')
    vi.advanceTimersByTime(10_000)
    expect(useGameStore.getState().comparePending).toBe(true)
    expect(useGameStore.getState().isComparing).toBe(false)
    expect(useGameStore.getState().compare).toBeUndefined()
    expect(useGameStore.getState().compareDuel).toMatchObject({ initiatorId: 'solo-zjh-bot-1', targetId: self().id })
    expect(Object.keys(useGameStore.getState().compareDuel!).sort()).toEqual(['id', 'initiatorId', 'targetId'])
    vi.advanceTimersByTime(6000)
    expect(self().state).toBe('闷牌')
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden' && card.id.startsWith('placeholder-'))).toBe(true)
    expect(useGameStore.getState().compare).toBeUndefined()
    expect(useGameStore.getState().roomStatus).toBe('active')
  })

  it('animates a blind bot-versus-bot duel without sending cards or a private comparison popup to the human', async () => {
    fixture.botMode = 'target-bot'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(10_000)
    const current = useGameStore.getState()
    expect(current.compareDuel).toEqual({ id: expect.any(Number), initiatorId: 'solo-zjh-bot-1', targetId: 'solo-zjh-bot-2' })
    expect(current).toMatchObject({ comparePending: true, isComparing: false, compare: undefined, roomStatus: 'active' })
    expect(current.hand.every(card => card.phase === 'hidden' && card.id.startsWith('placeholder-'))).toBe(true)
    expect(current.lobbyPlayers.every(player => !player.cards)).toBe(true)
    expect(current.players.filter(player => !player.isSelf).every(player => !('cards' in player))).toBe(true)
    vi.advanceTimersByTime(999)
    expect(useGameStore.getState().compareDuel).toEqual(current.compareDuel)
    vi.advanceTimersByTime(1)
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    expect(useGameStore.getState().comparePending).toBe(true)
    vi.advanceTimersByTime(2600)
    expect(useGameStore.getState()).toMatchObject({ compare: undefined, compareDuel: undefined, isComparing: false, comparePending: false, roomStatus: 'active' })
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
  })

  it('animates a seen bot comparing with a blind bot without exposing either opponent hand', async () => {
    fixture.botMode = 'target-bot-seen'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(10_000)
    expect(useGameStore.getState().players.find(player => player.id === 'solo-zjh-bot-1')!.state).toBe('已看牌')
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    vi.advanceTimersByTime(10_000)
    expect(useGameStore.getState().compareDuel).toEqual({ id: expect.any(Number), initiatorId: 'solo-zjh-bot-1', targetId: 'solo-zjh-bot-2' })
    expect(useGameStore.getState()).toMatchObject({ compare: undefined, isComparing: false, comparePending: true })
    vi.advanceTimersByTime(3600)
    expect(useGameStore.getState()).toMatchObject({ compare: undefined, compareDuel: undefined, isComparing: false, comparePending: false, roomStatus: 'active' })
    expect(useGameStore.getState().players.filter(player => !player.isSelf).every(player => !('cards' in player))).toBe(true)
    expect(useGameStore.getState().lobbyPlayers.every(player => !player.cards)).toBe(true)
    expect(self().state).toBe('闷牌')
  })

  it('still opens the public final bot showdown for an earlier-folded human after the shared duel intro', async () => {
    fixture.botMode = 'target-bot'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().fold()
    const duelIds: number[] = []
    for (let index = 0; index < 3; index++) {
      vi.advanceTimersByTime(10_000)
      const current = useGameStore.getState()
      duelIds.push(current.compareDuel!.id)
      expect(current.compareDuel).toMatchObject({ initiatorId: `solo-zjh-bot-${index + 1}`, targetId: `solo-zjh-bot-${index + 2}` })
      if (index < 2) {
        expect(current).toMatchObject({ compare: undefined, isComparing: false })
        vi.advanceTimersByTime(3600)
      } else {
        expect(current).toMatchObject({ isComparing: true, comparePending: true, roomStatus: 'active' })
        expect(current.compare).toMatchObject({ open: true, intro: true, initiatorId: 'solo-zjh-bot-3', targetId: 'solo-zjh-bot-4', cards: {}, revealed: 0, total: 6 })
        vi.advanceTimersByTime(999)
        expect(useGameStore.getState().compare!.intro).toBe(true)
        vi.advanceTimersByTime(1)
        expect(useGameStore.getState().compareDuel).toBeUndefined()
        expect(useGameStore.getState().compare!.intro).toBe(false)
        expect(useGameStore.getState().lobbyPlayers.every(player => !player.cards)).toBe(true)
        completeComparison()
      }
    }
    expect(new Set(duelIds).size).toBe(3)
    expect(useGameStore.getState()).toMatchObject({ roomStatus: 'finished', compareDuel: undefined, isComparing: true })
    expect(useGameStore.getState().compare!.cards['solo-zjh-bot-3']).toHaveLength(3)
    expect(useGameStore.getState().compare!.cards['solo-zjh-bot-4']).toHaveLength(3)
    expect(useGameStore.getState().lobbyPlayers.every(player => player.cards?.length === 3)).toBe(true)
    expect(self().state).toBe('已弃牌')
  })

  it('does not replay a stale duel after pausing an unseen comparison in a hidden tab', async () => {
    fixture.botMode = 'target-bot'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(10_000)
    expect(useGameStore.getState().compareDuel).toBeDefined()
    fakeDocument.hidden = true
    listeners.get('visibilitychange')!()
    vi.advanceTimersByTime(30_000)
    expect(useGameStore.getState()).toMatchObject({ compareDuel: undefined, compare: undefined, isComparing: false, comparePending: true })
    fakeDocument.hidden = false
    listeners.get('visibilitychange')!()
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    vi.advanceTimersByTime(3600)
    expect(useGameStore.getState()).toMatchObject({ compareDuel: undefined, compare: undefined, isComparing: false, comparePending: false })
  })

  it.each(['reset', 'leave', 'disconnect'] as const)('clears active duel timers on %s and gives a repeat avatar pair a fresh animation id', async action => {
    fixture.botMode = 'target-bot'
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(10_000)
    const first = useGameStore.getState().compareDuel!
    if (action === 'reset') useGameStore.getState().resetSolo()
    else if (action === 'leave') await useGameStore.getState().leaveRoom()
    else useGameStore.getState().disconnect()
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    if (action !== 'reset') await useGameStore.getState().startSolo('新的练习')
    useGameStore.getState().follow()
    vi.advanceTimersByTime(9999)
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    expect(useGameStore.getState().compare).toBeUndefined()
    vi.advanceTimersByTime(1)
    const next = useGameStore.getState().compareDuel!
    expect(next).toMatchObject({ initiatorId: first.initiatorId, targetId: first.targetId })
    expect(next.id).toBeGreaterThan(first.id)
    vi.advanceTimersByTime(1000)
    expect(useGameStore.getState().compareDuel).toBeUndefined()
    expect(useGameStore.getState().comparePending).toBe(true)
  })

  it('waits for the reader to close a completed visible comparison before bots continue, including a background return', async () => {
    fixture.humanWins = false
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().startCompare(useGameStore.getState().players.find(player => !player.isSelf)!.id)
    completeComparison()
    const completed = useGameStore.getState()
    expect(self().state).toBe('已弃牌')
    expect(completed).toMatchObject({ isComparing: true, comparePending: false, roomStatus: 'active' })
    expect(completed.compare!.finished).toBe(true)
    const history = completed.history
    const actorId = completed.currentPlayerId
    vi.advanceTimersByTime(30_000)
    expect(useGameStore.getState().history).toEqual(history)
    expect(useGameStore.getState().pot).toBe(completed.pot)
    fakeDocument.hidden = true
    listeners.get('visibilitychange')!()
    vi.advanceTimersByTime(5000)
    fakeDocument.hidden = false
    listeners.get('visibilitychange')!()
    vi.advanceTimersByTime(30_000)
    expect(useGameStore.getState().history).toEqual(history)
    expect(useGameStore.getState().currentPlayerId).toBe(actorId)
    expect(useGameStore.getState().compare).toEqual(completed.compare)
    useGameStore.getState().finishCompare()
    expect(useGameStore.getState().isComparing).toBe(false)
    vi.advanceTimersByTime(9999)
    expect(useGameStore.getState().players.find(player => player.id === actorId)!.state).toBe('闷牌')
    vi.advanceTimersByTime(1)
    expect(useGameStore.getState().players.find(player => player.id === actorId)!.state).toBe('已看牌')
    expect(transport.calls).toHaveLength(0)
  })

  it('finishes public two-player opening only after every reveal, shows all result hands and carries totals into the next hand', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    const opponents = useGameStore.getState().players.filter(player => !player.isSelf)
    for (const player of opponents.slice(0, 3)) {
      useGameStore.getState().startCompare(player.id)
      completeComparison()
      useGameStore.getState().finishCompare()
    }
    useGameStore.getState().startCompare(opponents[3].id)
    expect(useGameStore.getState().compare!.open).toBe(true)
    while (useGameStore.getState().compare!.revealed < useGameStore.getState().compare!.total - 1) vi.advanceTimersToNextTimer()
    expect(useGameStore.getState().roomStatus).toBe('active')
    expect(useGameStore.getState().lobbyPlayers.every(player => !player.cards)).toBe(true)
    completeComparison()
    const completed = useGameStore.getState()
    expect(completed.roomStatus).toBe('finished')
    expect(completed.lobbyPlayers.every(player => player.cards?.length === 3 && player.handCategory)).toBe(true)
    expect(completed.lobbyPlayers.reduce((sum, player) => sum + player.score, 0)).toBe(0)
    const totals = completed.lobbyPlayers.map(player => player.score)
    expect(totals).not.toEqual([0, 0, 0, 0, 0])
    completed.finishCompare()
    useGameStore.getState().startRoom()
    expect(useGameStore.getState().round).toBe(2)
    expect(useGameStore.getState().firstPlayerId).toBe(opponents[0].id)
    expect(useGameStore.getState().lobbyPlayers.map(player => player.cumulativeScore)).toEqual(totals)
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
  })

  it('supports renaming and a fresh reset while clearing old reveal timers and keeping online credentials', async () => {
    local.setItem('zhajinhua-room-session', JSON.stringify(recovery))
    await useGameStore.getState().startSolo('练习玩家')
    await useGameStore.getState().renamePlayer('新练习昵称')
    expect(self().name).toBe('新练习昵称')
    useGameStore.getState().revealHand()
    const previousRoom = useGameStore.getState().roomId
    useGameStore.getState().resetSolo()
    const reset = useGameStore.getState()
    expect(reset.round).toBe(1)
    expect(reset.roomId).not.toBe(previousRoom)
    expect(reset.handRevealAnimation).toBe(false)
    expect(reset.compare).toBeUndefined()
    expect(reset.lobbyPlayers.map(player => player.cumulativeScore)).toEqual([0, 0, 0, 0, 0])
    vi.advanceTimersByTime(2000)
    expect(useGameStore.getState().hand.every(card => card.phase === 'hidden')).toBe(true)
    expect(local.getItem('zhajinhua-room-session')).toBe(JSON.stringify(recovery))
  })

  it('pauses bot thinking while hidden and restores a rejected hidden-page peek without opening extra cards', async () => {
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().peekCard(0)
    vi.advanceTimersByTime(650)
    useGameStore.getState().follow()
    const before = useGameStore.getState()
    fakeDocument.hidden = true
    listeners.get('visibilitychange')!()
    useGameStore.getState().peekCard(1)
    expect(useGameStore.getState().handRevealAnimation).toBe(false)
    expect(useGameStore.getState().hand).toEqual(before.hand)
    vi.advanceTimersByTime(30_000)
    expect(useGameStore.getState().pot).toBe(before.pot)
    fakeDocument.hidden = false
    listeners.get('visibilitychange')!()
    expect(useGameStore.getState().hand.map(card => card.phase)).toEqual(['revealed', 'hidden', 'hidden'])
    expect(useGameStore.getState().resumeEpoch).toBeGreaterThan(before.resumeEpoch)
    vi.advanceTimersByTime(9999)
    expect(useGameStore.getState().pot).toBe(before.pot)
    vi.advanceTimersByTime(1)
    expect(useGameStore.getState().players.find(player => player.id === before.currentPlayerId)!.state).toBe('已看牌')
    expect(transport.calls).toHaveLength(0)
  })

  it('disposes practice and comparison timers on an active exit, then permits reconnecting the saved online room', async () => {
    local.setItem('zhajinhua-room-session', JSON.stringify(recovery))
    await useGameStore.getState().startSolo('练习玩家')
    useGameStore.getState().startCompare(useGameStore.getState().players.find(player => !player.isSelf)!.id)
    await useGameStore.getState().leaveRoom()
    const after = useGameStore.getState()
    expect(after).toMatchObject({ playMode: 'online', inRoom: false, roomStatus: 'waiting' })
    expect(after.compare).toBeUndefined()
    expect(after.players).toHaveLength(0)
    vi.advanceTimersByTime(30_000)
    expect(useGameStore.getState().inRoom).toBe(false)
    expect(useGameStore.getState().compare).toBeUndefined()
    expect(local.getItem('zhajinhua-room-session')).toBe(JSON.stringify(recovery))
    expect(transport.calls).toHaveLength(0)
    transport.connected = true
    transport.handlers.connect()
    expect(transport.calls.at(-1)).toMatchObject({ event: 'room:join', payload: recovery })
  })

  it('rejects invalid names and a second table without replacing the current practice', async () => {
    await expect(useGameStore.getState().startSolo(' ')).rejects.toThrow()
    expect(useGameStore.getState().inRoom).toBe(false)
    await useGameStore.getState().startSolo('练习玩家')
    const current = useGameStore.getState()
    await expect(current.startSolo('第二桌')).rejects.toThrow()
    expect(useGameStore.getState().roomId).toBe(current.roomId)
    expect(useGameStore.getState().players).toEqual(current.players)
  })
})
