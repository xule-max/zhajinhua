import { setMotionMode, useMotionMode, useMotionPreference } from '../animationSettings'
import './MotionSettingsControls.css'

export function MotionSettingsControls() {
  const mode = useMotionMode()
  const reduced = useMotionPreference()
  return <div className="motion-settings-controls">
    <span>动画</span>
    <div role="group" aria-label="动画模式">
      <button type="button" aria-pressed={mode === 'standard'} onClick={() => setMotionMode('standard')}>标准</button>
      <button type="button" aria-pressed={mode === 'simple'} onClick={() => setMotionMode('simple')}>简洁</button>
    </div>
    {mode === 'standard' && reduced && <small>已按系统设置减少动画</small>}
  </div>
}
