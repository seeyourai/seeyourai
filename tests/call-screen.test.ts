// The Talk page's call screen (src/ui/components/call-screen.tsx): what it holds, which buttons are
// in its row, and what End call and Chat do. Rendered on the server, with the talk SDK's own fakes.

import { describe, expect, test } from 'bun:test'
import { createElement as h, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK, type LiveState, type SdkState } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'
import type { CallCaption } from '../src/ui/talk-chat.ts'

// Imported by a computed name: a browser file, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
type Props = Record<string, unknown>
const { CallScreen } = (await ui('components/call-screen.tsx')) as { CallScreen: (p: Props) => ReactElement }

function make(live: Partial<LiveState> = { on: true, phase: 'listening' }) {
  const clock = fakeClock()
  const { sdk } = createPageSDK({
    profile: 'owner', bot: 'helperbot', kv: memoryKV(), transport: fakeTransport().t, recorder: { ...fakeMic(clock).deps, meter: () => () => {} },
    speech: fakeSpeech().out, mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  const base = sdk.getState()
  const state: SdkState = { ...base, live: { ...base.live, startedAt: 0, ...live } }
  const log: string[] = []
  // (Spies over the SDK's own: End call must be live.stop, Chat must not be.)
  sdk.live.stop = async () => { log.push('stop') }
  sdk.live.mute = async () => { log.push('mute'); return true }
  sdk.live.latch = async () => { log.push('latch'); return true }
  sdk.live.release = async (o?: { send?: boolean; latch?: boolean }) => { log.push(`release${o ? ' ' + JSON.stringify(o) : ''}`); return true }
  return { sdk, state, log }
}

function props(o: { live?: Partial<LiveState>; speaker?: { on: boolean; available: boolean } | null; caption?: CallCaption | null; mic?: 'open' | 'go' } = {}) {
  const m = make(o.live)
  const p: Props = {
    ...(o.mic ? { mic: o.mic, onMic: (v: string) => m.log.push(`mic ${v}`) } : {}),
    sdk: m.sdk, state: m.state, bot: 'helperbot', avatar: h('i', { className: 'face-here' }),
    caption: o.caption === undefined ? { from: 'bot', text: 'Done. I will ping you at 4:00.' } : o.caption,
    speaker: o.speaker ?? null, onSpeaker: (on: boolean) => m.log.push(`speaker ${on}`), onChat: () => m.log.push('chat'),
  }
  return { p, log: m.log }
}

const draw = (p: Props) => renderToStaticMarkup(h(CallScreen, p))

/** The call screen's own element tree, as it rendered (its buttons' handlers can be called). */
function tree(p: Props): ReactElement {
  let got: ReactElement | null = null
  const Probe = () => { got = CallScreen(p); return got }
  renderToStaticMarkup(h(Probe))
  return got!
}
function find(n: ReactNode, cls: string): ReactElement<Props> | null {
  if (Array.isArray(n)) { for (const c of n) { const f = find(c, cls); if (f) return f } return null }
  if (!isValidElement(n)) return null
  const el = n as ReactElement<Props>
  if (typeof el.props.className === 'string' && el.props.className.split(/\s+/).includes(cls)) return el
  return find(el.props.children as ReactNode, cls)
}
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('the call screen', () => {
  test('a dialog: the time, the name large, what it is doing, the avatar, the caption, the row, End call', () => {
    const html = draw(props().p)
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-label="Call with helperbot"')
    expect(html).toContain('role="timer"')
    expect(html).toMatch(/<h2[^>]*>helperbot<\/h2>/)
    expect(words(html)).toContain('Listening')
    expect(html).toContain('face-here')
    expect(words(html)).toContain('Done. I will ping you at 4:00.')
    expect(words(html)).toContain('End call')
    // Real buttons, all of them.
    expect(html.match(/<button/g)?.length).toBe(3) // Mute, Chat, End call
    // No composer, no "Stop live talk", no "Mic is on … Stop" sign.
    expect(html).not.toContain('chat-composer')
    expect(html).not.toContain('Stop live talk')
    expect(html).not.toContain('psdk-sign')
  })

  test('still calling: "Calling…" and no time yet, and nothing under the name', () => {
    const html = draw(props({ live: { on: true, phase: 'opening' } }).p)
    expect(words(html)).toContain('Calling…')
    expect(html).not.toContain('role="timer"')
    expect(words(html)).not.toContain('Listening')
  })

  test('what I said last is marked as mine; no caption, no line', () => {
    expect(words(draw(props({ caption: { from: 'me', text: 'remind me at four' } }).p))).toContain('You: remind me at four')
    expect(draw(props({ caption: null }).p)).not.toContain('line-clamp')
  })

  test('Open mic shows a long caption whole, and it can scroll; On the go stays one line', () => {
    const long = 'The sample run on demo-host finished cleanly. '.repeat(12).trim()
    const open = draw(props({ caption: { from: 'bot', text: long } }).p)
    expect(words(open)).toContain(long)
    expect(open).not.toContain('line-clamp')
    expect(open).toContain('data-testid="call-caption"')
    expect(open).toContain('overflow-y-auto')
    expect(open).toContain('max-h-[40dvh]')
    const go = draw(props({ mic: 'go', caption: { from: 'bot', text: long }, live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(words(go)).toContain(long)
    expect(go).toMatch(/data-testid="call-caption"[^>]*line-clamp-1/)
    expect(go).not.toContain('overflow-y-auto')
    expect(go).not.toContain('max-h-[40dvh]')
  })

  test('muted: "Muted" under the name, the banner, and Mute pressed', () => {
    const html = draw(props({ live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).toContain('is-muted')
    expect(html).toContain('psdk-muted-banner')
    expect(html).toMatch(/psdk-mute psdk-round on"[^>]*aria-pressed="true"/)
  })

  test('Speaker: absent in a browser or an app that cannot switch it, there when the app can', () => {
    expect(draw(props({ speaker: null }).p)).not.toContain('psdk-speaker')
    expect(draw(props({ speaker: { on: false, available: false } }).p)).not.toContain('psdk-speaker')
    const html = draw(props({ speaker: { on: false, available: true } }).p)
    expect(html).toContain('psdk-speaker psdk-round')
    expect(html.match(/<button/g)?.length).toBe(4) // Mute, Speaker, Chat, End call
    // Mute, Speaker, Chat: in that order, in the one row.
    const row = html.slice(html.indexOf('call-row'))
    expect(row.indexOf('psdk-mute')).toBeLessThan(row.indexOf('psdk-speaker'))
    expect(row.indexOf('psdk-speaker')).toBeLessThan(row.indexOf('Chat'))
  })

  test('End call ends Live (sdk.live.stop)', async () => {
    const { p, log } = props()
    const end = find(tree(p), 'call-end')!
    expect(end.type).toBe('button')
    ;(end.props.onClick as () => void)()
    await Promise.resolve()
    expect(log).toEqual(['stop'])
  })

  test('Chat opens the conversation and Live goes on', async () => {
    const { p, log } = props()
    const chat = find(tree(p), 'psdk-round')!
    expect(chat.type).toBe('button')
    expect(chat.props['aria-label']).toBe('Chat: the whole conversation')
    ;(chat.props.onClick as () => void)()
    await Promise.resolve()
    expect(log).toEqual(['chat'])
  })

  test('the microphone switch: Open mic and On the go, quiet, the current one checked', () => {
    const html = draw(props({ mic: 'open' }).p)
    expect(html).toContain('role="radiogroup"')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Open mic</)
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*>On the go</)
    expect(html).toContain('psdk-mute') // Open mic keeps its Mute
    expect(html).not.toContain('call-go-mic')
  })

  test('On the go: the very big mic first, then Chat and a smaller End call in one row; no Mute, no Muted look though the mic is muted', () => {
    const html = draw(props({ mic: 'go', live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).not.toContain('psdk-mute')
    expect(html).toContain('call-go-mic')
    expect(html).not.toContain('is-muted')
    expect(html).not.toContain('psdk-muted-banner')
    expect(words(html)).toContain('Tap or hold to talk') // the line under the name
    expect(html.indexOf('call-go-mic')).toBeLessThan(html.indexOf('call-row'))
    const row = html.slice(html.indexOf('call-row'))
    expect(row.indexOf('call-end')).toBeLessThan(row.indexOf('Chat'))
    // A toggle button: off, and says so (large "Mic off", small "tap to talk").
    expect(html).toMatch(/data-testid="call-go-mic" aria-pressed="false" aria-label="Mic off, tap to talk"/)
    expect(words(html)).toContain('Mic off tap to talk')
    // The mic is taller than End call (clamp over 120px vs 56px), and End call is not full width here.
    expect(html).toMatch(/call-go-mic[^"]*h-\[clamp\(120px/)
    expect(html).toMatch(/call-end flex-1 max-w-\[180px\] h-14/)
    expect(html.match(/<button/g)?.length).toBe(5) // two in the switch, the mic, End call, Chat
  })

  test('On the go in the app: Speaker on the left of End call, Chat on the right', () => {
    const html = draw(props({ mic: 'go', speaker: { on: false, available: true }, live: { on: true, phase: 'listening', micMuted: true } }).p)
    const row = html.slice(html.indexOf('call-row'))
    expect(row.indexOf('psdk-speaker')).toBeLessThan(row.indexOf('call-end'))
    expect(row.indexOf('call-end')).toBeLessThan(row.indexOf('Chat'))
  })

  test('latched: "Listening… tap to send", the mic pressed and green, "Mic on · tap to send"', () => {
    const html = draw(props({ mic: 'go', live: { on: true, phase: 'hearing', held: true, latched: true, heldUntil: Date.now() + 120_000 } }).p)
    expect(words(html)).toContain('Listening… tap to send')
    expect(html).toMatch(/data-testid="call-go-mic" aria-pressed="true" aria-label="Mic on, tap to send"/)
    expect(html).toMatch(/call-go-mic[^"]*bg-ok/)
    expect(html).toContain('is-mic-on')
    expect(html).not.toContain('hold-hint')
  })

  test('held: "Listening… let go to send", the mic pressed, "Mic on · Let go to send"', () => {
    const html = draw(props({ mic: 'go', live: { on: true, phase: 'hearing', held: true, heldUntil: Date.now() + 120_000 } }).p)
    expect(words(html)).toContain('Listening… let go to send')
    expect(html).toMatch(/data-testid="call-go-mic" aria-pressed="true" aria-label="Mic on, let go to send"/)
  })

  test('on near its limit (held or latched): the warning; nothing heard: the hint; the bot speaking: tap to interrupt', () => {
    const near = draw(props({ mic: 'go', live: { on: true, phase: 'hearing', held: true, latched: true, heldUntil: Date.now() + 10_000 } }).p)
    expect(words(near)).toMatch(/Sending in (10|9) s/)
    const empty = draw(props({ mic: 'go', live: { on: true, phase: 'listening', micMuted: true, holdEnd: 'empty' } }).p)
    expect(words(empty)).toContain('hear anything. Tap or hold, then speak')
    const speaking = draw(props({ mic: 'go', live: { on: true, phase: 'speaking', micMuted: true } }).p)
    expect(speaking).toMatch(/aria-label="Mic off, tap to interrupt"/)
  })

  test('a screen reader\'s activation (a click with no pointer, detail 0) toggles: latch when off, release (send) when on; a pointer\'s click does nothing more', async () => {
    const off = props({ mic: 'go', live: { on: true, phase: 'listening', micMuted: true } })
    const btn = find(tree(off.p), 'call-go-mic')!
    ;(btn.props.onClick as (e: { detail: number }) => void)({ detail: 1 })
    ;(btn.props.onClick as (e: { detail: number }) => void)({ detail: 0 })
    await Promise.resolve()
    expect(off.log).toEqual(['latch'])
    const on = props({ mic: 'go', live: { on: true, phase: 'hearing', held: true, latched: true, heldUntil: Date.now() + 120_000 } })
    ;(find(tree(on.p), 'call-go-mic')!.props.onClick as (e: { detail: number }) => void)({ detail: 0 })
    await Promise.resolve()
    expect(on.log).toEqual(['release'])
  })

  test('the switch tells the page; switching does not stop the call', async () => {
    const { p, log } = props({ mic: 'open' })
    const t = tree(p)
    const group = find(t, 'call-mic')!
    const radios = (group.props.children as ReactElement<Props>[])
    ;(radios[1]!.props.onClick as () => void)()
    await Promise.resolve()
    expect(log).toEqual(['mic go'])
  })
})

describe('with a canvas up (a shared screen)', () => {
  test('the canvas takes the room, the bot is a small tile, and End call, Chat and the mic stay', () => {
    const { p } = props({ mic: 'go' })
    const html = draw({ ...p, canvas: h('section', { className: 'canvas-pane' }, 'shared') })
    expect(html).toContain('canvas-pane')
    expect(html).toContain('call-shared')
    expect(html).toContain('face-here')
    expect(html).toContain('call-end')
    expect(html).toContain('call-go-mic')
    expect(html).toContain('aria-label="Chat: the whole conversation"')
  })
  test('without one the screen is as it was', () => {
    expect(draw(props().p)).not.toContain('call-shared')
  })
})
