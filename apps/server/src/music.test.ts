import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMusicPlayer, createMusicVolumeController, musicPlaylist } from '../../web/src/audio/music'

class FakeAudio extends EventTarget {
  src: string
  loop = false
  volume = 1
  preload = ''
  constructor(src: string) { super(); this.src = src }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('background music playlist', () => {
  it('plays the three short tracks twice each before looping', () => {
    vi.stubGlobal('Audio', FakeAudio)
    expect(musicPlaylist).toHaveLength(6)
    expect(musicPlaylist.map((url) => url.match(/bgm([1-4])/)?.[1])).toEqual(['1', '1', '2', '2', '3', '3'])
    const advance = vi.fn()
    const player = createMusicPlayer(advance)!
    expect(player.loop).toBe(false)
    const sequence = [player.src]
    for (let ended = 0; ended < 12; ended += 1) {
      player.dispatchEvent(new Event('ended'))
      sequence.push(player.src)
    }
    expect(sequence).toEqual([...musicPlaylist, ...musicPlaylist, musicPlaylist[0]])
    expect(advance).toHaveBeenCalledTimes(12)
  })

  it('does not skip tracks on pause or resume events', () => {
    vi.stubGlobal('Audio', FakeAudio)
    const advance = vi.fn()
    const player = createMusicPlayer(advance)!
    player.dispatchEvent(new Event('pause'))
    player.dispatchEvent(new Event('play'))
    expect(player.src).toBe(musicPlaylist[0])
    expect(advance).not.toHaveBeenCalled()
  })
})

describe('background music voice mixing', () => {
  it('smoothly lowers music until every overlapping voice ends, then restores it', () => {
    vi.useFakeTimers()
    const player = { volume: 0.12 }
    const controller = createMusicVolumeController(player)
    const first = controller.duck()
    expect(player.volume).toBe(0.12)
    vi.advanceTimersByTime(96)
    expect(player.volume).toBeGreaterThan(0.12 * 0.28)
    expect(player.volume).toBeLessThan(0.12)
    const second = controller.duck()
    vi.advanceTimersByTime(192)
    expect(player.volume).toBeCloseTo(0.12 * 0.28)
    first()
    vi.advanceTimersByTime(500)
    expect(player.volume).toBeCloseTo(0.12 * 0.28)
    second()
    vi.advanceTimersByTime(224)
    expect(player.volume).toBeGreaterThan(0.12 * 0.28)
    expect(player.volume).toBeLessThan(0.12)
    vi.advanceTimersByTime(256)
    expect(player.volume).toBe(0.12)
    first()
    second()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers after cancellation and ignores stale voice endings when a new voice plays', () => {
    vi.useFakeTimers()
    const player = { volume: 0.12 }
    const controller = createMusicVolumeController(player)
    const stale = controller.duck()
    vi.advanceTimersByTime(192)
    controller.resetDucking()
    expect(player.volume).toBe(0.12)
    expect(vi.getTimerCount()).toBe(0)
    const current = controller.duck()
    stale()
    vi.advanceTimersByTime(192)
    expect(player.volume).toBeCloseTo(0.12 * 0.28)
    current()
    vi.advanceTimersByTime(464)
    expect(player.volume).toBe(0.12)
  })

  it('uses the new user volume while ducked and restores that volume rather than the old one', () => {
    vi.useFakeTimers()
    const player = { volume: 0.12 }
    const controller = createMusicVolumeController(player)
    const finish = controller.duck()
    controller.setVolume(0.06)
    vi.advanceTimersByTime(192)
    expect(player.volume).toBeCloseTo(0.06 * 0.28)
    finish()
    vi.advanceTimersByTime(464)
    expect(player.volume).toBe(0.06)
    controller.setVolume(0)
    vi.advanceTimersByTime(464)
    expect(player.volume).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
