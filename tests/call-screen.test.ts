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
  return { sdk, state, log }
}

function props(o: { live?: Partial<LiveState>; speaker?: { on: boolean; available: boolean } | null; caption?: CallCaption | null } = {}) {
  const m = make(o.live)
  const p: Props = {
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
    expect(draw(props({ caption: null }).p)).not.toContain('line-clamp-2')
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
})
