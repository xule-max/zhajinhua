export type SoundEvent = 'deal' | 'card-peek' | 'card-flip' | 'follow' | 'raise' | 'fold' | 'compare-start' | 'compare-duel' | 'compare-reveal' | 'compare-win' | 'compare-lose' | 'round-win' | 'round-start' | 'turn-notice'

import { createMusicPlayer, createMusicVolumeController } from './music'

const assets = import.meta.glob('./assets/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const variants = (prefix: string) => Object.entries(assets).filter(([path]) => new RegExp(`/${prefix}\\d+\\.mp3$`).test(path)).map(([, url]) => url)
const clip = (name: string) => assets[`./assets/${name}.mp3`] ? [assets[`./assets/${name}.mp3`]] : []

export const soundClips: Record<SoundEvent, string[]> = {
  deal: clip('发牌声(单张牌)'),
  'card-peek': variants('看牌'),
  'card-flip': clip('翻牌单张'),
  follow: variants('跟注'),
  raise: variants('加注'),
  fold: clip('弃牌'),
  'compare-start': variants('比牌'),
  'compare-duel': clip('比牌动画音效'),
  'compare-reveal': clip('翻牌单张'),
  'round-start': clip('游戏开始'),
  'round-win': clip('对局胜利'),
  'compare-win': clip('胜利'),
  'compare-lose': clip('失败'),
  'turn-notice': [],
}

export function chooseSound(event: SoundEvent, random = Math.random): string | undefined {
  const options = soundClips[event]
  return options[Math.floor(random() * options.length)]
}

let effectsMuted = false
let musicMuted = false
let effectsVolume = 1
let musicVolume = 1
const clampVolume = (value: number) => Math.max(0, Math.min(1, value))
const savedVolume = (key: string) => {
  const saved = localStorage.getItem(key)
  const value = saved === null ? 1 : Number(saved)
  return Number.isFinite(value) ? clampVolume(value) : 1
}
try {
  const legacy = localStorage.getItem('zhajinhua-muted') ?? 'false'
  effectsMuted = (localStorage.getItem('zhajinhua-effects-muted') ?? legacy) === 'true'
  musicMuted = (localStorage.getItem('zhajinhua-music-muted') ?? legacy) === 'true'
  effectsVolume = savedVolume('zhajinhua-effects-volume')
  musicVolume = savedVolume('zhajinhua-music-volume')
} catch {}
let context: AudioContext | undefined
let music: HTMLAudioElement | undefined
let musicWanted = false
let musicVolumeController: ReturnType<typeof createMusicVolumeController> | undefined
const buffers = new Map<string, Promise<AudioBuffer>>()
const sources = new Set<AudioBufferSourceNode>()
const sourceCleanups = new Map<AudioBufferSourceNode, () => void>()
const sourceGains = new Map<AudioBufferSourceNode, { gain: GainNode; volume: number }>()
const listeners = new Set<() => void>()
let effectsGeneration = 0

export const getEffectsMuted = () => effectsMuted
export const getMusicMuted = () => musicMuted
export const getEffectsVolume = () => effectsVolume
export const getMusicVolume = () => musicVolume
export const subscribeSound = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function setEffectsVolume(value: number) {
  if (!Number.isFinite(value)) return
  effectsVolume = clampVolume(value)
  try { localStorage.setItem('zhajinhua-effects-volume', String(effectsVolume)) } catch {}
  if (effectsVolume === 0) {
    stopTransientSounds()
  } else for (const { gain, volume } of sourceGains.values()) {
    if (gain.gain.setTargetAtTime && context) gain.gain.setTargetAtTime(volume * effectsVolume, context.currentTime, 0.03)
    else gain.gain.value = volume * effectsVolume
  }
  for (const listener of listeners) listener()
}

export function setMusicVolume(value: number) {
  if (!Number.isFinite(value)) return
  musicVolume = clampVolume(value)
  try { localStorage.setItem('zhajinhua-music-volume', String(musicVolume)) } catch {}
  musicVolumeController?.setVolume(0.12 * musicVolume)
  for (const listener of listeners) listener()
}

function syncMusic() {
  if (!music) return
  if (musicMuted || !musicWanted || document.hidden || context?.state !== 'running') music.pause()
  else void music.play().catch(() => {})
}

export function setBackgroundMusic(active: boolean) {
  musicWanted = active
  if (!active) musicVolumeController?.resetDucking()
  syncMusic()
}

export function toggleEffectsMuted() {
  effectsMuted = !effectsMuted
  try { localStorage.setItem('zhajinhua-effects-muted', String(effectsMuted)) } catch {}
  if (effectsMuted) stopTransientSounds()
  else effectsGeneration += 1
  for (const listener of listeners) listener()
}

export function toggleMusicMuted() {
  musicMuted = !musicMuted
  try { localStorage.setItem('zhajinhua-music-muted', String(musicMuted)) } catch {}
  syncMusic()
  for (const listener of listeners) listener()
}

export function initializeAudio() {
  const unlock = () => {
    if (typeof AudioContext === 'undefined') return
    context ??= new AudioContext()
    music ??= createMusicPlayer(syncMusic)
    if (music && !musicVolumeController) musicVolumeController = createMusicVolumeController(music, 0.12 * musicVolume)
    void context.resume().then(syncMusic).catch(() => {})
  }
  const visibility = () => {
    if (document.hidden) {
      stopTransientSounds()
    }
    if (!document.hidden && context?.state === 'suspended') void context.resume().then(syncMusic).catch(() => {})
    syncMusic()
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  document.addEventListener('visibilitychange', visibility)
  return () => {
    stopTransientSounds()
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
    document.removeEventListener('visibilitychange', visibility)
    music?.pause()
  }
}

function loadBuffer(audio: AudioContext, url: string) {
  if (!buffers.has(url)) buffers.set(url, fetch(url).then((response) => {
    if (!response.ok) throw new Error('Audio unavailable')
    return response.arrayBuffer()
  }).then((data) => audio.decodeAudioData(data)))
  return buffers.get(url)!.catch(() => { buffers.delete(url); return undefined })
}

function stopSource(source: AudioBufferSourceNode) {
  try { source.stop() } catch {}
  sourceCleanups.get(source)?.()
}

export function stopSoundSources(activeSources = sources) {
  for (const source of [...activeSources]) stopSource(source)
}

/** Cancel old action cues without restarting or advancing the background playlist. */
export function stopTransientSounds() {
  effectsGeneration += 1
  stopSoundSources()
  musicVolumeController?.resetDucking()
}

export function scheduleSoundSequence(audio: AudioContext, clips: Array<{ buffer: AudioBuffer; volume: number; voice?: boolean }>, activeSources = sources, beginVoice = () => musicVolumeController?.duck() ?? (() => {})) {
  let startAt = audio.currentTime
  for (const { buffer, volume, voice } of clips) {
    if (activeSources.size >= 8) stopSource(activeSources.values().next().value!)
    const source = audio.createBufferSource()
    const gain = audio.createGain()
    gain.gain.value = volume * effectsVolume
    source.buffer = buffer
    source.connect(gain).connect(audio.destination)
    const releaseVoice = voice ? beginVoice() : () => {}
    let ended = false
    const cleanup = () => {
      if (ended) return
      ended = true
      releaseVoice()
      activeSources.delete(source)
      sourceCleanups.delete(source)
      sourceGains.delete(source)
      source.disconnect()
      gain.disconnect()
    }
    source.onended = cleanup
    sourceCleanups.set(source, cleanup)
    sourceGains.set(source, { gain, volume })
    activeSources.add(source)
    try { source.start(startAt) } catch { cleanup() }
    startAt += buffer.duration
  }
}

const voiceEvents = new Set<SoundEvent>(['follow', 'raise', 'fold', 'card-peek', 'compare-start', 'round-start', 'compare-win', 'compare-lose', 'round-win'])

export function playSound(event: SoundEvent) {
  const audio = context
  if (effectsMuted || effectsVolume === 0 || !audio || audio.state !== 'running' || document.hidden) return
  const url = chooseSound(event)
  if (!url) return
  const generation = effectsGeneration
  const urls = event === 'follow' || event === 'raise' ? [url, ...clip('下注')] : [url]
  void Promise.all(urls.map((asset) => loadBuffer(audio, asset))).then((loaded) => {
    if (generation !== effectsGeneration || effectsMuted || effectsVolume === 0 || document.hidden || audio.state !== 'running') return
    scheduleSoundSequence(audio, loaded.flatMap((buffer, index) => buffer ? [{ buffer, volume: index > 0 ? 0.4 : event === 'deal' ? 0.24 : event === 'compare-duel' ? 0.35 : 0.65, voice: index === 0 && voiceEvents.has(event) }] : []))
  })
}
