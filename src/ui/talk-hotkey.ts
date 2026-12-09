// Keyboard shortcut (Ctrl+Space) for voice messages in the Talk chat view:
// hold >= HOTKEY_TAP_MS to record-and-send on release, or tap (< HOTKEY_TAP_MS) to toggle
// hands-free until the next Ctrl+Space or Enter. Esc cancels either mode. Pure state machine
// with an injected clock so tests never sleep.

/** Press shorter than this (ms) toggles hands-free recording; at or above, release sends. */
export const HOTKEY_TAP_MS = 300

export const HOTKEY_LABEL = 'Ctrl+Space'

export const HOTKEY_HINTS = {
  hold: 'Release to send · Esc to cancel',
  tap: 'Ctrl+Space to send · Esc to cancel',
  permission: 'Allow microphone access, then press Ctrl+Space to talk.',
} as const

export type HotkeyPhase = 'idle' | 'pressing' | 'latched'
export type HotkeyAction = 'start' | 'stop' | 'cancel' | null

export interface HotkeyState {
  phase: HotkeyPhase
  pressedAt: number | null
}

export const IDLE_HOTKEY: HotkeyState = { phase: 'idle', pressedAt: null }

export type HotkeyEvent =
  | { type: 'down'; t: number }
  | { type: 'up'; t: number }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'hidden' }
  | { type: 'blur'; t: number }
  | { type: 'ended' }

export interface KeyLike {
  code?: string
  key?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  repeat?: boolean
  isComposing?: boolean
}

/** Ctrl+Space on any OS (Cmd+Space on macOS belongs to Spotlight and is ignored). */
export function isTalkHotkey(e: KeyLike): boolean {
  return e.code === 'Space' && !!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
}

/** Releasing either Space or Control ends an active hold press. */
export function isHotkeyRelease(e: KeyLike, phase: HotkeyPhase): boolean {
  if (phase !== 'pressing') return false
  return e.code === 'Space' || e.key === 'Control'
}

/** While latched (tap mode), Ctrl+Space or plain Enter stops and sends. */
export function isSendKey(e: KeyLike, phase: HotkeyPhase): boolean {
  if (phase !== 'latched') return false
  if (isTalkHotkey(e)) return true
  return e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing
}

/** Esc cancels both hold and tap recordings. */
export function isCancelKey(e: KeyLike, phase: HotkeyPhase): boolean {
  if (phase === 'idle') return false
  return e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey
}

/** Whether the shortcut should act right now (chat open, not in a call, mic usable). */
export function canUseTalkHotkey(o: {
  bot: string | null | undefined
  expanded: boolean
  liveOn: boolean
  blocked: boolean
  busy: boolean
}): boolean {
  return !!o.bot && !o.expanded && !o.liveOn && !o.blocked && !o.busy
}

/** The short composer hint while recording via the keyboard shortcut. */
export function hotkeyHint(phase: HotkeyPhase): string | null {
  if (phase === 'pressing') return HOTKEY_HINTS.hold
  if (phase === 'latched') return HOTKEY_HINTS.tap
  return null
}

/** Pure transition step for the hold-vs-tap state machine. */
export function hotkeyStep(s: HotkeyState, e: HotkeyEvent): { state: HotkeyState; action: HotkeyAction } {
  switch (e.type) {
    case 'down':
      if (s.phase === 'idle') return { state: { phase: 'pressing', pressedAt: e.t }, action: 'start' }
      if (s.phase === 'latched') return { state: IDLE_HOTKEY, action: 'stop' }
      return { state: s, action: null }
    case 'up':
      if (s.phase !== 'pressing') return { state: s, action: null }
      if (s.pressedAt !== null && e.t - s.pressedAt < HOTKEY_TAP_MS) {
        return { state: { phase: 'latched', pressedAt: null }, action: null }
      }
      return { state: IDLE_HOTKEY, action: 'stop' }
    case 'enter':
      return s.phase === 'latched' ? { state: IDLE_HOTKEY, action: 'stop' } : { state: s, action: null }
    case 'escape':
    case 'hidden':
      return s.phase !== 'idle' ? { state: IDLE_HOTKEY, action: 'cancel' } : { state: s, action: null }
    case 'blur':
      // Lost focus while holding: resolve as a release so it cannot wedge; latched keeps going.
      return s.phase === 'pressing' ? hotkeyStep(s, { type: 'up', t: e.t }) : { state: s, action: null }
    case 'ended':
      return s.phase !== 'idle' ? { state: IDLE_HOTKEY, action: null } : { state: s, action: null }
  }
}

export interface TalkHotkey {
  getPhase(): HotkeyPhase
  getHint(): string | null
  subscribe(fn: () => void): () => void
  down(): void
  up(): void
  enter(): void
  escape(): void
  hidden(): void
  blur(): void
  ended(): void
}

/** Stateful wrapper with an injected clock and subscriber notifications. */
export function createTalkHotkey(
  deps: { now(): number },
  act: (a: Exclude<HotkeyAction, null>) => void,
): TalkHotkey {
  let state = IDLE_HOTKEY
  const subs = new Set<() => void>()

  const feed = (e: HotkeyEvent) => {
    const prev = state
    const next = hotkeyStep(state, e)
    state = next.state
    if (state.phase !== prev.phase) {
      for (const fn of [...subs]) fn()
    }
    if (next.action) act(next.action)
  }

  return {
    getPhase: () => state.phase,
    getHint: () => hotkeyHint(state.phase),
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn) } },
    down: () => feed({ type: 'down', t: deps.now() }),
    up: () => feed({ type: 'up', t: deps.now() }),
    enter: () => feed({ type: 'enter' }),
    escape: () => feed({ type: 'escape' }),
    hidden: () => feed({ type: 'hidden' }),
    blur: () => feed({ type: 'blur', t: deps.now() }),
    ended: () => feed({ type: 'ended' }),
  }
}
