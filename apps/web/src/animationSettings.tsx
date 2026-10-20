import { useSyncExternalStore, type ReactNode } from 'react'
import { MotionConfig } from 'motion/react'

export type MotionMode = 'standard' | 'simple'
const storageKey = 'zhajinhua-motion-mode'
let mode: MotionMode = 'standard'
try { if (localStorage.getItem(storageKey) === 'simple') mode = 'simple' } catch {}
let media: MediaQueryList | undefined
let observing = false
const listeners = new Set<() => void>()

function getMedia() {
  if (!media && typeof window !== 'undefined' && window.matchMedia) media = window.matchMedia('(prefers-reduced-motion: reduce)')
  return media
}

export const getMotionMode = () => mode
export const getMotionPreference = () => mode === 'simple' || getMedia()?.matches === true

function notify() {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('motion-simple', getMotionPreference())
  for (const listener of listeners) listener()
}

function storageChanged(event: StorageEvent) {
  if (event.key !== storageKey) return
  mode = event.newValue === 'simple' ? 'simple' : 'standard'
  notify()
}

export function setMotionMode(next: MotionMode) {
  if (next !== 'standard' && next !== 'simple') return
  mode = next
  try { localStorage.setItem(storageKey, next) } catch {}
  notify()
}

export function subscribeMotion(listener: () => void) {
  listeners.add(listener)
  if (!observing) {
    const query = getMedia()
    if (query?.addEventListener) query.addEventListener('change', notify)
    else query?.addListener?.(notify)
    if (typeof window !== 'undefined') window.addEventListener('storage', storageChanged)
    observing = true
  }
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('motion-simple', getMotionPreference())
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      if (media?.removeEventListener) media.removeEventListener('change', notify)
      else media?.removeListener?.(notify)
      if (typeof window !== 'undefined') window.removeEventListener('storage', storageChanged)
      observing = false
    }
  }
}

/** Includes the user setting; Motion's useReducedMotion only reads the system preference. */
export function useMotionPreference(): boolean {
  return useSyncExternalStore(subscribeMotion, getMotionPreference, () => false)
}

export function useMotionMode(): MotionMode {
  return useSyncExternalStore(subscribeMotion, getMotionMode, () => 'standard')
}

export function MotionPreferenceProvider({ children }: { children: ReactNode }) {
  const reduced = useMotionPreference()
  return <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>{children}</MotionConfig>
}
