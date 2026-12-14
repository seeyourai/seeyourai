// A call drawn on the chat (src/ui/components/call-in-chat.tsx): the thread stays, the avatar is a
// circle or a tile with one line under it, and ONE bar (CallBar) above the composer interrupts,
// mutes, hangs up, expands, and offers Open mic / On the go. Rendered on the server, with the talk
// SDK's own fakes. Remembering the circle or the tile is readCallLayout (tests/talk-chat.test.ts);
// here the component shows the layout it was given and asks for the other one.

import { describe, expect, test } from 'bun:test'
import { createElement as h, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK, type LiveState, type SdkState } from '../packages/talk-sdk/src/browser/sdk.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'
import type { CallLayout } from '../src/ui/talk-chat.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type Props = Record<string, unknown>
const { CallBar, CallInChat } = (await ui('components/call-in-chat.tsx')) as { CallBar: (p: Props) => ReactElement; CallInChat: (p: Props) => ReactElement }

function make(live: Partial<LiveState> = { on: true, phase: 'listening' }, top: Partial<SdkState> = {}) {
  const clock = fakeClock()
  const { sdk } = createPageSDK({
    profile: 'owner', bot: 'helperbot', kv: memoryKV(), transport: fakeTransport().t, recorder: { ...fakeMic(clock).deps, meter: () => () => {} },
    speech: fakeSpeech().out, mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  const base = sdk.getState()
  const state: SdkState = { ...base, ...top, live: { ...base.live, startedAt: 0, ...live } }
  const log: string[] = []
  sdk.live.stop = async () => { log.push('stop') }
  sdk.live.mute = async () => { log.push('mute'); return true }
  sdk.hush = async () => { log.push('hush') }
  return { sdk, state, log }
}

function props(o: { live?: Partial<LiveState>; top?: Partial<SdkState>; speaker?: { on: boolean; available: boolean } | null; mic?: 'open' | 'go'; layout?: CallLayout; canvas?: ReactNode } = {}) {
  const m = make(o.live, o.top)
  const p: Props = {
    sdk: m.sdk, state: m.state, bot: 'helperbot', avatar: h('i', { className: 'face-here' }),
    speaker: o.speaker ?? null, onSpeaker: (on: boolean) => m.log.push(`speaker ${on}`),
    mic: o.mic ?? 'open', onMic: (v: string) => m.log.push(`mic ${v}`),
    layout: o.layout ?? 'circle', onLayout: (l: string) => m.log.push(`layout ${l}`),
    ...(o.canvas ? { canvas: o.canvas } : {}),
  }
  return { p, log: m.log }
}

/** The thread as TalkView gives it: the band first in the list, the bubbles, then the bar in the composer's note slot, then the box. */
const thread = (p: Props) => h('div', { className: 'chat-thread' },
  h('div', { className: 'chat-scroll' }, h('p', { className: 'chat-bubble' }, 'pick up the parcel')),
  h('div', { className: 'chat-dock' }, h(CallBar, p), h('form', { className: 'chat-composer' }, 'Message')),
)
/** The markup, with &amp; and &gt; read back, so class names read as written. */
const draw = (p: Props) => renderToStaticMarkup(h(CallInChat, { ...p, children: thread(p) })).replaceAll('&amp;', '&').replaceAll('&gt;', '>')

/** The bar's own elements, to press its buttons. */
function tree(p: Props): ReactElement {
  let got: ReactElement | null = null
  const Probe = () => { got = CallBar(p); return got }
  renderToStaticMarkup(h(Probe))
  return got!
}
/** The call's own elements (its band or its tile), to press their buttons. */
function callTree(p: Props): ReactElement {
  let got: ReactElement | null = null
  const Probe = () => { got = CallInChat({ ...p, children: null }); return got }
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
  test('the thread stays; one avatar with the name, the time and what it is doing; one bar above the composer', () => {
    const html = draw(props().p)
    expect(html).toContain('data-testid="call-in-chat"')
    expect(html).toContain('data-layout="circle"')
    expect(html).toContain('aria-label="Call with helperbot"')
    expect(html).not.toContain('role="dialog"')
    expect(html.match(/face-here/g)?.length).toBe(1)
    expect(html).toContain('size-12')
    expect(html).toContain('desk:size-16')
    // The list has no box during the call, and the thread's own small picture beside each message goes.
    expect(html).toContain('[&_.chat-scroll]:border-0')
    // The call's row is pinned above the thread (outside the list, so it never scrolls away), and the
    // newest lines sit at the foot of the list, by the controls.
    expect(html.indexOf('data-testid="call-band"')).toBeLessThan(html.indexOf('class="chat-scroll"'))
    expect(html).toContain('[&_.chat-scroll>:first-child]:mt-auto')
    // Reactions by double-tap only during a call: no smiley beside every line.
    expect(html).toContain('[&_.chat-react-btn]:hidden')
    // One line under the avatar: name, time, status.
    expect(words(html)).toContain('helperbot')
    expect(html).toContain('role="timer"')
    expect(words(html)).toContain('Listening')
    // The bar is under the messages and above the composer: at a thumb, not at the top.
    expect(html.indexOf('pick up the parcel')).toBeLessThan(html.indexOf('data-testid="call-pill"'))
    expect(html.indexOf('data-testid="call-pill"')).toBeLessThan(html.indexOf('chat-composer'))
    // ONE End call on the page.
    expect(html.match(/aria-label="End call"/g)?.length).toBe(1)
    expect(html).toContain('psdk-mute')
    expect(html).toContain('data-testid="call-expand"')
    expect(words(html)).toContain('Show face')
    // A tap on the face shows it large too.
    expect(html).toContain('data-testid="call-face"')
    expect(html).toContain('role="radiogroup"')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Open mic</)
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*>On the go</)
    expect(html).not.toContain('data-testid="call-stage"')
    // Interrupt is there only while it speaks. Each control has its word.
    expect(html).not.toContain('call-stop-speaking')
    // End is the middle of three columns: it stays put when Interrupt comes and goes.
    expect(html).toMatch(/class="call-pill grid[^"]*grid-cols-\[minmax\(0,1fr\)_auto_minmax\(0,1fr\)\]/)
    // During the call the thread drops the picture on each of its lines: the call's row has the one.
    expect(html).toContain('[&_.chat-row>[data-slot=avatar]]:hidden')
    for (const w of ['Mute', 'End', 'More']) expect(words(html.slice(html.indexOf('data-testid="call-pill"')))).toContain(w)
  })

  test('End call sits in the middle: Mute on its left, Speaker and More (with the face toggle) on its right', () => {
    const html = draw(props({ speaker: { on: true, available: true } }).p)
    const bar = html.slice(html.indexOf('class="call-pill'))
    expect(bar).toMatch(/^class="call-pill grid/)
    expect(bar.indexOf('psdk-mute')).toBeLessThan(bar.indexOf('call-hangup'))
    expect(bar.indexOf('call-hangup')).toBeLessThan(bar.indexOf('psdk-speaker'))
    expect(bar.indexOf('psdk-speaker')).toBeLessThan(bar.indexOf('call-options'))
    expect(bar.indexOf('call-hangup')).toBeLessThan(bar.indexOf('call-options'))
    expect(bar.indexOf('call-options')).toBeLessThan(bar.indexOf('call-expand'))
  })

  test('while the agent speaks: Interrupt can be pressed, the ring and the word blue', () => {
    const { p, log } = props({ live: { on: true, phase: 'speaking' }, top: { phase: 'speaking' } })
    const html = draw(p)
    expect(words(html)).toContain('Speaking')
    // The line it is saying is marked (styles.css .call-in-chat.is-speaking).
    expect(html).toMatch(/class="call-in-chat [^"]*is-speaking/)
    expect(html).toContain('shadow-[0_0_0_3px_var(--info)]')
    expect(html).toMatch(/data-testid="call-status" class="[^"]*text-info"[^>]*>Speaking</)
    const bar = html.slice(html.indexOf('data-testid="call-pill"'))
    expect(bar).toContain('data-testid="call-stop-speaking"')
    expect(bar).toContain('aria-label="Interrupt"')
    expect(bar).not.toMatch(/data-testid="call-stop-speaking"[^>]*disabled/)
    // Outlined blue: the one to press now, and End stays the only filled one.
    expect(bar).toMatch(/border-2 border-info text-info[^"]*" type="button" data-testid="call-stop-speaking"/)
    expect(bar.indexOf('call-stop-speaking')).toBeLessThan(bar.indexOf('psdk-mute'))
    expect(bar.indexOf('call-stop-speaking')).toBeLessThan(bar.indexOf('call-hangup'))
    ;(findProp(tree(p), 'data-testid', 'call-stop-speaking')!.props.onClick as () => void)()
    expect(log).toEqual(['hush'])
  })

  test('expanded: a tile above the thread, a third of the height, in the same column on a wide screen', () => {
    const html = draw(props({ layout: 'tile' }).p)
    expect(html).toContain('data-layout="tile"')
    expect(html).toContain('data-testid="call-stage"')
    expect(html).not.toContain('data-testid="call-band"')
    expect(html).toContain('h-[28dvh]')
    expect(html).toContain('desk:h-[300px]')
    expect(html).not.toContain('desk:flex-row')
    expect(words(html)).toContain('Hide face')
    expect(html).toContain('data-testid="call-shrink"')
    // The tile's pill names the agent: the band and its name are not drawn.
    expect(words(html.slice(html.indexOf('call-name')))).toContain('helperbot')
    expect(html).toContain('aria-pressed="true"')
    expect(html.indexOf('data-testid="call-stage"')).toBeLessThan(html.indexOf('pick up the parcel'))
    expect(html.indexOf('pick up the parcel')).toBeLessThan(html.indexOf('data-testid="call-pill"'))
    expect(html.match(/aria-label="End call"/g)?.length).toBe(1)
  })

  test('a canvas on the tile takes the avatar\'s place; the avatar is a small circle on it', () => {
    const html = draw(props({ layout: 'tile', canvas: h('div', { className: 'canvas-pane' }, 'shared screen') }).p)
    expect(html).toContain('canvas-pane')
    expect(words(html)).toContain('shared screen')
    expect(html).toContain('face-here')
    expect(html).toContain('size-16')
  })

  test('who is talking is the ring and the line, not the row; no Interrupt while it listens', () => {
    const hearing = draw(props({ live: { on: true, phase: 'hearing' } }).p)
    expect(hearing).toContain('shadow-[0_0_0_3px_var(--ok)]')
    expect(hearing).toMatch(/data-testid="call-status" class="[^"]*text-ok"[^>]*>Hearing you</)
    // The tappable Speaking word keeps its colour: no text-inherit beside text-info.
    expect(draw(props({ live: { on: true, phase: 'speaking' } }).p)).not.toMatch(/data-testid="call-status" class="[^"]*text-inherit/)
    expect(hearing).not.toMatch(/class="call-pill[^"]*border-(ok|info)/)
    expect(hearing).not.toContain('call-stop-speaking')
  })

  test('while it hears you: your own bubble of green dots at the foot of the thread; not muted, not idle, not On the go', async () => {
    const { HearingRow } = (await ui('components/call-in-chat.tsx')) as { HearingRow: (p: Props) => ReactElement }
    const row = (o: Parameters<typeof props>[0]) => { const { p } = props(o); return renderToStaticMarkup(h(HearingRow, { sdk: p.sdk, state: p.state, mic: p.mic })) }
    const hearing = row({ live: { on: true, phase: 'hearing' } })
    expect(hearing).toContain('data-testid="call-hearing-row"')
    expect(hearing).toContain('chat-row in')
    // Silent to screen readers: the status line says it already.
    expect(hearing).not.toContain('role="status"')
    expect(hearing).toContain('aria-hidden="true"')
    expect(row({})).toBe('')
    expect(row({ live: { on: true, phase: 'hearing', micMuted: true } })).toBe('')
    expect(row({ live: { on: true, phase: 'speaking' }, top: { phase: 'speaking' } })).toBe('')
  })

  test('the face asks for the tile; the tile\'s corner button for the circle', () => {
    const grow = props()
    const band = renderToStaticMarkup(h(CallInChat, { ...grow.p, children: null }))
    expect(band).toContain('aria-label="Show face"')
    const face = findProp(callTree(grow.p), 'data-testid', 'call-face')!
    ;(face.props.onClick as () => void)()
    expect(grow.log).toEqual(['layout tile'])
    const shrink = props({ layout: 'tile' })
    const corner = findProp(callTree(shrink.p), 'data-testid', 'call-shrink')!
    ;(corner.props.onClick as () => void)()
    expect(shrink.log).toEqual(['layout circle'])
  })

  test('still calling: "Calling…" and no time yet', () => {
    const html = draw(props({ live: { on: true, phase: 'opening' } }).p)
    expect(words(html)).toContain('Calling…')
    expect(html).not.toContain('role="timer"')
  })

  test('muted: "Muted" once, in amber, Mute pressed, and the muted look', () => {
    const html = draw(props({ live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).toContain('is-muted')
    expect(html).not.toContain('psdk-muted-banner')
    expect(html).toMatch(/data-testid="call-status" class="[^"]*text-warn"[^>]*>Muted</)
    expect(html).toMatch(/psdk-mute[^"]* on"[^>]*aria-pressed="true"/)
    // The face carries no badge: the line and the button say it.
    expect(html).not.toContain('call-face-muted')
  })

  test('On the go\'s chat has no Mute in the bar (the big mic is the other page)', () => {
    const html = draw(props({ mic: 'go', live: { on: true, phase: 'listening', micMuted: true } }).p)
    expect(html).not.toContain('psdk-mute')
    expect(html).not.toContain('is-muted')
    expect(html).not.toContain('psdk-muted-banner')
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>On the go</)
  })

  test('the microphone menu opens up from the bar, not down over the composer', () => {
    const html = draw(props().p)
    expect(html).toContain('bottom-[calc(100%+6px)]')
    expect(html).not.toContain('top-[calc(100%+6px)]')
  })

  test('Speaker is in the bar when the app can switch it, and absent otherwise', () => {
    expect(draw(props({ speaker: null }).p)).not.toContain('psdk-speaker')
    expect(draw(props({ speaker: { on: false, available: false } }).p)).not.toContain('psdk-speaker')
    expect(draw(props({ speaker: { on: true, available: true } }).p)).toContain('psdk-speaker')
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
    const status = findProp(callTree(sp.p), 'data-testid', 'call-status')!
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

describe('full screen Talk during a call', () => {
  test('the call row is drawn in the page with a way out of full screen (the app top bar is under the overlay)', () => {
    const { p } = props()
    const exits: string[] = []
    const html = renderToStaticMarkup(h(CallInChat, { ...p, full: true, onExitFull: () => exits.push('x'), children: thread(p) }))
    expect(html).toContain('data-testid="call-band"')
    expect(html).toContain('data-testid="talk-full-exit"')
    expect(html).toContain('aria-label="Exit full screen"')
    expect(renderToStaticMarkup(h(CallInChat, { ...p, children: thread(p) }))).not.toContain('talk-full-exit')
  })
})

describe('the hearing row at the foot of a long thread', () => {
  test('the thread is told when the row is drawn, so a thread pinned to the bottom keeps its foot in view', async () => {
    const { hearingShown } = (await ui('components/call-in-chat.tsx')) as { hearingShown: (l: { go: boolean; muted: boolean; on: boolean }) => boolean }
    expect(hearingShown({ go: false, muted: false, on: true })).toBe(true)
    expect(hearingShown({ go: false, muted: true, on: true })).toBe(false)
    expect(hearingShown({ go: true, muted: false, on: true })).toBe(false)
    expect(hearingShown({ go: false, muted: false, on: false })).toBe(false)
    const src = await Bun.file(new URL('../src/ui/components/ChatThread.tsx', import.meta.url)).text()
    // The stay-at-bottom effect depends on it (and still scrolls only while pinned).
    expect(src).toMatch(/pending\.map\(p => p\.state\)\.join\(\), tailShown\]\)/)
  })
})
