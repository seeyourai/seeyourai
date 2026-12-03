// A reply cut into PIECES spoken one after the other, so the first sound is one sentence away.
// Imports nothing. Every word of the (speakable) text comes back, in order, as slices; only
// marks and emoji with no room next to a word are left out. The time taken is linear.
//
// A wrong cut is audible ("Dr. Smith") and a missing one costs a moment: in doubt, no cut.

/** No piece is shorter than this if it can be helped: ~15 characters are a second of speech and
 *  render in an eighth of that, so there is time to fetch the longest next one. */
export const MIN_PIECE = 20
/** No piece is longer than this: a longer sentence is cut where it pauses. */
export const MAX_PIECE = 140
/** Of a longer reply, this much is spoken (as the host does with a longer text). */
export const MAX_REPLY = 2000

/** Titles and abbreviations: their full stop never ends a piece. */
const ABBREVIATIONS = new Set(('mr mrs ms mx dr prof rev hon st sr jr gen col capt lt sgt gov sen rep pres mt ft vs approx est dept '
  + 'ave blvd inc ltd co corp fig al').split(' '))
/** Not before a number: "No. 5", "Sept. 3". ("No. I can't." is a sentence.) */
const BEFORE_NUMBER = new Set('no nos vol p pp ch sec jan feb mar apr jun jul aug sep sept oct nov dec'.split(' '))

const END = /[.!?…]+["'”’»)\]]*|[。！？]+[”’」』）]*|\n\s*/g
/** Emoji right behind a sentence belong to it. */
const EMOJI = /(?:[ \t]*(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Emoji_Modifier}\u{FE0F}\u{200D}\u{20E3}]*)+/uy
const SPACE = /\s*/y
const OPENING = /["'“‘«([]*/y
const WORD = /[\p{L}\p{N}]/u

/** How much of `t` a sticky pattern takes at `at`. */
const takes = (re: RegExp, t: string, at: number): number => { re.lastIndex = at; return re.exec(t)?.[0].length ?? 0 }

/** May a piece end with this full stop? `before`: the text up to it, `next`: the first character that follows. */
function fullStopEnds(before: string, next: string): boolean {
  const word = /[\p{L}\p{N}.]+$/u.exec(before)?.[0].toLowerCase() ?? ''
  if (word.includes('.')) return false                         // e.g  U.S  a.m
  if (word.length === 1 && word !== 'i' && /\p{L}/u.test(word)) return false // J. Smith
  if (ABBREVIATIONS.has(word)) return false
  return !(/\p{N}/u.test(next) && BEFORE_NUMBER.has(word))
}

/** Where the sentences of `t` begin. */
function starts(t: string): number[] {
  const out = [0]
  for (const m of t.matchAll(END)) {
    let at = m.index + m[0].length
    const newline = m[0][0] === '\n'
    if (!newline) {
      const emoji = takes(EMOJI, t, at)
      at += emoji
      const wide = /[。！？]/.test(m[0])
      if (!emoji && !wide && at < t.length && !/\s/.test(t[at]!)) continue // 3.5, example.com
      at += takes(SPACE, t, at)
    }
    if (at >= t.length) break
    const ahead = t.codePointAt(at + takes(OPENING, t, at))
    const next = ahead === undefined ? '' : String.fromCodePoint(ahead)
    // Lower case carries the sentence on, unless a blank line says otherwise.
    if (/\p{Ll}/u.test(next) && !/\n\s*\n/.test(m[0])) continue
    if (m[0][0] === '.' && !fullStopEnds(t.slice(Math.max(0, m.index - 40), m.index), next)) continue
    if (at > out[out.length - 1]!) out.push(at)
  }
  return out
}

/** At most `n` long, and never half a character. */
const head = (t: string, n: number): string => t.length <= n ? t : t.slice(0, /[\uD800-\uDBFF]/.test(t[n - 1]!) ? n - 1 : n)

/** [from, to) of the text, without the space around it. */
interface Span { from: number; to: number; word: boolean }

/** Cut what is too long at its last pause that fits, else between words. No part is a scrap (under MIN_PIECE). */
function shorten(t: string, s: Span): Span[] {
  const out: Span[] = []
  let from = s.from
  const add = (to: number) => {
    const part = t.slice(from, to).trimEnd()
    out.push({ from, to: from + part.length, word: WORD.test(part) })
    from = to + takes(SPACE, t, to)
  }
  while (s.to - from > MAX_PIECE) {
    const most = Math.min(MAX_PIECE, s.to - from - MIN_PIECE - 1) // 1: the space at the cut
    const part = t.slice(from, from + most + 1)
    let cut = 0
    for (const m of part.matchAll(/[.!?…;:,—–]["'”’»)\]]*\s+/g)) if (m.index >= MIN_PIECE) cut = m.index + m[0].trimEnd().length
    if (!cut) cut = part.search(/\s\S*$/)
    if (cut < MIN_PIECE) cut = head(part, most).length
    add(from + cut)
  }
  add(s.to)
  return out
}

/** The pieces of a reply, ready to be rendered one by one ([] only for empty text). */
export function splitSpeech(text: string, most = MAX_REPLY): string[] {
  const t = head(text.trim(), most).trimEnd()
  if (!t) return []
  const size = (a: Span, b: Span = a) => b.to - a.from

  const at = starts(t)
  const sentences: Span[] = []
  at.forEach((from, i) => {
    const s = t.slice(from, at[i + 1]).trimEnd()
    const here: Span = { from, to: from + s.length, word: WORD.test(s) }
    const last = sentences[sentences.length - 1]
    const fits = last !== undefined && size(last, here) <= MAX_PIECE
    if (!last) sentences.push(here)
    // Nothing to say in it: it goes with what went before, if it has room.
    else if (!here.word) { if (fits) last.to = here.to }
    else if (!last.word && !fits) sentences[sentences.length - 1] = here
    // Too short to speak alone: it goes with what follows.
    else if (!last.word || size(last) < MIN_PIECE) { last.to = here.to; last.word = true }
    else sentences.push(here)
  })

  const out: Span[] = []
  for (const p of sentences.flatMap(s => shorten(t, s))) {
    const last = out[out.length - 1]
    if (p.word) out.push(p)
    else if (last && size(last, p) <= MAX_PIECE) last.to = p.to
  }
  if (!out.length) return [head(t, MAX_PIECE).trimEnd()]
  const tail = out[out.length - 1]!, before = out[out.length - 2]
  if (before && size(tail) < MIN_PIECE && size(before, tail) <= MAX_PIECE) out.splice(-2, 2, { ...before, to: tail.to })
  return out.map(p => t.slice(p.from, p.to))
}
