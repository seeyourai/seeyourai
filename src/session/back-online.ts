// The "back online" message an agent's owner gets when it has started: its words, when it is sent, and when it is held back.

import { operatorIdentity } from '../lib/core/operator.ts'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { sleepStateOf } from './sleep-state.ts'
import { currentBranch, shortHead } from '../lib/core/git.ts'
import { timestamp } from '../lib/core/log.ts'
import { tildeify } from '../lib/core/paths.ts'
import { throttled } from '../lib/core/throttle.ts'
import { writeMarker } from '../lib/core/told-marker.ts'
import { bootId, computerUpMs, parseBootId } from '../lib/system/boot-id.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import { bhNetworkInfo, isLinkLocal, shortHostName } from '../lib/system/system-info.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { sleep } from '../lib/core/proc.ts'
import { daemonTlsServing, publicDashboardUrl } from '../access/index.ts'
import { SELF_RUN } from '../cli/home.ts'
import { ownerHere, ownerOf } from '../owner/index.ts'
import { arriveAfterBoot, type BootSend, firstStartSinceBoot, sendBootNotice, sendOverdueBootNotice, waitAndSend } from './boot-online.ts'
import { noteSettled, settledAt, takePlannedStart } from './planned-start.ts'
import { printConfigBanner } from '../commands/print-config.ts'
import { readLaunchFastExits } from './fast-exits.ts'

// Terse operator messages in PLAIN TEXT: with HTML or MarkdownV2 one missed escape makes
// Telegram REJECT the message. A bare `http://…` URL is still linked.

export { operatorIdentity } from '../lib/core/operator.ts'

export interface BackOnlineParts {
  botName: string
  /** Tailnet name (hostname fallback), resolved at render time — never persisted. */
  host: string
  /** Why it was away, when that is known. */
  why?: string
  /** One dashboard address that opens from a phone. */
  link?: string
}

export function buildBackOnlineMessage(p: BackOnlineParts): string {
  return [`✅ ${operatorIdentity(p.botName, p.host)} is back online`, ...(p.why ? [p.why] : []), ...(p.link ? [`Dashboard: ${p.link}`] : [])].join('\n')
}

export function buildBootMessage(p: { host: string; agents: readonly string[]; link?: string }): string {
  const where = p.host && p.host !== '?' ? p.host : 'This computer'
  return [`✅ ${where} restarted. Back online: ${p.agents.join(', ')}`, ...(p.link ? [`Dashboard: ${p.link}`] : [])].join('\n')
}

/** The one link: the dashboard's own public address, else over Tailscale, else on the local network. */
export function pickDashboardLink(p: { publicUrl?: string | null; tailscaleIp?: string; lanIp?: string; port: number }): string | undefined {
  if (p.publicUrl) return p.publicUrl
  // 169.254.x.x (link-local) is an address no other device can open.
  const ip = [p.tailscaleIp, p.lanIp].find(a => a && a !== '?' && !isLinkLocal(a))
  return ip ? `http://${ip}:${p.port}` : undefined
}

/** REGISTRY_DASHBOARD_URL when the owner set one, else the tailnet's https name when something answers there. */
async function publicAddress(home: string, port: number): Promise<string | null> {
  // Loaded when a message is written: the watchdog holds this file for the agent's whole life.
  const { REGISTRY_DASHBOARD_URL_KEY } = await import('../portal/index.ts')
  const set = (loadGlobalConfig(home)[REGISTRY_DASHBOARD_URL_KEY] ?? '').trim()
  if (/^https?:\/\/[^\s@?]+$/.test(set)) return set
  const tlsPort = Number(process.env.SEEYOURAI_TLS_PORT) || 4301
  const url = await publicDashboardUrl(port, tlsPort).catch(() => null)
  if (url?.endsWith(`:${tlsPort}`) && !(await daemonTlsServing(port, home).catch(() => false))) return null
  return url
}

async function dashboardLink(home: string): Promise<string | undefined> {
  const port = dashboardPort()
  const [publicUrl, net] = await Promise.all([publicAddress(home, port).catch(() => null), bhNetworkInfo()])
  return pickDashboardLink({ publicUrl, tailscaleIp: net.tailscaleIp, lanIp: net.lanIp, port })
}

// The all-in-one daemon serves the dashboard on this port, bound to 0.0.0.0 so
// both the LAN and Tailscale addresses reach it. Mirrors cli.ts's resolution.
export function dashboardPort(): number {
  return Number(process.env.SEEYOURAI_PORT) || DEFAULT_PORT
}

// The back-online ping is sent after trouble, never after a start somebody asked for or planned (planned-start.ts).
// After a restart of the computer it is one message for all its agents (boot-online.ts). In a CRASH LOOP it is
// throttled, by the watchdog's fast-exit count (launchFastExitsPath).
const ONLINE_PING_COOLDOWN_MS = 15 * 60_000

// throttled() for the back-online ping: false also stamps it as sent.
export async function onlinePingThrottled(ctx: BotContext): Promise<boolean> {
  return throttled(join(ctx.stateDir, 'last_online_ping'), ONLINE_PING_COOLDOWN_MS)
}

// Stamp the last-ping marker without checking, so a crash loop that starts right after a sent ping is still deduped.
async function stampOnlinePing(ctx: BotContext): Promise<void> {
  await writeMarker(join(ctx.stateDir, 'last_online_ping'), `${timestamp()}\n`)
}

// A ping that is not sent, and one that is, never vanish without trace: a line in the agent's log, so
// "no Telegram ping" can always be reconciled against "restart happened".
async function logPing(ctx: BotContext, line: string): Promise<void> {
  try {
    await mkdir(dirname(ctx.logFile), { recursive: true })
    await appendFile(ctx.logFile, `${timestamp()} ${line}\n`)
  } catch {
    // best-effort; also mirror to stderr so it's at least in the launchd log
    process.stderr.write(`${line}\n`)
  }
}

export interface PingDecision {
  ping: boolean
  fastExits: number
  suppressed: boolean
  /** Why it was away, when known. */
  why?: string
  /** Set on the first start since the computer restarted: it goes in the computer's one message. */
  boot?: string
}

// Whether to send the ping. A suppressed one is logged. Split from notifyRestart so it can be
// tested without the network.
export async function decideOnlinePing(ctx: BotContext, o: { now?: number; boot?: string | null; upMs?: number } = {}): Promise<PingDecision> {
  const now = o.now ?? Date.now()
  const boot = o.boot === undefined ? bootId() : o.boot
  const fastExits = await readLaunchFastExits(ctx)
  const upMs = o.upMs ?? computerUpMs()
  // One settled since the computer started was not the first, whatever could be remembered of it then.
  const before = await settledAt(ctx.stateDir, now)
  const booted = (await firstStartSinceBoot(ctx.stateDir, boot, upMs)) && !(before !== undefined && before > now - upMs)
  const planned = await takePlannedStart(ctx.stateDir, now, boot)
  const no = async (line: string): Promise<PingDecision> => {
    await logPing(ctx, line)
    return { ping: false, fastExits, suppressed: true }
  }
  // Woken from sleep (idle-sleep.ts): an ordinary event, many times a day. Not news for the operator.
  if (sleepStateOf(ctx.botDir) === 'waking') return no('back-online ping not sent: woken from sleep')
  // A planned start that then kept ending is trouble like any other.
  if (planned && !planned.trouble && fastExits === 0) return no('back-online ping not sent: it was started or restarted on request')
  if (booted && !planned?.trouble) return { ping: true, fastExits, suppressed: false, boot: boot!, why: 'The computer restarted.' }
  if (fastExits > 0) {
    if (await onlinePingThrottled(ctx)) return no(`back-online ping suppressed: crash-loop throttle (fast exit #${fastExits}); not spamming the operator`)
    // not throttled → the one ping for this crash-loop streak (throttled() just stamped the marker); send it.
    return { ping: true, fastExits, suppressed: false, why: `It came back after ${fastExits} start${fastExits === 1 ? '' : 's'} that ended at once.` }
  }
  await stampOnlinePing(ctx)
  return { ping: true, fastExits, suppressed: false, ...(planned?.trouble ? { why: planned.trouble } : {}) }
}

/** The computer's one message, to the owner through any agent that can reach them. */
function bootSender(home: string, harnessDir: string): BootSend {
  return {
    boot: bootId,
    async send(agents) {
      const [host, link] = await Promise.all([shortHostName(), dashboardLink(home)])
      return (await ownerHere(home, harnessDir).tell(buildBootMessage({ host, agents, ...(link ? { link } : {}) }))) === true
    },
  }
}

/** `seeyourai internal boot-online <boot id>`: waits for the computer's agents to be up, then sends. */
export async function runBootOnline(home: string, harnessDir: string, boot: string): Promise<void> {
  if (parseBootId(boot) !== boot) throw new Error('not a boot id')
  await waitAndSend(home, boot, { ...bootSender(home, harnessDir), sleep })
}

/** For the tick: the computer's message, when nothing sent it. */
export const bootOnlineOverdue = (home: string, harnessDir: string): Promise<void> => sendOverdueBootNotice(home, bootSender(home, harnessDir))

function spawnBootWaiter(boot: string): void {
  Bun.spawn([...SELF_RUN, 'internal', 'boot-online', boot], { detached: true, stdio: ['ignore', 'ignore', 'ignore'] }).unref()
}

/** After a restart of the computer. True when this agent needs no message of its own. */
export async function joinBootMessage(ctx: BotContext, d: PingDecision, o: { now?: number; spawn?: (boot: string) => void; sender?: BootSend } = {}): Promise<boolean> {
  try {
    const boot = d.boot!
    const got = await arriveAfterBoot(ctx.seeyouraiHome, boot, ctx.botName, o.now ?? computerUpMs())
    if (got === 'first') (o.spawn ?? spawnBootWaiter)(boot)
    if (got === 'overdue') return await sendBootNotice(ctx.seeyouraiHome, boot, o.sender ?? bootSender(ctx.seeyouraiHome, ctx.harnessDir))
    if (got === 'gone') {
      if (d.fastExits > 0) return false
      await logPing(ctx, 'back-online ping not sent: the message that the computer restarted had already gone')
      return true
    }
    await logPing(ctx, 'back-online ping not sent on its own: it goes in the one message that the computer restarted')
    return true
  } catch (e) {
    await logPing(ctx, `could not join the computer's restart message, so this agent sends its own: ${e instanceof Error ? e.message : String(e)}`)
    return false
  }
}

// The SessionStart(startup) hook. It runs inside the new agent session, so a ping means the
// agent came up, not just that the process started.
export async function notifyRestart(ctx: BotContext): Promise<void> {
  process.stdout.write(await printConfigBanner(ctx))

  // Ping decision (AFTER the banner, which is the in-pane launch record).
  const d = await decideOnlinePing(ctx)
  if (!d.ping) return noteSettled(ctx.stateDir)

  // Which code it runs from, for whoever reads the log: it catches an agent running from the wrong tree.
  const [branch, shortSha] = await Promise.all([currentBranch(ctx.harnessDir).catch(() => '?'), shortHead(ctx.harnessDir).catch(() => '?')])
  await logPing(ctx, `back online: seeyourai ${branch}@${shortSha} · ${tildeify(ctx.harnessDir)}`)
  if (d.boot !== undefined && (await joinBootMessage(ctx, d))) return noteSettled(ctx.stateDir)

  // The host name is resolved now, never persisted.
  const [host, link] = await Promise.all([shortHostName(), dashboardLink(ctx.seeyouraiHome)])
  const msg = buildBackOnlineMessage({ botName: ctx.botName, host, ...(d.why ? { why: d.why } : {}), ...(link ? { link } : {}) })
  if (await ownerOf(ctx).tell(msg)) await noteSettled(ctx.stateDir)
  else await logPing(ctx, 'back-online ping could not be sent')
}
