// WHEN A SPOKEN TURN IS OVER: how long a silence ends it, in a conversation. Pure, no clock.
//
// A level meter cannot tell "I'm just going to… [thinks]" from "That's all." A word can. With
// early transcription (live.ts `prepare`, at EARLY_MS of quiet) the words so far are known before
// the turn ends, so the pause that ends it is chosen from them:
//
//   they end like a finished sentence ("…for tomorrow." "Is it?")    END_PAUSE_DONE_MS  snappy
//   nothing known yet (no early transcript, or not back yet)        END_PAUSE_MS       the base
//   they end mid-sentence ("…going to" "…about" "…the" "and," "…")  END_PAUSE_OPEN_MS  waits on
//
// Every number for it is here. live-chat.ts and converse.ts use END_PAUSE_MS as the turn's pause
// (turns.ts keeps its own, shorter, default for an app that drives createLive itself).

/** The silence that ends a turn when nothing is known about its words. */
export const END_PAUSE_MS = 1400
/** …when the words so far end like a finished sentence. */
export const END_PAUSE_DONE_MS = 1000
/** …when they end mid-sentence: a trailing "to", "about", "the", a comma, an ellipsis. */
export const END_PAUSE_OPEN_MS = 2500

export type Endpoint = 'done' | 'open'

/**
 * Words a sentence does not end on. A transcriber often puts a full stop after them all the same
 * ("I'm just going to."), so they count with or without one; a "?" or "!" is always an end.
 */
export const OPEN_WORDS: ReadonlySet<string> = new Set([
  // Only words a spoken sentence (nearly) never ends on: not "in", "on", "that", "so", "you", "it",
  // "is" or "can" ("Come in." "I think so." "Thank you." "Yes, I can.").
  'a', 'an', 'the', 'my', 'your', 'our', 'their', 'its', 'every',
  'to', 'of', 'about', 'for', 'with', 'from', 'into', 'onto', 'at',
  'and', 'or', 'but', 'because', 'if', 'than', 'until', 'unless', 'whether', 'while', 'which', 'whose',
  "i'm", "it's", "that's", "there's", "we're", "you're", "they're", 'i', 'we', 'they', 'he', 'she',
  'just', 'gonna', 'wanna', 'gotta', 'very', 'um', 'uh', 'er', 'erm', 'hmm',
])

/**
 * Do these words (the turn so far) end like a finished sentence ('done'), mid-sentence ('open'),
 * or can it not be told (null: the base pause)?
 */
export function endpointOf(text: string): Endpoint | null {
  const t = text.trim().replace(/’/gu, "'").replace(/["'“”)\]]+$/u, '').trimEnd()
  if (!t) return null
  if (/(\.\.\.|…|,|;|:|-|–|—)$/u.test(t)) return 'open'
  if (/[?!]$/u.test(t)) return 'done'
  const last = (t.match(/([\p{L}']+)[.]?$/u)?.[1] ?? '').toLowerCase()
  if (last && OPEN_WORDS.has(last)) return 'open'
  if (/[.]$/u.test(t)) return 'done'
  return null
}

/** The pause that ends a turn whose words so far are `e`. */
export const endPauseFor = (e: Endpoint | null): number => (e === 'done' ? END_PAUSE_DONE_MS : e === 'open' ? END_PAUSE_OPEN_MS : END_PAUSE_MS)
