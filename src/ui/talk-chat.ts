// The decisions of the Talk page's chat view, as plain functions: which button the composer shows,
// what the header's quiet line says, what the ⋮ menu holds, when "Stop speaking" is on screen and
// how tall the message box grows. No DOM, so the tests run them directly (tests/talk-chat.test.ts).

import { botTabHref } from './bot-tabs.ts'
import { detailsMenu } from './links.ts'

// ---------------------------------------------------------------- the composer's one round button

/** The round button at the right end of the composer: the microphone (hold to record) or Send. */
export type ComposerButton = 'mic' | 'send'

/**
 * The microphone while there is nothing to send, Send as soon as there is text or something
 * attached (Telegram's way). `mic` says whether this composer has a microphone to show at all
 * (the type-only box under the buddy has none: it always shows Send).
 */
export function composerButton(o: { text: string; staged: number; mic: boolean }): ComposerButton {
  if (!o.mic) return 'send'
  return o.text.trim() || o.staged > 0 ? 'send' : 'mic'
}

/** The message box is this many lines tall at most; past that it scrolls. */
export const MAX_FIELD_LINES = 5

/** The pixel height of the message box: what its text needs, never under one line, never over MAX_FIELD_LINES. */
export function fieldHeight(o: { content: number; line: number; padding: number }): number {
  const lines = Math.max(1, Math.round((o.content - o.padding) / o.line))
  return Math.min(lines, MAX_FIELD_LINES) * o.line + o.padding
}

// ---------------------------------------------------------------- the header's quiet line

/** The parts of the talk state the header and the stop button read. */
export interface TalkLook {
  phase: 'idle' | 'starting' | 'recording' | 'transcribing' | 'sending' | 'waiting' | 'speaking' | 'error'
  speaking: boolean
  live: { on: boolean; phase: string; micMuted: boolean }
}

/** What the bot is doing now, in a word, for the line under its name; null = nothing to say (then the model shows). */
export function headerStatus(s: TalkLook): string | null {
  if (s.live.on) {
    if (s.live.micMuted) return 'Mic muted'
    if (s.live.phase === 'speaking') return 'Speaking…'
    if (s.live.phase === 'busy') return 'Thinking…'
    return 'Listening…'
  }
  switch (s.phase) {
    case 'starting': case 'recording': return 'Listening…'
    case 'transcribing': case 'sending': case 'waiting': return 'Thinking…'
    case 'speaking': return 'Speaking…'
    default: return s.speaking ? 'Speaking…' : null
  }
}

/** "Stop speaking" is on screen exactly while a reply is being spoken. */
export const showStopSpeaking = (s: Pick<TalkLook, 'speaking' | 'phase'>): boolean => s.speaking || s.phase === 'speaking'

// ---------------------------------------------------------------- the Call button

export interface CallInput {
  /** Live talk is on now. */
  liveOn: boolean
  /** The page may start Live at all (the profile allows it). */
  canLive: boolean
  /** Why Live cannot start just now (no bot, no https, no microphone…); the button is then shown but off. */
  liveBlocked?: boolean
}

/** The header's Call button: one tap starts Live talk, and the same button ends it. Null where the
 *  page may not start Live at all. Ending is never blocked. */
export function callButton(i: CallInput): { label: string; on: boolean; disabled: boolean } | null {
  if (!i.canLive) return null
  return i.liveOn ? { label: 'End call', on: true, disabled: false } : { label: 'Call', on: false, disabled: !!i.liveBlocked }
}

export interface AutoCallInput {
  /** The address carries the call marker (links.ts wantsCall). */
  marker: boolean
  /** The page and the talk SDK can say whether Live can start (the bot is chosen, availability is read). */
  ready: boolean
  canLive: boolean
  liveOn: boolean
  /** The same flag the header's Call button gets. */
  liveBlocked: boolean
  /** A call was already started (or decided against) for this bot on this page. */
  alreadyDone: boolean
}

/**
 * What to do with the call marker: 'none' (no marker), 'wait' (not ready yet), 'start' (start Live,
 * as the header's Call button would, and take the marker off), or 'drop' (take the marker off and
 * do nothing else: already done, a call is on, or the Call button would not be an enabled "Call").
 */
export function autoCallStep(i: AutoCallInput): 'none' | 'wait' | 'start' | 'drop' {
  if (!i.marker) return 'none'
  if (i.alreadyDone) return 'drop'
  if (!i.ready) return 'wait'
  if (i.liveOn) return 'drop'
  const b = callButton({ liveOn: i.liveOn, canLive: i.canLive, liveBlocked: i.liveBlocked })
  return b && !b.disabled ? 'start' : 'drop'
}

/** The notice when the call marker's Live start was refused (the header's own Call still works). */
export function autoCallFailed(err: unknown): string {
  const why = err instanceof Error && err.message ? `: ${err.message}` : ''
  return `The call did not start${why}. Tap Call to try again.`
}

// ---------------------------------------------------------------- the call screen

/**
 * What the Talk page shows: the call screen for as long as Live is on, unless its Chat button
 * opened the conversation (`chatInCall`), and the page as it was otherwise. Live itself is not
 * touched by either: Chat only looks away from the call screen.
 */
export function talkScreen(i: { liveOn: boolean; chatInCall: boolean }): 'call' | 'page' {
  return i.liveOn && !i.chatInCall ? 'call' : 'page'
}

/** The call screen's top line: "Calling…" while Live opens the microphone, then the running time. */
export const CALLING = 'Calling…'
export function callTop(livePhase: string): 'calling' | 'timer' {
  return livePhase === 'opening' ? 'calling' : 'timer'
}

/** One line of the thread as the call screen's caption: who said it and what, markers already taken out by the caller. */
export interface CallCaption { from: 'me' | 'bot'; text: string }

/**
 * The call screen's caption: the last thing said, from either side (while the bot speaks that is
 * its answer). Never the scroll of the whole thread: that is behind the Chat button. `clean`
 * takes the markers and the spoken note out of a line's text; a line with nothing left (a picture)
 * is skipped.
 */
export function callCaption(lines: { direction: 'in' | 'out'; text: string }[], clean: (t: string) => string): CallCaption | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!
    const text = clean(l.text).trim()
    if (text) return { from: l.direction === 'in' ? 'me' : 'bot', text }
  }
  return null
}

// ---------------------------------------------------------------- the call screen's microphone: Open mic / Hold to talk

/**
 * How the microphone works on the call screen. `open`: Live as it is, hands-free (Mute to stop it
 * hearing). `hold`: push-to-talk inside the same call: the mic is muted except while the big Hold
 * to talk button is held, and a held turn lasts exactly as long as the hold (sdk.live.hold /
 * release). Switching never ends the call.
 */
export type CallMic = 'open' | 'hold'
/** Where the choice is remembered, per browser (the page's other Talk prefs sit beside it). */
export const CALL_MIC_KEY = 'sya:talk-call-mic'
/** The stored value, read: anything but 'hold' is Open mic (the default, as before). */
export const readCallMic = (v: string | null | undefined): CallMic => (v === 'hold' ? 'hold' : 'open')
/** The switch's two words. */
export const CALL_MIC_WORDS: Record<CallMic, string> = { open: 'Open mic', hold: 'Hold to talk' }

/** Which controls the call screen shows: the round Mute (Open mic), or the big hold button (Hold to talk replaces Mute). */
export function callControls(mode: CallMic): { mute: boolean; hold: boolean } {
  return mode === 'hold' ? { mute: false, hold: true } : { mute: true, hold: false }
}

export const HOLD_WORDS = {
  /** The line under the name, and the button, in Hold mode. */
  idle: 'Hold to talk',
  held: 'Listening… let go to send',
  /** The button's words while held, and while the bot speaks. */
  letGo: 'Let go to send',
  interrupt: 'Hold to interrupt',
  /** The hints under the caption. */
  tap: 'Hold while you speak',
  empty: "Didn't hear anything. Hold while you speak",
  cap: 'Sent: that is as long as one turn can be',
  refused: 'Still thinking. Hold again when it answers',
  /** The screen reader's toggle (press once to start, again to send). */
  toggleStart: 'Start talking',
  toggleSend: 'Send what I said',
}

/**
 * The quiet line under the name. `word` is the talk kit's word for what it is doing now (its
 * ORB_WORDS of the look: "Listening", "I hear you", "Thinking…", "Speaking"). Nothing while it is
 * still calling. Open mic: "Muted" where it would say it listens. Hold to talk: "Listening… let go
 * to send" while held, "Hold to talk" where it would say it listens, else what it is doing.
 */
export function callStatus(i: { calling: boolean; mode: CallMic; look: string; word: string; muted: boolean; held: boolean; mutedWord: string }): string {
  if (i.calling) return ''
  const listens = i.look === 'listening' || i.look === 'hearing'
  if (i.mode === 'hold') return i.held ? HOLD_WORDS.held : listens ? HOLD_WORDS.idle : i.word
  return i.muted && listens ? i.mutedWord : i.word
}

/** The big hold button's words: what holding it does now. */
export function holdButtonWord(i: { held: boolean; livePhase: string }): string {
  if (i.held) return HOLD_WORDS.letGo
  return i.livePhase === 'speaking' ? HOLD_WORDS.interrupt : HOLD_WORDS.idle
}

/** The warning starts this long before a hold is sent by itself (its limit, live.ts holdMaxMs). */
export const HOLD_WARN_MS = 15_000

/**
 * The one hint under the caption in Hold mode, or null. Nearing the hold's limit: how long until
 * it is sent. A press while the last turn is still being answered (`refused`): wait. After a hold:
 * a tap, a hold nobody spoke in, or one sent at its limit say so, while it listens or thinks.
 */
export function holdHint(i: { held: boolean; holdEnd: string | null; refused: boolean; livePhase: string; leftMs: number | null; maxMs: number }): string | null {
  if (i.held) {
    if (i.leftMs === null || i.leftMs > HOLD_WARN_MS) return null
    const s = Math.max(0, Math.ceil(i.leftMs / 1000))
    return `Sending in ${s} s: one turn holds ${Math.round(i.maxMs / 60_000)} minutes at most`
  }
  if (i.refused) return HOLD_WORDS.refused
  if (i.livePhase !== 'listening' && i.livePhase !== 'busy') return null
  if (i.holdEnd === 'tap') return HOLD_WORDS.tap
  if (i.holdEnd === 'empty') return HOLD_WORDS.empty
  if (i.holdEnd === 'cap') return HOLD_WORDS.cap
  return null
}

/**
 * What the page does about the microphone, each time the state moves (`armed`: the page has seen
 * the mic muted for Hold mode in this call). In Hold mode the mic is muted except while held, so:
 * not armed yet → 'mute' it (Live starts unmuted), or 'arm' once it reads muted; armed, and the mic
 * reads open with no hold → somebody unmuted it (the app's call notification, the M key): 'to-open',
 * switch to Open mic, which is what an open mic is. Nothing while a hold is on, in Open mic, or off.
 */
export function holdMicStep(i: { mode: CallMic; liveOn: boolean; micMuted: boolean; held: boolean; armed: boolean }): 'mute' | 'arm' | 'to-open' | null {
  if (!i.liveOn || i.mode !== 'hold' || i.held) return null
  if (!i.armed) return i.micMuted ? 'arm' : 'mute'
  return i.micMuted ? null : 'to-open'
}

// ---------------------------------------------------------------- the ⋮ menu

export interface MenuLink { label: string; href: string }

/** One row of the menu. `section` groups the rows: a rule is drawn where it changes. */
export type TalkMenuEntry =
  | { kind: 'link'; id: 'settings' | 'page' | 'terminal'; label: string; href: string; section: 'bot' }
  | { kind: 'group'; id: 'details'; label: string; items: MenuLink[]; section: 'bot' }
  | { kind: 'toggle'; id: 'speak'; label: string; on: boolean; section: 'here' }
  | { kind: 'action'; id: 'full'; label: string; section: 'here' }

export interface TalkMenuInput {
  bot: string | null
  /** Speak replies is on (the voice is not muted). */
  speakReplies: boolean
  /** Full screen is on now. */
  full: boolean
}

/**
 * What the menu holds, top to bottom. A bot on another computer (`bot@host`) has its pages on that
 * computer, so it gets none of the bot rows. Settings is first: it is where Restart lives.
 */
export function talkMenu(i: TalkMenuInput): TalkMenuEntry[] {
  const out: TalkMenuEntry[] = []
  if (i.bot && !i.bot.includes('@')) {
    // Settings has a row of its own; the rest of the bot's tabs fold under Details.
    const rest = detailsMenu(i.bot).filter(m => m.label !== 'Settings')
    out.push({ kind: 'link', id: 'settings', label: 'Settings', href: botTabHref(i.bot, 'settings'), section: 'bot' })
    out.push({ kind: 'link', id: 'page', label: 'Bot page', href: botTabHref(i.bot, 'chat'), section: 'bot' })
    out.push({ kind: 'group', id: 'details', label: 'Details', items: rest, section: 'bot' })
    out.push({ kind: 'link', id: 'terminal', label: 'Terminal', href: `/terminal?bot=${encodeURIComponent(i.bot)}`, section: 'bot' })
  }
  out.push({ kind: 'toggle', id: 'speak', label: 'Speak replies', on: i.speakReplies, section: 'here' })
  out.push({ kind: 'action', id: 'full', label: i.full ? 'Exit full screen' : 'Full screen', section: 'here' })
  return out
}
