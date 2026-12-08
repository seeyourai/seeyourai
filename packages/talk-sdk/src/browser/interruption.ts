// How much of an interrupted spoken reply the listener actually heard. Pure.

/** Maximum trailing words shown in the interruption note's quoted snippet. */
export const MAX_HEARD_SNIPPET_WORDS = 25

export interface HeardSoFar {
  heardWords: number
  totalWords: number
  heardText: string
}

/** Split text into whitespace-delimited words. */
export function splitWords(text: string): string[] {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/) : []
}

/**
 * Words heard in a single cut clip: round(words_in_clip * played_ms / clip_duration_ms),
 * clamped to [0, words_in_clip]. Returns 0 when duration or played time is unknown/non-positive.
 */
export function countWordsInClip(clipText: string, playedMs: number, durationMs: number): number {
  const words = splitWords(clipText)
  if (!words.length || !Number.isFinite(playedMs) || !Number.isFinite(durationMs) || durationMs <= 0 || playedMs <= 0) {
    return 0
  }
  const n = Math.round((words.length * playedMs) / durationMs)
  return Math.max(0, Math.min(words.length, n))
}

/**
 * Compute how much of a multi-clip reply was heard when interrupted after `finishedCount`
 * completed clips and `currentPlayedMs` ms into the active clip (of `currentDurationMs` ms).
 */
export function heardSoFar(
  clips: readonly string[],
  finishedCount: number,
  currentPlayedMs: number,
  currentDurationMs: number,
): HeardSoFar {
  let totalWords = 0
  for (const clip of clips) totalWords += splitWords(clip).length

  const finished = Math.max(0, Math.min(clips.length, finishedCount))
  const heard: string[] = []
  for (let i = 0; i < finished; i++) {
    heard.push(...splitWords(clips[i]!))
  }
  if (finished < clips.length) {
    const clipWords = splitWords(clips[finished]!)
    const n = countWordsInClip(clips[finished]!, currentPlayedMs, currentDurationMs)
    if (n > 0) heard.push(...clipWords.slice(0, n))
  }

  return {
    heardWords: heard.length,
    totalWords,
    heardText: heard.join(' '),
  }
}

/** Format the one-line interruption note prepended to the person's next sent turn. */
export function interruptionNote(info: HeardSoFar): string {
  if (info.heardWords <= 0) {
    return '[you were interrupted before they heard any of your reply]'
  }
  const words = splitWords(info.heardText)
  const snippet = words.length > MAX_HEARD_SNIPPET_WORDS
    ? `… ${words.slice(-MAX_HEARD_SNIPPET_WORDS).join(' ')}`
    : words.join(' ')
  return `[you were interrupted: they heard "${snippet}" — about ${info.heardWords} of ${info.totalWords} words; the rest was not heard]`
}
