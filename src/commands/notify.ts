// Sending to the operator: an external command, the built-in Telegram sender
// (NOTIFY_CMD_INTERNAL_TELEGRAM), or nothing, as config.ts resolved NOTIFY_CMD.

import { sleepStateOf } from '../lib/bot/sleep-state.ts'
import { dirname, join } from 'node:path'
import { stat, mkdir, writeFile, readFile, appendFile } from 'node:fs/promises'
import { execCapture } from '../lib/system/proc.ts'
import { NOTIFY_CMD_INTERNAL_TELEGRAM, type BotContext } from '../lib/bot/config.ts'
import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { resolveOperator, resolveOperatorTransport } from '../lib/channels/operator.ts'
import { buildBackOnlineMessage } from '../lib/channels/operator-message.ts'
import { tildeify } from '../lib/core/paths.ts'
import { bhNetworkInfo, shortHostName } from '../lib/system/system-info.ts'
import { currentBranch, shortHead } from '../lib/system/git.ts'
import { timestamp } from '../lib/core/log.ts'
import { printConfigBanner } from './print-config.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'

// PLAIN TEXT, no parse_mode: a message Telegram rejects for bad escaping is an alert that
// silently never arrives. Bare http:// URLs are still linked.
export async function sendTelegram(token: string, chatId: string, message: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ chat_id: chatId, text: message, disable_web_page_preview: 'true' }),
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok
  } catch {
    return false
  }
}

// Where a framework notification goes. The destination is config, NEVER an inbound message,
// and no agent, plugin or pane is involved: it must work when the agent is the broken thing.
// See lib/channels/operator.ts.
export type NotifyTarget =
  | { kind: 'external'; cmd: string } // operator's own NOTIFY_CMD owns routing
  | { kind: 'telegram'; token: string; chatId: string } // operator channel: admin only
  | { kind: 'none' } // no Telegram transport at all — nothing to send
  | { kind: 'drop'; reason: string } // token present but misconfigured admin → fail loud, send nothing

export function notifyTarget(ctx: BotContext): NotifyTarget {
  if (ctx.notifyCmd && ctx.notifyCmd !== NOTIFY_CMD_INTERNAL_TELEGRAM) {
    return { kind: 'external', cmd: ctx.notifyCmd }
  }
  if (!ctx.telegramBotToken) return { kind: 'none' }
  if (!ctx.operatorChatId) {
    const why = resolveOperator(ctx.raw ?? {}, ctx.seeyouraiHome).problem ?? 'operator (admin) Telegram id unset'
    return { kind: 'drop', reason: why }
  }
  // Admin destination comes straight from config — never from a chat that
  // happened to message the bot.
  return { kind: 'telegram', token: ctx.telegramBotToken, chatId: ctx.operatorChatId }
}

// notifyTarget plus the relay: a bot with no token of its own sends through a token-holding
// bot on this computer. Nobody can reach the admin: a loud 'drop'.
export type NotifyPlan =
  | { kind: 'external'; cmd: string }
  | { kind: 'telegram'; token: string; chatId: string; via: string; relayed: boolean }
  | { kind: 'none' }
  | { kind: 'drop'; reason: string }

export function resolveNotify(ctx: BotContext): NotifyPlan {
  const base = notifyTarget(ctx)
  if (base.kind === 'external' || base.kind === 'drop') return base
  if (base.kind === 'telegram') return { ...base, via: ctx.botName, relayed: false }
  // base.kind === 'none' → this bot has no Telegram token. If an admin is
  // configured, relay through a token-holding bot rather than dropping.
  if (!ctx.operatorChatId) return { kind: 'none' } // no admin at all → nothing to reach
  const t = resolveOperatorTransport(ctx.botName, ctx.telegramBotToken, botsDirOf(ctx.seeyouraiHome), ctx.seeyouraiHome)
  if (!t) {
    return {
      kind: 'drop',
      reason:
        'no agent in the fleet holds a Telegram token — this fleet has NO operator alarm. ' +
        'Give any agent a TELEGRAM_BOT_TOKEN (or set OPERATOR_TRANSPORT_BOT in ~/.seeyourai/config).',
    }
  }
  return { kind: 'telegram', token: t.token, chatId: ctx.operatorChatId, via: t.via, relayed: t.relayed }
}

// True when the message was handed off (external command exited 0, or Telegram accepted it).
// auth-health-check retries on false.
export async function notify(ctx: BotContext, message: string): Promise<boolean> {
  if (!message) return false
  const plan = resolveNotify(ctx)
  switch (plan.kind) {
    case 'external':
      return (await execCapture([plan.cmd, message], { env: ctx.childEnv, timeoutMs: 15_000 })).code === 0
    case 'none':
      return false
    case 'drop':
      // NEVER fall back to a conversation/group chat. Drop it, loudly.
      await failLoud(ctx, `framework notification DROPPED (sent to no one): ${firstLine(message)} — reason: ${plan.reason}`)
      return false
    case 'telegram': {
      // Say which bot carried it; the message names the originating one.
      const out = plan.relayed ? `${message}\n(via ${plan.via})` : message
      const ok = await sendTelegram(plan.token, plan.chatId, out)
      if (!ok) {
        // The notifier itself failed — make THAT visible, but do NOT notify about
        // a failed notify (the recursion trap); log + stderr only.
        await failLoud(ctx, `framework notification FAILED to reach Telegram (operator ${plan.chatId}${plan.relayed ? ` via ${plan.via}` : ''}) — check bot token/network — message: ${firstLine(message)}`)
      }
      return ok
    }
  }
}

function firstLine(s: string): string {
  const line = String(s).split('\n')[0] ?? ''
  return line.length > 160 ? `${line.slice(0, 160)}…` : line
}

// To the bot's log AND stderr. Never through notify(), which just failed.
async function failLoud(ctx: BotContext, msg: string): Promise<void> {
  const line = `${timestamp()} notify: ${msg}`
  process.stderr.write(`${line}\n`)
  try {
    await mkdir(dirname(ctx.logFile), { recursive: true })
    await appendFile(ctx.logFile, `${line}\n`)
  } catch {
    // stderr already carried it
  }
}

// The all-in-one daemon serves the dashboard on this port, bound to 0.0.0.0 so
// both the LAN and Tailscale addresses reach it. Mirrors cli.ts's resolution.
export function dashboardPort(): number {
  return Number(process.env.SEEYOURAI_PORT) || DEFAULT_PORT
}

// True if `markerPath` was stamped within `cooldownMs` (so stay quiet). Otherwise stamps it
// and returns false.
export async function throttled(markerPath: string, cooldownMs: number): Promise<boolean> {
  try {
    const st = await stat(markerPath)
    if (Date.now() - st.mtimeMs < cooldownMs) return true
  } catch {
    // no marker yet — fall through and stamp.
  }
  await mkdir(dirname(markerPath), { recursive: true })
  await writeFile(markerPath, `${timestamp()}\n`)
  return false
}

// The back-online ping is throttled only in a CRASH LOOP, by the watchdog's fast-exit count
// (launchFastExitsPath): a deliberate restart starts a fresh watchdog at 0 and always pings.
// An absent or unreadable count is 0, which pings.
const ONLINE_PING_COOLDOWN_MS = 15 * 60_000
const LAUNCH_FAST_EXITS_FILE = 'launch_fast_exits'

export function launchFastExitsPath(stateDir: string): string {
  return join(stateDir, LAUNCH_FAST_EXITS_FILE)
}

// How many fast exits in a row came before this launch.
export async function readLaunchFastExits(ctx: BotContext): Promise<number> {
  try {
    const n = Number((await readFile(launchFastExitsPath(ctx.stateDir), 'utf8')).trim())
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0 // absent/unreadable → treat as deliberate; fail toward pinging
  }
}

// throttled() for the back-online ping: false also stamps it as sent.
export async function onlinePingThrottled(ctx: BotContext): Promise<boolean> {
  return throttled(join(ctx.stateDir, 'last_online_ping'), ONLINE_PING_COOLDOWN_MS)
}

// Stamp the last-ping marker without checking — used on the always-ping path so a
// crash loop that starts right after a deliberate restart is still deduped.
async function stampOnlinePing(ctx: BotContext): Promise<void> {
  const marker = join(ctx.stateDir, 'last_online_ping')
  await mkdir(dirname(marker), { recursive: true })
  await writeFile(marker, `${timestamp()}\n`)
}

// A suppressed ping must never vanish without trace — append a line to the bot's
// log so "no Telegram ping" can always be reconciled against "restart happened".
async function logOnlinePingSuppressed(ctx: BotContext, fastExits: number): Promise<void> {
  try {
    await mkdir(dirname(ctx.logFile), { recursive: true })
    await appendFile(
      ctx.logFile,
      `${timestamp()} back-online ping suppressed: crash-loop throttle (fast exit #${fastExits}); not spamming the operator\n`,
    )
  } catch {
    // best-effort; also mirror to stderr so it's at least in the launchd log
    process.stderr.write(`back-online ping suppressed: crash-loop throttle (fast exit #${fastExits})\n`)
  }
}

// Whether to send the ping. A suppressed one is logged. Split from notifyRestart so it can be
// tested without the network.
export async function decideOnlinePing(ctx: BotContext): Promise<{ ping: boolean; fastExits: number; suppressed: boolean }> {
  const fastExits = await readLaunchFastExits(ctx)
  // Woken from sleep (idle-sleep.ts): an ordinary event, many times a day. Not news for the operator.
  if (sleepStateOf(ctx.botDir) === 'waking') {
    await appendFile(ctx.logFile, `${timestamp()} back-online ping not sent: woken from sleep\n`).catch(() => {})
    return { ping: false, fastExits, suppressed: true }
  }
  if (fastExits > 0) {
    if (await onlinePingThrottled(ctx)) {
      await logOnlinePingSuppressed(ctx, fastExits)
      return { ping: false, fastExits, suppressed: true }
    }
    // not throttled → the one ping for this crash-loop streak (throttled() just
    // stamped the marker); send it.
    return { ping: true, fastExits, suppressed: false }
  }
  // Deliberate/healthy restart → always ping. Stamp anyway so a crash loop that
  // starts right after is still deduped against this ping.
  await stampOnlinePing(ctx)
  return { ping: true, fastExits, suppressed: false }
}

// The SessionStart(startup) hook. It runs inside the new agent session, so a ping means the
// agent came up, not just that the process started.
export async function notifyRestart(ctx: BotContext): Promise<void> {
  process.stdout.write(await printConfigBanner(ctx))

  // Ping decision (AFTER the banner, which is the in-pane launch record).
  const { ping, fastExits } = await decideOnlinePing(ctx)
  if (!ping) return

  // Names the HARNESS install dir and branch, which catch a bot running from the wrong tree.
  // The host name is resolved now, never persisted.
  const [host, branch, shortSha, net] = await Promise.all([
    shortHostName(),
    currentBranch(ctx.harnessDir).catch(() => '?'),
    shortHead(ctx.harnessDir).catch(() => '?'),
    bhNetworkInfo(),
  ])
  const port = dashboardPort()

  const msg = buildBackOnlineMessage({
    botName: ctx.botName,
    host,
    branch,
    shortSha,
    harnessDir: tildeify(ctx.harnessDir),
    lanIp: net.lanIp,
    tailscaleIp: net.tailscaleIp,
    port,
    recovery: fastExits,
  })
  await notify(ctx, msg)
}
