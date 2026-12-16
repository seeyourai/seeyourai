// A channel that WAS up in this session and then has no process: Claude Code keeps running, says nothing and
// does not start it again, so the agent is deaf there. channel-health.ts only looks around a launch; this runs
// on the minute tick for an agent that is up.
//
// Per agent a small record in its state folder (CHANNEL_WATCH_FILE): which channels were seen up in this
// session (a session = one claude process), which have gone away and when, and how often we restarted the
// agent for it. Once per channel and session: one log line and one operator alert. The agent is restarted at
// its next idle moment (the same idle test as the restart after an update, never a busy turn), at most
// CHANNEL_RESTART_CEILING times and not sooner than CHANNEL_SETTLE_MS after the last one.
// Pure of the process table, the clock, tmux and the restarter: all are passed in.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decideRestart } from '../bot/restart-after-update.ts'
import { isTelegramChannel } from '../bot/channel-flags.ts'
import type { ProcRow } from '../system/proc.ts'
import { descendantPids } from '../system/proc.ts'
import { CHANNEL_RESTART_CEILING, CHANNEL_SETTLE_MS } from './channel-health.ts'
import { runsDeclaredChannel, type DeclaredChannel } from './channel-status.ts'

export const CHANNEL_WATCH_FILE = 'channel-watch.json'

/** A restart this long ago no longer counts against the ceiling once the channels are up again. */
export const CHANNEL_RESTART_FORGET_MS = 60 * 60_000

/** Ticks in a row a channel must be missing before it counts as gone: one ps reading is not enough. */
export const CHANNEL_GONE_MISSES = 2

export interface GoneChannel {
  /** When it was last seen up (ms). */
  lastSeen: number
  /** When we noticed it was gone (ms). */
  goneAt: number
}

export interface ChannelWatch {
  /** The claude process of the session this record is about: `<pid>:<start>`. */
  session: string
  /** Per channel spec: when it was last seen up in this session. */
  seen: Record<string, number>
  /** Per channel spec: gone after having been seen. Dropped when it is seen again. */
  gone: Record<string, GoneChannel>
  /** Per channel spec: ticks in a row it was missing, before it counts as gone. */
  miss?: Record<string, number>
  /** Restarts this watch made, kept across sessions (that is what the ceiling counts). */
  restarts: number
  lastRestartAt?: number
  /** The ceiling was reached and said so in this session. */
  ceilingSaid?: boolean
}

const emptyWatch = (session: string, keep?: ChannelWatch): ChannelWatch => ({
  session,
  seen: {},
  gone: {},
  restarts: keep?.restarts ?? 0,
  ...(keep?.lastRestartAt !== undefined ? { lastRestartAt: keep.lastRestartAt } : {}),
})

export async function readChannelWatch(stateDir: string): Promise<ChannelWatch | null> {
  try {
    const j = JSON.parse(await readFile(join(stateDir, CHANNEL_WATCH_FILE), 'utf8')) as Partial<ChannelWatch>
    if (typeof j.session !== 'string') return null
    return {
      session: j.session,
      seen: j.seen && typeof j.seen === 'object' ? j.seen : {},
      gone: j.gone && typeof j.gone === 'object' ? j.gone : {},
      ...(j.miss && typeof j.miss === 'object' ? { miss: j.miss } : {}),
      restarts: typeof j.restarts === 'number' ? j.restarts : 0,
      ...(typeof j.lastRestartAt === 'number' ? { lastRestartAt: j.lastRestartAt } : {}),
      ...(j.ceilingSaid ? { ceilingSaid: true } : {}),
    }
  } catch {
    return null
  }
}

async function writeChannelWatch(stateDir: string, w: ChannelWatch): Promise<void> {
  await mkdir(stateDir, { recursive: true })
  await writeFile(join(stateDir, CHANNEL_WATCH_FILE), JSON.stringify(w) + '\n')
}

/** HH:MM in the machine's local time. */
export const clock = (ms: number): string => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const PLUGIN_TELEGRAM = 'plugin:telegram@claude-plugins-official'

/** True for the Telegram plugin: the one we offer to replace with the built-in server:telegram. */
export const isTelegramPlugin = (c: Pick<DeclaredChannel, 'spec' | 'kind'>): boolean => c.kind === 'plugin' && isTelegramChannel(c.spec)

/** The words that offer the switch to the built-in server:telegram. Nothing changes BOT_CMD for the owner. */
export function switchToServerTelegramText(agent: string): string {
  return `Switch it to the built-in server:telegram (same token and access list), one agent at a time: ` +
    `in BOT_CMD replace ${PLUGIN_TELEGRAM} with server:telegram, and make sure server:telegram is listed after ` +
    `--dangerously-load-development-channels (an agent on --channels moves it there) ` +
    `(seeyourai agent config ${agent} set BOT_CMD='…'), then seeyourai agent restart ${agent}. ` +
    `Steps: docs/TELEGRAM.md#switching-an-agent-to-servertelegram. Nothing switches it for you.`
}

/** One line of what happened, for the log and the alert. */
export function wentAwayLine(c: DeclaredChannel, lastSeen: number): string {
  return `${c.name} went away mid-session (last seen ${clock(lastSeen)})`
}

export type ChannelWatchOutcome =
  | 'no-agent'
  | 'ok'
  | 'noted' // a channel went away this tick; the restart waits for idle
  | 'waiting' // gone, but the agent is busy or the settle time has not passed
  | 'ceiling'
  | 'restarted'

export interface ChannelWatchDeps {
  stateDir: string
  agent: string
  /** The channels BOT_CMD declares (declaredChannels). */
  channels: DeclaredChannel[]
  /** The process table; [] = could not read, so nothing is judged. */
  rows: readonly ProcRow[]
  /** The pids of this agent's own tmux subtree (botSubtreePids). */
  subtree: ReadonlySet<number>
  /** The command name of the claude binary, as `claudeBinFromBotCmd` gives it. */
  claudeBin: string
  now: () => number
  /** The pane text captured with escapes; null when it cannot be seen. */
  pane: () => Promise<string | null>
  claudeCode?: boolean
  log: (m: string) => Promise<void> | void
  /** The operator alert; called once per channel and session. */
  alert: (message: string, dedupKey: string) => Promise<unknown>
  /** Drops this agent's cached channel failures, before the relaunch. */
  clearFailures: (specs: string[]) => Promise<unknown>
  restart: () => Promise<void>
  ceiling?: number
  settleMs?: number
  /** CHANNEL_GONE_MISSES when absent. */
  misses?: number
}

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)

/** The claude process of the agent: a live member of its subtree that runs the claude binary. */
function claudeRow(rows: readonly ProcRow[], subtree: ReadonlySet<number>, bin: string): ProcRow | undefined {
  const name = base(bin)
  return rows.find(r => subtree.has(r.pid) && !r.stat.startsWith('Z') && base(r.command.split(/\s+/)[0] ?? '') === name)
}

/** One tick's step for one agent. */
export async function channelWatchStep(d: ChannelWatchDeps): Promise<ChannelWatchOutcome> {
  if (!d.rows.length || !d.channels.length) return 'no-agent'
  const claude = claudeRow(d.rows, d.subtree, d.claudeBin)
  if (!claude) return 'no-agent'
  const now = d.now()
  const session = `${claude.pid}:${claude.start}`
  const prev = await readChannelWatch(d.stateDir)
  let w = prev && prev.session === session ? prev : emptyWatch(session, prev ?? undefined)
  const ceiling = d.ceiling ?? CHANNEL_RESTART_CEILING
  const alive = d.rows.filter(r => d.subtree.has(r.pid) && !r.stat.startsWith('Z'))
  let changed = w !== prev

  for (const c of d.channels) {
    const up = alive.some(r => runsDeclaredChannel(r.command, c))
    if (up) {
      w.seen[c.spec] = now
      if (w.gone[c.spec]) delete w.gone[c.spec]
      if (w.miss?.[c.spec]) delete w.miss[c.spec]
      changed = true
      continue
    }
    const lastSeen = w.seen[c.spec]
    if (lastSeen === undefined || w.gone[c.spec]) continue // never up in this session (checked at launch), or already noted
    w.miss = w.miss ?? {}
    w.miss[c.spec] = (w.miss[c.spec] ?? 0) + 1
    changed = true
    if (w.miss[c.spec]! < (d.misses ?? CHANNEL_GONE_MISSES)) continue // one reading is not enough: look again next tick
    delete w.miss[c.spec]
    w.gone[c.spec] = { lastSeen, goneAt: now }
    changed = true
    const line = wentAwayLine(c, lastSeen)
    const switchText = isTelegramPlugin(c) ? ` ${switchToServerTelegramText(d.agent)}` : ''
    await d.log(`channel check: ${line}. Claude Code is still running and does not start it again; the agent is restarted when it is next idle.${switchText}`)
    await Promise.resolve(d.alert(
      `⚠️ ${d.agent}: ${c.name} went away mid-session (last seen ${clock(lastSeen)}) and the agent cannot send or receive there. ` +
        `It is restarted when it is next idle.${switchText}`,
      `channel_gone_${d.agent}_${c.name}_${session}`,
    )).catch(() => {})
  }

  const gone = d.channels.filter(c => w.gone[c.spec])
  if (!gone.length) {
    // Everything is up again: a restart long ago stops counting against the ceiling.
    if (w.restarts > 0 && w.lastRestartAt !== undefined && now - w.lastRestartAt >= CHANNEL_RESTART_FORGET_MS) {
      w.restarts = 0
      changed = true
    }
    if (changed) await writeChannelWatch(d.stateDir, w)
    return 'ok'
  }

  const newlyNoted = gone.some(c => w.gone[c.spec]!.goneAt === now)
  const done = (o: ChannelWatchOutcome): ChannelWatchOutcome => o
  const settled = w.lastRestartAt === undefined || now - w.lastRestartAt >= (d.settleMs ?? CHANNEL_SETTLE_MS)
  const names = gone.map(c => c.name).join(', ')

  if (w.restarts >= ceiling) {
    if (!w.ceilingSaid) {
      w.ceilingSaid = true
      await d.log(`channel check: ${names} still gone after ${w.restarts} restart(s); NOT restarting again. The agent is left running and cannot use ${names} until a person looks: seeyourai agent status ${d.agent}`)
      changed = true
    }
    if (changed) await writeChannelWatch(d.stateDir, w)
    return done('ceiling')
  }
  if (!settled) {
    if (changed) await writeChannelWatch(d.stateDir, w)
    return done('waiting')
  }

  // Idle = the same test as the restart after an update: an empty input box, nothing in the background.
  const pane = await d.pane().catch(() => null)
  const verdict = decideRestart({ version: 'channel', askedAt: now, readyAt: now }, pane, now, false, d.claudeCode ?? true)
  if (verdict !== 'restart') {
    if (changed) await writeChannelWatch(d.stateDir, w)
    return done(newlyNoted ? 'noted' : 'waiting')
  }

  // Counted and saved first: a restart that fails must not loop every minute.
  w.restarts += 1
  w.lastRestartAt = now
  await writeChannelWatch(d.stateDir, w)
  await d.log(`channel check: restarting the agent for ${names} (idle, restart ${w.restarts} of ${ceiling})`)
  await Promise.resolve(d.clearFailures(gone.map(c => c.spec))).catch(() => {})
  try {
    await d.restart()
  } catch (e) {
    await d.log(`channel check: restart for ${names} FAILED: ${e instanceof Error ? e.message : String(e)}`)
  }
  return 'restarted'
}

/** channelWatchStep's subtree helper for a caller with only the pane roots. */
export const subtreeOf = (roots: Iterable<number>, rows: readonly Pick<ProcRow, 'pid' | 'ppid'>[]): Set<number> =>
  new Set([...roots, ...descendantPids(roots, rows)])

/**
 * Status wording for a channel with no process: `stopped` when this session had it up
 * (`started, then stopped at HH:MM`), else undefined, and the caller keeps its "never started" wording.
 */
export function stoppedNote(w: ChannelWatch | null, c: DeclaredChannel): string | undefined {
  const g = w?.gone[c.spec]
  // Restarted for it since: the record is about the session before, and the new one has not been looked at yet.
  if (!g || (w!.lastRestartAt !== undefined && w!.lastRestartAt >= g.goneAt)) return undefined
  return `started, then stopped at ${clock(g.goneAt)} (last seen ${clock(g.lastSeen)}); Claude Code keeps running and does not start it again`
}
