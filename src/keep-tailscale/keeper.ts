// One look a minute, in the service of every computer. On shutdown the Mac app saves "off", and at its next start it writes
// on and off within a moment, in either order: when off comes last the computer is signed in, running, and cannot be reached.
//
//   After a restart   reconnects only in the first 15 minutes of a run of the app, at most 3 tries, and never after it was
//                     seen connected in that run: that is the owner switching it off, and it stays off over later starts too,
//                     until it is seen connected again
//   Always            reconnects whenever it is signed in and switched off, waiting longer after each failure
//   Off               does nothing, asks nothing
//
// Nobody chose: decided once from how the computer is used (`decide`).

import { readKeep, saveDefaultKeep } from './setting.ts'
import { type KeepState, readState, writeState } from './store.ts'
import { type AppRun, appRun, look, type Look, switchOn, type TailscaleParts } from './tailscale.ts'
import { backMessage, KEEP_LABEL, type KeepTrouble, RECONNECTED, troubleMessage, troubleWords } from './view.ts'

const MIN = 60_000
/** How long after the app's start "switched off" is taken for the start's doing. */
export const START_MS = 15 * MIN
export const TRIES_PER_START = 3
/** Not looked at before: at its start the Mac app writes on and off within a moment, and a look in between would find it connected,
 *  so that the off after it would pass for the owner's. */
export const SETTLE_MS = 45_000
/** After the first, second, ... failure in a row; the last one repeats. */
export const WAITS_MS = [1 * MIN, 2 * MIN, 5 * MIN, 15 * MIN] as const
/** Connected within this long after switching it on, or it counts as failed. */
export const CONNECT_MS = MIN
const LOOK_AGAIN_MS = 5_000
/** Seen off this many looks in a row after it was connected: by hand. Fewer can be the app on its way out, at a shutdown. */
export const OFF_LOOKS = 3
/** Tailscale says "logged out" while it still reads its account at the start: believed only after this long. */
const SIGNED_OUT_MS = 2 * MIN
/** A look that comes a moment early still counts: the looks are a minute apart, and so is the first wait. */
const EARLY_MS = 5_000

export interface KeeperDeps extends TailscaleParts {
  home: string
  /** The computer's name in a message. */
  computer: string
  platform: string
  /** Tells the owner, by a way that does not need Tailscale. False = nobody was reached. */
  tell: (text: string) => Promise<boolean>
  log: (line: string) => void
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const waitAfter = (failures: number): number => WAITS_MS[Math.min(failures, WAITS_MS.length) - 1] ?? 0
/** Also due when the clock was set back and the time noted is further off than any wait. */
const due = (at: number, now: number): boolean => now >= at - EARLY_MS || at - now > Math.max(...WAITS_MS)
/** ps counts a start from the boot time, which moves a little as the clock is set. */
const sameRun = (a: AppRun | null, b: AppRun): boolean => !!a && a.pid === b.pid && Math.abs(a.startedAt - b.startedAt) < MIN

/** One look, and what follows from it. The caller never runs two at once. */
export async function keepOnce(d: KeeperDeps): Promise<void> {
  const command = d.command()
  if (!command) return
  const keep = readKeep(d.home)
  const s = readState(d.home)
  const before = JSON.stringify(s)
  const save = () => { if (JSON.stringify(s) !== before) writeState(d.home, s) }
  if (keep === 'off' || keep === 'unknown') { Object.assign(s, { outage: null, offLooks: 0 }); return save() }

  const app = appRun(await d.processes())
  if (!app) return
  if (!sameRun(s.run, app)) {
    Object.assign(s, { run: app, seenConnected: false, tries: 0, nextTryAt: 0, offLooks: s.offLooks >= OFF_LOOKS ? OFF_LOOKS : 0 })
    // With Always an outage goes on until it is connected, however often the app starts.
    if (keep !== 'always') s.outage = null
  }
  const age = d.now() - app.startedAt
  // (A start in the future is a clock that was set back: looked at all the same.)
  if (age >= 0 && age < SETTLE_MS) return save()
  const starting = age < START_MS

  try {
    if (keep === null) return decide(d, s, starting, await look(d, command))
    const seen = await look(d, command)
    if (seen === 'connected') return await connected(d, s, keep === 'always')
    if (keep === 'always') s.offLooks = 0
    else if (s.seenConnected || s.offLooks >= OFF_LOOKS) {
      if (seen === 'off' || seen === 'no-account') s.offLooks = Math.min(OFF_LOOKS, s.offLooks + 1)
      s.outage = null
      return
    }
    if (seen === 'signed-out' && d.now() - app.startedAt >= SIGNED_OUT_MS && (keep === 'always' || starting)) trouble(s, 'signed-out')
    if (seen === 'no-account' && (keep === 'always' || starting)) trouble(s, 'no-account')
    if (seen === 'off') {
      const may = keep === 'always' ? due(s.nextTryAt, d.now()) : starting && s.tries < TRIES_PER_START
      if (may) await reconnect(d, s, command, keep)
    }
    // A choice made while it tried: what it found is no longer the owner's concern.
    if (readKeep(d.home) !== keep) s.outage = null
    if (s.outage) await tellTrouble(d, s)
  } finally { save() }
}

/**
 * Nobody chose. Connected now = "After a restart". Switched off = "Off", but only once the app has run for a while:
 * a start that came up wrong must not switch this off for good. Signed out, or no answer yet = look again later.
 */
function decide(d: KeeperDeps, s: KeepState, starting: boolean, seen: Look): void {
  if (seen === 'connected') s.seenConnected = true
  const value = seen === 'connected' ? 'after-restart' : (seen === 'off' || seen === 'no-account') && !starting ? 'off' : null
  if (value && saveDefaultKeep(d.home, value)) d.log(`"${KEEP_LABEL[value]}", from how this computer is used (Tailscale is ${seen === 'connected' ? 'connected' : 'not connected'})`)
}

async function connected(d: KeeperDeps, s: KeepState, sayBack: boolean): Promise<void> {
  Object.assign(s, { seenConnected: true, tries: 0, nextTryAt: 0, offLooks: 0 })
  const o = s.outage
  s.outage = null
  // Only who heard that it was gone hears that it is back; a message nobody got is sent again, a few times.
  if (!o?.told || !sayBack) return
  if (!due(o.nextTellAt, d.now())) { s.outage = o; return }
  if (await d.tell(backMessage(d.computer)) || o.unsent >= WAITS_MS.length) return
  s.outage = { ...o, unsent: o.unsent + 1, nextTellAt: d.now() + waitAfter(o.unsent + 1) }
}

async function reconnect(d: KeeperDeps, s: KeepState, command: readonly string[], keep: 'always' | 'after-restart'): Promise<void> {
  // Asked again right before: a choice of Off acts at once.
  if (readKeep(d.home) !== keep) return
  const began = d.now()
  const asked = await switchOn(d, command)
  let up = await look(d, command) === 'connected'
  while (!up && asked === 'asked' && d.now() - began < CONNECT_MS) {
    await d.sleep(LOOK_AGAIN_MS)
    up = await look(d, command) === 'connected'
  }
  const at = d.now()
  if (up) {
    s.last = { at, ok: true }
    s.reconnected.push(at)
    d.log(RECONNECTED)
    return connected(d, s, keep === 'always')
  }
  const why = asked === 'asked' ? 'not-connected' : asked
  s.tries++
  s.nextTryAt = at + waitAfter(s.tries)
  s.last = { at, ok: false, why }
  trouble(s, why)
  d.log(`could not reconnect Tailscale (try ${s.tries}): ${troubleWords(why)}`)
}

function trouble(s: KeepState, why: KeepTrouble): void {
  if (s.outage) s.outage.why = why
  else s.outage = { why, told: false, unsent: 0, nextTellAt: 0 }
}

/** Once per outage. A message nobody got is sent again later: after a power cut the internet may come back after the computer. */
async function tellTrouble(d: KeeperDeps, s: KeepState): Promise<void> {
  const o = s.outage
  if (!o || o.told || !due(o.nextTellAt, d.now())) return
  if (await d.tell(troubleMessage(d.computer, o.why, d.platform))) Object.assign(o, { told: true, unsent: 0, nextTellAt: 0 })
  else o.nextTellAt = d.now() + waitAfter(++o.unsent)
}
