// Speaking a reply piece by piece: the queue (packages/talk-sdk/src/browser/pieces.ts), the
// speaker on top of it (speaker.ts) and the browser's half (src/ui/talk-dom.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { MAX_GAP_MS, playPieces, QUICK_MS, RETRY_AFTER_MS, type PieceOutputs, type RenderedPiece } from '../packages/talk-sdk/src/browser/pieces.ts'
import { createLive } from '../packages/talk-sdk/src/browser/live.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { createSpeaker, type SpeechOutputs } from '../packages/talk-sdk/src/browser/speaker.ts'
import { fakeClock, fakeMic, fakeTransport, flush } from './talk-sdk-fakes.ts'

// A variable, so the server typecheck does not follow it into browser code (see tsconfig.json).
const domPath: string = '../src/ui/talk-dom.ts'

interface Req { text: string; engine: string | null; signal: AbortSignal; ok(over?: Partial<RenderedPiece<string>>): Promise<void>; fail(status?: number): Promise<void> }

/** Every render and every clip waits until the test ends it. */
function rig(o: { maxGapMs?: number } = {}) {
  const clock = fakeClock()
  const log: string[] = []
  const reqs: Req[] = []
  const clips: { text: string; end(): Promise<void>; break(): Promise<void> }[] = []
  let starts = 0
  let sounding = 0
  const out: PieceOutputs<string> = {
    render: (text: string, r: { engine: string | null; signal: AbortSignal }) => new Promise<RenderedPiece<string>>((resolve, reject) => {
      log.push(`ask ${text}`)
      reqs.push({
        text, engine: r.engine, signal: r.signal,
        ok: async over => { resolve({ clip: text, engine: 'kokoro', ...over }); await flush() },
        fail: async status => { reject(Object.assign(new Error('down'), { status })); await flush() },
      })
    }),
    play: (clip: string) => new Promise<void>((resolve, reject) => {
      log.push(`play ${clip}`)
      expect(++sounding).toBe(1) // never two at once
      const over = (fn: () => void) => async () => { sounding--; fn(); await flush() }
      clips.push({ text: clip, end: over(resolve), break: over(() => reject(new Error('cannot play'))) })
    }),
    onStart: () => { starts++; log.push('start') },
    maxGapMs: o.maxGapMs,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  }
  const ac = new AbortController()
  let left: string[] | null = null
  return {
    clock, log, reqs, clips, ac, out,
    get starts() { return starts },
    /** What playPieces resolved with (null = still at it). */
    get left() { return left },
    async go(...pieces: string[]) { void playPieces(pieces, out, ac.signal).then(l => { left = l }); await flush() },
    /** Wait for a retry that is due. */
    async retry() { clock.advance(RETRY_AFTER_MS); await flush() },
    /** Ask `n` fails, and its second try too. */
    async failTwice(n: number) { await reqs[n]!.fail(); clock.advance(RETRY_AFTER_MS); await flush(); await reqs[n + 1]!.fail() },
  }
}

describe('playPieces: one ahead, in order', () => {
  test('the first plays as soon as it is there; the next is fetched while it plays, never earlier and never two', async () => {
    const r = rig()
    await r.go('a', 'b', 'c')
    expect(r.log).toEqual(['ask a'])
    await r.reqs[0]!.ok()
    expect(r.log).toEqual(['ask a', 'start', 'play a', 'ask b'])
    await r.reqs[1]!.ok()
    expect(r.log).toEqual(['ask a', 'start', 'play a', 'ask b']) // c waits until b plays; b waits until a has ended
    await r.clips[0]!.end()
    expect(r.log.slice(4)).toEqual(['play b', 'ask c'])
    await r.clips[1]!.end()
    expect(r.log.slice(6)).toEqual([]) // c is late: nothing plays, nothing is asked twice
    await r.reqs[2]!.ok()
    expect(r.log.slice(6)).toEqual(['play c'])
    expect(r.left).toBeNull()
    await r.clips[2]!.end()
    expect(r.left).toEqual([])
    expect(r.starts).toBe(1)
    expect(r.clock.pending()).toBe(0)
  })
  test('no pieces, or stopped before it began: nothing is asked for', async () => {
    const r = rig()
    await r.go()
    expect(r.left).toEqual([])
    const s = rig()
    s.ac.abort()
    await s.go('a')
    expect(s.left).toEqual([])
    expect(s.log).toEqual([])
  })
})

describe('playPieces: stopping', () => {
  test('while it plays: the whole queue is dropped, the fetch is aborted, a late answer is ignored', async () => {
    const r = rig()
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    r.ac.abort(); await flush()
    expect(r.left).toEqual([]) // at once, though neither the clip nor the fetch has settled
    expect(r.reqs[1]!.signal.aborted).toBe(true)
    await r.reqs[1]!.ok(); await r.clips[0]!.end()
    r.clock.advance(60_000); await flush()
    expect(r.log).toEqual(['ask a', 'start', 'play a', 'ask b'])
  })
  test('before the first sound: the late answer never plays and onStart is never called', async () => {
    const r = rig()
    await r.go('a', 'b')
    r.ac.abort(); await flush()
    expect(r.left).toEqual([])
    await r.reqs[0]!.ok()
    expect(r.log).toEqual(['ask a'])
    expect(r.starts).toBe(0)
  })
  test('between a failure and its second try: it is not tried again', async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.reqs[0]!.fail()
    r.ac.abort(); await flush()
    r.clock.advance(60_000); await flush()
    expect(r.log).toEqual(['ask a'])
    expect(r.clock.pending()).toBe(0)
  })
  test('from inside onStart: the clip is not played', async () => {
    const r = rig()
    r.out.onStart = () => r.ac.abort()
    await r.go('a', 'b')
    await r.reqs[0]!.ok()
    expect(r.log).toEqual(['ask a'])
    expect(r.left).toEqual([])
  })
})

describe('playPieces: failures', () => {
  test('a piece that fails is tried once more, a moment later, and then plays in its place', async () => {
    const r = rig()
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    await r.reqs[1]!.fail()
    expect(r.reqs.length).toBe(2)
    await r.retry()
    expect(r.reqs[2]!.text).toBe('b')
    await r.reqs[2]!.ok()
    await r.clips[0]!.end()
    expect(r.clips.map(c => c.text)).toEqual(['a', 'b'])
  })
  test('one that fails twice in the middle is skipped, and the next is fetched in the same breath', async () => {
    const r = rig()
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    await r.failTwice(1)
    expect(r.reqs.map(q => q.text)).toEqual(['a', 'b', 'b', 'c'])
    await r.reqs[3]!.ok()
    await r.clips[0]!.end()
    expect(r.clips.map(c => c.text)).toEqual(['a', 'c'])
    await r.clips[1]!.end()
    expect(r.left).toEqual([])
    expect(r.reqs.length).toBe(4)
  })
  test('skip: false — one that fails twice in the middle is not stepped over: from it on is given back', async () => {
    const r = rig()
    r.out.skip = false
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    await r.failTwice(1)
    expect(r.reqs.map(q => q.text)).toEqual(['a', 'b', 'b']) // c is not asked for
    await r.clips[0]!.end()
    expect(r.clips.map(c => c.text)).toEqual(['a'])
    expect(r.left).toEqual(['b', 'c'])
  })
  test('a failure that says `retry: false` is not asked for again, without any status', async () => {
    for (const retry of [false, undefined]) {
      const r = rig()
      r.out.render = text => { r.log.push(`ask ${text}`); return Promise.reject(Object.assign(new Error('no'), { retry })) }
      await r.go('x', 'y')
      await r.retry()
      expect(r.log.filter(l => l === 'ask x')).toHaveLength(retry === false ? 1 : 2) // the control: asked once more
      expect(r.left).toEqual(['x', 'y'])
    }
  })
  test('render is told which piece it is: index, of', async () => {
    const seen: [number, number][] = []
    const r = rig()
    const inner = r.out.render
    r.out.render = (text, o) => { seen.push([o.index, o.of]); return inner(text, o) }
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    await r.reqs[1]!.ok()
    await r.clips[0]!.end()
    expect(seen).toEqual([[0, 3], [1, 3], [2, 3]])
  })
  test('two in a row: everything from the first of them is given back, once what plays has ended', async () => {
    const r = rig()
    await r.go('a', 'b', 'c', 'd')
    await r.reqs[0]!.ok()
    await r.failTwice(1)
    await r.failTwice(3)
    expect(r.reqs.map(q => q.text)).toEqual(['a', 'b', 'b', 'c', 'c'])
    expect(r.left).toBeNull()
    await r.clips[0]!.end()
    expect(r.left).toEqual(['b', 'c', 'd'])
  })
  test('the last one is given back, not dropped', async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.reqs[0]!.ok()
    await r.failTwice(1)
    await r.clips[0]!.end()
    expect(r.left).toEqual(['b'])
  })
  test('nothing has sounded yet: all of it is given back after the second try of the first', async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.failTwice(0)
    expect(r.left).toEqual(['a', 'b'])
    expect(r.reqs.map(q => q.text)).toEqual(['a', 'a'])
    expect(r.starts).toBe(0)
  })
  test('a piece that was refused (4xx) is not asked for again: given back at once', async () => {
    for (const status of [400, 429, 499]) {
      const r = rig()
      await r.go('a', 'b', 'c')
      await r.reqs[0]!.fail(status)
      expect(r.left).toEqual(['a', 'b', 'c'])
      const m = rig()
      await m.go('a', 'b', 'c')
      await m.reqs[0]!.ok()
      await m.reqs[1]!.fail(status)
      await m.retry()
      await m.clips[0]!.end()
      expect(m.left).toEqual(['b', 'c']) // nor is the next one, or b would not be heard
      expect(m.reqs.length).toBe(2)
    }
    const s = rig()
    await s.go('a')
    await s.reqs[0]!.fail(500)
    await s.retry()
    expect(s.reqs.length).toBe(2)
  })
  test('a piece that took long to fail is not asked for again: a 30 s failure stays one', async () => {
    const r = rig()
    await r.go('a', 'b')
    r.clock.advance(QUICK_MS - 1); await flush()
    await r.reqs[0]!.fail()
    await r.retry()
    expect(r.reqs.length).toBe(2)
    r.clock.advance(30_000); await flush()
    await r.reqs[1]!.fail()
    expect(r.left).toEqual(['a', 'b'])
    expect(r.clock.pending()).toBe(0)
    const m = rig()
    await m.go('a', 'b', 'c')
    await m.reqs[0]!.ok()
    m.clock.advance(30_000); await flush()
    await m.reqs[1]!.fail()
    await m.clips[0]!.end()
    expect(m.left).toEqual(['b', 'c'])
    expect(m.reqs.length).toBe(2)
  })
  test('a clip that will not play: given back from there, and the fetch is dropped', async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.reqs[0]!.ok()
    await r.clips[0]!.break()
    expect(r.left).toEqual(['a', 'b'])
    expect(r.reqs[1]!.signal.aborted).toBe(true)
  })
  test('render or play that throws instead of rejecting counts the same', async () => {
    const r = rig()
    r.out.play = () => { throw new Error('no') }
    await r.go('a', 'b')
    await r.reqs[0]!.ok()
    expect(r.left).toEqual(['a', 'b'])
    const s = rig()
    s.out.render = () => { throw new Error('no') }
    await s.go('a')
    await s.retry()
    expect(s.left).toEqual(['a'])
  })
  test('an onStart that throws changes nothing', async () => {
    const r = rig()
    r.out.onStart = () => { throw new Error('page bug') }
    await r.go('a')
    await r.reqs[0]!.ok()
    expect(r.clips.length).toBe(1)
  })
})

describe('playPieces: patient, but not for ever', () => {
  test("somebody else's long render is in front of the next piece: it waits, and the voice stays", async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.reqs[0]!.ok(); await r.clips[0]!.end()
    r.clock.advance(60_000); await flush()
    expect(r.left).toBeNull()
    await r.reqs[1]!.ok()
    expect(r.clips.map(c => c.text)).toEqual(['a', 'b'])
  })
  test('a next piece that does not come in time: the rest is given back, its fetch dropped', async () => {
    const r = rig()
    await r.go('a', 'b', 'c')
    await r.reqs[0]!.ok()
    r.clock.advance(600_000); await flush() // while something sounds there is no hole
    expect(r.left).toBeNull()
    await r.clips[0]!.end()
    r.clock.advance(MAX_GAP_MS - 1); await flush()
    expect(r.left).toBeNull()
    r.clock.advance(1); await flush()
    expect(r.left).toEqual(['b', 'c'])
    expect(r.reqs[1]!.signal.aborted).toBe(true)
    await r.reqs[1]!.ok()
    expect(r.clips.length).toBe(1)
  })
  test('the first piece is waited for just as long, and not longer', async () => {
    const r = rig()
    await r.go('a')
    r.clock.advance(MAX_GAP_MS - 1); await flush()
    expect(r.left).toBeNull()
    await r.reqs[0]!.ok()
    expect(r.clips.length).toBe(1)
    const s = rig()
    await s.go('a', 'b')
    s.clock.advance(MAX_GAP_MS); await flush()
    expect(s.left).toEqual(['a', 'b'])
    expect(s.reqs[0]!.signal.aborted).toBe(true)
    expect(s.starts).toBe(0)
  })
  test('maxGapMs Infinity waits', async () => {
    const r = rig({ maxGapMs: Infinity })
    await r.go('a', 'b')
    await r.reqs[0]!.ok(); await r.clips[0]!.end()
    r.clock.advance(600_000); await flush()
    await r.reqs[1]!.ok()
    expect(r.clips.map(c => c.text)).toEqual(['a', 'b'])
  })
})

describe('playPieces: one voice per reply', () => {
  test('nothing fell back: every piece is asked for in the voice itself', async () => {
    const r = rig()
    await r.go('a', 'b')
    await r.reqs[0]!.ok()
    expect(r.reqs.map(q => q.engine)).toEqual([null, null])
  })
  test('it fell back in the middle: the rest stays there, also when a try fails', async () => {
    const r = rig()
    await r.go('a', 'b', 'c', 'd')
    await r.reqs[0]!.ok()
    await r.reqs[1]!.ok({ engine: 'piper', fellBack: true })
    await r.clips[0]!.end()
    await r.reqs[2]!.fail()
    await r.retry()
    await r.reqs[3]!.ok({ engine: 'piper', fellBack: false })
    await r.clips[1]!.end()
    expect(r.reqs.map(q => [q.text, q.engine])).toEqual([['a', null], ['b', null], ['c', 'piper'], ['c', 'piper'], ['d', 'piper']])
  })
  test('a new reply starts with the voice itself again', async () => {
    const r = rig()
    await r.go('a')
    await r.reqs[0]!.ok({ engine: 'piper', fellBack: true }); await r.clips[0]!.end()
    await r.go('b')
    expect(r.reqs[1]!.engine).toBeNull()
  })
})

// ---------------------------------------------------------------- the speaker

const P = { voice: 'kokoro:af_heart', pitch: 1.2, rate: 0.9 }
const THREE = 'The first one is here. The second one is there! Is the third one anywhere?'

function speakerRig(o: { hasBrowser?: boolean; down?: (text: string) => boolean } = {}) {
  const clock = fakeClock()
  const said: string[] = []
  const asked: { text: string; prefs: unknown; engine: string | null }[] = []
  const playing: (() => void)[] = []
  const pending: (() => void)[] = []
  let hold = false
  const out: SpeechOutputs = {
    prime() {},
    stop() { while (playing.length) playing.shift()!() },
    render: async (text, prefs, r) => {
      asked.push({ text, prefs, engine: r.engine })
      if (hold) await new Promise<void>(res => pending.push(res))
      if (o.down?.(text)) throw new Error('down')
      return { clip: text as unknown as Blob, engine: 'kokoro' }
    },
    play: clip => { said.push(`host:${clip as unknown as string}`); return new Promise(res => playing.push(res)) },
    browser: async text => { said.push(`browser:${text}`) },
    ...(o.hasBrowser === undefined ? {} : { hasBrowser: () => o.hasBrowser! }),
  }
  const sp = createSpeaker(out, clock)
  const end = async () => { playing.shift()?.(); await flush(30) }
  return { sp, said, asked, clock, pending, end, holdRender() { hold = true } }
}

describe('speaker', () => {
  test('a reply is spoken sentence by sentence, with the same voice, pitch and rate for each', async () => {
    const r = speakerRig()
    let done = false
    void r.sp.say(THREE, 'piper', P).then(() => { done = true })
    await flush(30)
    expect(r.said).toEqual(['host:The first one is here.'])
    expect(r.asked.length).toBe(2)
    await r.end(); await r.end()
    expect(r.sp.speaking).toBe(true)
    expect(done).toBe(false)
    await r.end()
    expect(done).toBe(true)
    expect(r.sp.speaking).toBe(false)
    expect(r.said.map(s => s.slice(5)).join(' ')).toBe(THREE)
    for (const a of r.asked) expect(a).toMatchObject({ prefs: P, engine: null })
  })
  test('it splits what is READ OUT, not the raw text', async () => {
    const r = speakerRig()
    void r.sp.say('**See** https://example.com/a.html?b=c. It has all of the details.\n[attached image: /x/y.png]', 'piper', P)
    await flush(30); await r.end(); await r.end()
    expect(r.asked.map(a => a.text).join(' ')).toBe('See a link It has all of the details.')
  })
  test('the browser voice gets the whole text in one go', async () => {
    const r = speakerRig()
    await r.sp.say(THREE, 'browser', P)
    expect(r.said).toEqual([`browser:${THREE}`])
  })
  test('the host is down: the browser says all of it', async () => {
    const r = speakerRig({ down: () => true })
    const p = r.sp.say(THREE, 'piper', P)
    await flush(30)
    r.clock.advance(RETRY_AFTER_MS)
    await p
    expect(r.said).toEqual([`browser:${THREE}`])
  })
  test('a very long reply: the host speaks as much of it as of one text; a browser that has to say it all says all of it', async () => {
    const long = 'This is one sentence of it. '.repeat(100).trim()
    const r = speakerRig()
    void r.sp.say(long, 'piper', P)
    await flush(30)
    for (let i = 0; i < 120; i++) await r.end()
    expect(r.sp.speaking).toBe(false)
    expect(r.said.map(s => s.slice(5)).join(' ')).toBe(long.slice(0, 2000).trim())
    const d = speakerRig({ down: () => true })
    const p = d.sp.say(long, 'piper', P)
    await flush(30)
    d.clock.advance(RETRY_AFTER_MS)
    await p
    expect(d.said).toEqual([`browser:${long}`])
  })
  test('the host goes down halfway: the browser says what is left', async () => {
    const r = speakerRig({ down: t => !t.startsWith('The first') })
    void r.sp.say(THREE, 'piper', P)
    for (let i = 0; i < 4; i++) { await flush(30); r.clock.advance(RETRY_AFTER_MS) }
    await flush(30); await r.end()
    expect(r.said).toEqual(['host:The first one is here.', 'browser:The second one is there! Is the third one anywhere?'])
  })
  test('hush: the say() promise settles, nothing more is asked, said or played; the next reply is not disturbed', async () => {
    const r = speakerRig()
    let done = false
    void r.sp.say(THREE, 'piper', P).then(() => { done = true })
    await flush(30)
    r.sp.hush()
    await flush(30)
    expect(done).toBe(true)
    expect(r.sp.speaking).toBe(false)
    const asked = r.asked.length
    void r.sp.say('Another answer, to something else.', 'piper', P)
    await flush(30)
    expect(r.said).toEqual(['host:The first one is here.', 'host:Another answer, to something else.'])
    expect(r.asked.length).toBe(asked + 1)
    expect(r.sp.speaking).toBe(true)
    await r.end()
    expect(r.sp.speaking).toBe(false)
  })
  test('hush before the first sound: the late answer is ignored, and the browser does not step in', async () => {
    const r = speakerRig()
    r.holdRender()
    void r.sp.say(THREE, 'piper', P)
    await flush(30)
    r.sp.hush()
    for (const p of r.pending) p()
    await flush(30)
    r.clock.advance(60_000); await flush(30)
    expect(r.said).toEqual([])
  })
  test('onStart: once per reply, when it is heard and not before; also for the browser voice; never after a hush', async () => {
    const r = speakerRig()
    r.holdRender()
    let n = 0
    void r.sp.say(THREE, 'piper', P, () => { n++ })
    await flush(30)
    expect(n).toBe(0)
    r.pending.shift()!(); await flush(30)
    expect(n).toBe(1)
    r.pending.shift()!(); await r.end()
    expect(r.said.length).toBe(2)
    expect(n).toBe(1)
    r.sp.hush()
    let b = 0
    await r.sp.say(THREE, 'browser', P, () => { b++ })
    expect(b).toBe(1)
    void r.sp.say(THREE, 'piper', P, () => { b++ })
    await flush(30)
    r.sp.hush()
    for (const p of r.pending) p()
    await flush(30)
    expect(b).toBe(1)
  })
  test('the host goes down after the first piece: onStart is not called again for the browser', async () => {
    const r = speakerRig({ down: t => !t.startsWith('The first') })
    let n = 0
    void r.sp.say(THREE, 'piper', P, () => { n++ })
    for (let i = 0; i < 4; i++) { await flush(30); r.clock.advance(RETRY_AFTER_MS) }
    await flush(30); await r.end()
    expect(r.said.length).toBe(2)
    expect(n).toBe(1)
  })
  test('a page without a browser voice waits for the host instead of going silent', async () => {
    for (const hasBrowser of [false, true]) {
      const r = speakerRig({ hasBrowser })
      r.holdRender()
      void r.sp.say(THREE, 'piper', P)
      await flush(30)
      r.pending.shift()!(); await flush(30)
      await r.end()
      r.clock.advance(MAX_GAP_MS); await flush(30)
      expect(r.said.length).toBe(hasBrowser ? 2 : 1)
      r.pending.shift()!(); await flush(30)
      expect(r.said[1]).toBe(hasBrowser ? 'browser:The second one is there! Is the third one anywhere?' : 'host:The second one is there!')
    }
  })
})

describe('talking over an answer that is spoken in pieces', () => {
  test('it stops, the rest is dropped, and the new turn is heard', async () => {
    const r = speakerRig()
    const mic = fakeMic(r.clock)
    let onDb: (db: number) => void = () => {}
    const turns: string[] = []
    let spoken = 0
    const live = createLive({ ...mic.deps, meter: (_s, fn) => { onDb = fn; return () => { onDb = () => {} } } }, {
      onPhase() {},
      stopSpeech: () => r.sp.hush(),
      async onUtterance(_a, turn) {
        turns.push('turn')
        if (turns.length === 1) await r.sp.say(THREE, 'piper', P, () => { spoken++; turn.speaking() })
      },
    })
    const sound = async (db: number | number[], ms: number) => {
      const p = [db].flat()
      for (let t = 0, i = 0; t < ms; t += 33, i++) { onDb(p[i % p.length]!); r.clock.advance(33); if (i % 5 === 0) await flush(30) }
      await flush(30)
    }
    const talk = [-27, -24, -25, -26, -30, -38, -37, -32]
    await live.start()
    await sound(-62, 500); await sound(talk, 900); await sound(-62, 1200)
    expect(spoken).toBe(1)
    expect(live.phase).toBe('speaking')
    await sound(-48, 1500)
    await r.end() // the second piece
    expect(live.phase).toBe('speaking')
    await sound(-48, 800)
    await sound(talk, 900)
    expect(live.phase).toBe('hearing')
    expect(r.sp.speaking).toBe(false)
    expect(r.said.length).toBe(2) // the third piece never came
    await sound(-62, 1300)
    expect(turns.length).toBe(2)
    live.stop()
  })
})

test("talk SDK: speak() passes onStart on, and the queue runs on the SDK's clock", async () => {
  const clock = fakeClock()
  const said: string[] = []
  let up = true
  const ends: (() => void)[] = []
  const { sdk, host } = createPageSDK({
    profile: 'owner', bot: 'demo', kv: memoryKV(), transport: fakeTransport().t, recorder: fakeMic(clock).deps, mic: true, secure: true,
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    speech: {
      prime() {}, stop() {},
      render: async t => { if (!up) throw new Error('down'); up = false; return { clip: t as unknown as Blob } },
      play: async c => { said.push(`host:${c as unknown as string}`); await new Promise<void>(r => ends.push(r)) },
      browser: async t => { said.push(`browser:${t}`) },
    },
  })
  host.setVoiceHost({ ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart'] })
  let starts = 0
  const p = sdk.speak(THREE, { onStart: () => { starts++ } })
  await flush(30)
  expect(starts).toBe(1)
  ends[0]!()
  for (let i = 0; i < 3; i++) { clock.advance(RETRY_AFTER_MS); await flush(30) }
  expect(said.length).toBe(2)
  expect(await p).toBe('done')
  expect(starts).toBe(1)
  host.dispose()
})

// ---------------------------------------------------------------- the browser's half

describe('domSpeech', () => {
  const g = globalThis as Record<string, unknown>
  const names = ['Audio', 'window', 'fetch', 'speechSynthesis'] as const
  const saved: Record<string, unknown> = {}
  const url = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  class FakeAudio {
    src = ''; preload = ''; paused = true
    onended: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor() { els.push(this) }
    async play() { if (blocked) throw Object.assign(new Error('gesture'), { name: 'NotAllowedError' }); this.paused = false; played.push(this.src) }
    pause() { this.paused = true } // like the real one: no `ended`
  }
  let els: FakeAudio[] = []
  let played: string[] = []
  let urls: string[] = []
  let blocked = false
  let fetched: { body: Record<string, unknown>; signal: AbortSignal }[] = []
  let headers: Record<string, string> = {}
  beforeEach(() => {
    for (const n of names) saved[n] = g[n]
    els = []; played = []; urls = []; blocked = false; fetched = []; headers = { 'x-voice-engine': 'kokoro' }
    g.Audio = FakeAudio
    g.window = {}
    let n = 0
    URL.createObjectURL = () => { const u = `blob:${++n}` as const; urls.push(u); return u }
    URL.revokeObjectURL = u => { urls = urls.filter(x => x !== u) }
    g.fetch = async (_u: string, init: { body: string; signal: AbortSignal }) => {
      fetched.push({ body: JSON.parse(init.body), signal: init.signal })
      return new Response(new Uint8Array(10), { headers })
    }
  })
  afterEach(() => {
    for (const n of names) { if (saved[n] === undefined) delete g[n]; else g[n] = saved[n] }
    URL.createObjectURL = url.create; URL.revokeObjectURL = url.revoke
  })
  const make = async (): Promise<SpeechOutputs> => ((await import(domPath)) as { domSpeech(): SpeechOutputs }).domSpeech()

  test('render: voice, pitch, rate, the engine to stay with and the abort signal reach the host; who spoke comes back', async () => {
    const d = await make()
    const ac = new AbortController()
    expect(await d.render('hello', P, { engine: null, signal: ac.signal })).toMatchObject({ engine: 'kokoro', fellBack: false })
    expect(fetched[0]!.body).toEqual({ text: 'hello', ...P })
    expect(fetched[0]!.signal).toBe(ac.signal)
    headers = { 'x-voice-engine': 'piper', 'x-voice-fallback': 'worker exited' }
    expect(await d.render('hello', P, { engine: 'piper', signal: ac.signal })).toMatchObject({ engine: 'piper', fellBack: true })
    expect(fetched[1]!.body.engine).toBe('piper')
  })
  test('clips play one after the other on ONE element (the one a press unlocked), and their URLs are freed', async () => {
    const d = await make()
    for (const i of [1, 2]) {
      let done = false
      const p = d.play(new Blob(['x'])).then(() => { done = true })
      await flush()
      expect(played.length).toBe(i)
      expect(done).toBe(false)
      els[0]!.onended!()
      await p
    }
    expect(els.length).toBe(1)
    expect(played).toEqual(['blob:1', 'blob:2'])
    expect(urls).toEqual([])
  })
  test('stop() ends the clip that is playing, and does not touch the next one', async () => {
    const d = await make()
    const p = d.play(new Blob(['x']))
    await flush()
    d.stop()
    await p
    expect(els[0]!.paused).toBe(true)
    let done = false
    void d.play(new Blob(['y'])).then(() => { done = true })
    await flush()
    expect(done).toBe(false)
    d.stop(); await flush()
    expect(done).toBe(true)
  })
  test('a clip that may not play, or is broken, rejects', async () => {
    const d = await make()
    blocked = true
    await expect(d.play(new Blob(['x']))).rejects.toThrow('gesture')
    blocked = false
    const p = d.play(new Blob(['x']))
    els[0]!.onerror!()
    await expect(p).rejects.toThrow('audio error')
    expect(urls).toEqual([])
  })
  test('hasBrowser', async () => {
    const d = await make()
    expect(d.hasBrowser!()).toBe(false)
    g.window = { speechSynthesis: {} }
    expect(d.hasBrowser!()).toBe(true)
  })
})

describe('speaker: the mouth follows the player', () => {
  // One piece with a known envelope (10 windows of 100 ms) and a player that says how far in it is.
  function clockRig(playerAt: () => number, withClock = true) {
    const clock = fakeClock()
    const playing: (() => void)[] = []
    const env = { windowMs: 100, envelope: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] }
    const out: SpeechOutputs = {
      prime() {},
      stop() { while (playing.length) playing.shift()!() },
      render: async text => ({ clip: text as unknown as Blob, engine: 'kokoro', envelope: env }),
      play: () => new Promise(res => playing.push(res)),
      browser: async () => {},
      ...(withClock ? { clockFor: () => playerAt } : {}),
    }
    const sp = createSpeaker(out, clock)
    const pieces: { envelope: number[]; clock?: () => number }[] = []
    void sp.say('Just the one sentence.', 'piper', P, undefined, (e, c) => { pieces.push({ envelope: [...e.envelope], ...(c ? { clock: c } : {}) }) })
    return { pieces }
  }
  test('with a player clock, the piece comes with it, counted from the start of what is sent', async () => {
    let at = 0
    const r = clockRig(() => at)
    await flush(30)
    expect(r.pieces.length).toBe(1)
    expect(r.pieces[0]!.envelope.length).toBe(10)
    at = 0.35
    expect(r.pieces[0]!.clock!()).toBeCloseTo(0.35)
  })
  test('an envelope that comes late skips what the PLAYER has played, and its clock is offset to match', async () => {
    const r = clockRig(() => 0.3)
    await flush(30)
    expect(r.pieces[0]!.envelope).toEqual([0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9])
    expect(r.pieces[0]!.clock!()).toBeCloseTo(0)
  })
  test('not sounding (negative) stays negative, so a mouth stays shut', async () => {
    let at = 0
    const r = clockRig(() => at)
    await flush(30)
    at = -1
    expect(r.pieces[0]!.clock!()).toBeLessThan(0)
  })
  test('without a player clock nothing changes: no clock is passed', async () => {
    const r = clockRig(() => 0, false)
    await flush(30)
    expect(r.pieces[0]!.clock).toBeUndefined()
    expect(r.pieces[0]!.envelope.length).toBe(10)
  })
})
