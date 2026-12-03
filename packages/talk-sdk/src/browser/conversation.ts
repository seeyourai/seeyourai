// The conversation on the `voice` thread: pure helpers shared by every page.
//
// ANCHOR BY POSITION: only replies AFTER our own latest send (the id it returned) are "the
// answer". Never by clock: the socket replays the whole thread on every connect, and history
// must never be read out loud.
//
// ONE PAGE ANSWERS: once our question was answered, a question asked on another page ends it
// for us.

import { splitMarkers } from '../../../../src/lib/channels/chat-markers.ts'

/** The one thread every talk page speaks on. */
export const THREAD = 'voice'

/** A line of the thread as the chat API returns it. */
export interface ChatLine {
  direction: 'in' | 'out'; text: string; ts: string; id: string
  /** Emoji reactions (lib/channels/chat-reactions ReactionSummary). */
  reactions?: { emoji: string; by: ('human' | 'bot')[] }[]
}

// Appended, so the thread's title stays the spoken sentence. It says what the envelope
// cannot: this was SPEECH (expect mis-hearings) and the reply will be HEARD.
export const SPOKEN_SUFFIX =
  '\n\n(spoken on the See Your AI talk page, transcribed locally — may contain mis-hearings. ' +
  'Your reply is read aloud: keep it short and speakable — no markdown, lists, code or URLs.)'
export const stripSuffix = (t: string) => (t.endsWith(SPOKEN_SUFFIX) ? t.slice(0, -SPOKEN_SUFFIX.length) : t)

const CHAT_PICTURE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}\.(png|jpe?g|gif|webp)$/i

/** A chat line as the SDK hands it to a page: who said it, the words (suffix and markers removed), picture names. */
export interface SdkLine { id: string; from: 'me' | 'bot'; text: string; images: string[]; ts: string }

export function toSdkLine(bot: string, l: ChatLine): SdkLine {
  const raw = l.direction === 'in' ? stripSuffix(l.text) : l.text
  const parts = splitMarkers(bot, raw)
  const text = parts.filter(p => p.kind === 'text').map(p => (p as { text: string }).text).join('\n').trim()
  const images = parts
    .filter(p => p.kind === 'image')
    .map(p => { try { return decodeURIComponent((p as { url: string }).url.split('/').pop() ?? '') } catch { return '' } })
    .filter(n => CHAT_PICTURE_RE.test(n))
  return { id: l.id, from: l.direction === 'in' ? 'me' : 'bot', text, images, ts: l.ts }
}

/**
 * The bot's lines after our anchor that are not handled yet, in thread order; [] while our send
 * has not come back. `mine`: the lines this page sent. A later question that is not among them
 * was asked elsewhere, or is ours and still being sent (look again when its id is known); what
 * follows it, once ours was answered, is not read here. `open` false: ours is not waited for.
 */
export function freshReplies(lines: readonly ChatLine[], anchor: string | null, handled: ReadonlySet<string>, mine?: { has(id: string): boolean }, open = true): ChatLine[] {
  if (!anchor) return []
  const at = lines.findIndex(l => l.id === anchor)
  if (at < 0) return []
  const out: ChatLine[] = []
  const after = lines.slice(at + 1)
  let answered = !open && !after.some(l => handled.has(l.id))
  for (const l of after) {
    if (l.direction === 'out') { answered = true; if (!handled.has(l.id)) out.push(l) }
    else if (answered && mine && !mine.has(l.id)) break
  }
  return out
}

export const elapsed = (ms: number) => {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}
