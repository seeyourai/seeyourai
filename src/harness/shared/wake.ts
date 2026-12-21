// Starting a turn in a program that takes its messages through hooks: one fixed line is typed when messages wait and it is idle.

import { watch as fsWatch } from 'node:fs'
import type { Logger } from '../../lib/core/log.ts'
import { atRest, parseTurnState, type TurnState } from './turn-state.ts'

/** The one line the watchdog types to start a turn; the messages themselves come from the hook. */
export const WAKE_LINE = 'New messages are waiting. Read them and answer each one.'

/**
 * The line typed once after a launch. agy starts its plugin's MCP servers (the mail and web
 * servers, which put each message into the agent inbox) only on its first turn, so until
 * something starts one no message even reaches the inbox, and no hook has said idle yet. With no
 * message to answer, a vaguer line sets the model exploring the folder: this one asks for nothing.
 */
export const START_LINE = 'Your session has just started and no messages have arrived yet. Do nothing now: use no tools and answer with the single word ready.'

/** After a wake line, wait this long for a hook to say its turn started before typing it again. */
export const WAKE_EVERY_MS = 30_000

/** Wait this long after a launch before typing START_LINE: agy draws its first screen and reads its sign-in. */
export const START_AFTER_MS = 15_000

/** A start line typed before agy reads its input is lost: with no hook since, type it again after this long, at most START_TRIES times. */
export const START_RETRY_MS = 20_000

export const START_TRIES = 3

/** Should the watchdog type START_LINE now? When no hook has run since the launch: once, then again while none follows, up to START_TRIES. */
export function decideStart(o: { state: TurnState | undefined; starts: number; lastStartAt: number | null; now: number; launchedAt: number; startAfterMs?: number }): boolean {
  // A hook ran in this launch: a turn has started already (the start line, one typed by somebody, or a schedule).
  if (o.state && o.state.at >= o.launchedAt) return false
  if (o.starts >= START_TRIES) return false
  if (o.lastStartAt === null) return o.now - o.launchedAt >= (o.startAfterMs ?? START_AFTER_MS)
  return o.now - o.lastStartAt >= START_RETRY_MS
}

/** Should the watchdog type WAKE_LINE now? Only at rest, with messages waiting, and not while its last wake line is still starting a turn. */
export function decideWake(o: { state: TurnState | undefined; pending: number; lastWakeAt: number | null; now: number; launchedAt: number }): boolean {
  if (!o.pending) return false
  if (!o.state) return false
  if (!atRest(o.state, o.now)) return false
  // A state from before this launch says nothing about the agent running now.
  if (o.state.at < o.launchedAt) return false
  if (o.lastWakeAt === null) return true
  // A hook ran since the last wake: that turn started and ended, so wake again at once (a live chat waits for nothing).
  if (o.state.at >= o.lastWakeAt) return true
  // None yet: the line may still be starting a turn; type it again only after a while.
  return o.now - o.lastWakeAt >= WAKE_EVERY_MS
}

export interface WakeDeps {
  alive: () => boolean
  now: () => number
  /** The hooks' state file, as text; null when there is none. */
  readState: () => Promise<string | null>
  /** How many messages wait in the agent inbox. */
  pending: () => Promise<number>
  /** Type this line (WAKE_LINE or START_LINE) and Enter into its session. */
  wake: (line: string) => Promise<void | false>
  sleep: (ms: number) => Promise<void>
  /** Call back when the inbox or the state file changes; returns a stop. With one, the loop looks at once on a change and polls only as a fallback. */
  watch?: (changed: () => void) => () => void
  /** Its screen, read just before a line would be typed: on one of the tool's own screens (agyScreenOf) nothing is typed. */
  screen?: () => Promise<string | null>
  /** A tool can require positive evidence of an idle composer as well as no known startup screen. */
  readyToWake?: (screen: string | null) => boolean
  /** The tool's name for the log, and how it tells its own screens. */
  tool: { name: string; screenOf: (screen: string | null | undefined) => string | null; says: (screen: string) => string }
  /** On the tool's own trust screen: answer it when the owner granted that (bot-screen.ts); true = answered. Other screens are never answered. */
  answerTrust?: () => Promise<boolean>
  launchedAt: number
  /** The launch command supplies its first prompt. Check for blocked startup without typing one. */
  startsWithPrompt?: boolean
  startAfterMs?: number
  pollMs?: number
  log?: Logger
}

/**
 * How often the loop looks without a watcher, and as the fallback with one. One second either way:
 * a look is a directory listing and a small file read, and fs.watch can go silent (on one busy
 * host it delivered no event at all, for writes and renames alike, with no error), so the fallback
 * is what keeps a waiting message from sitting for more than a second.
 */
export const WAKE_POLL_MS = 1000

export const WAKE_FALLBACK_POLL_MS = 1000

/** While the agent runs: start its first turn, then wake it when messages wait and its hooks say it is idle. Returns how many times it typed a line. */
export async function runWakeLoop(d: WakeDeps): Promise<number> {
  let lastWakeAt: number | null = null
  let lastStartAt: number | null = null
  let starts = 0
  let woke = 0
  // A change seen while a look runs is kept, so the next wait ends at once.
  let changed = false
  let kick: (() => void) | null = null
  let shown: string | null = null
  const { tool } = d
  /** On one of the tool's own screens? Said in the log once per screen; a line typed now would answer it. */
  const readScreen = () => d.screen?.().catch(() => null) ?? Promise.resolve(null)
  const onItsOwnScreen = async (screen: string | null): Promise<boolean> => {
    const now = tool.screenOf(screen)
    if (now === 'trust' && d.answerTrust && await d.answerTrust()) {
      await d.log?.(`${tool.name}: the owner trusted this folder in the dashboard: answered its trust question yes`)
      return true
    }
    if (now && now !== shown) await d.log?.(`${tool.name}: ${tool.says(now)} seeyourai does not answer it, so nothing is typed until the owner does, in its terminal`)
    if (!now && shown) await d.log?.(`${tool.name}: its own screen is gone`)
    shown = now
    return now !== null
  }
  const stop = d.watch?.(() => {
    changed = true
    kick?.()
  })
  const pollMs = d.pollMs ?? (stop ? WAKE_FALLBACK_POLL_MS : WAKE_POLL_MS)
  try {
    while (d.alive()) {
      if (!changed) await Promise.race([d.sleep(pollMs), new Promise<void>(r => (kick = r))])
      changed = false
      kick = null
      if (!d.alive()) break
      try {
        const state: TurnState | undefined = parseTurnState(await d.readState())
        const now = d.now()
        if (!d.startsWithPrompt && decideStart({ state, starts, lastStartAt, now, launchedAt: d.launchedAt, startAfterMs: d.startAfterMs })) {
          if (await onItsOwnScreen(await readScreen())) continue
          if (await d.wake(START_LINE) === false) continue
          lastStartAt = now
          starts++
          woke++
          await d.log?.(starts === 1 ? `${tool.name}: no turn yet since the launch: started one, so its mail and web servers run` : `${tool.name}: still no turn since the launch: typed the start line again (${starts} of ${START_TRIES})`)
          continue
        }
        const pending = await d.pending()
        const shouldWake = decideWake({ state, pending, lastWakeAt, now, launchedAt: d.launchedAt })
        const watchingStartup = d.startsWithPrompt && (!state || state.at < d.launchedAt || shown !== null)
        if (watchingStartup || shouldWake) {
          const screen = await readScreen()
          if (await onItsOwnScreen(screen)) continue
          if (!shouldWake || d.readyToWake?.(screen) === false) continue
          if (await d.wake(WAKE_LINE) === false) continue
          lastWakeAt = now
          woke++
          await d.log?.(`${tool.name}: ${pending} message(s) waiting and it is idle: woke it`)
        }
      } catch {
        // a look that failed: the next one tries again
      }
    }
  } finally {
    stop?.()
  }
  return woke
}

export interface RunOnceOpts {
  /** Starts the launch command; default `sh -c`. A test passes its own. */
  spawn?: (cmd: string) => { exited: Promise<number> }
  /** What the launch wrapper (own-responsibility.ts launchCommand) checks; a test passes its own. */
  disclaim?: { computerOn?: boolean; selfRun?: readonly string[]; platform?: NodeJS.Platform; exists?: (path: string) => boolean }
  staggerMs?: number
  /** The bot's screen, read when the agent has exited. Default its tmux pane. */
  screen?: () => Promise<string | null>
  /** How a line is typed into it; default into its tmux session. */
  wake?: (line: string) => Promise<void | false>
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  /** Its screen while it runs, before a line is typed. Default its tmux pane. */
  paneNow?: () => Promise<string | null>
}

/** Watch the agent inbox (a message dropped) and the state file (a hook ran); a watch that fails leaves the poll. */
export function watchWake(stateDir: string, inbox: string, changed: () => void, stateFile: string): () => void {
  const closers: Array<() => void> = []
  for (const [dir, only] of [[inbox, null], [stateDir, stateFile]] as const) {
    try {
      const w = fsWatch(dir, (_e, name) => {
        if (!only || name === only) changed()
      })
      w.on('error', () => {})
      closers.push(() => w.close())
    } catch {
      // no watch: the fallback poll still looks
    }
  }
  return () => closers.forEach(c => c())
}
