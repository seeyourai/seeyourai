// A call drawn on the chat (src/ui/components/call-in-chat.tsx): the thread stays, the avatar is a
// circle or a tile, and the pill hangs up, mutes, expands, and offers Open mic / On the go.
// Rendered on the server, with the talk SDK's own fakes. Remembering the circle or the tile is
// readCallLayout (tests/talk-chat.test.ts); here the component shows the layout it was given and
// asks for the other one.

import { describe, expect, test } from 'bun:test'
import { createElement as h, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK, type LiveState, type SdkState } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'
import type { CallLayout } from '../src/ui/talk-chat.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type Props = Record<string, unknown>
const { CallInChat } = (await ui('components/call-in-chat.tsx')) as { CallInChat: (p: Props) => ReactElement }

function make(live: Partial<LiveState> = { on: true, phase: 'listening' }) {
  const clock = fakeClock()
  const { sdk } = createPageSDK({
    profile: 'owner', bot: 'helperbot', kv: memoryKV(), transport: fakeTransport().t, recorder: { ...fakeMic(clock).deps, meter: () => () => {} },
    speech: fakeSpeech().out, mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  const base = sdk.getState()
  const state: SdkState = { ...base, live: { ...base.live, startedAt: 0, ...live } }
  const log: string[] = []
  sdk.live.stop = async () => { log.push('stop') }
  sdk.live.mute = async () => { log.push('mute'); return true }
  return { sdk, state, log }
}

function props(o: { live?: Partial<LiveState>; speaker?: { on: boolean; available: boolean } | null; mic?: 'open' | 'go'; layout?: CallLayout; canvas?: ReactNode } = {}) {
  const m = make(o.live)
  const p: Props = {
    sdk: m.sdk, state: m.state, bot: 'helperbot', avatar: h('i', { className: 'face-here' }),
    speaker: o.speaker ?? null, onSpeaker: (on: boolean) => m.log.push(`speaker ${on}`),
    mic: o.mic ?? 'open', onMic: (v: string) => m.log.push(`mic ${v}`),
    layout: o.layout ?? 'circle', onLayout: (l: string) => m.log.push(`layout ${l}`),
    ...(o.canvas ? { canvas: o.canvas } : {}),
  }
  return { p, log: m.log }
}

const thread = h('div', { className: 'chat-thread' },
  h('p', { className: 'chat-bubble' }, 'pick up the parcel'),
  h('form', { className: 'chat-composer' }, 'Message'),
)
const draw = (p: Props) => renderToStaticMarkup(h(CallInChat, { ...p, children: thread }))

function tree(p: Props): ReactElement {
  let got: ReactElement | null = null
  const Probe = () => { got = CallInChat({ ...p, children: thread }); return got }
  renderToStaticMarkup(h(Probe))
  return got!
}
function findProp(n: ReactNode, key: string, value: string): ReactElement<Props> | null {
  if (Array.isArray(n)) { for (const c of n) { const f = findProp(c, key, value); if (f) return f } return null }
  if (!isValidElement(n)) return null
  const el = n as ReactElement<Props>
  if (el.props[key] === value) return el
  return findProp(el.props.children as ReactNode, key, value)
}
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('a call on the chat', () => {
  test('the thread stays, with the avatar as a circle and the pill: hang up, mute, expand, and the mic choice', () => {
    const html = draw(props().p)
    expect(html).toContain('data-testid="call-in-chat"')
    expect(html).toContain('data-layout="circle"')
    expect(html).toContain('aria-label="Call with helperbot"')
    expect(html).not.toContain('role="dialog"')
    expect(html).toContain('face-here')
    expect(html).toContain('size-28')
    expect(html).toContain('desk:size-36')
    // The rail is in the header band, above the thread. The list is not narrowed or pushed aside for it.
    expect(html.indexOf('data-testid="call-pill"')).toBeLessThan(html.indexOf('pick up the parcel'))
    expect(html).not.toContain('pr-24')
    expect(html).not.toContain('[&_.chat-scroll]:mt-')
    expect(html).not.toContain('[&_.chat-scroll]:pr-')
    // The conversation is still the page: the message and the composer are in the markup.
    expect(html.indexOf('data-testid="call-in-chat"')).toBeLessThan(html.indexOf('pick up the parcel'))
    expect(html).toContain('chat-composer')
    expect(words(html)).toContain('pick up the parcel')
    expect(html).toContain('role="timer"')
    expect(words(html)).toContain('Listening')
    expect(html).toContain('data-testid="call-hangup"')
    expect(html).toContain('aria-label="End call"')
    expect(html).toContain('psdk-mute')
    expect(html).toContain('data-testid="call-expand"')
    expect(html).toContain('aria-label="Expand the avatar"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('role="radiogroup"')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Open mic</)
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*>On the go</)
    expect(html).not.toContain('data-testid="call-stage"')
  })

  test('expanded: a tile, the top 45% of a phone and a panel beside the chat on a wide screen', () => {
    const html = draw(props({ layout: 'tile' }).p)
    expect(html).toContain('data-layout="tile"')
    expect(html).toContain('data-testid="call-stage"')
    expect(html).toContain('h-[45dvh]')
    expect(html).toContain('desk:w-[min(42%,520px)]')
    expect(html).toContain('desk:min-h-[320px]')
    expect(html).toContain('aria-label="Shrink the avatar"')
    expect(html).toContain('aria-pressed="true"')
    // The list is not pushed down or narrowed: the tile is in the flow, above or beside it, and the rail is on the tile.
    expect(html).not.toContain('[&_.chat-scroll]:pt-')
    expect(html).not.toContain('pr-24')
    expect(html.indexOf('data-testid="call-stage"')).toBeLessThan(html.indexOf('data-testid="call-pill"'))
    expect(html.indexOf('data-testid="call-pill"')).toBeLessThan(html.indexOf('pick up the parcel'))
    expect(words(html)).toContain('pick up the parcel')
  })

  test('a canvas on the tile takes the avatar\'s place; the avatar is a small circle on it', () => {
    const html = draw(props({ layout: 'tile', canvas: h('div', { className: 'canvas-pane' }, 'shared screen') }).p)
    expect(html).toContain('canvas-pane')
    expect(words(html)).toContain('shared screen')
    expect(html).toContain('face-here')
    expect(html).toContain('size-16')
  })

  test('still calling: "Calling…" and no time yet', () => {
    const html = draw(props({ live: { on: true, phase: 'opening' } }).p)
    expect(words(html)).toContain('Calling…')
    expect(html).not.toContain('role="timer"')
  })

  test('muted: the banner, Mute pressed, and the muted look', () => {
    const html = draw(props({ live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).toContain('is-muted')
    expect(html).toContain('psdk-muted-banner')
    expect(html).toMatch(/psdk-mute[^"]* on"[^>]*aria-pressed="true"/)
  })

  test('On the go\'s chat has no Mute in the pill (the big mic is the other page)', () => {
    const html = draw(props({ mic: 'go', live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).not.toContain('psdk-mute')
    expect(html).not.toContain('is-muted')
    expect(html).not.toContain('psdk-muted-banner')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>On the go</)
  })

  test('the microphone menu opens beside the pill, not down over the thread', () => {
    const html = draw(props().p)
    expect(html).toContain('right-[calc(100%+6px)] bottom-0')
    expect(html).not.toContain('top-[calc(100%+6px)]')
  })

  test('Speaker is in the pill when the app can switch it, and absent otherwise', () => {
    expect(draw(props({ speaker: null }).p)).not.toContain('psdk-speaker')
    expect(draw(props({ speaker: { on: false, available: false } }).p)).not.toContain('psdk-speaker')
    const html = draw(props({ speaker: { on: true, available: true } }).p)
    const pill = html.slice(html.indexOf('data-testid="call-pill"'))
    expect(pill.indexOf('call-hangup')).toBeLessThan(pill.indexOf('psdk-mute'))
    expect(pill.indexOf('psdk-mute')).toBeLessThan(pill.indexOf('psdk-speaker'))
    expect(pill.indexOf('psdk-speaker')).toBeLessThan(pill.indexOf('call-expand'))
    expect(html).toContain('aria-pressed="true"')
  })

  test('End call ends Live; expand asks for the tile; shrink asks for the circle', async () => {
    const open = props()
    const end = findProp(tree(open.p), 'data-testid', 'call-hangup')!
    ;(end.props.onClick as () => void)()
    await Promise.resolve()
    expect(open.log).toEqual(['stop'])

    const grow = props()
    ;(findProp(tree(grow.p), 'data-testid', 'call-expand')!.props.onClick as () => void)()
    expect(grow.log).toEqual(['layout tile'])

    const shrink = props({ layout: 'tile' })
    ;(findProp(tree(shrink.p), 'data-testid', 'call-expand')!.props.onClick as () => void)()
    expect(shrink.log).toEqual(['layout circle'])

    const mic = props()
    // aria-checked is a boolean on the element, not the string the HTML shows.
    const radio = findProp(tree(mic.p), 'children', 'On the go')!
    expect(radio.props['aria-checked']).toBe(false)
    ;(radio.props.onClick as () => void)()
    expect(mic.log).toEqual(['mic go'])
  })

  test('tapping the Speaking… status indicator stops speech (sdk.hush) and Mute toggles live.mute', async () => {
    const sp = props({ live: { on: true, phase: 'speaking' } })
    const sdk = sp.p.sdk as { hush: () => Promise<void>; live: { mute: () => Promise<boolean> } }
    let hushed = 0
    sdk.hush = async () => { hushed++ }
    const status = findProp(tree(sp.p), 'data-testid', 'call-status')!
    expect(status.type).toBe('button')
    ;(status.props.onClick as () => void)()
    await Promise.resolve()
    expect(hushed).toBe(1)

    const html = draw(sp.p)
    expect(html).toContain('aria-label="Mute microphone"')
    expect(html).toContain('aria-pressed="false"')
    await sdk.live.mute()
    expect(sp.log).toEqual(['mute'])
  })
})
