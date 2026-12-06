// The Talk chat view's decisions (src/ui/talk-chat.ts): the composer's one round button, the
// header's quiet line, the ⋮ menu, when "Stop speaking" shows, and the message box's height.

import { describe, expect, test } from 'bun:test'
import { autoCallFailed, autoCallStep, callButton, CALLING, callCaption, callTop, talkScreen, composerButton, fieldHeight, headerStatus, MAX_FIELD_LINES, showStopSpeaking, talkMenu, type TalkLook } from '../src/ui/talk-chat.ts'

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
