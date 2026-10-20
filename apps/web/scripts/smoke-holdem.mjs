import assert from 'node:assert/strict'
import { io } from 'socket.io-client'

// Run against a fresh source build / running deployment, never against fixtures.
// Usage: GAME_ACCESS_KEY=... node apps/web/scripts/smoke-holdem.mjs http://HOST
const baseUrl = process.argv[2]
assert(baseUrl, 'Usage: node apps/web/scripts/smoke-holdem.mjs http://HOST')
const namespaceUrl = new URL('/holdem', baseUrl).toString()
const auth = { accessKey: process.env.GAME_ACCESS_KEY }
const allSockets = new Set()
const sockets = []
const states = new Map()
const playerIds = []
const credentials = []
const secrets = new Set()
const handBuyIns = new Map()
let trackedHand = 0
let roomId

function waitFor(socket, event, predicate = () => true, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener)
      reject(new Error(`Timed out waiting for ${event}`))
    }, timeout)
    function listener(value) {
      if (!predicate(value)) return
      clearTimeout(timer)
      socket.off(event, listener)
      resolve(value)
    }
    socket.on(event, listener)
  })
}

function waitForState(socket, predicate) {
  const latest = states.get(socket)
  return latest && predicate(latest) ? Promise.resolve(latest) : waitFor(socket, 'room:state', predicate)
}

async function connect(connectionAuth = auth) {
  const socket = io(namespaceUrl, {
    transports: ['websocket'], autoConnect: false, reconnection: false,
    forceNew: true, auth: connectionAuth,
  })
  allSockets.add(socket)
  socket.on('room:state', (state) => states.set(socket, state))
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { clean(); reject(new Error('Timed out connecting to /holdem')) }, 15000)
    function clean() { clearTimeout(timer); socket.off('connect', onConnect); socket.off('connect_error', onError) }
    function onConnect() { clean(); resolve() }
    function onError(error) { clean(); reject(new Error(`Holdem connection rejected: ${error.data?.code ?? error.message}`)) }
    socket.once('connect', onConnect)
    socket.once('connect_error', onError)
    socket.connect()
  })
  return socket
}

async function rawRequest(socket, event, payload = {}) {
  return socket.timeout(10000).emitWithAck(event, payload)
}

async function request(socket, event, payload = {}) {
  const result = await rawRequest(socket, event, payload)
  assert.equal(result.ok, true, `${event} rejected: ${result.error?.code ?? 'unknown'}`)
  if (result.resumeToken) secrets.add(result.resumeToken)
  return result
}

function assertNoPrivateMetadata(value) {
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value)) {
    assert(!['resumeToken', 'socketId', 'deck', 'cursor'].includes(key), `Private field leaked: ${key}`)
    assertNoPrivateMetadata(nested)
  }
}

function assertPrivateState(state, viewerId) {
  assert.equal(state.mode, 'texas-holdem')
  assert.equal(state.roomId, roomId)
  assertNoPrivateMetadata(state)
  const serialized = JSON.stringify(state)
  for (const secret of secrets) assert(!serialized.includes(secret), 'Room state leaked resume credentials')
  for (const entry of state.history) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'round', 'text'])
    assert(!/[♠♥♦♣]|"(?:rank|suit|cards)"/.test(entry.text), 'History contains private card data')
  }
  if (!state.round) return
  assert.equal(state.round.players.find((player) => player.id === viewerId)?.cards?.length, 2, 'Own hole cards missing')
  for (const player of state.round.players) {
    if (player.id === viewerId) continue
    if (state.round.showdown && !player.folded) assert.equal(player.cards?.length, 2, 'Live showdown cards missing')
    else {
      assert.equal(player.cards, undefined, 'Opponent hole cards leaked')
      assert.equal(player.bestHand, undefined, 'Hidden hole cards leaked through best hand')
      assert.equal(player.handCategory, undefined, 'Hidden hand category leaked')
    }
  }
  const isActor = state.status === 'active' && state.round.currentPlayerId === viewerId
  assert.equal(Boolean(state.round.legalActions), isActor, 'Action permissions belong to another viewer')
}

function assertChipConservation(state) {
  assert(state.players.every((player) => Number.isSafeInteger(player.stack) && player.stack >= 0), 'Invalid chip balance')
  assert(state.players.every((player) => Number.isSafeInteger(player.totalBuyIn) && player.totalBuyIn >= state.settings.initialStack && Number.isSafeInteger(player.rebuyCount) && player.rebuyCount >= 0), 'Invalid rebuy ledger')
  if (state.round && trackedHand !== state.roundNumber) {
    trackedHand = state.roundNumber
    state.players.forEach(player => handBuyIns.set(player.id, player.totalBuyIn))
  }
  const total = state.players.reduce((sum, player) => sum + player.stack, 0) + (state.round?.pot ?? 0)
  assert.equal(total, state.players.reduce((sum, player) => sum + player.totalBuyIn, 0), 'Room chips do not match all confirmed buy-ins')
  if (state.status === 'finished') {
    assert.equal(state.round.players.reduce((sum, player) => sum + player.roundDelta, 0), 0, 'Round deltas do not sum to zero')
    const settledPot = state.round.pots.reduce((sum, pot) => sum + pot.amount, 0)
    assert.equal(state.round.players.reduce((sum, player) => sum + player.payout, 0), settledPot, 'Pot payout does not match collected chips')
    assert.equal(state.round.players.reduce((sum, player) => sum + player.contribution, 0), settledPot)
    for (const pot of state.round.pots) {
      assert(pot.winnerIds.length > 0, 'Settled pot has no winner')
      for (const id of pot.winnerIds) {
        assert(pot.eligibleIds.includes(id), 'A player won an ineligible side pot')
        assert.equal(state.round.players.find((player) => player.id === id)?.folded, false, 'Folded player won a pot')
      }
    }
    for (const player of state.round.players) {
      assert.equal(player.stack - player.startStack, player.roundDelta)
      const seat = state.players.find((seat) => seat.id === player.id)
      assert.equal(seat.stack, player.stack + seat.totalBuyIn - handBuyIns.get(player.id), 'Rebuy changed the historical hand or failed to credit the room balance')
    }
  }
}

async function synchronized(revision, roundNumber) {
  const snapshots = await Promise.all(sockets.map((socket) => waitForState(socket,
    (state) => state.revision >= revision && state.roundNumber === roundNumber)))
  snapshots.forEach((state, index) => {
    assertPrivateState(state, playerIds[index])
    assertChipConservation(state)
    assert.equal(state.revision, snapshots[0].revision, 'Viewers have different public revisions')
    assert.equal(state.status, snapshots[0].status)
    assert.deepEqual(state.players, snapshots[0].players)
    assert.deepEqual(state.round?.board, snapshots[0].round?.board)
  })
  return snapshots[0]
}

function actionPayload(state, action) {
  return { action, revision: state.revision, roundNumber: state.roundNumber }
}

function actorFor(state) {
  const index = playerIds.indexOf(state.round.currentPlayerId)
  assert(index >= 0, 'Current actor has no connected test client')
  const actorState = states.get(sockets[index])
  assert.equal(actorState.revision, state.revision, 'Actor has a stale state')
  assert(actorState.round.legalActions, 'Current actor lacks legal actions')
  return { socket: sockets[index], state: actorState, legal: actorState.round.legalActions }
}

async function act(state, action) {
  const actor = actorFor(state)
  const result = await request(actor.socket, 'game:action', actionPayload(actor.state, action))
  return synchronized(result.state.revision, result.state.roundNumber)
}

function passiveAction(legal) {
  assert(legal.canCall || legal.canCheck, 'No passive legal action')
  return { type: legal.canCall ? 'call' : 'check' }
}

async function finishPassively(state, visited = new Set()) {
  for (let count = 0; state.status === 'active'; count++) {
    assert(count < 50, 'Betting did not terminate')
    visited.add(state.round.street)
    state = await act(state, passiveAction(actorFor(state).legal))
  }
  return state
}

async function verifyHttp() {
  const health = await fetch(new URL('/health', baseUrl), { signal: AbortSignal.timeout(15000) })
  assert.equal(health.status, 200)
  assert.equal((await health.json()).ok, true)
  const page = await fetch(baseUrl, { signal: AbortSignal.timeout(15000) })
  assert.equal(page.status, 200)
  const html = await page.text()
  const assets = [...html.matchAll(/(?:src|href)="([^" ]+\.(?:js|css))"/g)].map((match) => match[1])
  assert(assets.length >= 2, 'Missing compiled JS/CSS assets')
  for (const asset of assets) {
    const response = await fetch(new URL(asset, baseUrl), { signal: AbortSignal.timeout(15000) })
    assert.equal(response.status, 200, asset)
    assert(!response.headers.get('content-type')?.includes('text/html'), asset)
    await response.arrayBuffer()
  }
}

try {
  await verifyHttp()
  if (auth.accessKey) {
    for (const accessKey of [undefined, 'invalid-access-key']) {
      const socket = io(namespaceUrl, { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth: { accessKey } })
      allSockets.add(socket)
      const blocked = waitFor(socket, 'connect_error')
      socket.connect()
      const error = await blocked
      assert.equal(error.data?.code, accessKey ? 'ACCESS_DENIED' : 'ACCESS_REQUIRED')
      assert.equal(socket.connected, false)
      socket.disconnect()
    }
  }

  for (let index = 0; index < 3; index++) sockets.push(await connect())
  const created = await request(sockets[0], 'room:create', { name: '德州验证房主' })
  roomId = created.roomId
  credentials.push(created)
  playerIds.push(created.playerId)
  assert.deepEqual(created.state.settings, { initialStack: 2000, smallBlind: 10, bigBlind: 20 })
  for (let index = 1; index < sockets.length; index++) {
    const joined = await request(sockets[index], 'room:join', { roomId, name: `德州验证玩家${index}` })
    credentials.push(joined)
    playerIds.push(joined.playerId)
    await request(sockets[index], 'room:ready', { ready: true })
  }
  const started = await request(sockets[0], 'room:start')
  let state = await synchronized(started.state.revision, started.state.roundNumber)
  assert.equal(state.status, 'active')
  assert.equal(state.roundNumber, 1)
  assert.equal(state.round.street, 'preflop')
  assert.equal(state.round.board.length, 0)

  // Invalid / repeated charged actions must leave the authoritative state intact.
  const firstActor = actorFor(state)
  const beforeInvalid = structuredClone(firstActor.state)
  const invalid = await rawRequest(firstActor.socket, 'game:action', actionPayload(firstActor.state, { type: 'raise', to: Number.MAX_SAFE_INTEGER }))
  assert.equal(invalid.ok, false)
  assert.deepEqual(invalid.state, beforeInvalid, 'Rejected action mutated the room')
  const payload = actionPayload(firstActor.state, passiveAction(firstActor.legal))
  const firstAction = await request(firstActor.socket, 'game:action', payload)
  state = await synchronized(firstAction.state.revision, firstAction.state.roundNumber)
  const duplicate = await rawRequest(firstActor.socket, 'game:action', payload)
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.error?.code, 'STALE_ACTION')
  assert.deepEqual(duplicate.state, firstAction.state, 'Duplicate action changed chips/state')

  const streets = new Set(['preflop'])
  state = await finishPassively(state, streets)
  assert.deepEqual([...streets], ['preflop', 'flop', 'turn', 'river'])
  assert.equal(state.round.showdown, true)
  assert.equal(state.round.board.length, 5)
  assert(state.round.players.every((player) => player.handCategory && player.bestHand?.length === 5))
  assertChipConservation(state)

  // Reconnect after settlement without adding a new seat or replacing chips.
  const reconnectIndex = 1
  const oldSocket = sockets[reconnectIndex]
  const beforeResume = states.get(oldSocket)
  const remaining = sockets[0]
  const disconnected = waitForState(remaining, (snapshot) => !snapshot.players.find((player) => player.id === playerIds[reconnectIndex])?.connected)
  oldSocket.disconnect()
  await disconnected
  const replacement = await connect()
  const restored = await request(replacement, 'room:join', {
    roomId, playerId: playerIds[reconnectIndex], resumeToken: credentials[reconnectIndex].resumeToken,
  })
  assert.equal(restored.playerId, playerIds[reconnectIndex])
  assert.equal(restored.state.players.length, 3)
  assert.deepEqual(restored.state.players.map(({ id, seat, stack }) => ({ id, seat, stack })), beforeResume.players.map(({ id, seat, stack }) => ({ id, seat, stack })))
  sockets[reconnectIndex] = replacement
  state = await synchronized(restored.state.revision, restored.state.roundNumber)

  for (const socket of sockets) await request(socket, 'room:ready', { ready: true })
  const second = await request(sockets[0], 'room:start')
  state = await synchronized(second.state.revision, second.state.roundNumber)
  assert.equal(state.roundNumber, 2)
  const foldedId = state.round.currentPlayerId
  const foldedCards = structuredClone(actorFor(state).state.round.players.find((player) => player.id === foldedId).cards)
  state = await act(state, { type: 'fold' })
  for (let count = 0; state.status === 'active'; count++) {
    assert(count < 20, 'All-in betting did not terminate')
    const legal = actorFor(state).legal
    state = await act(state, legal.canAllIn ? { type: 'all-in' } : passiveAction(legal))
  }
  assert.equal(state.round.showdown, true)
  assert.equal(state.round.board.length, 5, 'All-in did not run the board out')
  for (let index = 0; index < sockets.length; index++) {
    const folded = states.get(sockets[index]).round.players.find((player) => player.id === foldedId)
    assert.equal(folded.folded, true)
    if (playerIds[index] === foldedId) assert.deepEqual(folded.cards, foldedCards)
    else assert.equal(folded.cards, undefined, 'Folded cards leaked at showdown')
    assert.equal(folded.handCategory, undefined)
    assert.equal(folded.bestHand, undefined)
  }
  assertChipConservation(state)

  // Random ties can leave everyone alive; exercise ready rejection and rebuy for every actual bust.
  const busted = state.players.filter((player) => player.stack === 0)
  for (const player of busted) {
    const socket = sockets[playerIds.indexOf(player.id)]
    const denied = await rawRequest(socket, 'room:ready', { ready: true })
    assert.equal(denied.ok, false)
    assert.equal(denied.error?.code, 'NO_CHIPS')
    assert.equal(denied.state.players.find((seat) => seat.id === player.id).ready, false)
    const before = structuredClone(states.get(socket))
    const rebuyPayload = { revision: before.revision, roundNumber: before.roundNumber }
    const credited = await request(socket, 'room:rebuy', rebuyPayload)
    const seat = credited.state.players.find(candidate => candidate.id === player.id)
    assert.equal(seat.stack, credited.state.settings.initialStack)
    assert.equal(seat.totalBuyIn, player.totalBuyIn + credited.state.settings.initialStack)
    assert.equal(seat.rebuyCount, player.rebuyCount + 1)
    assert.equal(seat.stack - seat.totalBuyIn, player.stack - player.totalBuyIn, 'Rebuy was counted as profit')
    assert.deepEqual(credited.state.round, before.round, 'Rebuy changed the completed hand')
    state = await synchronized(credited.state.revision, credited.state.roundNumber)
    const duplicateRebuy = await rawRequest(socket, 'room:rebuy', rebuyPayload)
    assert.equal(duplicateRebuy.ok, false)
    assert.equal(duplicateRebuy.error?.code, 'STALE_ACTION')
    assert.deepEqual(duplicateRebuy.state, credited.state, 'Repeated rebuy credited chips twice')
  }
  assert.equal(Object.hasOwn(state, 'tournamentWinnerId'), false, 'Continuous friend game declared a terminal winner')
  for (const socket of sockets) await request(socket, 'room:ready', { ready: true })
  const nextHand = await request(sockets[0], 'room:start')
  state = await synchronized(nextHand.state.revision, nextHand.state.roundNumber)
  assert.equal(state.roundNumber, 3)
  assert.equal(state.round.players.length, 3, 'A rebought player did not re-enter the next hand')
  while (state.status === 'active') state = await act(state, { type: 'fold' })

  for (const socket of sockets) await request(socket, 'room:leave')
  const removed = await rawRequest(sockets[0], 'room:join', { roomId, playerId: created.playerId, resumeToken: created.resumeToken })
  assert.equal(removed.ok, false)
  assert.equal(removed.error?.code, 'ROOM_NOT_FOUND', 'Empty room was not removed')
  console.log(`PASS: HTTP/assets, /holdem authorization, 3-player private states, four betting streets, atomic/duplicate rejection, showdown, seat/chip recovery, folded-card privacy, all-in runout, chip conservation, continuous next hand and formal room cleanup${busted.length ? ', busted-player rebuy ledger and duplicate rejection' : ''}`)
} finally {
  for (const socket of allSockets) socket.disconnect()
}
