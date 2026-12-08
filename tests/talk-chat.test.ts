// The Talk chat view's decisions (src/ui/talk-chat.ts): the composer's one round button, the
// header's quiet line, the ⋮ menu, when "Stop speaking" shows, and the message box's height.

import { describe, expect, test } from 'bun:test'
import { autoCallFailed, autoCallStep, callButton, CALL_LAYOUT_KEY, CALL_MIC_WORDS, CALLING, callCaption, callPlace, captionAtEnd, callControls, callStatus, callTop, talkScreen, composerButton, fieldHeight, GO_WORDS, goButtonWords, goHint, goMic, goMuteStep, headerStatus, HOLD_WARN_MS, holdMicStep, readCallLayout, routeCallMute, MAX_FIELD_LINES, readCallMic, showStopSpeaking, talkMenu, type TalkLook } from '../src/ui/talk-chat.ts'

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

describe('fieldHeight: one line, growing to six', () => {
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
  test('and stops at six lines', () => {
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
  test('a bot on another computer: only its page (Settings, Details and Terminal are that computer\'s)', () => {
    const m = talkMenu({ ...base, bot: 'helperbot@demo-mac' })
    expect(ids(m)).toEqual(['page', 'speak', 'full'])
    expect(m[0]).toMatchObject({ kind: 'link', label: 'Agent page', href: '/bot/helperbot%40demo-mac', section: 'bot' })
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
  test('Open mic is the chat; the full-screen page is only On the go, until its Chat button', () => {
    expect(callPlace({ liveOn: true, mode: 'open', chatInCall: false })).toBe('chat')
    expect(callPlace({ liveOn: true, mode: 'go', chatInCall: true })).toBe('chat')
    expect(callPlace({ liveOn: true, mode: 'go', chatInCall: false })).toBe('go')
    expect(callPlace({ liveOn: false, mode: 'open', chatInCall: false })).toBe('page')
    expect(callPlace({ liveOn: false, mode: 'go', chatInCall: false })).toBe('page')
    // (talkScreen is the full-screen page: On the go only. Open mic, the default, is not it.)
    expect(talkScreen({ liveOn: true, chatInCall: false })).toBe('page')
    expect(talkScreen({ liveOn: true, chatInCall: false, mode: 'go' })).toBe('call')
    expect(talkScreen({ liveOn: true, chatInCall: true, mode: 'go' })).toBe('page')
    expect(talkScreen({ liveOn: false, chatInCall: false })).toBe('page')
  })
  test('the avatar is a circle unless this browser stored the tile, and the key is its own', () => {
    expect(readCallLayout(null)).toBe('circle')
    expect(readCallLayout(undefined)).toBe('circle')
    expect(readCallLayout('circle')).toBe('circle')
    expect(readCallLayout('nope')).toBe('circle')
    expect(readCallLayout('tile')).toBe('tile')
    expect(CALL_LAYOUT_KEY).toBe('sya:talk-call-layout')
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
  test('the caption follows new words only while the reader is at the bottom', () => {
    expect(captionAtEnd(0, 100, 100)).toBe(true) // the whole reply fits
    expect(captionAtEnd(100, 200, 100)).toBe(true) // scrolled to the newest words
    expect(captionAtEnd(92, 200, 100)).toBe(true) // 8px of slack
    expect(captionAtEnd(91, 200, 100)).toBe(false)
    expect(captionAtEnd(0, 400, 100)).toBe(false) // scrolled up to read
  })
})

describe('the call screen\'s microphone: Open mic / On the go', () => {
  test('remembered as a string: "go" is On the go, and so is the earlier Hold to talk\'s "hold"; anything else is Open mic', () => {
    expect(readCallMic('go')).toBe('go')
    expect(readCallMic('hold')).toBe('go') // chose Hold to talk before: lands in On the go
    expect(readCallMic('open')).toBe('open')
    expect(readCallMic(null)).toBe('open')
    expect(readCallMic(undefined)).toBe('open')
    expect(readCallMic('HOLD')).toBe('open')
    expect(CALL_MIC_WORDS).toEqual({ open: 'Open mic', go: 'On the go' })
  })
  test('controls: Mute in Open mic; the very big mic replaces it in On the go', () => {
    expect(callControls('open')).toEqual({ mute: true, bigMic: false })
    expect(callControls('go')).toEqual({ mute: false, bigMic: true })
  })
  test('where the big mic has the microphone: off, latched (a tap), held', () => {
    expect(goMic({ held: false, latched: false })).toBe('off')
    expect(goMic({ held: false, latched: true })).toBe('off') // (latched means nothing without a hold)
    expect(goMic({ held: true, latched: true })).toBe('latched')
    expect(goMic({ held: true, latched: false })).toBe('held')
  })
  test('the line under the name', () => {
    const base = { calling: false, muted: false, mic: 'off' as const, mutedWord: 'Muted' }
    const at = (look: string) => ({ look, word: `<${look}>` })
    // Open mic: the kit's words, "Muted" where it would listen.
    expect(callStatus({ ...base, mode: 'open', ...at('listening') })).toBe('<listening>')
    expect(callStatus({ ...base, mode: 'open', muted: true, ...at('hearing') })).toBe('Muted')
    expect(callStatus({ ...base, mode: 'open', muted: true, ...at('speaking') })).toBe('<speaking>')
    // On the go: "Tap or hold to talk" at rest, the mic's own line while on, then Thinking… / Speaking as ever.
    expect(callStatus({ ...base, mode: 'go', ...at('listening') })).toBe('Tap or hold to talk')
    expect(callStatus({ ...base, mode: 'go', mic: 'latched', ...at('listening') })).toBe('Listening… tap to send')
    expect(callStatus({ ...base, mode: 'go', mic: 'latched', ...at('hearing') })).toBe(GO_WORDS.latched)
    expect(callStatus({ ...base, mode: 'go', mic: 'held', ...at('hearing') })).toBe('Listening… let go to send')
    expect(callStatus({ ...base, mode: 'go', ...at('thinking') })).toBe('<thinking>')
    expect(callStatus({ ...base, mode: 'go', ...at('speaking') })).toBe('<speaking>')
    // Still calling: nothing, either way.
    expect(callStatus({ ...base, calling: true, mode: 'go', ...at('opening') })).toBe('')
  })
  test('the big mic says whether the mic is live, and what a press does now', () => {
    expect(goButtonWords({ mic: 'off', livePhase: 'listening' })).toEqual({ main: 'Mic off', sub: 'tap to talk', label: 'Mic off, tap to talk' })
    expect(goButtonWords({ mic: 'off', livePhase: 'speaking' })).toEqual({ main: 'Mic off', sub: 'tap to interrupt', label: 'Mic off, tap to interrupt' })
    expect(goButtonWords({ mic: 'latched', livePhase: 'hearing' })).toEqual({ main: 'Mic on', sub: 'tap to send', label: 'Mic on, tap to send' })
    expect(goButtonWords({ mic: 'held', livePhase: 'hearing' })).toEqual({ main: 'Mic on', sub: 'Let go to send', label: 'Mic on, let go to send' })
  })
  test('hints: nothing heard, the limit, a refused press, and the warning near the limit (held or latched alike)', () => {
    const base = { held: false, holdEnd: null, refused: false, livePhase: 'listening', leftMs: null, maxMs: 900_000 }
    expect(goHint(base)).toBeNull()
    expect(goHint({ ...base, holdEnd: 'tap' })).toBeNull() // a quick tap turns the mic on: not a mistake
    expect(goHint({ ...base, holdEnd: 'empty' })).toBe(GO_WORDS.empty)
    expect(goHint({ ...base, holdEnd: 'cap', livePhase: 'busy' })).toBe(GO_WORDS.cap)
    expect(goHint({ ...base, holdEnd: 'sent', livePhase: 'busy' })).toBeNull()
    expect(goHint({ ...base, holdEnd: 'empty', livePhase: 'speaking' })).toBeNull() // the answer has the floor
    expect(goHint({ ...base, refused: true, livePhase: 'busy' })).toBe('Still thinking. Tap again when it answers')
    // On: quiet until HOLD_WARN_MS before the limit, then the seconds left.
    expect(goHint({ ...base, held: true, leftMs: 5 * 60_000 })).toBeNull() // a long ramble is not nagged
    expect(goHint({ ...base, held: true, leftMs: HOLD_WARN_MS + 1 })).toBeNull()
    expect(goHint({ ...base, held: true, leftMs: HOLD_WARN_MS })).toBe('Sending in 60 s: one turn holds 15 minutes at most')
    expect(goHint({ ...base, held: true, leftMs: 2_100 })).toBe('Sending in 3 s: one turn holds 15 minutes at most')
    expect(goHint({ ...base, held: true, leftMs: -50 })).toContain('Sending in 0 s')
  })
  test('the mic in On the go: muted as the call starts, armed once it reads muted, and an unmute from elsewhere with nothing held is Open mic', () => {
    const base = { mode: 'go' as const, liveOn: true, micMuted: false, held: false, armed: false }
    expect(holdMicStep(base)).toBe('mute')
    expect(holdMicStep({ ...base, micMuted: true })).toBe('arm')
    expect(holdMicStep({ ...base, micMuted: true, armed: true })).toBeNull()
    // Held or latched (both are `held`): the mic is open on purpose; nothing to do (never a mute that would drop it).
    expect(holdMicStep({ ...base, held: true, armed: true })).toBeNull()
    expect(holdMicStep({ ...base, held: true })).toBeNull()
    // Armed, open, nothing held (the chat view's Mute): back to Open mic.
    expect(holdMicStep({ ...base, armed: true })).toBe('to-open')
    // Open mic, or no call: nothing.
    expect(holdMicStep({ ...base, mode: 'open' })).toBeNull()
    expect(holdMicStep({ ...base, liveOn: false })).toBeNull()
  })
  test('the notification\'s Mute / Unmute (and M) in On the go are the big mic\'s tap: Unmute latches, Mute sends, never drops', () => {
    // Mic off (nothing held).
    expect(goMuteStep({ want: false, held: false })).toBe('latch')
    expect(goMuteStep({ want: undefined, held: false })).toBe('latch') // a toggle
    expect(goMuteStep({ want: true, held: false })).toBe('none') // already muted
    // Mic on (latched or held).
    expect(goMuteStep({ want: true, held: true })).toBe('send')
    expect(goMuteStep({ want: undefined, held: true })).toBe('send')
    expect(goMuteStep({ want: false, held: true })).toBe('none') // already on
  })
  test('routeCallMute: On the go turns an Unmute into latch() and a Mute into release() (sent, not dropped); Open mic or no call is live.mute', async () => {
    const fake = (live: { on: boolean; held: boolean; micMuted: boolean }) => {
      const log: string[] = []
      const st = { live: { ...live } }
      return {
        log,
        sdk: {
          getState: () => st,
          live: {
            mute: async (on?: boolean) => { log.push(`mute ${on}`); st.live.micMuted = on ?? !st.live.micMuted; return st.live.micMuted },
            latch: async () => { log.push('latch'); st.live = { ...st.live, held: true, micMuted: false }; return true },
            release: async () => { log.push('release'); return true }, // (the tail: still open for a moment)
          },
        },
      }
    }
    const off = fake({ on: true, held: false, micMuted: true })
    expect(await routeCallMute(off.sdk, 'go', false)).toBe(false)
    expect(off.log).toEqual(['latch'])
    const toggled = fake({ on: true, held: false, micMuted: true })
    await routeCallMute(toggled.sdk, 'go')
    expect(toggled.log).toEqual(['latch'])
    const on = fake({ on: true, held: true, micMuted: false })
    await routeCallMute(on.sdk, 'go', true)
    expect(on.log).toEqual(['release']) // never mute(true): that would drop what was said
    const already = fake({ on: true, held: false, micMuted: true })
    expect(await routeCallMute(already.sdk, 'go', true)).toBe(true)
    expect(already.log).toEqual([])
    const open = fake({ on: true, held: false, micMuted: false })
    await routeCallMute(open.sdk, 'open', true)
    expect(open.log).toEqual(['mute true'])
    const noCall = fake({ on: false, held: false, micMuted: false })
    await routeCallMute(noCall.sdk, 'go', true)
    expect(noCall.log).toEqual(['mute true'])
  })
})
