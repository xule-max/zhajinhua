import assert from 'node:assert/strict'
import { io } from 'socket.io-client'
import { randomUUID } from 'node:crypto'

const baseUrl = process.argv[2]
assert(baseUrl, 'Usage: node apps/web/scripts/smoke-deployment.mjs http://HOST')
const clients = []
const states = new Map()
const auth = { accessKey: process.env.GAME_ACCESS_KEY }

async function request(socket, event, payload = {}) {
  if (event === 'game:action' || event === 'room:start') {
    const synced = await socket.timeout(10000).emitWithAck('room:sync', {})
    assert.equal(synced.ok, true, 'Unable to synchronize authenticated room')
    payload = { ...payload, roundNumber: synced.state.roundNumber, revision: synced.state.revision, requestId: randomUUID() }
  }
  const result = await socket.timeout(10000).emitWithAck(event, payload)
  if (result.state) states.set(socket, result.state)
  assert.equal(result.ok, true, `${event}: ${JSON.stringify(result)}`)
  return result
}

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener)
      reject(new Error(`Timed out waiting for ${event}`))
    }, 15000)
    function listener(value) {
      clearTimeout(timer)
      resolve(value)
    }
    socket.once(event, listener)
  })
}

try {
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
  if (auth.accessKey) {
    for (const accessKey of [undefined, 'invalid-access-key']) {
      const blocked = io(baseUrl, { transports: ['websocket'], autoConnect: false, reconnection: false, auth: { accessKey } })
      clients.push(blocked)
      const rejected = nextEvent(blocked, 'connect_error')
      blocked.connect()
      const error = await rejected
      assert.equal(error.data?.code, accessKey ? 'ACCESS_DENIED' : 'ACCESS_REQUIRED')
      assert.equal(blocked.connected, false)
      blocked.disconnect()
      clients.pop()
    }
  }
  for (let index = 0; index < 3; index++) {
    const socket = io(baseUrl, { transports: ['websocket'], autoConnect: false, reconnection: false, auth })
    clients.push(socket)
    socket.on('room:state', (state) => states.set(socket, state))
    const connected = nextEvent(socket, 'connect')
    socket.connect()
    await connected
  }
  const host = await request(clients[0], 'room:create', { name: 'Deployment check host' })
  const playerIds = [host.playerId]
  for (const socket of clients.slice(1)) {
    const guest = await request(socket, 'room:join', { roomId: host.roomId, name: 'Deployment check guest' })
    playerIds.push(guest.playerId)
    await request(socket, 'room:ready', { ready: true })
  }
  await request(clients[0], 'room:start')
  const beforeResume = states.get(clients[0])
  const resumed = io(baseUrl, { transports: ['websocket'], autoConnect: false, reconnection: false, auth })
  resumed.on('room:state', (state) => states.set(resumed, state))
  const reconnected = nextEvent(resumed, 'connect')
  resumed.connect()
  await reconnected
  const restored = await request(resumed, 'room:join', { roomId: host.roomId, playerId: host.playerId, resumeToken: host.resumeToken, name: 'Resume check' })
  assert.equal(restored.playerId, host.playerId)
  assert.deepEqual(restored.state.players.map((player) => player.score), beforeResume.players.map((player) => player.score))
  assert.equal(restored.state.players.length, 3)
  clients[0].disconnect()
  clients[0] = resumed
  await request(resumed, 'room:rename', { name: 'Reconnected host' })
  assert.equal(states.get(resumed).players.find((player) => player.id === host.playerId).name, 'Reconnected host')
  const firstId = states.get(clients[0]).round.currentPlayerId
  const spectator = clients[playerIds.indexOf(firstId)]
  await request(spectator, 'game:action', { type: 'fold' })
  const actorId = states.get(spectator).round.currentPlayerId
  const actor = clients[playerIds.indexOf(actorId)]
  const targetId = playerIds.find((playerId) => playerId !== firstId && playerId !== actorId)
  const completions = clients.map((socket) => nextEvent(socket, 'compare:finished'))
  const intro = nextEvent(spectator, 'compare:start')
  await request(actor, 'game:action', { type: 'compare', targetId })
  const comparison = await intro
  assert.equal(comparison.initiatorId, actorId)
  assert.equal(comparison.targetId, targetId)
  await Promise.all(completions)
  for (const socket of clients) {
    const state = states.get(socket)
    assert.equal(state.status, 'finished')
    assert.equal(state.round.winnerId, comparison.winnerId)
  }
  const finished = states.get(spectator)
  const denied = await spectator.timeout(10000).emitWithAck('room:start', { roundNumber: finished.roundNumber, revision: finished.revision, requestId: randomUUID() })
  assert.equal(denied.ok, false)
  const winner = clients[playerIds.indexOf(comparison.winnerId)]
  await request(winner, 'room:start')
  assert.equal(states.get(winner).status, 'active')
  console.log('PASS: HTTP/assets, WebSocket, seat/score recovery, live rename, spectator showdown, settlement and winner-only next round')
} finally {
  for (const socket of clients) socket.disconnect()
}
