// How a launch delivers messages, and finding out whether channels work for it
// (src/lib/channels/delivery.ts has the rules). The watchdog asks planLaunchDelivery()
// before each launch and runs checkLaunchDelivery() beside it:
//
//   - auto (BOT_DELIVERY unset): try channels. If Claude Code's MCP log for this launch says
//     channels can't work here (org policy, ...), record it in .watchdog/channel-delivery.json
//     and relaunch once with typed delivery. Typed stays while the record stands: the same
//     Claude Code version, for 24 hours. Then channels are tried again.
//   - channels: never typed. That channels are off is reported, loudly.
//   - typed, or a model provider: always typed, nothing to check.
//
// A launch command error (a server missing from the channel flags, a plugin not allowed) is
// reported and never papered over by typed delivery.

import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { seenFiles } from '../lib/channels/mail-seen.ts'
import { declaredChannels } from '../lib/channels/channel-status.ts'
import {
  applyTypedDelivery,
  chooseDelivery,
  classifyChannelLogs,
  deliveryStatus,
  recordStands,
  unavailableText,
  type ChannelCheck,
  type DeliveryRecord,
  type DeliverySetting,
  type DeliveryStatus,
  type LaunchDelivery,
} from '../lib/channels/delivery.ts'
import { claudeCacheRoot, launchLogs } from '../lib/claude/mcp-logs.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { sleep } from '../lib/system/proc.ts'
import { effectiveSetting } from '../lib/channels/channels-check.ts'
import { noteFromLaunch, readComputerDelivery, standingOff } from './channels-check.ts'

export const deliveryRecordPath = (stateDir: string) => join(stateDir, 'channel-delivery.json')

export function readDeliveryRecord(stateDir: string): DeliveryRecord | null {
  try {
    const r = JSON.parse(readFileSync(deliveryRecordPath(stateDir), 'utf8'))
    return r && (r.outcome === 'unavailable' || r.outcome === 'config-error') && typeof r.reason === 'string' && typeof r.at === 'string' ? r : null
  } catch {
    return null
  }
}

function writeDeliveryRecord(stateDir: string, rec: DeliveryRecord): void {
  writeFileAtomicSync(deliveryRecordPath(stateDir), `${JSON.stringify(rec, null, 2)}\n`)
}

export function clearDeliveryRecord(stateDir: string): void {
  rmSync(deliveryRecordPath(stateDir), { force: true })
}

/** How a bot's messages reach it, in one line, for doctor, status and the dashboard. */
export function botDelivery(ctx: Pick<BotContext, 'raw' | 'provider' | 'stateDir' | 'seeyouraiHome'>): DeliveryStatus {
  return deliveryStatus({ raw: ctx.raw, provider: ctx.provider?.name, record: readDeliveryRecord(ctx.stateDir), ...computerSide(ctx.seeyouraiHome) })
}

/** What the computer says for agents that set nothing: its default, and whether its check found channels off. */
export function computerSide(seeyouraiHome: string, o: { claudeVersion?: string; now?: number } = {}): { computer: DeliverySetting; computerOff: boolean } {
  // The same test a launch uses: a check that is stale, or from another Claude Code, no longer counts.
  return { computer: readComputerDelivery(seeyouraiHome), computerOff: !!standingOff(seeyouraiHome, { claudeVersion: o.claudeVersion, now: o.now ?? Date.now() }) }
}

export interface DeliveryDeps {
  /** `claude --version` of the binary BOT_CMD starts; undefined = unknown. */
  claudeVersion: () => Promise<string | undefined>
  now?: () => number
  /** Where Claude Code keeps its MCP logs (lib/claude/mcp-logs.ts). A test's own. */
  cacheRoot?: string
}

export interface PlannedLaunch {
  delivery: LaunchDelivery
  /** The environment to launch with. */
  env: Record<string, string>
}

/** Before a launch: how it delivers, and the environment that says so. Logs the decision. */
export async function planLaunchDelivery(ctx: BotContext, log: Logger, deps: DeliveryDeps): Promise<PlannedLaunch> {
  // An agent's own BOT_DELIVERY wins; with none it follows the computer's default (channels-check.ts).
  const { setting, error, own } = effectiveSetting(ctx.raw, readComputerDelivery(ctx.seeyouraiHome))
  if (error) await log(`delivery: ${error}`)
  if (!own && setting !== 'auto') await log(`delivery: ${setting} for all agents on this computer`)
  let record = readDeliveryRecord(ctx.stateDir) ?? undefined
  if (record?.outcome === 'unavailable' && setting === 'auto' && !ctx.provider) {
    const st = recordStands(record, { claudeVersion: await deps.claudeVersion(), now: (deps.now ?? Date.now)() })
    if (!st.stands) {
      await log(`delivery: trying channels again: ${st.why}`)
      clearDeliveryRecord(ctx.stateDir)
      record = undefined
    }
  }
  const computerOff = setting === 'auto' && !ctx.provider && !record ? standingOff(ctx.seeyouraiHome, { claudeVersion: await deps.claudeVersion(), now: (deps.now ?? Date.now)() }) : undefined
  const delivery = chooseDelivery({ setting, provider: ctx.provider?.name, record, computerOff })
  await log(`delivery: ${delivery.mode} (${delivery.why})`)
  if (delivery.mode === 'channels' || ctx.provider) return { delivery, env: ctx.childEnv }
  const env = { ...ctx.childEnv }
  applyTypedDelivery(env, { tmuxSession: ctx.tmuxSession, injectCmd: launcherOf(ctx.harnessDir) })
  return { delivery, env }
}

/** How long a launch's logs are watched for a word on channels; then it counts as unknown. */
export const CHANNEL_LOG_WAIT_MS = 90_000

export interface CheckOpts {
  delivery: LaunchDelivery
  /** When the agent was spawned (ms). Only logs started since count. */
  launchedAt: number
  /** The agent is still the one this check is about. */
  alive: () => boolean
  /** End the agent, so the watchdog relaunches it. Resolves once it is gone. */
  stop: () => Promise<void>
  log: Logger
  /** Tell the operator. Never throws. */
  tell: (text: string) => Promise<unknown>
  deps: DeliveryDeps
  waitMs?: number
  pollMs?: number
  /** Before the launch: what the web channel had read (undeliveredSnapshot). */
  snapshot?: Snapshot
}

/**
 * After a launch: what Claude Code's MCP log says about its channels, and what is done about
 * it. Returns 'switched' when it stopped the agent to relaunch it typed. Never throws.
 */
export async function checkLaunchDelivery(ctx: BotContext, o: CheckOpts): Promise<ChannelCheck['outcome'] | 'switched' | 'gone'> {
  if (o.delivery.check === 'none') return 'unknown'
  const channels = declaredChannels(ctx.botCmd)
  if (!channels.length) return 'unknown'
  const cacheRoot = o.deps.cacheRoot ?? claudeCacheRoot()
  const end = performance.now() + (o.waitMs ?? CHANNEL_LOG_WAIT_MS)
  let check: ChannelCheck
  try {
    for (;;) {
      if (!o.alive()) return 'gone'
      check = classifyChannelLogs(launchLogs({ cacheRoot, botDir: ctx.botDir, channels, since: o.launchedAt }), channels.map(c => c.name))
      if (check.outcome !== 'unknown' || performance.now() >= end) break
      await sleep(o.pollMs ?? 1000)
    }
    return await act(ctx, o, check)
  } catch (e) {
    await o.log(`delivery: the channel check failed: ${e instanceof Error ? e.message : String(e)}`).catch(() => {})
    return 'unknown'
  }
}

async function act(ctx: BotContext, o: CheckOpts, check: ChannelCheck): Promise<ChannelCheck['outcome'] | 'switched'> {
  const { log } = o
  if (check.outcome === 'unknown') {
    await log(`delivery: no word from Claude Code yet on whether channel messages arrive (waiting on: ${check.waiting.join(', ') || 'any channel'}); left as it is`)
    return 'unknown'
  }
  if (check.outcome === 'registered') {
    if (readDeliveryRecord(ctx.stateDir)) clearDeliveryRecord(ctx.stateDir)
    noteFromLaunch(ctx.seeyouraiHome, { state: 'allowed' }, { claudeVersion: await o.deps.claudeVersion().catch(() => undefined), now: (o.deps.now ?? Date.now)() })
    await log('delivery: channels work (Claude Code registered their messages)')
    return 'registered'
  }
  const before = readDeliveryRecord(ctx.stateDir)
  const rec: DeliveryRecord = { outcome: check.outcome, kind: check.kind, reason: check.reason, server: check.server, at: new Date((o.deps.now ?? Date.now)()).toISOString() }
  const version = await o.deps.claudeVersion().catch(() => undefined)
  if (version) rec.claudeVersion = version
  writeDeliveryRecord(ctx.stateDir, rec)
  if (check.outcome === 'unavailable' && check.kind === 'policy') noteFromLaunch(ctx.seeyouraiHome, { state: 'off', kind: check.kind, reason: check.reason }, { claudeVersion: version, now: (o.deps.now ?? Date.now)() })
  const isNew = before?.outcome !== rec.outcome || before.kind !== rec.kind || before.server !== rec.server

  if (check.outcome === 'config-error') {
    await log(`delivery: CHANNEL ERROR in the launch command: ${check.server}: ${check.reason}. Not falling back: fix BOT_CMD or the plugin set-up, then restart the agent`)
    if (isNew) await o.tell(`🛑 ${ctx.botName}: channel ${check.server} gets no messages: ${check.reason}. Fix it, then: seeyourai agent restart ${ctx.botName}`)
    return 'config-error'
  }

  const why = unavailableText(check.kind, check.reason)
  if (o.delivery.check !== 'fallback') {
    await log(`delivery: CHANNELS UNAVAILABLE (${check.kind}): ${check.reason}. BOT_DELIVERY=channels, so incoming messages are lost`)
    if (isNew) await o.tell(`🛑 ${ctx.botName}: ${why}. Its incoming messages are lost. Set BOT_DELIVERY=auto (or typed) and restart it.`)
    return 'unavailable'
  }
  await log(`delivery: channels unavailable (${check.kind}): ${check.reason}. Relaunching once with typed delivery`)
  await o.stop()
  if (o.snapshot) {
    await sleep(500) // its channel servers end with it: let them go before their files are put back
    const back = returnUndelivered(ctx, o.snapshot)
    if (back) await log(`delivery: ${back} pushed during that launch will be delivered again`)
  }
  await o.tell(`⚠️ ${ctx.botName}: ${why}. Switched to typed delivery: messages are typed into its session. See: seeyourai agent status ${ctx.botName}`)
  return 'switched'
}

/** What a launch's channel servers could push into the void. Taken right before it. */
export interface Snapshot {
  at: number
  /** The web channel's read positions, as text; null: none yet. */
  web: string | null
}

const webStatePath = (ctx: BotContext) => join(ctx.seeyouraiHome, 'channels', ctx.botName, 'web', '.server-state.json')

export function undeliveredSnapshot(ctx: BotContext, now = Date.now()): Snapshot {
  let web: string | null = null
  try {
    web = readFileSync(webStatePath(ctx), 'utf8')
  } catch { /* none yet */ }
  return { at: now, web }
}

/**
 * A launch whose channel messages Claude Code dropped has its web channel read on, and its
 * mail moved to seen/. Put both back, so the typed launch delivers them. Mail claimed since
 * the snapshot goes back to the inbox (a rename sets ctime). Returns what was put back, or ''.
 */
export function returnUndelivered(ctx: BotContext, s: Snapshot): string {
  const said: string[] = []
  try {
    const now = existsSync(webStatePath(ctx)) ? readFileSync(webStatePath(ctx), 'utf8') : null
    if (now !== s.web) {
      if (s.web === null) rmSync(webStatePath(ctx), { force: true })
      else writeFileSync(webStatePath(ctx), s.web)
      said.push('web messages')
    }
  } catch { /* the web channel re-reads what it can */ }
  const seen = join(ctx.botMailDir, ctx.botName, 'seen')
  const inbox = join(ctx.botMailDir, ctx.botName, 'inbox')
  let mails = 0
  for (const { dir: from, name: f } of existsSync(seen) ? seenFiles(seen) : []) {
    if (!f.endsWith('.json')) continue
    const file = join(from, f)
    try {
      const st = statSync(file)
      if (st.ctimeMs < s.at) continue
      let ts = NaN
      try {
        ts = Date.parse(JSON.parse(readFileSync(file, 'utf8')).ts)
      } catch { /* the file's own time */ }
      const name = /^\d+-/.test(f) ? f : `${Number.isFinite(ts) ? ts : Math.round(st.mtimeMs)}-${basename(f)}`
      renameSync(file, join(inbox, name))
      mails++
    } catch { /* gone meanwhile */ }
  }
  if (mails) said.push(`${mails} mail${mails === 1 ? '' : 's'}`)
  return said.join(' and ')
}
