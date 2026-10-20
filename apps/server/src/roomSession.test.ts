import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearRoomSession, readRoomSession, saveRoomSession } from '../../web/src/store/roomSession'

function storage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear() }
}

afterEach(() => vi.unstubAllGlobals())
describe('room identity persistence', () => {
  it('restores a closed tab and keeps separate existing tabs in their own seats', () => {
    const local = storage()
    const tab = storage()
    vi.stubGlobal('localStorage', local)
    vi.stubGlobal('sessionStorage', tab)
    const first = { roomId: 'ROOM', playerId: 'first', resumeToken: 'private-first', name: 'First' }
    saveRoomSession(first)
    expect(readRoomSession()).toEqual(first)
    tab.clear()
    expect(readRoomSession()).toEqual(first)
    saveRoomSession(first)
    vi.stubGlobal('sessionStorage', storage())
    const second = { ...first, playerId: 'second', resumeToken: 'private-second' }
    saveRoomSession(second)
    vi.stubGlobal('sessionStorage', tab)
    expect(readRoomSession()).toEqual(first)
    clearRoomSession()
    expect(readRoomSession()).toBeUndefined()
    tab.clear()
    expect(readRoomSession()).toEqual(second)
  })
  it('tolerates corrupt and unavailable storage', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => '{broken' })
    expect(readRoomSession()).toBeUndefined()
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('Unavailable') } })
    expect(() => saveRoomSession({ roomId: 'ROOM', playerId: 'first', resumeToken: 'private', name: 'First' })).not.toThrow()
  })
})
