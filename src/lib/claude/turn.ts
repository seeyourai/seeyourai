// Is a bot that answers by its final text still on a turn? Two messages in one turn get one
// text, so the harness types the next only when the turn is over (docs/OLLAMA.md).
//
// Not read off the screen: the input box is empty mid-turn too. The hooks of reply-fallback.ts
// open a turn (UserPromptSubmit) and close it (Stop, StopFailure); the injector also opens it
// right before its Enter. An interrupted turn runs no hook, hence turnSeemsOver().

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { uptime } from 'node:os'
import { basename, join } from 'node:path'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { inputBox, statusLines } from '../bot/prompt-detect.ts'

export interface OpenTurn {
  /** When it was opened, and when last added to. */
  since: number
  at: number
  /** `at` by the monotonic clock: how long ago is measured by that. */
  mono?: number
  /** The text an injector was about to submit. */
  key?: string
  /** Web messages it was given, or that are queued behind it. `at`: when typed. */
  web: { id: string; thread: string; at?: number }[]
  /** That of its session: a nested `claude` runs the same hooks, and is not this bot's turn. */
  transcript?: string
  /** The last other session a prompt was submitted in while it was open. */
  next?: string
}

export interface Dropped {
  /** The web messages of turns given up since the last one that ended. */
  web: { id: string; thread: string }[]
  transcript?: string
  /** The note could not be read: any message may be one of them. */
  unreadable?: boolean
}

/** A screen this long without any change, and no turn running on it, is an idle one. */
const STILL_MS = () => Number(process.env.BOT_TURN_STILL_MS) || 20_000
/** The last resort, for a screen that always changes (a clock in the status line). */
const MAX_MS = 15 * 60_000
/**
 * One the screen shows running, watched all along, with no sign of life in its transcript or its
 * sub-agents': "esc to interrupt" the model wrote, left on an idle screen with a ticking status line.
 * Longer than MAX_MS: a local model can take that long to read a long context. A bot's
 * BOT_TURN_LOOKS_RUNNING_MS sets another, within these bounds; its launch notes it in the
 * state dir (looks-running-ms), so every process reads the one the session started with.
 */
export const LOOKS_RUNNING_MS = { default: 2 * MAX_MS, min: 5 * 60_000, max: 24 * 3_600_000 }
export const looksRunningFile = (dir: string) => join(dir, 'looks-running-ms')
export const looksRunningOk = (ms: number) => Number.isInteger(ms) && ms >= LOOKS_RUNNING_MS.min && ms <= LOOKS_RUNNING_MS.max
function looksRunningMs(dir: string): number {
  try {
    const ms = Number(readFileSync(looksRunningFile(dir), 'utf8').trim())
    if (looksRunningOk(ms)) return ms
  } catch {
    // none: the default
  }
  return LOOKS_RUNNING_MS.default
}
/** One line per turn ended as one that only looked running, so how often and after how long can be measured. */
const turnsLog = (dir: string) => join(dir, 'turns.log')
/** Looks at the screen further apart than this don't show that it stood still (the machine may have slept). */
const GAP_MS = 2 * 60_000

/** A time that has not come yet (the clock was set back) is none. Within a minute it is one that has just been. */
export const past = (at: number, now = Date.now()): number => (at - now > 60_000 ? 0 : Math.min(at, now))

/**
 * The wall clock, for what is compared with times on disk, and one that a clock set back or
 * forward does not move, for how long something took. That one is the system's uptime, the
 * same in every process (each check is a process of its own); it starts again at a reboot,
 * which a launch follows, and that leaves every turn. Bun's uptime() counts whole seconds,
 * so `mono` is in ms but only to the second: see ago().
 */
export interface Clock {
  wall: number
  mono: number
}
export const clockNow = (): Clock => ({ wall: Date.now(), mono: Math.round(uptime() * 1000) })

/** How far apart the two clocks may tell the same time apart and still agree: `mono` is to the second. */
const MONO_SLACK_MS = 1500

/**
 * How long since `then`, by the monotonic clock: by the wall clock's ms instead when the two
 * agree to within MONO_SLACK_MS, as they do unless the wall clock was set (and never below 0).
 */
export function monoAgo(then: { wall?: number; mono: number }, c: Clock): number {
  const mono = c.mono - then.mono
  const wall = typeof then.wall === 'number' ? c.wall - then.wall : -1
  return wall >= 0 && Math.abs(wall - mono) <= MONO_SLACK_MS ? wall : mono
}

/**
 * How long ago something noted at `wall` and `mono` was: monoAgo(), to the ms unless the wall
 * clock was set since. By the wall clock alone when it has no `mono` of this boot. null = can't be told.
 */
export function ago(then: { wall?: number; mono?: number }, c: Clock): number | null {
  if (typeof then.mono === 'number' && then.mono <= c.mono) return monoAgo({ wall: then.wall, mono: then.mono }, c)
  const at = past(then.wall ?? 0, c.wall)
  return at ? c.wall - at : null
}
/** The same for a file's time, which has only the wall clock. */
const wallAgo = (at: number, c: Clock): number | null => {
  const p = past(at, c.wall)
  return p ? c.wall - p : null
}

export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const turnFile = (dir: string) => join(dir, 'turn.json')
const stillFile = (dir: string) => join(dir, 'still.json')
const droppedFile = (dir: string) => join(dir, 'dropped.json')

function readJson(file: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}
function writeJson(file: string, dir: string, v: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(file, JSON.stringify(v), { mode: 0o600 })
}

/** Does the session that is running take one message per turn? Set at its launch, with its hooks. */
export function oneAtATime(dir: string): boolean {
  try {
    return readFileSync(join(dir, 'running'), 'utf8').trimEnd().endsWith(` ${ONE_AT_A_TIME}`)
  } catch {
    return false
  }
}
export const ONE_AT_A_TIME = 'one-at-a-time'

export function readOpenTurn(dir: string): OpenTurn | null {
  const t = readJson(turnFile(dir))
  if (!t || typeof t.at !== 'number' || typeof t.since !== 'number') return null
  return { ...(t as unknown as OpenTurn), web: Array.isArray(t.web) ? (t.web as OpenTurn['web']) : [] }
}

/** An open turn with no word for this long on an empty box is taken as stale (an interrupted turn runs no Stop hook). */
const STALE_OPEN_MS = 15 * 60_000

/**
 * What the turn hooks say for "may I type now": true = a turn is open and fresh, undefined = not
 * known (no turn recorded, or one so old it was probably cut short without a hook). Never false:
 * no record also means hooks that do not run, so the screen decides.
 */
export function turnOpenNow(dir: string, c: Clock = clockNow()): true | undefined {
  const t = readOpenTurn(dir)
  if (!t) return undefined
  const age = ago({ wall: t.at, mono: t.mono }, c)
  return age !== null && age > STALE_OPEN_MS ? undefined : true
}

/** `typed`: the prompt in `transcript` is one an injector typed, so that is the bot's own session. */
export function openTurn(dir: string, add: { key?: string; web?: { id: string; thread: string } | null; transcript?: string; typed?: string }): void {
  const c = clockNow()
  const now = c.wall
  const t: OpenTurn = readOpenTurn(dir) ?? { since: now, at: now, web: [] }
  t.at = now
  t.mono = c.mono
  if (add.key) t.key = add.key
  const w = add.web
  const own = (!!w && t.web.some(e => e.id === w.id && e.thread === w.thread)) || (!!add.typed && t.key === hash(add.typed))
  if (add.transcript && (own || !t.transcript)) t.transcript = add.transcript
  else if (add.transcript && add.transcript !== t.transcript) t.next = add.transcript
  if (t.next === t.transcript) delete t.next
  if (w && !t.web.some(e => e.id === w.id && e.thread === w.thread)) t.web.push({ id: w.id, thread: w.thread, at: now })
  writeJson(turnFile(dir), dir, t)
}

const remove = (...files: string[]) => files.forEach(f => rmSync(f, { force: true }))

export function endTurn(dir: string): void {
  remove(turnFile(dir), stillFile(dir), droppedFile(dir))
}

/**
 * A hook says that a turn of the bot's own session ended, which had `given` in it.
 * The rest of the open turn's messages are queued behind it, for the next one.
 */
export function closeTurn(dir: string, given: readonly { id: string; thread: string }[]): void {
  const t = readOpenTurn(dir)
  const web = t?.web.filter(e => !given.some(g => g.id === e.id && g.thread === e.thread))
  const c = clockNow()
  if (web?.length) writeJson(turnFile(dir), dir, { ...t, at: c.wall, mono: c.mono, web })
  else remove(turnFile(dir))
  remove(stillFile(dir))
}
export const forgetDropped = (dir: string): void => remove(droppedFile(dir))

/**
 * Ends a turn that no hook closed: a guess, so it may be running still and take in
 * what is typed next. Its messages are remembered until a hook says that a turn ended.
 */
export function giveUpTurn(dir: string, t: OpenTurn): void {
  logLooked(dir, t)
  const d = readDropped(dir)
  const transcript = d?.transcript ?? t.transcript // the last one's may be a nested session's
  const web = [...(d?.web ?? []), ...t.web.map(({ id, thread }) => ({ id, thread }))]
  // First: without it, the next thread could be given this turn's text.
  writeJson(droppedFile(dir), dir, { web, ...(transcript ? { transcript } : {}), ...(d?.unreadable ? { unreadable: true } : {}) })
  remove(turnFile(dir), stillFile(dir))
}

/** A turn turnSeemsOver() took for over because it only looked running: one line in turns.log. */
function logLooked(dir: string, t: OpenTurn): void {
  const s = readJson(stillFile(dir))
  const l = s?.at === t.at && s.looked && typeof s.looked === 'object' ? (s.looked as Record<string, unknown>) : null
  if (!l || ![l.watched, l.quiet, l.limit].every(v => typeof v === 'number')) return
  const m = (v: unknown) => `${Math.round((v as number) / 6_000) / 10} min`
  try {
    appendFileSync(turnsLog(dir), `${new Date().toISOString()} ${basename(dir)}: ended a turn that only looked running: watched ${m(l.watched)}, ${m(l.quiet)} without a sign of life (limit ${m(l.limit)})\n`, { mode: 0o600 })
  } catch {
    // a note only: the turn is given up all the same
  }
}

/**
 * The next launch: the session is gone, but `--continue` would go on with its
 * transcript, so what it was on is remembered like any turn no hook closed.
 */
export function leaveTurn(dir: string): void {
  const t = readOpenTurn(dir)
  if (t) giveUpTurn(dir, t)
  else remove(turnFile(dir), stillFile(dir))
}

/** null = no turn was given up. */
export function readDropped(dir: string): Dropped | null {
  if (!existsSync(droppedFile(dir))) return null
  const d = readJson(droppedFile(dir))
  if (!d || !Array.isArray(d.web)) return { web: [], unreadable: true }
  return d as unknown as Dropped
}

// "Is the bot on a turn?", read from its screen. Three readings, loosest first; each caller
// picks one, and tests/busy-readings.test.ts pins what each says about the same screens.
//   showsTurn(pane, { spinner: false })  "esc to interrupt" anywhere: will a command typed now
//                                        wait for the turn (send-command, idle-clear, the app
//                                        API, mail doctor)
//   showsTurn(pane)                      that, or a spinner line anywhere (readiness, the
//                                        open-turn watch)
//   readScreen(pane)                     only where Claude Code itself writes, so an answer that
//                                        quotes either is not a turn; and the input box (schedules)

/** Claude Code writes it, in its footer or next to the spinner, only while a turn runs. */
const SAYS_BUSY = /esc to interrupt/i
/** A line that starts like the spinner's. */
const SPINNER_START = /^[·✢✳✶✻✽*] /

/**
 * Does Claude Code say it is on a turn? "esc to interrupt", in its footer or next to the
 * spinner, or (unless `spinner: false`) the spinner's line: `✻ Baking… (12s)`. Afterwards that
 * reads `✻ Baked for 12s`. Anywhere on the pane: an answer that quotes them counts too.
 */
export function showsTurn(pane: string, o: { spinner?: boolean } = {}): boolean {
  return SAYS_BUSY.test(pane) || (o.spinner !== false && /^[·✢✳✶✻✽*] \S.*…/m.test(pane))
}

/** The bot's screen as far as typing into it goes. */
export interface Screen {
  idle: boolean
  /** Its input box is empty: safe to type. */
  empty: boolean
  why: string
}

export const ON_A_TURN: Screen = { idle: false, empty: false, why: 'it is on a turn' }
/** `✻ Baking… (12s · …)`, and at first without the rest; stricter than showsTurn's. When done it is `✻ Baked for 12s`. */
const SPINNER = /^[·✢✳✶✻✽*] \S[^…]*…(?:\s|$)/

/** Is the bot idle at an input box, and is that box empty? `pane` was captured with escapes; null = it could not be. */
export function readScreen(pane: string | null): Screen {
  if (pane === null) return { idle: false, empty: false, why: 'its screen could not be read' }
  const box = inputBox(pane).state
  // A dialog takes the place of the box, also one nobody knows (prompt-detect.ts).
  if (box === 'absent') return { idle: false, empty: false, why: 'a prompt is open, or it is not at its input box' }
  // Only where Claude Code itself writes: an answer can quote any of this.
  const { above, footer } = statusLines(pane)
  if (footer.some(l => SAYS_BUSY.test(l)) || above.some(l => SPINNER.test(l) || (SPINNER_START.test(l) && SAYS_BUSY.test(l)))) return ON_A_TURN
  return { idle: true, empty: box === 'ready', why: box === 'ready' ? '' : 'there is unsent text in its input box' }
}

/** How long ago a sub-agent of the session of `transcript` last wrote: its own transcripts lie beside it. */
function subagentsWrote(transcript: string, c: Clock): (number | null)[] {
  const dir = join(transcript.replace(/\.jsonl$/, ''), 'subagents')
  const out: (number | null)[] = []
  try {
    for (const f of readdirSync(dir)) {
      try {
        if (f.endsWith('.jsonl')) out.push(wallAgo(statSync(join(dir, f)).mtimeMs, c))
      } catch {
        // gone
      }
    }
  } catch {
    // none
  }
  return out
}

/**
 * An open turn nobody closed. Remembers the screen between calls, so it takes at least two. One
 * the screen shows running is over by the clock only when that screen is frozen for long (the
 * spinner's seconds tick), or after CEILING_MS of looks no further apart than GAP_MS without a
 * sign of life: a machine that slept, or a dialog nobody looked behind, starts that count again.
 */
export function turnSeemsOver(dir: string, t: OpenTurn, pane: string, c: Clock = clockNow()): boolean {
  const life = [ago({ wall: t.at, mono: t.mono }, c)]
  try {
    if (t.transcript) life.push(wallAgo(statSync(t.transcript).mtimeMs, c), ...subagentsWrote(t.transcript, c))
  } catch {
    // gone
  }
  const known = life.filter((v): v is number => v !== null)
  /** How long it has shown no sign of life. null: without a usable time, only a still screen says so. */
  const quiet = known.length ? Math.min(...known) : null
  const plain = pane.replace(/\x1b\[[0-9;:]*m/g, '')
  const shown = showsTurn(plain)
  if (!shown && quiet !== null && quiet > MAX_MS) return true
  // The screen's times are noted by both clocks, and timed by ago(): a wall clock set since moves none of them.
  const now: Clock = { wall: c.wall, mono: c.mono }
  const screen = hash(plain)
  const s = readJson(stillFile(dir))
  /** How long ago a time of still.json was. null: none of this boot, or of an older format. */
  const agoOf = (v: unknown): number | null => {
    if (!v || typeof v !== 'object') return null
    const { wall, mono } = v as Record<string, unknown>
    return typeof mono === 'number' ? ago({ wall: typeof wall === 'number' ? wall : undefined, mono }, c) : null
  }
  const mine = s?.at === t.at
  const seen = mine ? agoOf(s.seen) : null
  const stillFor = mine && s.screen === screen && seen !== null && !(shown && seen > GAP_MS) ? agoOf(s.since) : null
  const watchedFor = seen !== null && seen <= GAP_MS ? agoOf(s?.watched) : null
  const limit = looksRunningMs(dir)
  // Noted with the screen: giveUpTurn() logs it, if the turn is ended.
  const looked = shown && quiet !== null && Math.min(quiet, watchedFor ?? 0) >= limit ? { watched: watchedFor ?? 0, quiet: quiet ?? 0, limit } : null
  writeJson(stillFile(dir), dir, { at: t.at, screen, since: stillFor !== null ? s?.since : now, seen: now, watched: watchedFor !== null ? s?.watched : now, ...(looked ? { looked } : {}) })
  if (looked) return true
  return (stillFor ?? 0) >= (shown ? MAX_MS : STILL_MS()) && (!shown || quiet === null || quiet >= MAX_MS)
}
