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
export const MAX_FIELD_LINES = 6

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
 * Where a live call is drawn. Live itself is not touched by any of these: they only choose the page.
 * `chat`: the thread. The avatar and the controls float over it, and the composer still sends.
 *   This is every call except On the go while its big-mic page is up.
 * `go`: the full-screen On the go page (call-screen.tsx). That mode is a few very large controls
 *   for when you are not reading the thread (walking, or the screen about to go off). Its Chat
 *   button (`chatInCall`) comes back here, and the big mic is one tap away.
 * `page`: Live is off.
 */
export type CallPlace = 'page' | 'chat' | 'go'
export function callPlace(i: { liveOn: boolean; mode: CallMic; chatInCall: boolean }): CallPlace {
  if (!i.liveOn) return 'page'
  if (i.mode === 'go' && !i.chatInCall) return 'go'
  return 'chat'
}

/**
 * The full-screen call page is up. Only On the go, until its Chat button. Open mic is the chat
 * (`callPlace` returns `chat`), so this is `page` then. `mode` left out is Open mic.
 */
export function talkScreen(i: { liveOn: boolean; chatInCall: boolean; mode?: CallMic }): 'call' | 'page' {
  return callPlace({ liveOn: i.liveOn, chatInCall: i.chatInCall, mode: i.mode ?? 'open' }) === 'go' ? 'call' : 'page'
}

/** The avatar while a call is on the chat: a circle over the thread, or the large tile. Remembered per browser. */
export type CallLayout = 'circle' | 'tile'
export const CALL_LAYOUT_KEY = 'sya:talk-call-layout'
/** The stored expand/shrink choice. `tile` is the large panel; anything else (including nothing) is the circle. */
export function readCallLayout(v: string | null | undefined): CallLayout {
  return v === 'tile' ? 'tile' : 'circle'
}

/** The call screen's top line: "Calling…" while Live opens the microphone, then the running time. */
export const CALLING = 'Calling…'
export function callTop(livePhase: string): 'calling' | 'timer' {
  return livePhase === 'opening' ? 'calling' : 'timer'
}

/** One line of the thread as the call screen's caption: who said it and what, markers already taken out by the caller. */
export interface CallCaption { from: 'me' | 'bot'; text: string; /** The line's id, when it has one. */ id?: string }

/**
 * The call screen's caption: the last thing said, from either side (while the bot speaks that is
 * its answer). Never the scroll of the whole thread: that is behind the Chat button. `clean`
 * takes the markers and the spoken note out of a line's text; a line with nothing left (a picture)
 * is skipped.
 */
export function callCaption(lines: { direction: 'in' | 'out'; text: string; id?: string }[], clean: (t: string) => string): CallCaption | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!
    const text = clean(l.text).trim()
    if (text) return { from: l.direction === 'in' ? 'me' : 'bot', text, ...(l.id ? { id: l.id } : {}) }
  }
  return null
}

/**
 * The Open mic caption follows new words while the reader is this close to its bottom (a few pixels
 * of slack for rounding). Farther up, they are reading, and the view stays put until they come back.
 */
export const CAPTION_END_PX = 8

/** True when a caption scroller is at the newest words (`scrollHeight - scrollTop - clientHeight`). */
export function captionAtEnd(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= CAPTION_END_PX
}

// ---------------------------------------------------------------- the call screen's microphone: Open mic / On the go

/**
 * How the microphone works on the call screen. `open`: Live as it is, hands-free (Mute to stop it
 * hearing). `go` (On the go, after Google Meet's screen of that name): few, very large controls, one
 * very big mic button that is both a mute/unmute and push-to-talk. The mic is off (muted) except
 * while that button has it on: a TAP turns it on (latched, live.ts LATCHED) and the next tap sends
 * what was said at once; a HOLD talks only while held, and letting go sends. A turn the button has
 * on is never ended by a pause. Switching never ends the call.
 */
export type CallMic = 'open' | 'go'
/** Where the choice is remembered, per browser (the page's other Talk prefs sit beside it). */
export const CALL_MIC_KEY = 'sya:talk-call-mic'
/**
 * The stored value, read: 'go' is On the go, and so is 'hold' (what the earlier Hold to talk
 * stored: whoever chose it lands in On the go, which holds the same way). Anything else is Open mic
 * (the default, as before).
 */
export const readCallMic = (v: string | null | undefined): CallMic => (v === 'go' || v === 'hold' ? 'go' : 'open')
/** The switch's two words. */
export const CALL_MIC_WORDS: Record<CallMic, string> = { open: 'Open mic', go: 'On the go' }

/** Which controls the call screen shows: the round Mute (Open mic), or the very big mic button (On the go replaces Mute). */
export function callControls(mode: CallMic): { mute: boolean; bigMic: boolean } {
  return mode === 'go' ? { mute: false, bigMic: true } : { mute: true, bigMic: false }
}

export const GO_WORDS = {
  /** The line under the name in On the go: what the big button does now, or what is going on. */
  idle: 'Tap or hold to talk',
  latched: 'Listening… tap to send',
  held: 'Listening… let go to send',
  /** The big button: whether the mic is live (large), and what a press does now (small). */
  micOn: 'Mic on',
  micOff: 'Mic off',
  tapToSend: 'tap to send',
  letGo: 'Let go to send',
  tapToTalk: 'tap to talk',
  tapToInterrupt: 'tap to interrupt',
  /** The hints under the caption. */
  empty: "Didn't hear anything. Tap or hold, then speak",
  cap: 'Sent: that is as long as one turn can be',
  refused: 'Still thinking. Tap again when it answers',
}

/**
 * Where the big button has the mic. `latched`: on with no finger on it (a tap), until the next tap
 * sends. `held`: on while the finger (or Space / Enter) is down; letting go sends. `off`: muted.
 * From the talk state: `held` is live.held, `latched` live.latched.
 */
export type GoMic = 'off' | 'latched' | 'held'
export const goMic = (l: { held: boolean; latched: boolean }): GoMic => (!l.held ? 'off' : l.latched ? 'latched' : 'held')

/**
 * The quiet line under the name. `word` is the talk kit's word for what it is doing now (its
 * ORB_WORDS of the look: "Listening", "Hearing you", "Thinking…", "Speaking"). Nothing while it is
 * still calling. Open mic: "Muted" where it would say it listens. On the go: "Listening… tap to
 * send" while latched, "Listening… let go to send" while held, "Tap or hold to talk" where it would
 * say it listens, else what it is doing (Thinking…, Speaking).
 */
export function callStatus(i: { calling: boolean; mode: CallMic; look: string; word: string; muted: boolean; mic: GoMic; mutedWord: string }): string {
  if (i.calling) return ''
  const listens = i.look === 'listening' || i.look === 'hearing'
  if (i.mode === 'go') return i.mic === 'latched' ? GO_WORDS.latched : i.mic === 'held' ? GO_WORDS.held : listens ? GO_WORDS.idle : i.word
  return i.muted && listens ? i.mutedWord : i.word
}

/**
 * The big button's words: whether the mic is live, large (`main`), and what a press does now, small
 * (`sub`). Live and latched: "Mic on" · "tap to send". Held: "Mic on" · "Let go to send". Off: "Mic
 * off" · "tap to talk", or "tap to interrupt" while the bot speaks. `label` is both, for a screen
 * reader (the button is a toggle: aria-pressed says on or off).
 */
export function goButtonWords(i: { mic: GoMic; livePhase: string }): { main: string; sub: string; label: string } {
  const main = i.mic === 'off' ? GO_WORDS.micOff : GO_WORDS.micOn
  const sub = i.mic === 'latched' ? GO_WORDS.tapToSend : i.mic === 'held' ? GO_WORDS.letGo : i.livePhase === 'speaking' ? GO_WORDS.tapToInterrupt : GO_WORDS.tapToTalk
  return { main, sub, label: `${main}, ${sub.charAt(0).toLowerCase()}${sub.slice(1)}` }
}

/** The warning starts this long before a held or latched turn is sent by itself (its limit, live.ts holdMaxMs). */
export const HOLD_WARN_MS = 60_000

/**
 * The one hint under the caption in On the go, or null. Nearing the turn's limit (held or latched
 * alike): how long until it is sent. A press while the last turn is still being answered
 * (`refused`): wait. After a turn: one nobody spoke in, or one sent at its limit, say so, while it
 * listens or thinks. (A quick tap is not a mistake here: it turns the mic on.)
 */
export function goHint(i: { held: boolean; holdEnd: string | null; refused: boolean; livePhase: string; leftMs: number | null; maxMs: number }): string | null {
  if (i.held) {
    if (i.leftMs === null || i.leftMs > HOLD_WARN_MS) return null
    const s = Math.max(0, Math.ceil(i.leftMs / 1000))
    return `Sending in ${s} s: one turn holds ${Math.round(i.maxMs / 60_000)} minutes at most`
  }
  if (i.refused) return GO_WORDS.refused
  if (i.livePhase !== 'listening' && i.livePhase !== 'busy') return null
  if (i.holdEnd === 'empty') return GO_WORDS.empty
  if (i.holdEnd === 'cap') return GO_WORDS.cap
  return null
}

/**
 * What the page does about the microphone, each time the state moves (`armed`: the page has seen
 * the mic muted for On the go in this call). In On the go the mic is muted except while the big
 * button has it on (held or latched), so: not armed yet → 'mute' it (Live starts unmuted), or 'arm'
 * once it reads muted; armed, and the mic reads open with nothing held → somebody unmuted it around
 * the page (the composer's Mute in the chat view): 'to-open', switch to Open mic, which is what an
 * open mic is. (The call notification's Mute/Unmute and the M key do not come here: goMuteStep.)
 * Nothing while held, in Open mic, or off.
 */
export function holdMicStep(i: { mode: CallMic; liveOn: boolean; micMuted: boolean; held: boolean; armed: boolean }): 'mute' | 'arm' | 'to-open' | null {
  if (!i.liveOn || i.mode !== 'go' || i.held) return null
  if (!i.armed) return i.micMuted ? 'arm' : 'mute'
  return i.micMuted ? null : 'to-open'
}

/**
 * A Mute or Unmute from outside the big button in On the go (the app's call notification, the M
 * key): it is that button's tap. `want` is what was asked: true = mute, false = unmute, undefined =
 * toggle. The mic is "on" exactly while the button has it (held or latched).
 *   Unmute with the mic off → 'latch' (live.latch(): on, as a tap turns it on; the call stays On
 *     the go, nothing switches to Open mic).
 *   Mute with the mic on → 'send' (live.release(): what was said is SENT and the mic goes back to
 *     muted, as the next tap does. Never dropped: a mute that threw speech away would lose it
 *     silently, with nothing on the phone's notification to say so).
 *   Anything else is already so → 'none'.
 */
export function goMuteStep(i: { want: boolean | undefined; held: boolean }): 'latch' | 'send' | 'none' {
  const wantOn = i.want === undefined ? !i.held : !i.want
  if (wantOn && !i.held) return 'latch'
  if (!wantOn && i.held) return 'send'
  return 'none'
}

/** What of the talk SDK routeCallMute uses (sdk.getState / sdk.live). */
export interface CallMuteSdk {
  getState(): { live: { on: boolean; held: boolean; micMuted: boolean } }
  live: { mute(on?: boolean): Promise<boolean>; latch(): Promise<boolean>; release(): Promise<boolean> }
}

/**
 * Carry out a Mute / Unmute from outside the call screen's buttons (the app's call notification,
 * the M key): Open mic, or no call, is Live's own mute; On the go is the big mic's tap
 * (goMuteStep: latch, or send). Resolves to whether the mic reads muted afterwards (a sent turn's
 * short tail still reads open: the change after it is told by itself).
 */
export async function routeCallMute(sdk: CallMuteSdk, mode: CallMic, on?: boolean): Promise<boolean> {
  const l = sdk.getState().live
  if (mode !== 'go' || !l.on) return sdk.live.mute(on)
  const step = goMuteStep({ want: on, held: l.held })
  if (step === 'latch') await sdk.live.latch()
  else if (step === 'send') await sdk.live.release()
  return sdk.getState().live.micMuted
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
  /** Speak replies is on (opt-in for chat, off by default). */
  speakReplies: boolean
  /** Full screen is on now. */
  full: boolean
}

/**
 * What the menu holds, top to bottom. Settings is first: it is where Restart lives. A bot on
 * another computer (`bot@host`) gets only Bot page (its chat with Telegram, mail and schedules,
 * fetched through this computer: views/RemoteBotPage.tsx); its Settings, Details and Terminal are
 * that computer's.
 */
export function talkMenu(i: TalkMenuInput): TalkMenuEntry[] {
  const out: TalkMenuEntry[] = []
  if (i.bot && i.bot.includes('@')) {
    out.push({ kind: 'link', id: 'page', label: 'Agent page', href: botTabHref(i.bot, 'chat'), section: 'bot' })
  } else if (i.bot) {
    // Settings has a row of its own; the rest of the bot's tabs fold under Details.
    const rest = detailsMenu(i.bot).filter(m => m.label !== 'Settings')
    out.push({ kind: 'link', id: 'settings', label: 'Settings', href: botTabHref(i.bot, 'settings'), section: 'bot' })
    out.push({ kind: 'link', id: 'page', label: 'Agent page', href: botTabHref(i.bot, 'chat'), section: 'bot' })
    out.push({ kind: 'group', id: 'details', label: 'Details', items: rest, section: 'bot' })
    out.push({ kind: 'link', id: 'terminal', label: 'Terminal', href: `/terminal?bot=${encodeURIComponent(i.bot)}`, section: 'bot' })
  }
  out.push({ kind: 'toggle', id: 'speak', label: 'Speak replies', on: i.speakReplies, section: 'here' })
  out.push({ kind: 'action', id: 'full', label: i.full ? 'Exit full screen' : 'Full screen', section: 'here' })
  return out
}
