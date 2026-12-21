// "Tell me if it goes quiet": this computer watches another of the owner's computers and tells the owner, once,
// when it stops answering, and once when it answers again. A computer that is down cannot say so itself (it
// may sit at a disk-unlock screen for days), so another one has to.
//
// The switch is per computer and kept here, on the WATCHING computer (KnownComputer.watch in computers.json),
// off by default. The daemon runs check() once a minute with the answer of the probe /api/peers already makes
// (remote-services.ts ComputerList.check): no new kind of request.
//
// The rules, each pinned in tests/quiet-watch.test.ts:
//   - Quiet = not answered for QUIET_AFTER_MS, and at least MIN_FAILED_CHECKS checks in a row without an answer.
//   - Never blame the other computer for this one's trouble: nothing is judged until this computer has been up and
//     checking for a full window (after a start, a wake from sleep, or its own network coming back), nor while it
//     cannot see itself on the tailnet, nor while nothing else it normally reaches answers. Then one log line, no message.
//     A message that could not be sent says the same: back before it got through, nothing is said.
//   - One message when it goes quiet, one when it is back. The state is kept in a file, so a daemon restart repeats
//     nothing, and a computer that flaps gets at most one pair per FLAP_MS.
//   - Quiet hours (ALERT_QUIET_HOURS in the install's config, as for the other alerts) hold a message to their end;
//     a computer back by then gets only the one "was quiet" line.
//   - Only facts: "has not answered since", never "crashed" or "is off".
//   - A hidden or forgotten computer is not watched; its state is dropped.
// Two computers watching a third each say it: there is no coordination, by design.

import { readFileSync } from 'node:fs'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { isQuietHours, type AlertClock } from '../lib/core/alert-clock.ts'
import type { KnownComputer } from '../lib/system/known-computers.ts'

/** Silent this long = quiet. */
export const QUIET_AFTER_MS = 15 * 60_000
/** And at least this many failed checks in a row, never one. */
export const MIN_FAILED_CHECKS = 3
/** A gap between this computer's own checks longer than this means it slept or was stopped: it waits a full window again. */
export const WAKE_GAP_MS = 3 * 60_000
/** At most one quiet/back pair per computer in this long. */
export const FLAP_MS = 6 * 60 * 60_000
/** Another computer that answered within this long is one this computer "normally reaches". */
export const NORMALLY_REACHED_MS = 24 * 60 * 60_000
/** How much of another computer's name goes into a message. */
export const NAME_MAX = 64

/** A computer's name as a message shows it: printable, one line, capped. It came from another computer: untrusted text. */
export function cleanName(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || 'a computer'
}

/** One quiet spell, as remembered across restarts. */
export interface QuietSpell {
  /** When it last answered before it went quiet (ms). */
  since: number
  /** The "has not answered" message went out. */
  told?: true
  /** Telling the owner was tried and reached no one: this computer may be the one cut off. Cleared once it is told. */
  unsent?: true
  /** Flapping: this spell is told to no one (one pair per FLAP_MS); only logged. */
  muted?: true
  /** When it answered again, while the line saying so is still owed (held for quiet hours, or not yet delivered). */
  backAt?: number
}

export interface QuietWatchState {
  /** By lower-cased name: the computers quiet right now. */
  quiet: Record<string, QuietSpell>
  /** By lower-cased name: when its last "has not answered" message (or single "was quiet" line) went out. */
  toldAt: Record<string, number>
}

const empty = (): QuietWatchState => ({ quiet: {}, toldAt: {} })

export function readQuietWatchState(path: string): QuietWatchState {
  try {
    const o = JSON.parse(readFileSync(path, 'utf8')) as Partial<QuietWatchState>
    return { quiet: o.quiet && typeof o.quiet === 'object' ? o.quiet : {}, toldAt: o.toldAt && typeof o.toldAt === 'object' ? o.toldAt : {} }
  } catch {
    return empty()
  }
}

/** "1:10 AM", or "Dec 3, 1:10 AM" when it is not the same day as `now`, on the alert clock. */
export function clockTime(ms: number, now: number, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(ms)
  const day = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'short', day: 'numeric' }).format(t)
  if (day(ms) === day(now)) return time
  return `${new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(ms)}, ${time}`
}

/** "15 min", "6 h", "4 days". */
export function spanWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `${h} h`
  return `${Math.round(h / 24)} days`
}

export const quietText = (name: string, since: number, now: number, tz: string, from: string): string =>
  `${cleanName(name)} has not answered since ${clockTime(since, now, tz)}. Seen from ${cleanName(from)}; you will hear once more when it answers again.`

export const backText = (name: string, since: number, back: number, now: number, tz: string): string =>
  `${cleanName(name)} is back. It was quiet from ${clockTime(since, now, tz)} to ${clockTime(back, now, tz)} (${spanWords(back - since)}).`

/** One check's facts, from the probe. */
export interface QuietCheck {
  /** Every remembered computer (computers.json), hidden and watched ones included. */
  known: readonly KnownComputer[]
  /** The names that answered this probe (any case), this computer's own included. */
  answered: readonly string[]
  /** This computer answered its own probe (it is on the tailnet and its daemon answers). */
  selfSeen: boolean
  /** This computer's name, for "Seen from …". */
  self: string
}

export interface QuietWatchDeps {
  /** Where the state is kept (a file in the watchdog folder). */
  file: string
  /** Tell the owner; true when someone was reached. */
  send: (text: string) => Promise<boolean>
  /** The quiet hours and time zone, read at each check (the install may change them). */
  clock: () => AlertClock
  log?: (line: string) => void
}

export interface QuietWatch {
  /** One check, at `now`, with the probe's answer. Returns the messages handed to send (for tests and the log). */
  check(c: QuietCheck, now: number): Promise<string[]>
  /** Drop what is kept about computers no longer watched (switched off, hidden, forgotten), with no probe. */
  prune(known: readonly KnownComputer[]): Promise<void>
}

export function createQuietWatch(d: QuietWatchDeps): QuietWatch {
  const log = d.log ?? (l => console.error(l))
  let state: QuietWatchState | null = null
  const load = () => (state ??= readQuietWatchState(d.file))
  const save = () => writeFileAtomic(d.file, JSON.stringify(load()) + '\n')
  // In memory only: a restart starts them over, which only makes it wait longer.
  let lastCheck: number | undefined
  let steadySince = 0
  const failed = new Map<string, number>()
  const answeredAt = new Map<string, number>()
  // One log line per reason, until the reason goes away.
  const said = new Set<string>()
  const once = (k: string, line: string) => { if (!said.has(k)) { said.add(k); log(`quiet watch: ${line}`) } }

  async function deliver(text: string, why: string): Promise<boolean> {
    const ok = await d.send(text).catch(() => false)
    if (ok) said.delete(`unsent:${why}`)
    else once(`unsent:${why}`, `could not reach the owner (${why}); trying again each minute`)
    return ok
  }

  function dropUnwatched(s: QuietWatchState, watchedKeys: ReadonlySet<string>): boolean {
    let dropped = false
    for (const k of Object.keys(s.quiet)) if (!watchedKeys.has(k)) { delete s.quiet[k]; dropped = true }
    for (const k of [...failed.keys()]) if (!watchedKeys.has(k)) { failed.delete(k); answeredAt.delete(k) }
    return dropped
  }

  // One check at a time: a slow probe must not let two checks tell the same thing.
  let busy = false

  return {
    async prune(known) {
      if (dropUnwatched(load(), new Set(known.filter(k => k.watch && !k.hidden).map(k => k.name.toLowerCase())))) await save()
    },
    async check(c, now) {
      if (busy) return []
      busy = true
      try { return await judge(c, now) } finally { busy = false }
    },
  }

  async function judge(c: QuietCheck, now: number): Promise<string[]> {
    const s = load()
    const sent: string[] = []
    let dirty = false
    const clock = d.clock()
    const quietHours = isQuietHours(new Date(now), clock)
    const key = (n: string) => n.toLowerCase()
    const answered = new Set(c.answered.map(key))
    const watched = c.known.filter(k => k.watch && !k.hidden)
    const watchedKeys = new Set(watched.map(k => key(k.name)))

    // Switched off, hidden or forgotten: nothing more is said about it.
    if (dropUnwatched(s, watchedKeys)) dirty = true
    for (const [k, at] of Object.entries(s.toldAt)) if (now - at >= FLAP_MS) { delete s.toldAt[k]; dirty = true }

    // This computer's own trouble first: a start, a wake, or its own network gone means wait a full window.
    if (lastCheck === undefined) steadySince = now
    else if (now - lastCheck > WAKE_GAP_MS) {
      steadySince = now
      log(`quiet watch: this computer did not check for ${spanWords(now - lastCheck)} (asleep, or stopped); waiting ${spanWords(QUIET_AFTER_MS)} before judging other computers`)
    }
    lastCheck = now
    if (!c.selfSeen) {
      steadySince = now
      once('self', 'this computer does not see itself on the tailnet, so it judges no other computer until it does')
    } else said.delete('self')

    for (const comp of watched) {
      const k = key(comp.name)
      const spell = s.quiet[k]
      if (answered.has(k)) {
        failed.set(k, 0)
        answeredAt.set(k, now)
        said.delete(`cannot-tell:${k}`)
        if (spell && spell.backAt === undefined) {
          if (spell.unsent && !spell.told) {
            // It could not reach the owner all that time either, and now both work: more likely this computer was cut off.
            delete s.quiet[k]
            log(`quiet watch: ${cleanName(comp.name)} answers again; not told, since this computer could not reach the owner meanwhile and may have been the one cut off`)
          } else if (spell.muted) {
            delete s.quiet[k]
            log(`quiet watch: ${cleanName(comp.name)} answers again; not told (at most one message pair every ${spanWords(FLAP_MS)})`)
          } else s.quiet[k] = { ...spell, backAt: now }
          dirty = true
        }
        continue
      }
      failed.set(k, (failed.get(k) ?? 0) + 1)
      if (spell) continue
      const since = answeredAt.get(k) ?? Date.parse(comp.lastSeen)
      if ((failed.get(k) ?? 0) < MIN_FAILED_CHECKS || now - since < QUIET_AFTER_MS) continue
      if (!c.selfSeen || now - steadySince < QUIET_AFTER_MS) continue
      // Anything else this computer normally reaches: when none of it answers either, the trouble is probably here.
      const others = c.known.filter(o => !o.hidden && key(o.name) !== k && key(o.name) !== key(c.self) &&
        now - (answeredAt.get(key(o.name)) ?? Date.parse(o.lastSeen)) < NORMALLY_REACHED_MS)
      if (others.length > 0 && !others.some(o => answered.has(key(o.name)))) {
        once(`cannot-tell:${k}`, `${cleanName(comp.name)} does not answer, but neither does anything else this computer normally reaches, so it says nothing`)
        continue
      }
      const told = s.toldAt[k]
      s.quiet[k] = told !== undefined && now - told < FLAP_MS ? { since, muted: true } : { since }
      if (s.quiet[k]!.muted) log(`quiet watch: ${cleanName(comp.name)} has not answered since ${new Date(since).toISOString()}; not told (at most one message pair every ${spanWords(FLAP_MS)})`)
      dirty = true
    }

    // Then what is owed, outside quiet hours: each line once. Saved before sending, so a restart repeats nothing.
    if (!quietHours) {
      for (const comp of watched) {
        const k = key(comp.name)
        const spell = s.quiet[k]
        if (!spell || spell.muted) continue
        if (spell.backAt !== undefined) {
          const text = backText(comp.name, spell.since, spell.backAt, now, clock.timeZone)
          const was = { ...spell }
          delete s.quiet[k]
          // A spell never told (held or undelivered) is told now as this one line: it counts as the pair.
          if (!was.told) s.toldAt[k] = now
          await save()
          if (await deliver(text, `${cleanName(comp.name)} is back`)) sent.push(text)
          else { s.quiet[k] = was; if (!was.told) delete s.toldAt[k]; await save() }
          dirty = false
        } else if (!spell.told) {
          const text = quietText(comp.name, spell.since, now, clock.timeZone, c.self)
          const { unsent: _u, ...rest } = spell
          s.quiet[k] = { ...rest, told: true }
          s.toldAt[k] = now
          await save()
          if (await deliver(text, `${cleanName(comp.name)} is quiet`)) sent.push(text)
          else { s.quiet[k] = { ...spell, unsent: true }; delete s.toldAt[k]; await save() }
          dirty = false
        }
      }
    }
    if (dirty) await save()
    return sent
  }
}
