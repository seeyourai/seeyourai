// HOW MANY TIMES MAY A PIN BE GUESSED? Six digits are a million, which is nothing
// to a program, so there are two limits, separate from the password's:
//
//   per address  5 wrong, then 15 minutes, doubling (lib/access/throttle);
//   everyone     10 wrong within a day, then 15 minutes, doubling to a day. A
//                right PIN clears nothing here: it says nothing about who typed
//                the wrong ones. A week without a wrong one does.
//
// At the second limit a guesser gets 70 tries on the first day and ten a day after
// that, whatever addresses it has, and anyone near can close the PIN for everyone. So this never touches the
// password, a passkey, asking the owner, or someone at this machine.
//
// In memory, like the other throttle: restarting the daemon forgives everyone.

import { createThrottle, lockoutMs, type ThrottleCheck } from './throttle.ts'

export const PIN_GLOBAL_FAILURES = 10
const DAY = 24 * 60 * 60 * 1000
/** Wrong PINs waiting to be checked; each check is slow on purpose. */
const MAX_WAITING = 20

export type PinAttempt = { ok: true } | { ok: false; kind: 'wrong' } | { ok: false; kind: 'locked'; scope: 'address' | 'everyone'; retryAfterSec: number } | { ok: false; kind: 'busy' }

export interface PinGuard {
  /** Check one PIN. One at a time, so two guesses cannot both pass the same limit. */
  attempt(ip: string | null | undefined, verify: () => Promise<boolean>): Promise<PinAttempt>
}

export function createPinGuard(o: { now?: () => number; log?: (line: string) => void } = {}): PinGuard {
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const perAddress = createThrottle({ log: l => log(`${l} (PIN)`) })
  let wrong: number[] = []
  let level = 0
  let until = 0
  let queue: Promise<unknown> = Promise.resolve()
  let waiting = 0

  const locked = (scope: 'address' | 'everyone', retryAfterSec: number): PinAttempt => ({ ok: false, kind: 'locked', scope, retryAfterSec })
  const check = (ip: string | null | undefined): PinAttempt | null => {
    const t = now()
    if (until > t) return locked('everyone', Math.ceil((until - t) / 1000))
    const c: ThrottleCheck = perAddress.check(ip, t)
    return c.locked ? locked('address', c.retryAfterSec) : null
  }
  const run = async (ip: string | null | undefined, verify: () => Promise<boolean>): Promise<PinAttempt> => {
    const no = check(ip)
    if (no) return no
    if (await verify()) { perAddress.succeed(ip, 'admin'); return { ok: true } }
    const t = now()
    perAddress.fail(ip, 'admin', t)
    if (level && t - Math.max(until, wrong[wrong.length - 1] ?? 0) > 7 * DAY) level = 0
    wrong = [...wrong.filter(at => t - at < DAY), t]
    if (wrong.length >= PIN_GLOBAL_FAILURES) {
      wrong = []
      const ms = lockoutMs(++level)
      until = t + ms
      log(`daemon: PIN LOCKED for everyone for ${Math.round(ms / 60000)} min after ${PIN_GLOBAL_FAILURES} wrong PINs (lockout #${level})`)
    }
    return check(ip) ?? { ok: false, kind: 'wrong' }
  }
  return {
    async attempt(ip, verify) {
      if (waiting >= MAX_WAITING) return { ok: false, kind: 'busy' }
      waiting++
      const mine = queue.then(() => run(ip, verify))
      queue = mine.catch(() => {})
      try { return await mine } finally { waiting-- }
    },
  }
}
