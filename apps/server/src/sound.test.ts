import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameRound, type RoomStateEvent } from '@zhajinhua/shared'
import { chooseSound, soundClips, scheduleSoundSequence, stopSoundSources, getEffectsMuted, getMusicMuted, toggleEffectsMuted, toggleMusicMuted, getEffectsVolume, getMusicVolume, setEffectsVolume, setMusicVolume } from '../../web/src/audio/sound'
import { createMusicVolumeController } from '../../web/src/audio/music'
import { roomSounds } from '../../web/src/audio/roomSounds'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function roundFixture() {
  const round = GameRound.start([{ id: 'first', name: 'A' }, { id: 'second', name: 'B' }, { id: 'third', name: 'C' }], 'first')
  const state = (): RoomStateEvent => ({ roomId: 'ROOM', hostId: 'first', status: round.status, players: [], round: round.publicState('first') })
  return { round, state }
}

describe('sound assignment', () => {
  it('cancels clips still decoding when the connection is lost without disabling future cues', async () => {
    vi.resetModules()
    const windowEvents = new EventTarget()
    vi.stubGlobal('window', windowEvents)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('localStorage', { getItem: () => null })
    const start = vi.fn()
    let finishDecode!: (buffer: AudioBuffer) => void
    const decode = vi.fn(() => new Promise<AudioBuffer>((resolve) => { finishDecode = resolve }))
    const gain = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      currentTime = 0
      destination = {}
      resume = () => Promise.resolve()
      decodeAudioData = decode
      createGain = () => gain
      createBufferSource = () => ({ start, stop: vi.fn(), connect: () => gain, disconnect: vi.fn() })
    })
    vi.stubGlobal('Audio', class extends EventTarget {
      volume = 0.12
      pause = vi.fn()
      play = () => Promise.resolve()
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) })))
    const sound = await import('../../web/src/audio/sound')
    const cleanup = sound.initializeAudio()
    try {
      windowEvents.dispatchEvent(new Event('pointerdown'))
      sound.playSound('card-flip')
      await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
      sound.stopTransientSounds()
      finishDecode({ duration: 0.5 } as AudioBuffer)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(start).not.toHaveBeenCalled()
      sound.playSound('card-flip')
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    } finally { cleanup() }
  })

  it('switches effects and background music independently', () => {
    const effects = getEffectsMuted()
    const music = getMusicMuted()
    toggleEffectsMuted()
    expect(getEffectsMuted()).toBe(!effects)
    expect(getMusicMuted()).toBe(music)
    toggleMusicMuted()
    expect(getEffectsMuted()).toBe(!effects)
    expect(getMusicMuted()).toBe(!music)
    toggleEffectsMuted()
    toggleMusicMuted()
  })

  it('persists separate volumes without changing the independent mute switches', () => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
    const previous = [getEffectsVolume(), getMusicVolume()]
    const muted = [getEffectsMuted(), getMusicMuted()]
    try {
      setEffectsVolume(0.35)
      setMusicVolume(0.7)
      expect([getEffectsVolume(), getMusicVolume()]).toEqual([0.35, 0.7])
      expect(saved.get('zhajinhua-effects-volume')).toBe('0.35')
      expect(saved.get('zhajinhua-music-volume')).toBe('0.7')
      setMusicVolume(2)
      setEffectsVolume(-1)
      expect([getEffectsVolume(), getMusicVolume()]).toEqual([0, 1])
      expect([getEffectsMuted(), getMusicMuted()]).toEqual(muted)
      setEffectsVolume(Number.NaN)
      expect(getEffectsVolume()).toBe(0)
    } finally { setEffectsVolume(previous[0]); setMusicVolume(previous[1]) }
  })

  it('restores saved volumes on reload and still respects migrated legacy mute settings', async () => {
    const saved = new Map([
      ['zhajinhua-muted', 'true'],
      ['zhajinhua-effects-muted', 'false'],
      ['zhajinhua-effects-volume', '0.25'],
      ['zhajinhua-music-volume', '0.5'],
    ])
    vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null })
    vi.resetModules()
    const reloaded = await import('../../web/src/audio/sound')
    expect([reloaded.getEffectsVolume(), reloaded.getMusicVolume()]).toEqual([0.25, 0.5])
    expect([reloaded.getEffectsMuted(), reloaded.getMusicMuted()]).toEqual([false, true])
  })
  it.each(['compare-start', 'follow', 'raise', 'card-peek'] as const)('randomly chooses both supplied variants for %s', (event) => {
    expect(soundClips[event]).toHaveLength(2)
    const random = vi.fn().mockReturnValueOnce(0).mockReturnValueOnce(0.999)
    expect(chooseSound(event, random)).toBe(soundClips[event][0])
    expect(chooseSound(event, random)).toBe(soundClips[event][1])
    expect(random).toHaveBeenCalledTimes(2)
  })

  it('uses the dedicated folding sound and keeps missing cues silent', () => {
    expect(soundClips.deal).toHaveLength(1)
    expect(soundClips.fold).toHaveLength(1)
    expect(soundClips.fold).not.toEqual(soundClips.deal)
    expect(soundClips['compare-win']).toHaveLength(1)
    expect(soundClips['compare-lose']).toHaveLength(1)
    expect(soundClips['compare-win']).not.toEqual(soundClips['round-win'])
    expect(chooseSound('turn-notice')).toBeUndefined()
    for (const event of ['round-start', 'round-win', 'compare-duel', 'card-flip'] as const) expect(soundClips[event]).toHaveLength(1)
  })

  it('schedules coins after the entire voice clip and makes both sources cancellable', () => {
    const created: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = []
    const active = new Set<AudioBufferSourceNode>()
    const gain = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }
    const audio = {
      currentTime: 7,
      createGain: () => gain,
      createBufferSource: () => {
        const source = { start: vi.fn(), stop: vi.fn(), connect: () => gain, disconnect: vi.fn() }
        created.push(source)
        return source
      },
    } as unknown as AudioContext
    scheduleSoundSequence(audio, [
      { buffer: { duration: 1.75 } as AudioBuffer, volume: 0.65 },
      { buffer: { duration: 0.8 } as AudioBuffer, volume: 0.4 },
    ], active)
    expect(created[0].start).toHaveBeenCalledWith(7)
    expect(created[1].start).toHaveBeenCalledWith(8.75)
    expect(active.size).toBe(2)
    stopSoundSources(active)
    expect(created.every((source) => source.stop.mock.calls.length === 1)).toBe(true)
    expect(active.size).toBe(0)
  })

  it('releases music ducking immediately when voice sources are cancelled before onended', () => {
    vi.useFakeTimers()
    const player = { volume: 0.12 }
    const mixer = createMusicVolumeController(player)
    const active = new Set<AudioBufferSourceNode>()
    const created: Array<{ onended?: () => void; stop: ReturnType<typeof vi.fn> }> = []
    const audio = {
      currentTime: 0,
      createGain: () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }),
      createBufferSource: () => {
        const source = { onended: undefined, start: vi.fn(), stop: vi.fn(), connect: () => ({ connect: vi.fn() }), disconnect: vi.fn() }
        created.push(source)
        return source
      },
    } as unknown as AudioContext
    scheduleSoundSequence(audio, [{ buffer: { duration: 2 } as AudioBuffer, volume: 0.65, voice: true }], active, mixer.duck)
    scheduleSoundSequence(audio, [{ buffer: { duration: 3 } as AudioBuffer, volume: 0.65, voice: true }], active, mixer.duck)
    vi.advanceTimersByTime(192)
    expect(player.volume).toBeCloseTo(0.12 * 0.28)
    created[0].onended!()
    vi.advanceTimersByTime(500)
    expect(player.volume).toBeCloseTo(0.12 * 0.28)
    stopSoundSources(active)
    expect(active.size).toBe(0)
    vi.advanceTimersByTime(464)
    expect(player.volume).toBe(0.12)
    created[1].onended!()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('authoritative room sounds', () => {
  it('plays different final showdown results for winner, loser and spectator only once', () => {
    const { round, state } = roundFixture()
    round.apply('first', { type: 'fold' })
    round.apply('second', { type: 'compare', targetId: 'third' })
    for (const step of round.lastCompare!.revealOrder) round.revealCard(step.playerId, step.cardIndex)
    const pending = state()
    round.completeCompareReveal()
    const finished = state()
    expect(roomSounds(pending, finished, round.lastCompare!.winnerId)).toEqual(['compare-win'])
    expect(roomSounds(pending, finished, round.lastCompare!.loserId)).toEqual(['compare-lose'])
    expect(roomSounds(pending, finished, 'first')).toEqual(['round-win'])
    expect(roomSounds(finished, finished, 'first')).toEqual([])
    expect(roomSounds(undefined, finished, 'first')).toEqual([])
  })
  it('announces only the final voluntarily viewed card to opponents without exposing the hand', () => {
    const { round, state } = roundFixture()
    const initial = state()
    round.apply('second', { type: 'see', cardIndex: 0 })
    const first = state()
    expect(roomSounds(initial, first, 'first')).toEqual([])
    round.apply('second', { type: 'see', cardIndex: 1 })
    const second = state()
    expect(roomSounds(first, second, 'first')).toEqual([])
    round.apply('second', { type: 'see', cardIndex: 2 })
    const complete = state()
    expect(roomSounds(second, complete, 'first')).toEqual(['card-peek'])
    expect(roomSounds(second, complete, 'second')).toEqual([])
    expect(roomSounds(complete, complete, 'first')).toEqual([])
    expect(complete.round?.players[1].cards).toBeUndefined()
    expect(complete.round?.players[1].hasViewedAll).toBe(true)
  })
  it('plays follow and raise once, without replaying duplicate state', () => {
    const { round, state } = roundFixture()
    const initial = state()
    round.apply('first', { type: 'follow' })
    const followed = state()
    expect(roomSounds(initial, followed)).toEqual(['follow'])
    expect(roomSounds(followed, followed)).toEqual([])
    round.apply('second', { type: 'raise', amount: 20 })
    expect(roomSounds(followed, state())).toEqual(['raise'])
  })

  it('does not misidentify compare charges or losses as follow or fold', () => {
    const { round, state } = roundFixture()
    const before = state()
    round.apply('first', { type: 'compare', targetId: 'second' })
    const started = state()
    expect(roomSounds(before, started)).toEqual(['compare-start', 'compare-duel'])
    const step = round.lastCompare!.revealOrder[0]
    round.revealCard(step.playerId, step.cardIndex)
    expect(roomSounds(started, state())).toEqual([])
  })

  it('plays fold for a confirmed fold and victory only for the round winner', () => {
    const { round, state } = roundFixture()
    const initial = state()
    round.apply('first', { type: 'fold' })
    const folded = state()
    expect(roomSounds(initial, folded, 'first')).toEqual(['fold'])
    round.apply('second', { type: 'fold' })
    const finished = state()
    expect(roomSounds(folded, finished, 'third')).toEqual(['fold', 'round-win'])
    expect(roomSounds(folded, finished, 'first')).toEqual(['fold'])
    expect(roomSounds(finished, finished, 'third')).toEqual([])
  })

  it('starts new rounds but stays silent for reconnects and rejected actions', () => {
    const { round, state } = roundFixture()
    const initial = state()
    expect(roomSounds({ ...initial, status: 'waiting', round: undefined }, initial)).toEqual(['round-start'])
    expect(roomSounds(undefined, initial)).toEqual([])
    expect(() => round.apply('second', { type: 'follow' })).toThrow()
    expect(roomSounds(initial, state())).toEqual([])
  })
})
