// The "back online" message an agent's owner gets when it has started: its words, when it is sent, and when it is held back.

import { operatorIdentity } from '../lib/core/operator.ts'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { sleepStateOf } from './sleep-state.ts'
import { currentBranch, shortHead } from '../lib/core/git.ts'
import { timestamp } from '../lib/core/log.ts'
import { tildeify } from '../lib/core/paths.ts'
import { throttled } from '../lib/core/throttle.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import { bhNetworkInfo, shortHostName } from '../lib/system/system-info.ts'
import { ownerOf } from '../owner/index.ts'
import { printConfigBanner } from '../commands/print-config.ts'
import { readLaunchFastExits } from './fast-exits.ts'

// Terse operator messages in PLAIN TEXT: with HTML or MarkdownV2 one missed escape makes
// Telegram REJECT the message. A bare `http://…` URL is still linked.

export { operatorIdentity } from '../lib/core/operator.ts'

// A dashboard URL WITH its scheme, so Telegram's auto-linkifier makes it tappable
// with no parse_mode — and the IP stays visible (the operator reads the address
// itself as debugging info).
function dashAddr(ip: string, port: number): string {
  return `http://${ip}:${port}`
}

export interface BackOnlineParts {
  botName: string
  /** Tailnet name (hostname fallback), resolved at render time — never persisted. */
  host: string
  /** HARNESS repo branch (e.g. 'main') — so a bot accidentally on a feature branch is obvious. */
  branch: string
  /** HARNESS short sha (e.g. '3f11761') — plain text; a full 40-char hash is useless on a phone. */
  shortSha: string
  /** HARNESS install dir, display form (e.g. '~/src/seeyourai') — catches a bot running from the wrong tree. */
  harnessDir: string
  /** Dashboard addresses, shown with the IPs visible (great for debugging). */
  lanIp?: string
  tailscaleIp?: string
  port: number
  /** >0 → note the bot recovered from N fast exits. */
  recovery?: number
}

// The back-online ping. Header is the bot's mail address (<bot>@<host>). It names
// the HARNESS repo explicitly (seeyourai), NOT the brain. Dashboard line shows
// LAN + Tailscale URLs (auto-linked, IPs visible) on one line.
export function buildBackOnlineMessage(p: BackOnlineParts): string {
  const lines = [
    `✅ ${operatorIdentity(p.botName, p.host)} back online`,
    `seeyourai ${p.branch}@${p.shortSha} · ${p.harnessDir}`,
  ]
  const dashes: string[] = []
  if (p.lanIp && p.lanIp !== '?') dashes.push(`LAN ${dashAddr(p.lanIp, p.port)}`)
  if (p.tailscaleIp && p.tailscaleIp !== '?') dashes.push(`Tailscale ${dashAddr(p.tailscaleIp, p.port)}`)
  if (dashes.length) lines.push(`Dashboard: ${dashes.join(' · ')}`)
  let msg = lines.join('\n')
  if (p.recovery && p.recovery > 0) {
    msg += `\n(recovered after ${p.recovery} fast exit${p.recovery === 1 ? '' : 's'})`
  }
  return msg
}

// The all-in-one daemon serves the dashboard on this port, bound to 0.0.0.0 so
// both the LAN and Tailscale addresses reach it. Mirrors cli.ts's resolution.
export function dashboardPort(): number {
  return Number(process.env.SEEYOURAI_PORT) || DEFAULT_PORT
}

// The back-online ping is throttled only in a CRASH LOOP, by the watchdog's fast-exit count
// (launchFastExitsPath): a deliberate restart starts a fresh watchdog at 0 and always pings.
// An absent or unreadable count is 0, which pings.
const ONLINE_PING_COOLDOWN_MS = 15 * 60_000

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
  await ownerOf(ctx).tell(msg)
}
