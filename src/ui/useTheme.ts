// The page side of theme.ts: the choice (stored on this device), the theme it shows, and the two ways to
// change it. With System the page follows the system setting as it changes.

import { useEffect, useSyncExternalStore } from 'react'
import { deviceKV } from './chat-seen.ts'
import { applyTheme, oppositeTheme, readChoice, resolveTheme, writeChoice, type Theme, type ThemeChoice } from './theme.ts'

const EVENT = 'sya:theme-changed'
const LIGHT_QUERY = '(prefers-color-scheme: light)'

const systemDark = (): boolean => typeof matchMedia === 'function' && !matchMedia(LIGHT_QUERY).matches

function subscribe(cb: () => void): () => void {
  const mq = typeof matchMedia === 'function' ? matchMedia(LIGHT_QUERY) : null
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb) // another tab of this dashboard changed it
  mq?.addEventListener('change', cb)
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb); mq?.removeEventListener('change', cb) }
}

export interface ThemeState {
  choice: ThemeChoice
  /** What is showing now. */
  theme: Theme
  setChoice(c: ThemeChoice): void
  /** The quick toggle: light if dark is showing, dark if light is. It sets an explicit choice. */
  toggle(): void
}

export function useTheme(): ThemeState {
  const choice = useSyncExternalStore(subscribe, () => readChoice(deviceKV), () => 'dark' as ThemeChoice)
  const dark = useSyncExternalStore(subscribe, systemDark, () => true)
  const theme = resolveTheme(choice, dark)
  useEffect(() => { applyTheme(document, theme) }, [theme])
  const setChoice = (c: ThemeChoice): void => { writeChoice(deviceKV, c); window.dispatchEvent(new Event(EVENT)) }
  return { choice, theme, setChoice, toggle: () => setChoice(oppositeTheme(theme)) }
}
