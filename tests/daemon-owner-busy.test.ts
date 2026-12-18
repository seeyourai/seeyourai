// "Is this home's dashboard running?" when it is up but slow (lib/access/daemon-proof.ts daemonOwner): a refused
// connection is "none" at once; no answer in the short time gets a second, longer look, and no answer then is "busy",
// never "none" (a busy dashboard was once reported as not running while it answered in 3.5 s).
import { afterEach, describe, expect, test } from 'bun:test'
import { callBroke, daemonOwner } from '../src/lib/access/daemon-proof.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** A dashboard that answers /healthz after `ms` (a plain one, without the proof: 'unknown'). */
function answersAfter(ms: number, calls: number[]) {
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    calls.push(Date.now())
    const signal = init?.signal
    return new Promise<Response>((resolve, reject) => {
      const t = setTimeout(() => resolve(Response.json({ ok: true, service: 'seeyourai' })), ms)
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason) })
    })
  }) as typeof fetch
}

describe('daemonOwner on a slow dashboard', () => {
  test('a slow answer is waited for on a second look', async () => {
    const calls: number[] = []
    answersAfter(120, calls)
    expect(await daemonOwner(4300, '/h', 50, 1000)).toBe('unknown')
    expect(calls).toHaveLength(2)
  })
  test('no answer on the second look either: busy, not "not running"', async () => {
    const calls: number[] = []
    answersAfter(5000, calls)
    expect(await daemonOwner(4300, '/h', 30, 60)).toBe('busy')
    expect(calls).toHaveLength(2)
  })
  test('a caller that can do without it gets busy at once, with no second look', async () => {
    const calls: number[] = []
    answersAfter(5000, calls)
    expect(await daemonOwner(4300, '/h', 30, 0)).toBe('busy')
    expect(calls).toHaveLength(1)
  })
  test('nothing listening is "none" at once', async () => {
    let n = 0
    globalThis.fetch = (async () => { n++; throw Object.assign(new Error('Unable to connect. Is the computer able to access the url?'), { code: 'ConnectionRefused' }) }) as unknown as typeof fetch
    expect(await daemonOwner(4300, '/h', 30, 1000)).toBe('none')
    expect(n).toBe(1)
  })
})

describe('callBroke', () => {
  test('a cut connection is a busy dashboard; a refused one has stopped', () => {
    expect(callBroke(4300, 'GET', '/api/jobs?worker=demo-linux', Object.assign(new Error('closed'), { code: 'ECONNRESET' })))
      .toBe('the dashboard on port 4300 closed the connection before it answered GET /api/jobs (ECONNRESET): it is running but busy; try again in a minute')
    expect(callBroke(4300, 'POST', '/api/jobs', Object.assign(new Error('Unable to connect'), { code: 'ConnectionRefused' })))
      .toBe('the dashboard on port 4300 stopped while answering POST /api/jobs: check it with seeyourai daemon status')
  })
})
