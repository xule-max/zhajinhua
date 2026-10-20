const assets = import.meta.glob('./music/bgm[123].mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

export const musicPlaylist = [1, 2, 3].flatMap((number) => {
  const url = assets[`./music/bgm${number}.mp3`]
  return url ? [url, url] : []
})

export function createMusicPlayer(onAdvance: () => void): HTMLAudioElement | undefined {
  if (!musicPlaylist.length) return undefined
  let index = 0
  const player = new Audio(musicPlaylist[index])
  player.loop = false
  player.volume = 0.12
  player.preload = 'none'
  player.addEventListener('ended', () => {
    index = (index + 1) % musicPlaylist.length
    player.src = musicPlaylist[index]
    onAdvance()
  })
  return player
}

/** Keeps the playlist playing while voices temporarily lower its volume. */
export function createMusicVolumeController(player: Pick<HTMLAudioElement, 'volume'>, initialVolume = 0.12) {
  let volume = initialVolume
  let ramp: ReturnType<typeof setInterval> | undefined
  const voices = new Set<symbol>()

  const apply = (immediate = false) => {
    if (ramp !== undefined) clearInterval(ramp)
    ramp = undefined
    const target = volume * (voices.size ? 0.28 : 1)
    if (immediate || Math.abs(player.volume - target) < 0.0001) { player.volume = target; return }
    const from = player.volume
    const started = Date.now()
    const duration = voices.size ? 180 : 450
    ramp = setInterval(() => {
      const progress = Math.min(1, (Date.now() - started) / duration)
      const eased = progress * progress * (3 - 2 * progress)
      player.volume = from + (target - from) * eased
      if (progress === 1) { clearInterval(ramp); ramp = undefined }
    }, 16)
  }
  apply(true)

  return {
    setVolume(next: number) { volume = Math.max(0, Math.min(1, next)); apply() },
    duck() {
      const voice = Symbol('voice')
      voices.add(voice)
      apply()
      return () => { if (voices.delete(voice)) apply() }
    },
    resetDucking() { voices.clear(); apply(true) },
  }
}
