// WHO GETS THEIR PASSWORD CHECKED NEXT. A check takes 64 MB and a tenth of a second
// on purpose, so there is one at a time, and counting a wrong one is part of it:
// two guesses cannot both pass the same limit (lib/access/throttle).
//
// The line is short, and kept usable for the owner while someone floods it:
//   - an address has at most two in it (IPv6: a /64), so one device cannot fill it;
//   - whoever has fewer wrong answers goes first, and when the line is full takes
//     the place of whoever has the most.
// What is left: twenty or more addresses that have not guessed wrong yet can fill
// it. Each is locked out for 15 minutes after five, so filling it without a break
// takes well over a thousand addresses.

import { normalizeIp } from './peer-access.ts'
import type { Throttle } from './throttle.ts'

const PER_ADDRESS = 2
const MAX_WAITING = 20

export type PasswordAttempt = { ok: true } | { ok: false; kind: 'wrong'; retryAfterSec?: number } | { ok: false; kind: 'locked'; retryAfterSec: number } | { ok: false; kind: 'busy' }

export interface PasswordGuard {
  /**
   * `ip` is what wrong answers count against; `place` (default the same) is whose
   * turn it takes. They differ behind a local proxy while sign-in is off.
   */
  attempt(throttle: Throttle, ip: string | null | undefined, verify: () => Promise<boolean>, place?: string | null): Promise<PasswordAttempt>
}

/** One line per address; a /64 is one household, not 2^64 of them. */
function placeKey(ip: string | null | undefined): string {
  const a = normalizeIp(ip) || '<unknown>'
  if (!a.includes(':')) return a
  const [head = '', tail] = a.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':')
}

export function createPasswordGuard(): PasswordGuard {
  type Turn = { key: string; wrong: () => number; run: () => Promise<void>; refuse: () => void }
  let waiting: Turn[] = []
  let busy = false

  const drain = async () => {
    if (busy) return
    busy = true
    try {
      while (waiting.length) {
        const fewest = Math.min(...waiting.map(t => t.wrong()))
        const next = waiting.find(t => t.wrong() === fewest)!
        waiting = waiting.filter(t => t !== next)
        await next.run()
      }
    } finally { busy = false }
  }

  return {
    attempt(throttle, ip, verify, place = ip ?? null) {
      const locked = (): PasswordAttempt | null => {
        const c = throttle.check(ip)
        return c.locked ? { ok: false, kind: 'locked', retryAfterSec: c.retryAfterSec } : null
      }
      const no = locked()
      if (no) return Promise.resolve(no)
      return new Promise<PasswordAttempt>((done, fail) => {
        const refuse = () => done({ ok: false, kind: 'busy' })
        const key = placeKey(place)
        const wrong = () => throttle.failuresFor(ip)
        if (waiting.filter(t => t.key === key).length >= PER_ADDRESS) return refuse()
        if (waiting.length >= MAX_WAITING) {
          const most = Math.max(...waiting.map(t => t.wrong()))
          if (most <= wrong()) return refuse()
          const out = waiting.findLast(t => t.wrong() === most)!
          waiting = waiting.filter(t => t !== out)
          out.refuse()
        }
        const run = async () => {
          try {
            const late = locked()
            if (late) return done(late)
            if (await verify()) { throttle.succeed(ip, 'admin'); return done({ ok: true }) }
            const f = throttle.fail(ip, 'admin')
            done({ ok: false, kind: 'wrong', ...(f.locked ? { retryAfterSec: f.retryAfterSec } : {}) })
          } catch (e) { fail(e) }
        }
        waiting.push({ key, wrong, run, refuse })
        void drain()
      })
    },
  }
}
