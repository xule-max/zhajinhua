import { useId, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import { getEffectsVolume, getMusicVolume, setEffectsVolume, setMusicVolume, subscribeSound } from '../audio/sound'
import './AudioVolumeControls.css'

export function AudioVolumeControls() {
  const id = useId()
  const effects = useSyncExternalStore(subscribeSound, getEffectsVolume)
  const music = useSyncExternalStore(subscribeSound, getMusicVolume)
  return <div className="audio-volume-controls">
    <label htmlFor={`${id}-effects`}><span>音效音量</span><output>{Math.round(effects * 100)}%</output>
      <input id={`${id}-effects`} type="range" min="0" max="100" value={Math.round(effects * 100)} style={{ '--volume-progress': `${Math.round(effects * 100)}%` } as CSSProperties} onChange={(event) => setEffectsVolume(Number(event.target.value) / 100)} />
    </label>
    <label htmlFor={`${id}-music`}><span>BGM 音量</span><output>{Math.round(music * 100)}%</output>
      <input id={`${id}-music`} type="range" min="0" max="100" value={Math.round(music * 100)} style={{ '--volume-progress': `${Math.round(music * 100)}%` } as CSSProperties} onChange={(event) => setMusicVolume(Number(event.target.value) / 100)} />
    </label>
  </div>
}
