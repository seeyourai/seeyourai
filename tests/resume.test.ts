// The app tells the page it is back (seeyourai:resume); views re-read and renew, never reload.
import { describe, expect, test } from 'bun:test'
import { RESUME_EVENT, onResume, type ResumeTarget } from '../src/ui/resume.ts'
import { startPolling, type PollPage, type PollTimers } from '../src/ui/poll.ts'

function fakeDoc(hidden = false) {
  const by = new Map<string, Set<() => void>>()
  const doc: PollPage & ResumeTarget & { hidden: boolean } = {
    hidden,
    addEventListener: (t: string, fn: () => void) => { (by.get(t) ?? by.set(t, new Set()).get(t)!).add(fn) },
    removeEventListener: (t: string, fn: () => void) => { by.get(t)?.delete(fn) },
  }
  return { doc, fire: (t: string) => { for (const f of [...(by.get(t) ?? [])]) f() }, count: (t: string) => by.get(t)?.size ?? 0 }
}
function fakeTimers() {
  const live = new Map<number, () => void>()
  let n = 1
  const timers: PollTimers = { setInterval: fn => { live.set(n, fn); return n++ }, clearInterval: h => { live.delete(h as number) } }
  return { timers, live }
}

describe('onResume', () => {
  test('runs on every resume and stops when asked', () => {
    const d = fakeDoc()
    let n = 0
    const off = onResume(() => n++, d.doc)
    d.fire(RESUME_EVENT); d.fire(RESUME_EVENT)
    expect(n).toBe(2)
    off()
    d.fire(RESUME_EVENT)
    expect(n).toBe(2)
    expect(d.count(RESUME_EVENT)).toBe(0)
  })
  test('with no document it is a no-op', () => {
    expect(() => onResume(() => {}, undefined)()).not.toThrow()
  })
})

describe('polling on resume', () => {
  test('a resume reads again now and keeps one interval, with no reload', () => {
    const d = fakeDoc()
    const t = fakeTimers()
    let runs = 0
    const stop = startPolling(() => runs++, 60_000, d.doc, t.timers)
    expect(runs).toBe(1)
    d.fire(RESUME_EVENT)
    expect(runs).toBe(2)
    expect(t.live.size).toBe(1)
    stop()
    expect(d.count(RESUME_EVENT)).toBe(0)
    expect(t.live.size).toBe(0)
  })
  test('a resume wakes a view the page still thinks is hidden', () => {
    const d = fakeDoc(true)
    const t = fakeTimers()
    let runs = 0
    startPolling(() => runs++, 60_000, d.doc, t.timers)
    expect(runs).toBe(0)
    d.fire(RESUME_EVENT)
    expect(runs).toBe(1)
    expect(t.live.size).toBe(1)
  })
})
