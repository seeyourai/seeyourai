// Before the idle check clears or compacts a chat, the agent gets one short turn to write down
// what is worth keeping (session/idle-clear.ts). IDLE_SAVE_BEFORE_CLEAR: on unless set to 0.

/** How long a save turn may run before the idle check stops waiting for it. */
export const SAVE_TURN_MAX_MS = 10 * 60_000

/** The one prompt typed into the chat before a clear. */
export const SAVE_PROMPT =
  'The idle check will clear this chat soon. If anything from this chat is worth keeping and is not written down yet (a correction, a decision, a fact about the owner or the project), add it to your memory now, following your memory rules. Change nothing else, start no work, send no messages. If there is nothing new, reply only: nothing to save.'

/** IDLE_SAVE_BEFORE_CLEAR from the .env: a missing key counts as on; only 0 (or off/false/no) turns it off. */
export function saveBeforeClearOn(raw: string | undefined): boolean {
  return !['0', 'off', 'false', 'no'].includes((raw ?? '').trim().toLowerCase())
}

/**
 * Pure: is a save turn sent and still not followed by a clear? True when the save came after the
 * last clear and nothing real happened since (the activity marker is not newer than the save: the
 * save turn itself neither touches the marker nor counts as activity).
 */
export function savePending(o: { savedMs: number | null; clearedMs: number | null; markerMs: number | null }): boolean {
  if (o.savedMs === null) return false
  if (o.clearedMs !== null && o.savedMs <= o.clearedMs) return false
  return o.markerMs === null || o.markerMs <= o.savedMs
}

/**
 * Pure: with the idle check ready to clear, what comes first. `save`: type the save prompt now.
 * `clear`: go on to the clear or compact. `wait`: the save turn is still running; `late` once it
 * has run past SAVE_TURN_MAX_MS (the clear then goes ahead on the first free tick).
 */
export function saveStep(o: {
  enabled: boolean
  hasMemory: boolean
  claudeCode: boolean
  pending: boolean
  paneFree: boolean
  now: number
  savedMs: number | null
}): 'save' | 'clear' | 'wait' {
  if (!o.enabled || !o.hasMemory || !o.claudeCode) return 'clear'
  if (!o.pending) return 'save'
  if (o.paneFree) return 'clear'
  return 'wait'
}

/** Pure: a save turn that has run longer than SAVE_TURN_MAX_MS, so the log says so when the clear goes ahead. */
export function saveRanLong(savedMs: number | null, now: number): boolean {
  return savedMs !== null && now - savedMs > SAVE_TURN_MAX_MS
}
