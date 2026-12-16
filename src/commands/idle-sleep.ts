// Sleeping agents: stop an idle agent's session so it uses no memory, and launch it again when
// something arrives for it. OFF unless SLEEP_AFTER_MINUTES is set; refused with Telegram.
// docs/design/sleeping-agents.md.
//
// Two processes share the work through <BOT_DIR>/.watchdog/idle-state.json (lib/bot/sleep-state.ts):
//
//   tick (once a minute)  idleSleep(): idle long enough, pane free, nothing waiting → `sleeping`.
//   watchdog              watchForSleep(): sees `sleeping`, looks at the pane once more, stops the
//                         agent. Its loop writes `asleep` (not a crash: no backoff, no alert), then
//                         waitForWake() until a reason comes, writes `waking` and launches as usual;
//                         markAwakeWhenReady() writes `awake` once the input box is up.
//
// While `sleeping`, the channel servers deliver nothing (channels/delivery-gate.ts), so a message
// that lands mid-stop stays on disk; and waitForWake() looks at the mail inbox and the web threads
// itself, so it wakes for that message without anyone having asked.

import { readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { sleepMinutes, sleepRefusal } from '../lib/bot/sleep-rules.ts'
import {
  decideSleep,
  readSleepRecord,
  requestWake,
  sleepStateOf,
  sleepWatcherAlive,
  takeWakeRequest,
  wakeReasonOf,
  writeSleepState,
  type SleepDecision,
} from '../lib/bot/sleep-state.ts'
import { paneFree, paneShowsBackground } from '../lib/bot/pane-free.ts'
import { botSubtreePids } from '../lib/channels/channel-status.ts'
import { countActiveSubagents, newestSubagentMs } from '../lib/claude/subagents.ts'
import { readProcTable, type ProcRow } from '../lib/system/proc.ts'
import { inputBoxState } from '../lib/bot/prompt-detect.ts'
import { providerProjectsRoot } from '../lib/bot/provider.ts'
import { projectsRoot, readTail } from '../lib/claude/transcript.ts'
import { capturePane, hasSession, sessionClients, tmuxAvailable } from '../lib/system/tmux.ts'
import { sleep as realSleep } from '../lib/system/proc.ts'
import { findNewestAssistantTurn, findNewestInboundMs } from './auth-health-check.ts'
import { threadsDir } from './chat.ts'
import { archiveFilesSync } from '../lib/core/segments.ts'
import { waitingCount } from './run-schedule.ts'
import { seenMonths } from '../lib/channels/mail-seen.ts'

/** A `sleeping` record older than this means the watchdog never acted on it: back to awake. */
export const SLEEPING_STALE_MS = 3 * 60_000
/** The same for a sleep the agent asked for itself: its turn may run a long time before the watchdog can act. */
export const SELF_SLEEP_STALE_MS = 30 * 60_000
/** How often an asleep watchdog looks for a reason to wake. */
export const WAKE_POLL_MS = 2_000
/** Waking turns into awake by this time at the latest, input box or not. */
export const WAKING_MAX_MS = 120_000

const markerPath = (botDir: string) => join(botDir, '.watchdog', 'sleep-active')

/** Something happened: the idle clock for sleep starts again. Its own marker, so idle-clear's `/clear` is not activity. */
export function noteSleepActive(botDir: string, now = Date.now()): void {
  const p = markerPath(botDir)
  try {
    utimesSync(p, now / 1000, now / 1000)
  } catch {
    try {
      writeFileSync(p, '')
      utimesSync(p, now / 1000, now / 1000)
    } catch { /* no .watchdog yet */ }
  }
}

function markerMs(botDir: string): number | null {
  try {
    return statSync(markerPath(botDir)).mtimeMs
  } catch {
    return null
  }
}

/**
 * The agent's sleep setting, and why it may not sleep on its own (null = it may). This is AUTOMATIC sleep, so an
 * agent with Remote Control is skipped: the owner turned it on to reach the agent from the Claude app. A person's
 * explicit Put to sleep is allowed (sleepRefusal with `explicit`).
 */
export function sleepSetting(ctx: Pick<BotContext, 'raw' | 'botCmd'>): { minutes: number; refusal: string | null } {
  return { minutes: sleepMinutes(ctx.raw.SLEEP_AFTER_MINUTES), refusal: sleepRefusal(ctx.botCmd, harnessOf(ctx.raw).harness.kind) }
}

/** Mail waiting in its inbox, not yet taken by a mail server. */
export function inboxCount(ctx: Pick<BotContext, 'botMailDir' | 'botName'>): number {
  try {
    return readdirSync(join(ctx.botMailDir, ctx.botName, 'inbox')).filter(f => f.endsWith('.json')).length
  } catch {
    return 0
  }
}

/** The newest inbound web line newer than `sinceMs` (ms), across its threads; null = none. */
export function newestWebInMs(home: string, bot: string, sinceMs: number): number | null {
  let dir: string
  try {
    dir = threadsDir(home, bot)
  } catch {
    return null
  }
  let names: string[]
  try {
    // A thread is its live file and (rolled: lib/channels/thread-roll.ts) its archive folder, maybe with no live file yet.
    names = [...new Set(readdirSync(dir).filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => `${f.replace(/\.(jsonl|archive)$/, '')}.jsonl`))]
  } catch {
    return null
  }
  let newest: number | null = null
  // The live file, and the newest archive: the line that rolled the thread may have been the agent's own (or a
  // reaction), leaving the person's newest message at the end of the archive. A file not written since is skipped.
  const files = names.flatMap(f => { const live = join(dir, f); const last = archiveFilesSync(live).at(-1); return last ? [live, last] : [live] })
  for (const file of files) {
    try {
      if (statSync(file).mtimeMs <= sinceMs) continue
    } catch {
      continue
    }
    for (const line of (readTail(file, 64 * 1024)?.text ?? '').split('\n')) {
      if (!line.includes('"in"')) continue
      try {
        const rec = JSON.parse(line) as { direction?: string; ts?: string }
        const ts = rec.direction === 'in' && rec.ts ? Date.parse(rec.ts) : NaN
        if (Number.isFinite(ts) && ts > sinceMs && (newest === null || ts > newest)) newest = ts
      } catch { /* a cut first line */ }
    }
  }
  return newest
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh'])
const exe = (command: string) => (command.trim().split(/\s+/)[0] ?? '').split('/').pop() ?? ''
/** The agent tool itself: `claude …`, or its versioned binary. */
const isAgentCommand = (command: string) => exe(command) === 'claude' || /\/claude\/versions\/[^/\s]+(\s|$)/.test(command)

/**
 * Work the agent left running in the background: a shell the agent started (its Bash tool runs every
 * command, background ones included, in a shell of its own). Its channel and MCP servers are not
 * shells, and a channel server is skipped by name in case one is started through one. Pure.
 */
export function backgroundWork(subtree: ReadonlySet<number>, rows: readonly Pick<ProcRow, 'pid' | 'ppid' | 'command'>[]): string | null {
  const agents = new Set(rows.filter(r => subtree.has(r.pid) && isAgentCommand(r.command)).map(r => r.pid))
  const kids = rows.filter(r => subtree.has(r.pid) && agents.has(r.ppid) && SHELLS.has(exe(r.command)) && !/\binternal channel\b/.test(r.command))
  return kids.length ? `${kids.length} background command${kids.length === 1 ? '' : 's'} still running (pid ${kids.map(k => k.pid).join(', ')})` : null
}

/** backgroundWork for this agent's tmux session, from the live process table. */
async function liveBackgroundWork(session: string): Promise<string | null> {
  const rows = await readProcTable()
  if (!rows.length) return 'the process table could not be read'
  return backgroundWork(await botSubtreePids(session, rows), rows)
}

export interface IdleSleepDeps {
  now?: () => number
  /** Its pane; null = cannot be read (counts as busy). Default its tmux pane. */
  pane?: () => Promise<string | null>
  newestTurnMs?: () => number | null
  newestInboundMs?: () => number | null
  watcher?: () => boolean
  /** Sub-agents running now (lib/claude/subagents.ts). */
  subagents?: () => Promise<number>
  /** The newest write to a sub-agent transcript (ms), or null. */
  subagentMs?: () => Promise<number | null>
  /** Why work still runs under the agent process (backgroundWork), or null. */
  background?: () => Promise<string | null>
  /** A terminal is open on its session (tmux clients attached). */
  terminalOpen?: () => Promise<boolean>
}

const whyPath = (botDir: string) => join(botDir, '.watchdog', 'sleep-why')

/** Why the agent is not going to sleep, in words, or null (asleep, about to, or sleep off). */
export function sleepWhyNot(d: SleepDecision, detail?: string): string | null {
  if (d.sleep) return null
  switch (d.reason) {
    case 'disabled': case 'refused': case 'not-awake': return null
    case 'busy': return 'it is working'
    case 'blocked': return 'it is waiting on a prompt'
    case 'background': return detail ?? 'a background task shows on its screen'
    case 'subagents': return 'a sub-agent is running'
    case 'terminal-open': return 'a terminal is open on it'
    case 'not-idle-yet': return 'it has not been idle long enough yet'
    case 'work-waiting': return 'mail or a schedule is waiting for it'
    case 'no-watcher': return 'its watchdog runs older code that cannot put it to sleep: restart it'
  }
}

/** The last reason recorded (shown on its page), or null. */
export function readSleepWhy(botDir: string): string | null {
  try {
    return readFileSync(whyPath(botDir), 'utf8').trim() || null
  } catch {
    return null
  }
}

/** Record the reason; true when it changed (so it is logged once per change, not every minute). */
export function noteSleepWhy(botDir: string, why: string | null): boolean {
  if (readSleepWhy(botDir) === why) return false
  try {
    if (why) writeFileSync(whyPath(botDir), why + '\n')
    else rmSync(whyPath(botDir), { force: true })
  } catch { /* no .watchdog yet */ }
  return true
}

/**
 * Called once a minute from the tick, after schedules were handed over. `busyNow`: a schedule
 * fired this minute or a run is in flight, which is activity. Writes `sleeping` when it decides
 * to sleep; the watchdog does the stopping. Why it does not sleep is recorded, and logged when it changes.
 */
export async function idleSleep(ctx: BotContext, log: Logger, o: { busyNow?: boolean } = {}, deps: IdleSleepDeps = {}): Promise<SleepDecision> {
  let detail: string | undefined
  const d = await decideIdleSleep(ctx, log, o, deps, t => { detail = t })
  const why = sleepWhyNot(d, detail)
  // Not yet idle is the ordinary state between two quiet spells: recorded, not logged.
  if (noteSleepWhy(ctx.botDir, why) && why && !(!d.sleep && d.reason === 'not-idle-yet')) await log(`sleep: not sleeping, because ${why}`)
  return d
}

async function decideIdleSleep(ctx: BotContext, log: Logger, o: { busyNow?: boolean }, deps: IdleSleepDeps, said: (detail: string) => void): Promise<SleepDecision> {
  const now = (deps.now ?? Date.now)()
  const { minutes, refusal } = sleepSetting(ctx)
  const thresholdMs = minutes * 60_000
  if (!thresholdMs) return { sleep: false, reason: 'disabled' }
  if (refusal) return { sleep: false, reason: 'refused' }
  const rec = readSleepRecord(ctx.botDir)
  if (rec.state !== 'awake') return { sleep: false, reason: 'not-awake' }
  // A wake asked for while it was going to sleep or waking: it is awake, so the ask is met, and counts as activity.
  if (takeWakeRequest(ctx.botDir)) noteSleepActive(ctx.botDir, now)
  if (o.busyNow) {
    noteSleepActive(ctx.botDir, now)
    return { sleep: false, reason: 'busy' }
  }
  const marker = markerMs(ctx.botDir)
  if (marker === null) {
    // First look: start the clock rather than stop something never watched.
    noteSleepActive(ctx.botDir, now)
    return { sleep: false, reason: 'not-idle-yet' }
  }
  const pane = await (deps.pane ?? (async () => (tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? capturePane(ctx.tmuxSession) : null)))()
  if (paneFree(pane) !== 'free') {
    noteSleepActive(ctx.botDir, now)
    return { sleep: false, reason: paneFree(pane) as 'busy' | 'blocked' }
  }
  const root = providerProjectsRoot(ctx.provider) ?? projectsRoot()
  // Still working where the spinner does not show: a background task, a sub-agent, a shell it left running.
  const stillWorking = async (): Promise<SleepDecision | null> => {
    if (paneShowsBackground(pane)) return { sleep: false, reason: 'background' }
    if ((await (deps.subagents ?? (() => countActiveSubagents(ctx.botDir, root)))()) > 0) return { sleep: false, reason: 'subagents' }
    const bg = await (deps.background ?? (() => liveBackgroundWork(ctx.tmuxSession)))()
    if (bg) {
      said(bg)
      return { sleep: false, reason: 'background' }
    }
    // An open terminal is someone watching or typing: kept awake, as documented.
    if (await (deps.terminalOpen ?? (async () => ((await sessionClients(ctx.tmuxSession)) ?? 1) > 0))()) return { sleep: false, reason: 'terminal-open' }
    return null
  }
  const working = await stillWorking()
  if (working) {
    noteSleepActive(ctx.botDir, now)
    return working
  }
  const turn = deps.newestTurnMs ? deps.newestTurnMs() : (() => {
    const t = findNewestAssistantTurn(ctx.botDir, root)
    const ms = t ? Date.parse(t.ts) : NaN
    return Number.isFinite(ms) ? ms : null
  })()
  const inbound = deps.newestInboundMs ? deps.newestInboundMs() : findNewestInboundMs(ctx.botDir, root)
  const decision = decideSleep({
    thresholdMs,
    refused: false,
    state: rec.state,
    pane,
    now,
    activity: [marker, turn, inbound, newestWebInMs(ctx.seeyouraiHome, ctx.botName, now - thresholdMs), await (deps.subagentMs ?? (() => newestSubagentMs(ctx.botDir, root)))()],
    workWaiting: inboxCount(ctx) > 0 || waitingCount(ctx) > 0,
    watcher: (deps.watcher ?? (() => sleepWatcherAlive(ctx.botDir)))(),
  })
  if (!decision.sleep) return decision
  writeSleepState(ctx.botDir, { state: 'sleeping', at: now, activeUntil: decision.activeUntil })
  await log(`sleep: idle ${Math.round((now - decision.activeUntil) / 60_000)}m ≥ ${minutes}m, nothing waiting — putting it to sleep`)
  return decision
}

/** A `sleeping` the watchdog never acted on (it died, or runs code that cannot): awake again, so channels deliver. */
export async function unstickSleeping(ctx: Pick<BotContext, 'botDir'>, log: Logger, now = Date.now()): Promise<boolean> {
  const rec = readSleepRecord(ctx.botDir)
  if (rec.state !== 'sleeping' || now - rec.at < (rec.afterTurn ? SELF_SLEEP_STALE_MS : SLEEPING_STALE_MS)) return false
  writeSleepState(ctx.botDir, { state: 'awake', at: now })
  noteSleepActive(ctx.botDir, now)
  await log(`sleep: still "going to sleep" after ${Math.round((now - rec.at) / 1000)}s, so the watchdog did not stop it; marked awake`)
  return true
}

// ------------------------------------------------------------------ the watchdog's side

/** Mail the mail server took (moved to seen/) after `sinceMs`: it was delivered, so a turn follows. */
export function seenMailSince(ctx: Pick<BotContext, 'botMailDir' | 'botName'>, sinceMs: number): boolean {
  const seen = join(ctx.botMailDir, ctx.botName, 'seen')
  // seen/ itself, and each month folder that changed since (a file moved in updates its folder's mtime; a mail is filed by the
  // month in its NAME, which can be older than the moment it was taken).
  const changed = (dir: string): boolean => { try { return statSync(dir).mtimeMs > sinceMs } catch { return false } }
  const dirs = [seen, ...seenMonths(seen).map(m => join(seen, m)).filter(changed)]
  for (const dir of dirs) {
    try {
      if (readdirSync(dir, { withFileTypes: true }).some(e => {
        if (!e.isFile()) return false
        try {
          return statSync(join(dir, e.name)).mtimeMs > sinceMs
        } catch {
          return false
        }
      })) return true
    } catch { /* no such folder */ }
  }
  return false
}

/**
 * Did anything come in after the sleep was decided? A web line, a message in its transcript, mail
 * delivered or waiting. Then the sleep is called off: the message is being, or about to be, answered.
 */
export function newsSince(ctx: Pick<BotContext, 'botDir' | 'botMailDir' | 'botName' | 'seeyouraiHome' | 'provider'>, activeUntil: number): string | null {
  if (newestWebInMs(ctx.seeyouraiHome, ctx.botName, activeUntil) !== null) return 'a web chat message came in'
  const inbound = findNewestInboundMs(ctx.botDir, providerProjectsRoot(ctx.provider) ?? projectsRoot())
  if (inbound !== null && inbound > activeUntil) return 'a message came in'
  if (seenMailSince(ctx, activeUntil) || inboxCount(ctx) > 0) return 'mail came in'
  return null
}

/** What the watchdog checks again just before it stops the agent: the pane, then work still running. */
export async function stillBusy(ctx: Pick<BotContext, 'botDir' | 'tmuxSession' | 'provider'>, pane: string | null): Promise<string | null> {
  const free = paneFree(pane)
  if (free !== 'free') return free === 'blocked' ? 'waiting on a prompt' : 'working'
  if (paneShowsBackground(pane)) return 'running a background task'
  if ((await countActiveSubagents(ctx.botDir, providerProjectsRoot(ctx.provider) ?? projectsRoot())) > 0) return 'running a sub-agent'
  return await liveBackgroundWork(ctx.tmuxSession)
}

export interface WatchDeps {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
}

/**
 * Beside a running agent: when the tick writes `sleeping`, look at the pane once more and stop the
 * agent, or, if it started work meanwhile, call the sleep off. Ends when the agent does.
 */
export async function watchForSleep(o: {
  botDir: string
  alive: () => boolean
  pane: () => Promise<string | null>
  stop: () => Promise<void>
  log: Logger
  /** Something that came in after `activeUntil` (newsSince); null = nothing. */
  news?: (activeUntil: number) => string | null
  /** Why it is still working (stillBusy); null = it is not. Default: the pane guards only. */
  busy?: (pane: string | null) => Promise<string | null>
} & WatchDeps): Promise<'stopped' | 'gone'> {
  const sleep = o.sleep ?? realSleep
  const busy = o.busy ?? (async (pane: string | null) => {
    const free = paneFree(pane)
    return free === 'free' ? null : free === 'blocked' ? 'waiting on a prompt' : 'working'
  })
  while (o.alive()) {
    let rec = readSleepRecord(o.botDir)
    if (rec.state === 'sleeping') {
      // One poll's grace: a message that landed as the tick decided shows up in its files by then.
      await sleep(o.pollMs ?? WAKE_POLL_MS)
      rec = readSleepRecord(o.botDir)
      if (rec.state !== 'sleeping' || !o.alive()) continue
      // A sleep the agent asked for itself comes mid-turn: busy only means "wait for the turn to end".
      const news = o.news?.(rec.activeUntil ?? rec.at) ?? null
      const working = news ? null : await busy(await o.pane().catch(() => null))
      if (working && rec.afterTurn) {
        await sleep(o.pollMs ?? WAKE_POLL_MS)
        continue
      }
      const why = news ?? working
      if (why) {
        writeSleepState(o.botDir, { state: 'awake', at: (o.now ?? Date.now)() })
        noteSleepActive(o.botDir, (o.now ?? Date.now)())
        await o.log(`sleep: called off, ${why}`).catch(() => {})
      } else {
        await o.log(`sleep: stopping the agent${rec.why ? ` (${rec.why})` : ''}; it wakes on a message, mail, a schedule, or Wake`).catch(() => {})
        await o.stop()
        return 'stopped'
      }
    }
    await sleep(o.pollMs ?? WAKE_POLL_MS)
  }
  return 'gone'
}

/** The agent has exited. Was it put to sleep? Then `asleep`, and the caller does not count a crash. */
export function settleExit(botDir: string, now = Date.now()): 'asleep' | 'exited' {
  const rec = readSleepRecord(botDir)
  if (rec.state !== 'sleeping' && rec.state !== 'asleep') return 'exited'
  writeSleepState(botDir, { state: 'asleep', at: now, activeUntil: rec.activeUntil ?? rec.at, ...(rec.why ? { why: rec.why } : {}) })
  return 'asleep'
}

/** Why it should wake now (a wake request is used up), or null. */
export function pendingWake(ctx: Pick<BotContext, 'botDir' | 'botMailDir' | 'botName' | 'seeyouraiHome'>): string | null {
  const rec = readSleepRecord(ctx.botDir)
  const activeUntil = rec.activeUntil ?? rec.at
  return wakeReasonOf({
    request: takeWakeRequest(ctx.botDir),
    inboxCount: inboxCount(ctx),
    newestWebInMs: newestWebInMs(ctx.seeyouraiHome, ctx.botName, activeUntil),
    activeUntil,
    waitingSchedules: waitingCount(ctx),
  })
}

/** Asleep: wait for a reason, then write `waking` and return it. The caller launches as usual. */
export async function waitForWake(ctx: Pick<BotContext, 'botDir' | 'botMailDir' | 'botName' | 'seeyouraiHome'>, log: Logger, deps: WatchDeps = {}): Promise<string> {
  const sleep = deps.sleep ?? realSleep
  await log('sleep: asleep — no agent running; waiting for a message, mail, a schedule, or Wake')
  for (;;) {
    if (readSleepRecord(ctx.botDir).state === 'awake') return 'marked awake'
    const why = pendingWake(ctx)
    if (why) {
      const now = (deps.now ?? Date.now)()
      writeSleepState(ctx.botDir, { state: 'waking', at: now, why })
      noteSleepActive(ctx.botDir, now)
      await log(`sleep: waking — ${why}`)
      return why
    }
    await sleep(deps.pollMs ?? WAKE_POLL_MS)
  }
}

/** After a wake launch: `awake` once its input box is up (then schedules and typed notices go in), or after WAKING_MAX_MS. */
export async function markAwakeWhenReady(o: {
  botDir: string
  alive: () => boolean
  /** The pane with escapes. */
  pane: () => Promise<string | null>
  maxMs?: number
} & WatchDeps): Promise<boolean> {
  const now = o.now ?? Date.now
  const sleep = o.sleep ?? realSleep
  const start = now()
  while (o.alive() && readSleepRecord(o.botDir).state === 'waking') {
    const pane = await o.pane().catch(() => null)
    const ready = pane !== null && inputBoxState(pane) === 'ready' && paneFree(pane) === 'free'
    if (ready || now() - start >= (o.maxMs ?? WAKING_MAX_MS)) {
      writeSleepState(o.botDir, { state: 'awake', at: now() })
      noteSleepActive(o.botDir, now())
      return true
    }
    await sleep(o.pollMs ?? WAKE_POLL_MS)
  }
  return false
}

/** Ask an asleep agent to wake and wait until it is awake (true) or `maxMs` passes (false). */
export async function wakeForAttach(botDir: string, o: { maxMs?: number; wait?: (ms: number) => Promise<void> } = {}): Promise<boolean> {
  const wait = o.wait ?? (ms => realSleep(ms))
  if (sleepStateOf(botDir) !== 'waking') requestWake(botDir, 'its terminal was opened')
  for (let waited = 0; waited < (o.maxMs ?? 120_000); waited += 1000) {
    if (sleepStateOf(botDir) === 'awake') return true
    await wait(1000)
  }
  return sleepStateOf(botDir) === 'awake'
}
