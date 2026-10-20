import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

async function settingsFixture(saved = new Map<string, string>()) {
  vi.resetModules()
  const media = Object.assign(new EventTarget(), { matches: false })
  const windowEvents = Object.assign(new EventTarget(), { matchMedia: () => media })
  const classes = new Set<string>()
  vi.stubGlobal('window', windowEvents)
  vi.stubGlobal('document', { documentElement: { classList: { toggle: (name: string, enabled: boolean) => { if (enabled) classes.add(name); else classes.delete(name) } } } })
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
  const settings = await import('../../web/src/animationSettings')
  return { settings, media, saved, classes, windowEvents }
}

describe('animation preferences', () => {
  it('defaults to standard, persists the selection and restores simple mode on reload', async () => {
    const { settings, saved, classes } = await settingsFixture()
    expect(settings.getMotionMode()).toBe('standard')
    expect(settings.getMotionPreference()).toBe(false)
    settings.setMotionMode('simple')
    expect(settings.getMotionPreference()).toBe(true)
    expect(saved.get('zhajinhua-motion-mode')).toBe('simple')
    expect(classes.has('motion-simple')).toBe(true)
    const reloaded = await settingsFixture(saved)
    expect(reloaded.settings.getMotionMode()).toBe('simple')
    expect(reloaded.settings.getMotionPreference()).toBe(true)
  })

  it('respects live system changes in standard mode and keeps simple mode when the system returns to normal', async () => {
    const { settings, media, classes } = await settingsFixture()
    const changed = vi.fn()
    const unsubscribe = settings.subscribeMotion(changed)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    expect(settings.getMotionMode()).toBe('standard')
    expect(settings.getMotionPreference()).toBe(true)
    expect(classes.has('motion-simple')).toBe(true)
    settings.setMotionMode('simple')
    media.matches = false
    media.dispatchEvent(new Event('change'))
    expect(settings.getMotionPreference()).toBe(true)
    settings.setMotionMode('standard')
    expect(settings.getMotionPreference()).toBe(false)
    expect(classes.has('motion-simple')).toBe(false)
    expect(changed).toHaveBeenCalledTimes(4)
    unsubscribe()
    media.matches = true
    media.dispatchEvent(new Event('change'))
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('updates another open tab and tolerates unavailable preference storage', async () => {
    const { settings, windowEvents } = await settingsFixture()
    const changed = vi.fn()
    const unsubscribe = settings.subscribeMotion(changed)
    const event = Object.assign(new Event('storage'), { key: 'zhajinhua-motion-mode', newValue: 'simple' })
    windowEvents.dispatchEvent(event)
    expect(settings.getMotionMode()).toBe('simple')
    expect(changed).toHaveBeenCalledTimes(1)
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('storage blocked') } })
    expect(() => settings.setMotionMode('standard')).not.toThrow()
    expect(settings.getMotionPreference()).toBe(false)
    unsubscribe()
  })
})
