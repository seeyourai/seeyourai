// The visible pieces (packages/talk-sdk/src/react), drawn to a string; and what may import what.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK, type LiveState, type SdkState, type TalkPhase } from '../packages/talk-sdk/src/browser/sdk.ts'
import type { LiveChatEnd, LiveNote } from '../packages/talk-sdk/src/browser/live-chat.ts'
import { FACE, HINTS, LIVE_WORDS, MUTE_WORDS, ORB_WORDS, RECORDING_WORDS, SPEAKER_WORDS } from '../packages/talk-sdk/src/react/words.ts'
import { createHoldGesture, type HoldGesture } from '../packages/talk-sdk/src/browser/hold-gesture.ts'
import { orbLook, type OrbLook } from '../packages/talk-sdk/src/react/orb-look.ts'
import type { TurnStep } from '../packages/talk-sdk/src/browser/turn-news.ts'
import type { Level } from '../packages/talk-sdk/src/browser/level.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../packages/talk-sdk/src/react/${f}`)
type Piece = (p: Record<string, unknown>) => ReactElement | null
const { Answer, Conversation, HoldButton, LiveButton, LiveNews, LiveSign, LockHint, MutedBanner, MuteButton, Orb, OrbWord, RecordingBar, SpeakerButton, TalkStage, CallTimer } = (await ui('index.ts')) as { [k in 'SpeakerButton' | 'CallTimer' | 'Answer' | 'Conversation' | 'HoldButton' | 'LiveButton' | 'LiveNews' | 'LiveSign' | 'LockHint' | 'MutedBanner' | 'MuteButton' | 'Orb' | 'OrbWord' | 'RecordingBar' | 'TalkStage']: Piece }
const { useHoldToTalk } = (await ui('hooks.ts')) as { useHoldToTalk(sdk: unknown, o?: { gesture?: boolean }): { gesture: unknown } }
const { JUST_OFF_MS, justOff, watchOff } = (await ui('just-off.ts')) as {
  JUST_OFF_MS: number
  justOff(sdk: unknown, now?: () => number): boolean
  watchOff(sdk: unknown, now?: () => number): void
}
interface Trace { length: number; push(v: number, dt: number): void; at(i: number): number; fill(v: number): void }
const { createRelief, createTrace, envelopeAt, follower } = (await ui('orb-paint.ts')) as {
  createRelief(): (l: Level | null, now: number) => number
  createTrace(length?: number, stepMs?: number): Trace
  envelopeAt(e: { windowMs: number; envelope: number[] } | null, ms: number): number | null
  follower(up: number, down: number): { to(target: number, dt: number): number }
}
const { clipEnvelope, loudness } = (await import(`../packages/talk-sdk/src/browser/${'dom-envelope.ts'}`)) as {
  clipEnvelope(b: Blob): Promise<unknown>
  loudness(s: ArrayLike<number>, rate: number, windowMs?: number): { windowMs: number; envelope: number[] }
}
const { levelPainter, HEARD_FOR_MS } = (await ui('MicLevel.tsx')) as {
  levelPainter(el: unknown, now: () => number): (l: { level: number; heard: boolean } | null) => void
  HEARD_FOR_MS: number
}

const DIR = join(import.meta.dir, '../packages/talk-sdk/src')

describe('what may import what', () => {
  /** What still ties the core (browser/) to this repo: the harness's own shared rules. */
  const OUTSIDE = new Map([
    ['browser/sdk.ts', ['../../../../src/lib/channels/chat-reactions.ts']],
    ['browser/conversation.ts', ['../../../../src/lib/channels/chat-markers.ts']],
    ['browser/speaker.ts', ['../../../../src/lib/voice/speech-text.ts']],
    ['browser/converse.ts', ['../../../../src/lib/voice/speech-text.ts']],
    ['browser/dom-base.ts', ['../../../../src/lib/voice/speech-text.ts']],
  ])
  const imports = (file: string) => {
    const src = readFileSync(join(DIR, file), 'utf8')
    return [...src.matchAll(/^(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)].map(m => m[1] ?? m[2] ?? m[3]!)
  }
  /** Inside the package's src (its path there), or null. */
  const inside = (file: string, spec: string) => {
    if (!spec.startsWith('.')) return null
    const p = relative(DIR, normalize(join(DIR, dirname(file), spec)))
    return p.startsWith('..') ? null : p
  }
  const list = (dir: string) => readdirSync(join(DIR, dir)).filter(f => /\.tsx?$/.test(f)).map(f => `${dir}/${f}`)
  const core = list('browser')
  const uiFiles = list('react')

  test('core: no React, nothing of react/ or the dashboard, and only these outside files', () => {
    expect(core.length).toBeGreaterThan(15)
    for (const f of core) {
      const out = imports(f).filter(s => {
        const p = inside(f, s)
        return p === null || !p.startsWith('browser/')
      })
      expect([f, out]).toEqual([f, OUTSIDE.get(f) ?? []])
    }
  })
  test('ui: React, the core and itself', () => {
    expect(uiFiles.length).toBeGreaterThan(5)
    for (const f of uiFiles) {
      const out = imports(f).filter(s => {
        const p = inside(f, s)
        return s !== 'react' && (p === null || !(p.startsWith('browser/') || p.startsWith('react/')))
      })
      expect([f, out]).toEqual([f, []])
    }
  })
  test('ui.css styles nothing but its own', () => {
    const css = readFileSync(join(DIR, 'react/ui.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(m => m[1]!.trim()).filter(s => !s.startsWith('@') && s !== ':where(:root)')
    expect(selectors.length).toBeGreaterThan(30)
    for (const s of selectors) expect(s).toMatch(/^\.psdk-/)
  })
})

function make(patch: { meter?: boolean; live?: Partial<LiveState> } & Partial<Omit<SdkState, 'live'>> = {}) {
  const clock = fakeClock()
  const { meter = true, ...rest } = patch
  const recorder = { ...fakeMic(clock).deps, ...(meter ? { meter: () => () => {} } : {}) }
  const { sdk, host } = createPageSDK({
    profile: 'owner', bot: 'sparkbot', kv: memoryKV(), transport: fakeTransport().t, recorder, speech: fakeSpeech().out,
    mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  const base = sdk.getState()
  const state: SdkState = { ...base, ...rest, live: { ...base.live, ...patch.live } }
  return { sdk, host, state, now: 0, onPointerDown: () => {} }
}
const html = (e: ReactElement) => renderToStaticMarkup(e)

describe('pieces', () => {
  test('the hold button: the orb, and its name, in every phase', () => {
    for (const phase of Object.keys(FACE) as TalkPhase[]) {
      const big = html(h(HoldButton, make({ phase })))
      expect(big).toContain(`psdk-hold ${phase}`)
      expect(big).toContain(`aria-label="${FACE[phase].label}"`)
      expect(big).toContain(`psdk-orb ${orbLook(make({ phase }).state, null)}`)
      const small = html(h(HoldButton, { ...make({ phase }), small: true }))
      expect(small).toContain(`psdk-mini ${phase}`)
      // Drawn, and busy is the ring.
      expect([small.includes('psdk-ring'), small.includes('<svg')]).toEqual(['transcribing', 'sending', 'waiting'].includes(phase) ? [true, false] : [false, true])
    }
    expect(html(h(HoldButton, { ...make(), disabled: true, why: 'no mic' }))).toMatch(/disabled="".*aria-label="no mic"/)
  })
  test('live: a switch, and a sign for as long as it is on', () => {
    expect(html(h(LiveButton, make()))).toMatch(/aria-pressed="false".*Live/)
    expect(html(h(LiveButton, make({ phase: 'recording' })))).toContain('disabled')
    expect(html(h(LiveButton, make({ live: { on: true, phase: 'listening' }, phase: 'recording' })))).not.toContain('disabled')
    const no = html(h(LiveButton, make({ meter: false })))
    expect([no.includes('disabled=""'), no.includes(LIVE_WORDS.missing.meter)]).toEqual([true, true])
    expect(html(h(LiveButton, make()))).not.toContain('disabled')
    expect(html(h(LiveSign, make()))).toBe('')
    for (const phase of ['opening', 'listening', 'hearing', 'busy', 'speaking'] as const) {
      const s = html(h(LiveSign, make({ live: { on: true, phase }, phase: 'waiting' })))
      expect(s).toContain(LIVE_WORDS.micOn)
      expect(s).toContain(LIVE_WORDS.stop)
      expect(s).not.toContain('not listening')
      expect(s.includes('psdk-bars')).toBe(phase === 'listening' || phase === 'hearing')
    }
  })
  test('call timer: nothing while off; m:ss from live.startedAt, a labelled timer and not a live region, tabular class', () => {
    const at = (startedAt: number | null, on = true, now = 252_000) => {
      const m = make({ live: { on, phase: 'listening', startedAt } })
      return html(h(CallTimer, { state: m.state, clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {} } }))
    }
    expect(at(null, false)).toBe('')
    expect(at(0, false)).toBe('')
    expect(at(null)).toBe('')
    const s = at(0)
    expect(s).toContain('>4:12<')
    expect(s).toContain('class="psdk-call-time"')
    expect(s).toContain('role="timer"')
    expect(s).toContain('aria-label="Call time 4 minutes 12 seconds"')
    expect(s).not.toContain('aria-live')
    expect(at(0, true, 3_729_000)).toContain('>1:02:09<')
    // muted does not change it
    const muted = html(h(CallTimer, { state: make({ live: { on: true, phase: 'listening', micMuted: true, startedAt: 0 } }).state, clock: { now: () => 252_000, setTimeout: () => 0, clearTimeout: () => {} } }))
    expect(muted).toContain('>4:12<')
  })
  test('the kit styles the call timer with tabular digits', () => {
    expect(readFileSync(join(import.meta.dir, '../packages/talk-sdk/src/react/ui.css'), 'utf8')).toMatch(/\.psdk-call-time \{[^}]*font-variant-numeric: tabular-nums/)
  })
  test('speaker: only with a call in an app that can switch it, its state from the app', () => {
    const live = make({ live: { on: true, phase: 'listening' } })
    const noop = () => {}
    // A plain browser (no app, so no speaker state), an app that cannot switch now, Live off: nothing.
    expect(html(h(SpeakerButton, { state: live.state, speaker: null, onToggle: noop }))).toBe('')
    expect(html(h(SpeakerButton, { state: live.state, speaker: { on: false, available: false }, onToggle: noop }))).toBe('')
    expect(html(h(SpeakerButton, { state: make().state, speaker: { on: true, available: true }, onToggle: noop }))).toBe('')
    const off = html(h(SpeakerButton, { state: live.state, speaker: { on: false, available: true }, onToggle: noop }))
    expect(off).toContain('<button type="button"')
    expect(off).toContain('aria-pressed="false"')
    expect(off).toContain(`aria-label="${SPEAKER_WORDS.speaker}"`)
    expect(off).toContain(`>${SPEAKER_WORDS.speaker}<`)
    expect(off).toContain('psdk-svg')
    const on = html(h(SpeakerButton, { state: live.state, speaker: { on: true, available: true, pending: true }, onToggle: noop }))
    expect(on).toContain('aria-pressed="true"')
    expect(on).toContain('psdk-speaker on')
    const small = html(h(SpeakerButton, { state: live.state, speaker: { on: false, available: true }, onToggle: noop, small: true }))
    expect(small).toContain('psdk-speaker small')
    expect(small).not.toContain(`>${SPEAKER_WORDS.speaker}<`)
  })
  test('round (a call screen\'s row): the picture in a circle, its word under it, one button each', () => {
    const live = make({ live: { on: true, phase: 'listening' } })
    const mute = html(h(MuteButton, { ...live, round: true }))
    expect(mute).toContain('class="psdk-mute psdk-round"')
    expect(mute).toMatch(/<span class="psdk-round-face"><svg[^]*<\/span><span class="psdk-round-word">/)
    expect(mute).toContain(`<span class="psdk-round-word">${MUTE_WORDS.muteShort}</span>`)
    expect(mute).toContain(`aria-label="${MUTE_WORDS.mute}"`)
    expect(mute.match(/<button/g)?.length).toBe(1)
    const muted = html(h(MuteButton, { ...make({ live: { on: true, phase: 'listening', micMuted: true } }), round: true }))
    expect(muted).toContain('class="psdk-mute psdk-round on"')
    expect(muted).toContain(`<span class="psdk-round-word">${MUTE_WORDS.unmuteShort}</span>`)
    expect(muted).toContain('aria-pressed="true"')
    const noop = () => {}
    const spk = html(h(SpeakerButton, { state: live.state, speaker: { on: true, available: true }, onToggle: noop, round: true }))
    expect(spk).toContain('class="psdk-speaker psdk-round on"')
    expect(spk).toContain(`<span class="psdk-round-word">${SPEAKER_WORDS.speaker}</span>`)
    expect(spk).toContain('aria-pressed="true"')
    // Still nothing where it would be nothing.
    expect(html(h(MuteButton, { ...make(), round: true }))).toBe('')
    expect(html(h(SpeakerButton, { state: live.state, speaker: null, onToggle: noop, round: true }))).toBe('')
    // The kit draws it: the circle, its size as a variable, pressed filled.
    const css = readFileSync(join(import.meta.dir, '../packages/talk-sdk/src/react/ui.css'), 'utf8')
    expect(css).toMatch(/\.psdk-round-face \{[^}]*var\(--psdk-round, 64px\)/)
    expect(css).toContain('.psdk-mute.psdk-round.on .psdk-round-face')
    expect(css).toContain('.psdk-speaker.psdk-round.on .psdk-round-face')
  })
  test('mute: a real button with its state, only while live talk is on, and the sign says so', () => {
    expect(html(h(MuteButton, make()))).toBe('')
    expect(html(h(MutedBanner, make()))).toBe('')
    const on = html(h(MuteButton, make({ live: { on: true, phase: 'listening' } })))
    expect(on).toContain('<button type="button"')
    expect(on).toContain('aria-pressed="false"')
    expect(on).toContain(`aria-label="${MUTE_WORDS.mute}"`)
    expect(on).toContain(`>${MUTE_WORDS.muteShort}<`)
    expect(on).toContain('role="status"')
    const muted = html(h(MuteButton, make({ live: { on: true, phase: 'listening', micMuted: true } })))
    expect(muted).toContain('aria-pressed="true"')
    expect(muted).toContain(`aria-label="${MUTE_WORDS.unmute}"`)
    expect(muted).toContain('psdk-mute on')
    const small = html(h(MuteButton, { ...make({ live: { on: true, phase: 'listening' } }), small: true }))
    expect(small).toContain('psdk-mute small')
    expect(small).not.toContain(`>${MUTE_WORDS.muteShort}<`)
    expect(html(h(MutedBanner, make({ live: { on: true, phase: 'listening', micMuted: true } })))).toContain(MUTE_WORDS.muted)
    expect(html(h(MutedBanner, make({ live: { on: true, phase: 'listening' } })))).toBe('')
    // The sign: "Mic is muted", no level bars, an amber class; unmuted it is as it was.
    const sign = html(h(LiveSign, make({ live: { on: true, phase: 'listening', micMuted: true }, phase: 'waiting' })))
    expect(sign).toContain(LIVE_WORDS.micMuted!)
    expect(sign).toContain('psdk-sign listening muted')
    expect(sign).not.toContain('psdk-bars')
    expect(sign).not.toContain(LIVE_WORDS.micOn)
    expect(html(h(LiveSign, make({ live: { on: true, phase: 'listening' }, phase: 'waiting' })))).toContain(LIVE_WORDS.micOn)
  })
  test('recording bar: nothing by default; the hook gives a gesture only when asked', () => {
    const got: unknown[] = []
    const Probe = ({ sdk, o }: { sdk: unknown; o?: { gesture?: boolean } }) => { got.push(useHoldToTalk(sdk, o).gesture); return null }
    const { sdk } = make()
    html(h(Probe, { sdk }))
    html(h(Probe, { sdk, o: { gesture: true } }))
    expect(got[0]).toBeNull()
    expect(got[1]).not.toBeNull()
  })
  test('recording bar: the timer, the hint, armed, locked, cancelled', () => {
    const clock = fakeClock()
    const acts: string[] = []
    const g: HoldGesture = createHoldGesture({ now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout }, a => { acts.push(a) })
    const bar = () => html(h(RecordingBar, { gesture: g }))
    const lock = () => html(h(LockHint, { gesture: g }))
    expect([bar(), lock()]).toEqual(['', ''])
    g.down({ x: 200, y: 700 })
    g.recording()
    clock.advance(3_000)
    // (The view is read from the clock when it is drawn; the timer moves on its own second.)
    expect(bar()).toContain('0:03')
    expect(bar()).toContain(RECORDING_WORDS.slide)
    expect(bar()).toContain('aria-label="Recording"')
    expect(bar()).not.toContain('<button')
    expect(lock()).toContain('psdk-lock')
    expect(lock()).toContain('aria-hidden="true"')
    g.move({ x: 100, y: 702 })
    expect(bar()).toContain('psdk-recbar armed')
    expect(bar()).toContain(RECORDING_WORDS.release)
    g.move({ x: 190, y: 700 })
    expect(bar()).not.toContain('armed')
    g.move({ x: 200, y: 600 })
    const locked = bar()
    expect(locked).toContain('psdk-recbar locked')
    expect(locked).toContain(`>${RECORDING_WORDS.cancel}<`)
    expect(locked).toContain(`>${RECORDING_WORDS.send}<`)
    expect(locked.match(/<button type="button"/g)?.length).toBe(2)
    expect(lock()).toBe('')
    g.up()
    expect(acts).toEqual(['start'])
    g.cancel()
    expect(acts).toEqual(['start', 'cancel'])
    expect(bar()).toContain('psdk-recbar cancelled')
    expect(bar()).toContain(RECORDING_WORDS.cancelled)
    clock.advance(1_300)
    expect(bar()).toBe('')
  })
  test('a sentence for every end and every note, or the app’s own', () => {
    const ends: Record<LiveChatEnd, true> = {
      stopped: true, idle: true, hidden: true, 'mic-lost': true, 'mic-blocked': true, error: true, timeout: true, noisy: true, 'bot-changed': true,
    }
    const seen = new Set<string>()
    for (const end of Object.keys(ends) as LiveChatEnd[]) {
      const s = html(h(TalkStage, { ...make({ live: { end } }), hint: 'the hint' }))
      expect(s).toContain('role="status"')
      expect(s).not.toContain('the hint')
      seen.add(LIVE_WORDS.ends[end](''))
    }
    expect(seen.size).toBe(9)
    const notes: Record<LiveNote, true> = { queued: true, 'not-heard': true, failed: true, reacted: true, 'not-sent': true, echo: true }
    for (const note of Object.keys(notes) as LiveNote[]) {
      const p = make({ live: { on: true, phase: 'busy', note, detail: 'x7' } })
      // (In a place of its own: the sign is one line.)
      expect(html(h(LiveSign, p))).not.toContain('x7')
      for (const e of [h(LiveNews, p), h(TalkStage, p)]) expect(html(e)).toContain(LIVE_WORDS.notes[note]('sparkbot', 'x7').slice(0, 10).replace("'", '&#x27;'))
    }
    const words = { ...LIVE_WORDS, ends: { ...LIVE_WORDS.ends, idle: () => 'Tschuess' } }
    expect(html(h(TalkStage, { ...make({ live: { end: 'idle' } }), liveWords: words }))).toContain('Tschuess')
  })
  test('the stage: live takes the button’s place; every part can be another', () => {
    const on = html(h(TalkStage, make({ live: { on: true, phase: 'listening' }, phase: 'recording' })))
    expect(on).toContain('psdk-hold live recording')
    expect(on).toContain(HINTS.live)
    // One thing here stops it, and the place of the switch stays.
    expect([on.split('<button').length - 1, on.includes('psdk-live-place')]).toEqual([1, true])
    expect(html(h(TalkStage, make()))).toContain('class="psdk-live"')
    const own = html(h(TalkStage, { ...make(), button: 'B', word: 'W', live: 'L', status: 'S' }))
    expect(own).toBe('<div class="psdk-stage">BWLS</div>')
    expect(html(h(TalkStage, { ...make(), hint: 'the hint' }))).toContain('the hint')
  })
  test('off before a line was sent: the end, and that', () => {
    expect(html(h(TalkStage, make({ live: { end: 'hidden', note: 'not-sent' } })))).toContain(`${LIVE_WORDS.ends.hidden('')} ${LIVE_WORDS.notes['not-sent']('', '')}`)
  })
  test('right after live went off a tap is taken for the second one of a double tap', async () => {
    const { sdk } = make()
    let t = 5000
    const now = () => t
    watchOff(sdk, now)
    watchOff(sdk, now)
    expect(justOff(sdk, now)).toBe(false)
    await sdk.live.start()
    expect(justOff(sdk, now)).toBe(false)
    await sdk.live.stop()
    t += JUST_OFF_MS - 1
    expect(justOff(sdk, now)).toBe(true)
    expect(justOff({ on: () => () => {} }, now)).toBe(false)
    t += 1
    expect(justOff(sdk, now)).toBe(false)
    await sdk.chat.send('why it ended is forgotten now') // told as well, and not an end
    expect([sdk.getState().live.end, justOff(sdk, now)]).toEqual([null, false])
  })
  test('a press changes its face: the button itself is what the finger is on', () => {
    const css = readFileSync(join(DIR, 'react/ui.css'), 'utf8')
    expect(css).toMatch(/\.psdk-hold > \*, \.psdk-mini > \* \{ pointer-events: none; \}/)
  })
  test('the conversation', () => {
    expect(html(h(Answer, { heard: '', replies: [] }))).toBe('')
    expect(html(h(Answer, { heard: '', replies: [], empty: 'nothing yet' }))).toBe('<div class="psdk-answer empty">nothing yet</div>')
    expect(html(h(Answer, { heard: 'hi', typed: true, replies: [{ id: 'a', text: 'yo' }] }))).toMatch(/You wrote.*“hi”.*yo/)
    const lines = [{ id: '1', from: 'me' as const, text: 'one' }, { id: '2', from: 'bot' as const, text: 'two' }]
    expect(html(h(Conversation, { lines, bot: 'sparkbot', limit: 1 }))).toBe('<div class="psdk-lines"><div class="psdk-line bot"><span class="psdk-cap">sparkbot</span> two</div></div>')
  })
  test('levels are written to the element, and a voice is heard a little longer than it lasts', () => {
    const props: Record<string, string> = {}
    const cls = new Set<string>()
    let t = 1000
    const paint = levelPainter({ style: { setProperty: (k: string, v: string) => { props[k] = v } }, classList: { toggle: (c: string, on: boolean) => on ? cls.add(c) : cls.delete(c) } }, () => t)
    paint({ level: .634, heard: true })
    expect([props['--lvl'], cls.has('heard')]).toEqual(['0.63', true])
    t += HEARD_FOR_MS - 1
    paint({ level: 0, heard: false })
    expect([props['--lvl'], cls.has('heard')]).toEqual(['0.00', true])
    t += 1
    paint({ level: 0, heard: false })
    expect(cls.has('heard')).toBe(false)
    paint({ level: 1, heard: true })
    paint(null)
    expect([props['--lvl'], cls.has('heard')]).toEqual(['0', false])
  })
})

describe('the orb', () => {
  const ALL: OrbLook[] = ['idle', 'opening', 'listening', 'hearing', 'understanding', 'thinking', 'speaking', 'error']
  test('what it shows: the turn events first, the state where there is none under way', () => {
    const st = (phase: TalkPhase, live: Partial<LiveState> = {}) => make({ phase, live }).state
    const by: Partial<Record<TurnStep, OrbLook>> = { ready: 'listening', listening: 'listening', hearing: 'hearing', understanding: 'understanding', thinking: 'thinking', speaking: 'speaking' }
    for (const [step, look] of Object.entries(by)) expect(orbLook(st('idle'), step as TurnStep)).toBe(look)
    // An answer on its way to the loudspeaker is not heard yet.
    expect(orbLook(st('speaking'), 'thinking')).toBe('thinking')
    for (const step of [null, 'ended', 'interrupted'] as const) {
      expect((Object.keys(FACE) as TalkPhase[]).map(p => orbLook(st(p), step)))
        .toEqual(['idle', 'opening', 'listening', 'understanding', 'understanding', 'thinking', 'speaking', 'error'])
      expect((['opening', 'listening', 'hearing', 'speaking'] as const).map(phase => orbLook(st('recording', { on: true, phase }), step)))
        .toEqual(['opening', 'listening', 'hearing', 'speaking'])
      expect(orbLook(st('waiting', { on: true, phase: 'busy' }), step)).toBe('thinking')
    }
  })
  test('it shows a picture only; the words are under it, and the seconds after five', () => {
    expect(html(h(Orb, make()))).toMatch(/^<span class="psdk-orb idle " aria-hidden="true">/)
    for (const l of ALL) expect(ORB_WORDS[l].length).toBeGreaterThan(0)
    const word = (now: number) => html(h(OrbWord, { ...make({ phase: 'waiting', waitStart: 1000 }), now }))
    expect(word(5900)).toContain(ORB_WORDS.thinking)
    expect(word(5900)).not.toContain('psdk-word-secs')
    expect(word(6000)).toContain('>5s<')
    expect(html(h(OrbWord, { ...make(), now: 0, words: { ...ORB_WORDS, idle: 'Los' } }))).toContain('>Los<')
  })
  test('it follows quickly up and slowly down', () => {
    const f = follower(40, 200)
    const up = f.to(1, 40)
    expect(up).toBeCloseTo(0.632, 2)
    expect(up - f.to(0, 40)).toBeLessThan(0.13)
  })
  test('the trace runs on at the same speed whatever the frame rate', () => {
    const run = (dt: number) => {
      const t = createTrace(60, 10)
      for (let ms = dt; ms <= 100; ms += dt) t.push(1, dt)
      for (let ms = dt; ms <= 200; ms += dt) t.push(0, dt)
      return [5, 15, 25, 28, 35].map(i => Math.round(t.at(i)))
    }
    expect(run(5)).toEqual([0, 0, 1, 1, 0])
    expect(run(20)).toEqual(run(5))
    const t = createTrace(60, 10)
    t.push(1, 60_000) // a page that slept
    expect(t.at(0)).toBe(1)
    t.fill(0.5)
    expect(t.at(59)).toBe(0.5)
  })
  test('a voice: the gaps between syllables show, however near the mic; a room does not', () => {
    const l = (db: number, heard = true): Level => ({ level: 1, heard, db, floorDb: -70 })
    const near = createRelief()
    expect(near(l(-15), 0)).toBeGreaterThan(0.9)
    expect(near(l(-30), 60)).toBeLessThan(0.4)
    expect(near(l(-60, false), 120)).toBe(0)
    const far = createRelief()
    expect(far(l(-45), 0)).toBeGreaterThan(0.6)
    expect(createRelief()(l(-69, false), 0)).toBe(0)
    expect(near(null, 200)).toBe(0)
  })
  test('how loud an answer is, between its windows and after them', () => {
    const e = { windowMs: 20, envelope: [0, 1, 0.5] }
    expect([0, 10, 20, 30, 50].map(ms => envelopeAt(e, ms))).toEqual([0, 0.5, 1, 0.75, 0.5])
    expect([envelopeAt(e, 60), envelopeAt(e, -1), envelopeAt(null, 0)]).toEqual([null, null, null])
  })
  test('loudness of a clip: the loudest window is 1, hiss is nothing, and it never throws', async () => {
    const s = Float32Array.from({ length: 480 }, (_, i) => (i < 160 ? 0 : i < 320 ? 0.5 : 0.25) * (i % 2 ? 1 : -1))
    expect(loudness(s, 8000)).toEqual({ windowMs: 20, envelope: [0, 1, 0.5] })
    expect(loudness(new Float32Array(200).fill(0.001), 8000).envelope).toEqual([0, 0])
    expect(loudness([], 8000).envelope).toEqual([])
    expect(await clipEnvelope(new Blob(['no audio, and no decoder here either']))).toBeNull()
  })
})
