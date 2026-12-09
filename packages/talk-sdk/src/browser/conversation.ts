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
// cannot: this was SPEECH (expect mis-hearings), how it was spoken, and whether the reply
// will be HEARD. Typed messages carry no note.
/** How a spoken question was said: a call in the app, Live on the talk page, or one held-down clip. */
export type SpokenMode = 'call' | 'live' | 'clip'

const SPEAKABLE = 'keep it short and speakable — no markdown, lists, code or URLs'

const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim()

/** The note after a spoken question: one line in parentheses. `spokenReply`: the reply will be read aloud. */
export function spokenNote(o: { mode: SpokenMode; spokenReply: boolean; opened?: string }): string {
  const aloud = `Your reply is read aloud: ${SPEAKABLE}.`
  // The first question of a call also says what the page spoke when the call began: the bot did not
  // say it (no model turn), so this is how its session learns the person already heard it.
  const opening = o.opened ? ` The page opened this call by saying aloud, for you: "${oneLine(o.opened)}"` : ''
  const heard = `Short turns and background noise make mis-hearings likely: read for intent, and check a key word that looks off before acting. ${aloud}${opening}`
  if (o.mode === 'call') {
    return `\n\n(spoken on a live call in the See Your AI app, transcribed locally — may contain mis-hearings. ${heard})`
  }
  if (o.mode === 'live') {
    return `\n\n(spoken on the See Your AI talk page in hands-free Live talk, transcribed locally — may contain mis-hearings. ${heard})`
  }
  const how = 'spoken on the See Your AI talk page as a voice message, transcribed locally — may contain mis-hearings'
  return o.spokenReply
    ? `\n\n(${how}. ${aloud})`
    : `\n\n(${how}. Your reply is shown as text, not read aloud, so normal formatting is fine.)`
}

/**
 * Whether a reply should be read aloud: during a live call, or when the explicit
 * chat read-aloud toggle (`speakReplies`, off by default) is switched on; never when
 * muted, when autoSpeak is off, or when the turn was silenced.
 */
export function shouldSpeakReply(o: {
  inCall: boolean
  speakReplies: boolean
  muted?: boolean
  autoSpeak?: boolean
  silent?: boolean
}): boolean {
  if (o.silent) return false
  if (o.muted) return false
  if (o.autoSpeak === false) return false
  return o.inCall || o.speakReplies
}

/** The note a plain Live question gets with the reply read aloud (the long-standing default). */
export const SPOKEN_SUFFIX = spokenNote({ mode: 'live', spokenReply: true })

// Any note above, or an older one: matched by shape, so a thread keeps its titles whichever wording was sent.
const NOTE_RE = /\n\n\(spoken on [^\n]*transcribed locally[^\n]*\)$/
const INTERRUPTED_RE = /^\[you were interrupted(?: before they heard any of your reply|: [^\n]*)\]\n/
export const stripSuffix = (t: string) => t.replace(INTERRUPTED_RE, '').replace(NOTE_RE, '')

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
