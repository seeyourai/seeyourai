// The Talk chat view's decisions (src/ui/talk-chat.ts): the composer's one round button, the
// header's quiet line, the ⋮ menu, when "Stop speaking" shows, and the message box's height.

import { describe, expect, test } from 'bun:test'
import { autoCallFailed, autoCallStep, callButton, CALL_MIC_WORDS, CALLING, callCaption, callControls, callStatus, callTop, talkScreen, composerButton, fieldHeight, headerStatus, HOLD_WARN_MS, HOLD_WORDS, holdButtonWord, holdHint, holdMicStep, MAX_FIELD_LINES, readCallMic, showStopSpeaking, talkMenu, type TalkLook } from '../src/ui/talk-chat.ts'

describe('composerButton: the microphone or Send', () => {
  test('empty and nothing attached: the microphone', () => {
    expect(composerButton({ text: '', staged: 0, mic: true })).toBe('mic')
    expect(composerButton({ text: '   \n ', staged: 0, mic: true })).toBe('mic')
  })
  test('text, or an attachment: Send', () => {
    expect(composerButton({ text: 'hi', staged: 0, mic: true })).toBe('send')
    expect(composerButton({ text: '', staged: 1, mic: true })).toBe('send')
    expect(composerButton({ text: 'hi', staged: 2, mic: true })).toBe('send')
  })
  test('a composer with no microphone always shows Send', () => {
    expect(composerButton({ text: '', staged: 0, mic: false })).toBe('send')
  })
})

describe('fieldHeight: one line, growing to five', () => {
  const line = 20
  const padding = 18
  const h = (lines: number) => fieldHeight({ content: lines * line + padding, line, padding })
  test('an empty box is one line tall', () => {
    expect(fieldHeight({ content: 0, line, padding })).toBe(line + padding)
    expect(h(1)).toBe(38)
  })
  test('it grows a line at a time', () => {
    expect(h(2)).toBe(58)
    expect(h(4)).toBe(98)
  })
  test('and stops at five lines', () => {
    expect(h(MAX_FIELD_LINES)).toBe(MAX_FIELD_LINES * line + padding)
    expect(h(12)).toBe(MAX_FIELD_LINES * line + padding)
  })
})

const look = (o: Partial<TalkLook> = {}): TalkLook => ({ phase: 'idle', speaking: false, live: { on: false, phase: 'off', micMuted: false }, ...o })

describe('headerStatus: the line under the name', () => {
  test('nothing to say while idle: the model shows instead', () => {
    expect(headerStatus(look())).toBeNull()
    expect(headerStatus(look({ phase: 'error' }))).toBeNull()
  })
  test('holding, then waiting, then speaking', () => {
    expect(headerStatus(look({ phase: 'recording' }))).toBe('Listening…')
    expect(headerStatus(look({ phase: 'transcribing' }))).toBe('Thinking…')
    expect(headerStatus(look({ phase: 'waiting' }))).toBe('Thinking…')
    expect(headerStatus(look({ phase: 'speaking' }))).toBe('Speaking…')
    expect(headerStatus(look({ speaking: true }))).toBe('Speaking…')
  })
  test('live talk follows its own phase, and says when the mic is muted', () => {
    const on = (phase: string, micMuted = false) => look({ live: { on: true, phase, micMuted } })
    expect(headerStatus(on('listening'))).toBe('Listening…')
    expect(headerStatus(on('hearing'))).toBe('Listening…')
    expect(headerStatus(on('busy'))).toBe('Thinking…')
    expect(headerStatus(on('speaking'))).toBe('Speaking…')
    expect(headerStatus(on('listening', true))).toBe('Mic muted')
  })
})

describe('showStopSpeaking', () => {
  test('on while a reply is spoken, off otherwise', () => {
    expect(showStopSpeaking({ speaking: true, phase: 'speaking' })).toBe(true)
    expect(showStopSpeaking({ speaking: false, phase: 'speaking' })).toBe(true)
    expect(showStopSpeaking({ speaking: true, phase: 'idle' })).toBe(true)
    expect(showStopSpeaking({ speaking: false, phase: 'idle' })).toBe(false)
    expect(showStopSpeaking({ speaking: false, phase: 'waiting' })).toBe(false)
  })
})

describe('talkMenu: what the ⋮ holds', () => {
  const base = { bot: 'helperbot', speakReplies: true, full: false }
  const ids = (e: ReturnType<typeof talkMenu>) => e.map(x => x.id)

  test('a bot on this computer: Settings first, then its page, Details, Terminal, then this page', () => {
    expect(ids(talkMenu(base))).toEqual(['settings', 'page', 'details', 'terminal', 'speak', 'full'])
  })
  test('where each row goes', () => {
    const m = talkMenu({ ...base, bot: 'helper bot' })
    const link = (id: string) => (m.find(x => x.id === id) as { href: string }).href
    expect(link('settings')).toBe('/bot/helper%20bot/settings')
    expect(link('page')).toBe('/bot/helper%20bot')
    expect(link('terminal')).toBe('/terminal?bot=helper%20bot')
  })
  test('Details folds the bot\'s other tabs; Settings is not repeated', () => {
    const d = talkMenu(base).find(x => x.id === 'details')
    expect(d?.kind).toBe('group')
    if (d?.kind !== 'group') throw new Error('no group')
    expect(d.items.map(i => i.label)).toEqual(['Activity', 'Usage', 'Schedules', 'Memory'])
  })
  test('a bot on another computer has none of the bot rows', () => {
    expect(ids(talkMenu({ ...base, bot: 'helperbot@other' }))).toEqual(['speak', 'full'])
    expect(ids(talkMenu({ ...base, bot: null }))).toEqual(['speak', 'full'])
  })
  test('Speak replies shows its state', () => {
    const t = (on: boolean) => talkMenu({ ...base, speakReplies: on }).find(x => x.id === 'speak')
    expect(t(true)).toMatchObject({ kind: 'toggle', label: 'Speak replies', on: true })
    expect(t(false)).toMatchObject({ on: false })
  })
  test('full screen says what a tap does now; Live is the Call button, not a row', () => {
    expect(talkMenu(base).find(x => x.id === 'full')).toMatchObject({ label: 'Full screen' })
    expect(talkMenu({ ...base, full: true }).find(x => x.id === 'full')).toMatchObject({ label: 'Exit full screen' })
    expect(talkMenu(base).map(x => x.label).join(' ')).not.toMatch(/live/i)
  })
})

describe('callButton: the header\'s one-tap Live', () => {
  const base = { liveOn: false, canLive: true }
  test('Call starts it, End call ends it', () => {
    expect(callButton(base)).toEqual({ label: 'Call', on: false, disabled: false })
    expect(callButton({ ...base, liveOn: true })).toEqual({ label: 'End call', on: true, disabled: false })
  })
  test('it is shown but off when Live cannot start; ending is never blocked', () => {
    expect(callButton({ ...base, liveBlocked: true })).toEqual({ label: 'Call', on: false, disabled: true })
    expect(callButton({ ...base, liveOn: true, liveBlocked: true })).toMatchObject({ label: 'End call', disabled: false })
  })
  test('a page that may not start Live has no button', () => {
    expect(callButton({ ...base, canLive: false })).toBeNull()
    expect(callButton({ liveOn: true, canLive: false })).toBeNull()
  })
})

describe('autoCallFailed: a refused start from Home is said, never silent', () => {
  test('says why when there is a reason, and how to try again', () => {
    expect(autoCallFailed(new Error('busy with the last question'))).toBe('The call did not start: busy with the last question. Tap Call to try again.')
    expect(autoCallFailed('nope')).toBe('The call did not start. Tap Call to try again.')
    expect(autoCallFailed(new Error(''))).toBe('The call did not start. Tap Call to try again.')
  })
})

describe('autoCallStep: Call from Home starts Live once', () => {
  const base = { marker: true, ready: true, canLive: true, liveOn: false, liveBlocked: false, alreadyDone: false }
  test('with the marker and a Call that would be enabled, it starts', () => {
    expect(autoCallStep(base)).toBe('start')
  })
  test('no marker: nothing; not ready: wait (the marker stays)', () => {
    expect(autoCallStep({ ...base, marker: false })).toBe('none')
    expect(autoCallStep({ ...base, ready: false })).toBe('wait')
  })
  test('where the header Call is off or absent, the marker is only dropped', () => {
    expect(autoCallStep({ ...base, liveBlocked: true })).toBe('drop')
    expect(autoCallStep({ ...base, canLive: false })).toBe('drop')
  })
  test('a call already on, or already handled for this bot, is never started again', () => {
    expect(autoCallStep({ ...base, liveOn: true })).toBe('drop')
    expect(autoCallStep({ ...base, alreadyDone: true })).toBe('drop')
    expect(autoCallStep({ ...base, alreadyDone: true, ready: false })).toBe('drop')
  })
})

describe('the call screen: when, its top line, its caption', () => {
  test('the call screen while Live is on, the page while it is off or Chat is open', () => {
    expect(talkScreen({ liveOn: true, chatInCall: false })).toBe('call')
    expect(talkScreen({ liveOn: true, chatInCall: true })).toBe('page')
    expect(talkScreen({ liveOn: false, chatInCall: false })).toBe('page')
    expect(talkScreen({ liveOn: false, chatInCall: true })).toBe('page')
  })
  test('"Calling…" while Live opens, then the running time', () => {
    expect(callTop('opening')).toBe('calling')
    for (const p of ['listening', 'hearing', 'busy', 'speaking', 'paused']) expect(callTop(p)).toBe('timer')
    expect(CALLING).toBe('Calling…')
  })
  test('the caption: the last line with words in it, cleaned, and whose', () => {
    const id = (t: string) => t.trim()
    expect(callCaption([], id)).toBeNull()
    // ('in' is to the bot, what I said; 'out' is the bot's.)
    expect(callCaption([{ direction: 'in', text: 'hello' }, { direction: 'out', text: 'Hi there' }], id)).toEqual({ from: 'bot', text: 'Hi there' })
    expect(callCaption([{ direction: 'out', text: 'Hi' }, { direction: 'in', text: 'remind me' }], id)).toEqual({ from: 'me', text: 'remind me' })
    // A line that cleans to nothing is skipped.
    expect(callCaption([{ direction: 'out', text: 'Hi' }, { direction: 'in', text: '[attached image: x.png]' }], t => t.replace(/\[attached[^\]]*\]/, '').trim())).toEqual({ from: 'bot', text: 'Hi' })
  })
})

describe('the call screen\'s microphone: Open mic / Hold to talk', () => {
  test('remembered as a string; anything but "hold" is Open mic, the default', () => {
    expect(readCallMic('hold')).toBe('hold')
    expect(readCallMic('open')).toBe('open')
    expect(readCallMic(null)).toBe('open')
    expect(readCallMic('HOLD')).toBe('open')
    expect(CALL_MIC_WORDS).toEqual({ open: 'Open mic', hold: 'Hold to talk' })
  })
  test('controls: Mute in Open mic; the big hold button replaces it in Hold mode', () => {
    expect(callControls('open')).toEqual({ mute: true, hold: false })
    expect(callControls('hold')).toEqual({ mute: false, hold: true })
  })
  test('the line under the name', () => {
    const base = { calling: false, muted: false, held: false, mutedWord: 'Muted' }
    const at = (look: string) => ({ look, word: `<${look}>` })
    // Open mic: the kit's words, "Muted" where it would listen.
    expect(callStatus({ ...base, mode: 'open', ...at('listening') })).toBe('<listening>')
    expect(callStatus({ ...base, mode: 'open', muted: true, ...at('hearing') })).toBe('Muted')
    expect(callStatus({ ...base, mode: 'open', muted: true, ...at('speaking') })).toBe('<speaking>')
    // Hold: "Hold to talk" at rest (muted by design), "Listening… let go to send" while held, then the usual.
    expect(callStatus({ ...base, mode: 'hold', muted: true, ...at('listening') })).toBe('Hold to talk')
    expect(callStatus({ ...base, mode: 'hold', held: true, ...at('listening') })).toBe('Listening… let go to send')
    expect(callStatus({ ...base, mode: 'hold', held: true, ...at('hearing') })).toBe(HOLD_WORDS.held)
    expect(callStatus({ ...base, mode: 'hold', ...at('thinking') })).toBe('<thinking>')
    expect(callStatus({ ...base, mode: 'hold', ...at('speaking') })).toBe('<speaking>')
    // Still calling: nothing, either way.
    expect(callStatus({ ...base, calling: true, mode: 'hold', ...at('opening') })).toBe('')
  })
  test('the hold button says what holding does now', () => {
    expect(holdButtonWord({ held: false, livePhase: 'listening' })).toBe('Hold to talk')
    expect(holdButtonWord({ held: true, livePhase: 'hearing' })).toBe('Let go to send')
    expect(holdButtonWord({ held: false, livePhase: 'speaking' })).toBe('Hold to interrupt')
  })
  test('hints: a tap, nothing heard, the limit, a refused press, and the warning near the limit', () => {
    const base = { held: false, holdEnd: null, refused: false, livePhase: 'listening', leftMs: null, maxMs: 300_000 }
    expect(holdHint(base)).toBeNull()
    expect(holdHint({ ...base, holdEnd: 'tap' })).toBe('Hold while you speak')
    expect(holdHint({ ...base, holdEnd: 'empty' })).toBe(HOLD_WORDS.empty)
    expect(holdHint({ ...base, holdEnd: 'cap', livePhase: 'busy' })).toBe(HOLD_WORDS.cap)
    expect(holdHint({ ...base, holdEnd: 'sent', livePhase: 'busy' })).toBeNull()
    expect(holdHint({ ...base, holdEnd: 'tap', livePhase: 'speaking' })).toBeNull() // the answer has the floor
    expect(holdHint({ ...base, refused: true, livePhase: 'busy' })).toBe(HOLD_WORDS.refused)
    // Held: quiet until HOLD_WARN_MS before the limit, then the seconds left.
    expect(holdHint({ ...base, held: true, leftMs: 60_000 })).toBeNull()
    expect(holdHint({ ...base, held: true, leftMs: HOLD_WARN_MS })).toBe('Sending in 15 s: one turn holds 5 minutes at most')
    expect(holdHint({ ...base, held: true, leftMs: 2_100 })).toBe('Sending in 3 s: one turn holds 5 minutes at most')
    expect(holdHint({ ...base, held: true, leftMs: -50 })).toContain('Sending in 0 s')
  })
  test('the mic in Hold mode: muted as the call starts, armed once it reads muted, and an unmute with no hold is Open mic', () => {
    const base = { mode: 'hold' as const, liveOn: true, micMuted: false, held: false, armed: false }
    expect(holdMicStep(base)).toBe('mute')
    expect(holdMicStep({ ...base, micMuted: true })).toBe('arm')
    expect(holdMicStep({ ...base, micMuted: true, armed: true })).toBeNull()
    // Held: the mic is open on purpose; nothing to do (and never a mute that would drop the hold).
    expect(holdMicStep({ ...base, held: true, armed: true })).toBeNull()
    expect(holdMicStep({ ...base, held: true })).toBeNull()
    // Armed, open, no hold: the notification's Unmute (or M): back to Open mic.
    expect(holdMicStep({ ...base, armed: true })).toBe('to-open')
    // Open mic, or no call: nothing.
    expect(holdMicStep({ ...base, mode: 'open' })).toBeNull()
    expect(holdMicStep({ ...base, liveOn: false })).toBeNull()
  })
})
