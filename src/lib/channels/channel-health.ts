// Check after a launch that a bot's declared plugin channels and Telegram poller came up. One can silently
// fail to spawn: no error, no log, a session that looks healthy and a deaf bot.
// launch-gate.ts makes that rarer; this is the backstop.
//
// Other built-in channels keep their own delivery checks.

import { descendantPids, pidAlive, readProcTable, sleep, type ProcRow } from '../system/proc.ts'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { channelsOf, hasChannel, OWN_TELEGRAM_CHANNEL } from '../bot/channel-flags.ts'
import { runsChannelServer } from './channel-setup.ts'
import type { Logger } from '../core/log.ts'

export interface PluginChannel {
  /** Plugin name, e.g. "telegram". */
  name: string
  /** Marketplace it was installed from, e.g. "claude-plugins-official". */
  marketplace: string
  /** Substring that identifies the channel's process in a ps listing. */
  marker: string
}

const BUILT_IN_TELEGRAM = { name: 'telegram', marker: '/channels/telegram/server.ts', marketplace: undefined } as const
type CheckedChannel = PluginChannel | typeof BUILT_IN_TELEGRAM
type ReadMissing = (pid: number, channels: CheckedChannel[]) => Promise<CheckedChannel[]>

export const checkedChannelSpec = (c: CheckedChannel): string =>
  c.marketplace ? `plugin:${c.name}@${c.marketplace}` : OWN_TELEGRAM_CHANNEL

/** A healthy spawn takes a few seconds; the rest is slack for a cold plugin cache and a
 *  loaded machine. */
export const CHANNEL_WAIT_MS = 45_000
const POLL_MS = 1000

/** How long to keep WATCHING a channel after giving up on restarts. Without it a channel
 *  that turns up late is never seen: its alert is never corrected, and the latch stays set
 *  and silences the next outage. One can turn up well over ten minutes after launch. */
export const POST_GIVEUP_WATCH_MS = 25 * 60_000

/** 30s costs about 50 process-table reads for the whole watch. */
export const POST_GIVEUP_POLL_MS = 30_000

/** The wait before the first relaunch. It must outlast a restart storm, which can run for
 *  several minutes. */
export const CHANNEL_SETTLE_MS = 4 * 60_000

/** Retries back off up to this. */
export const CHANNEL_RETRY_MAX_MS = 15 * 60_000

/** Which backed-off attempt alerts the operator. Not the first: that one is expected to
 *  fix it. */
export const CHANNEL_ALERT_AFTER_ATTEMPT = 2

/** Spread of the jitter on each delay (±25%). Without it every bot that lost its channel
 *  in one storm relaunches in the same second and makes the next storm. */
export const CHANNEL_JITTER = 0.25

/** Channel-triggered restarts before we STOP. Retrying forever is not safe: every retry
 *  KILLS a working agent after ~45s, long enough for watchdog.ts's relaunchDelay to call
 *  the run healthy and reset its backoff, so the crash-loop brake never engages and this
 *  becomes an unbounded kill loop. Two settled attempts, ~12 min at worst. */
export const CHANNEL_RESTART_CEILING = 2


/** Both flags that take a channel list. The development flag accepts `plugin:` entries
 *  too, and a BOT_CMD with both kinds must put them all there: passed with `--channels` it
 *  wins, and the `--channels` entries are dropped silently. */
const CHANNEL_FLAGS = ['--channels', '--dangerously-load-development-channels']

/** True when a BOT_CMD splits its channels across BOTH flags, so claude drops the
 *  `--channels` side. Checked before an alert blames it. */
export function hasSplitChannelFlags(botCmd: string): boolean {
  const tokens = botCmd.split(/\s+/).filter(Boolean)
  return CHANNEL_FLAGS.every(flag => tokens.includes(flag))
}

/**
 * A Claude Code launch with no channel flag at all, for an agent whose declaration has channels
 * (a Telegram token, or any declared agent: mail and web are always its channels). Nothing can
 * reach it, yet the session looks healthy. Null when the command loads channels.
 */
export function deafLaunchProblem(botCmd: string, decl: { telegramToken?: string; declared: boolean }): string | null {
  if (channelsOf(botCmd).length) return null
  if (!decl.telegramToken?.trim() && !decl.declared) return null
  const what = decl.telegramToken?.trim() ? 'Telegram, mail and web chat are' : 'mail and web chat are'
  return `launching Claude Code with NO channel flags (no --channels, no --dangerously-load-development-channels) but this agent declares channels: ${what} deaf. BOT_CMD is probably missing or was reset to a bare \`claude\`; restore it (Settings, Runs on, or seeyourai agent config).`
}

/**
 * One alert per deaf streak: the first deaf launch tells, later ones stay quiet, and a launch
 * that loads channels (problem null) re-arms it. Returns true when `tell` was called.
 */
export async function alertDeafLaunchOnce(stateDir: string, problem: string | null, tell: (text: string) => Promise<unknown>): Promise<boolean> {
  const latch = join(stateDir, 'deaf-launch-alerted')
  if (!problem) {
    await rm(latch, { force: true }).catch(() => {})
    return false
  }
  if (existsSync(latch)) return false
  await writeFile(latch, `${new Date().toISOString()}\n`).catch(() => {})
  await tell(problem).catch(() => {})
  return true
}

/** The plugin entries of a BOT_CMD's channel lists. A list runs until the next `--flag`. */
export function declaredPluginChannels(botCmd: string): PluginChannel[] {
  const tokens = botCmd.split(/\s+/).filter(Boolean)
  const out: PluginChannel[] = []
  const seen = new Set<string>()

  for (let i = 0; i < tokens.length; i++) {
    if (!CHANNEL_FLAGS.includes(tokens[i] ?? '')) continue
    for (let j = i + 1; j < tokens.length; j++) {
      const tok = tokens[j]
      if (!tok || tok.startsWith('--')) break
      const spec = tok.replace(/^['"]|['"]$/g, '')
      const m = /^plugin:([^@\s]+)@(\S+)$/.exec(spec)
      if (!m) continue
      const name = m[1]
      const marketplace = m[2]
      if (!name || !marketplace) continue
      const key = `${marketplace}/${name}`
      if (seen.has(key)) continue
      seen.add(key)
      // No version: that path segment changes on plugin updates.
      out.push({ name, marketplace, marker: `/plugins/cache/${marketplace}/${name}/` })
    }
  }
  return out
}

/** Which of `channels` have no process under `pid`. */
export function channelsMissingIn<C extends CheckedChannel>(
  pid: number, channels: C[], rows: readonly (Pick<ProcRow, 'pid' | 'ppid' | 'command'> & Partial<Pick<ProcRow, 'stat'>>)[],
): C[] {
  if (!rows.length) return [] // no process table — can't tell, don't cry wolf
  const mine = descendantPids(pid, rows)
  const children = rows.filter(r => mine.has(r.pid) && !r.stat?.startsWith('Z'))
  return channels.filter(c => !children.some(r => c.marketplace
    ? r.command.includes(c.marker)
    : runsChannelServer(r.command, c.name)))
}

const missingProcesses: ReadMissing = async (pid, channels) => channelsMissingIn(pid, channels, await readProcTable())

/** Poll until every checked channel comes up under `pid`. Returns the
 *  ones missing at the deadline (empty = healthy). */
async function awaitChannels(
  pid: number,
  channels: CheckedChannel[],
  readMissing: ReadMissing,
  waitMs = CHANNEL_WAIT_MS,
  pollMs = POLL_MS,
): Promise<CheckedChannel[]> {
  if (!channels.length) return []

  const deadline = Date.now() + waitMs
  let missing = channels
  for (;;) {
    missing = await readMissing(pid, channels)
    if (!missing.length) return []
    if (Date.now() >= deadline) return missing
    await sleep(pollMs)
  }
}

/**
 * Keep watching for channels that were declared dead. Returns why it stopped:
 *  - `recovered`: every channel turned up; the caller should un-latch.
 *  - `absent`: the window closed with them still missing.
 *  - `agent-gone`: the agent died or was relaunched. The new launch owns the latch now, and
 *    clearing it here could silence a fresh failure.
 */
export async function watchForLateChannels(
  pid: number,
  channels: CheckedChannel[],
  watchMs = POST_GIVEUP_WATCH_MS,
  pollMs = POST_GIVEUP_POLL_MS,
  alive: (p: number) => boolean = pidAlive,
  readMissing: ReadMissing = missingProcesses,
): Promise<'recovered' | 'absent' | 'agent-gone'> {
  if (!channels.length) return 'recovered'
  const deadline = Date.now() + watchMs
  for (;;) {
    if (!alive(pid)) return 'agent-gone'
    if (!(await readMissing(pid, channels)).length) return 'recovered'
    if (Date.now() >= deadline) return 'absent'
    await sleep(pollMs)
  }
}

/** In the watchdog process, not on disk: a restart loop only exists within one watchdog. */
export interface ChannelStreak {
  restarts: number
  /** Set once we concede, so the operator is told once. The watchdog itself gets restarted,
   *  so callers can hand us a durable latch too (`alertLatch`). */
  gaveUp: boolean
}
const watchdogStreak: ChannelStreak = { restarts: 0, gaveUp: false }

export interface ChannelDecision {
  /** `give-up` = stop restarting and LEAVE THE AGENT RUNNING: it still works on its other
   *  channels. */
  action: 'ok' | 'restart' | 'give-up'
  restarts: number
  /** Wait this long before bouncing the agent again. */
  delayMs: number
  /** Tell the operator. Set once, when we first fall back to slow retries. */
  alert: boolean
}

/**
 * What to do about channels missing at the deadline. Pure. Never relaunches at once: that
 * re-enters the condition that just dropped the channel and adds load. Past `ceiling` stop
 * killing the agent and report it. `rand` is for the jitter; `() => 0.5` gives the exact delay.
 */
export function channelRecovery(
  missing: CheckedChannel[],
  priorRestarts: number,
  ceiling = CHANNEL_RESTART_CEILING,
  rand: () => number = Math.random,
): ChannelDecision {
  if (!missing.length) return { action: 'ok', restarts: 0, delayMs: 0, alert: false }
  const restarts = priorRestarts + 1
  // Hold the counter, so a long-lived watchdog cannot drift.
  if (restarts > ceiling) return { action: 'give-up', restarts: priorRestarts, delayMs: 0, alert: false }
  // 1, 2, 3 … → 4m, 8m, 15m … capped
  const base = Math.min(CHANNEL_SETTLE_MS * 2 ** priorRestarts, CHANNEL_RETRY_MAX_MS)
  // ±CHANNEL_JITTER, so a fleet that failed together does not retry together.
  const delayMs = Math.round(base * (1 + (rand() * 2 - 1) * CHANNEL_JITTER))
  return { action: 'restart', restarts, delayMs, alert: restarts === CHANNEL_ALERT_AFTER_ATTEMPT }
}

/**
 * Fire-and-forget check of a just-spawned agent. Kills it when a declared channel never
 * appeared, so the watchdog relaunches it, at most CHANNEL_RESTART_CEILING times. Past that
 * the agent keeps running without the channel. Never throws.
 *
 * `onDegraded` fires once, when retries start to back off; `onGaveUp` once, when they stop;
 * `onRecovered` when the channels come up after a failure.
 */
export async function verifyChannelsAfterLaunch(
  botCmd: string,
  pid: number,
  log: Logger,
  opts: {
    waitMs?: number
    /** Restarts before conceding; 0 never bounces the agent for this. */
    ceiling?: number
    /** The WHY for the log and the alert, chiefly the claude version change. */
    diagnose?: (missing: CheckedChannel[]) => Promise<string>
    /** The channels are present: the running claude version is known-good. */
    onHealthy?: () => Promise<void>
    /** Durable one-alert-per-streak latch. `read()` true: already reported. */
    alertLatch?: { read: () => Promise<boolean>; set: (v: boolean) => Promise<void> }
    onDegraded?: (missing: CheckedChannel[], decision: ChannelDecision) => Promise<void>
    onGaveUp?: (missing: CheckedChannel[], afterRestarts: number, diagnosis: string) => Promise<void>
    onRecovered?: (afterRestarts: number) => Promise<void>
    streak?: ChannelStreak
    /** Which channels are missing NOW, read again right before a relaunch. Default: the process table. */
    recheck?: ReadMissing
    /** The settle wait; a test passes its own clock. */
    wait?: (ms: number) => Promise<void>
    /** Is the launch still the one running? Default: the pid is alive. */
    alive?: (pid: number) => boolean
  } = {},
): Promise<void> {
  const streak = opts.streak ?? watchdogStreak
  try {
    const channels: CheckedChannel[] = declaredPluginChannels(botCmd)
    if (hasChannel(botCmd, OWN_TELEGRAM_CHANNEL)) channels.push(BUILT_IN_TELEGRAM)
    if (!channels.length) return

    const missing = await awaitChannels(pid, channels, missingProcesses, opts.waitMs ?? CHANNEL_WAIT_MS)
    const priorRestarts = streak.restarts
    const decision = channelRecovery(missing, priorRestarts, opts.ceiling)
    streak.restarts = decision.restarts

    if (decision.action === 'ok') {
      // Came up — if we'd been fighting for it, say so; silence otherwise.
      if (priorRestarts > 0 || streak.gaveUp) {
        await log(`channel check: all declared channels are up after ${priorRestarts} restart(s) — recovered`)
        await opts.onRecovered?.(priorRestarts)
      }
      streak.gaveUp = false
      // Re-arm, or the first give-up would be the only one ever sent.
      await opts.alertLatch?.set(false).catch(() => {})
      await opts.onHealthy?.().catch(() => {})
      return
    }

    const names = missing.map(c => c.marketplace ? `${c.name}@${c.marketplace}` : checkedChannelSpec(c)).join(', ')
    if (decision.action === 'give-up') {
      // The agent stays up. This is the one message a human gets.
      const alreadyReported = streak.gaveUp || (await opts.alertLatch?.read().catch(() => false)) === true
      if (!alreadyReported) {
        streak.gaveUp = true
        await opts.alertLatch?.set(true).catch(() => {})
        const diagnosis = (await opts.diagnose?.(missing).catch(() => '')) || ''
        await log(
          `channel check: ${names} FAILED TO SPAWN — expected a live child process for each channel` +
            ` within ${Math.round((opts.waitMs ?? CHANNEL_WAIT_MS) / 1000)}s ` +
            `of launch, found none, across ${decision.restarts} restart(s). GIVING UP on channel restarts.` +
            (diagnosis ? ` ${diagnosis}` : '') +
            ` The agent is LEFT RUNNING; it can neither send nor receive on ${names} until this is fixed.`,
        )
        await opts.onGaveUp?.(missing, decision.restarts, diagnosis)
      }
      // Keep looking: a channel that turns up late must clear the latch. Detached.
      void watchForLateChannels(pid, missing, undefined, undefined, opts.alive)
        .then(async outcome => {
          // 'absent': the give-up stands. 'agent-gone': a relaunch owns the latch now.
          if (outcome !== 'recovered') return
          if (!streak.gaveUp) return // a relaunch already reconciled the streak
          streak.gaveUp = false
          streak.restarts = 0
          await opts.alertLatch?.set(false).catch(() => {})
          await log(
            `channel check: ${names} came up on its own after we gave up — recovered. ` +
              `The earlier channel alert is now stale.`,
          )
          await opts.onRecovered?.(decision.restarts).catch(() => {})
          await opts.onHealthy?.().catch(() => {})
        })
        .catch(() => {})
      return
    }
    if (decision.alert) {
      await log(
        `channel check: ${names} STILL absent after a settled relaunch — ` +
          `the agent is UP but unreachable there. Continuing to retry, backed off (up to ${Math.round(CHANNEL_RETRY_MAX_MS / 60_000)}m).`,
      )
      await opts.onDegraded?.(missing, decision)
    }

    await log(
      `channel check: ${names} never spawned (attempt ${decision.restarts})` +
        ` — letting the launch settle for ${Math.round(decision.delayMs / 1000)}s, THEN relaunching once. ` +
        `Relaunching immediately re-enters the condition that just dropped it`,
    )
    await (opts.wait ?? sleep)(decision.delayMs)

    // Look again: the plugin can connect late, after the deadline. A healthy agent is never
    // relaunched on a reading that is minutes old.
    if (!(opts.alive ?? pidAlive)(pid)) return // already gone: the watchdog loop relaunches it
    const stillMissing = await (opts.recheck ?? missingProcesses)(pid, channels)
    if (!stillMissing.length) {
      streak.restarts = 0
      await log(`channel check: ${names} connected during the settle wait (late, not absent) — NOT relaunching`)
      await opts.alertLatch?.set(false).catch(() => {})
      await opts.onHealthy?.().catch(() => {})
      return
    }

    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Already gone — the watchdog loop is relaunching regardless.
    }
  } catch {
    // A health check must never be the thing that takes a bot down.
  }
}
