// The I/O half of lib/claude/auth-health.ts. Once per bot per minute, with a few stats and one tail
// read. Alerts go directly to the operator's notify channel and plan limits also go to web chat.
//
// AUTH_WATCH=off in the bot's .env turns it off. ALERT_TIMEZONE (an IANA name) and
// ALERT_QUIET_HOURS ("23:00-06:00" or "off") change the times, default 22:00-07:00 host time.

import { statSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { providerProjectsRoot } from '../lib/bot/provider.ts'
import { projectsRoot, readTail, TAIL_BYTES, transcriptDir, WIDE_TAIL_BYTES } from '../lib/claude/transcript.ts'
import {
  alertClock,
  authWatchEnabled,
  decide,
  isQuietHours,
  newestAssistantTurn,
  statusFromTurn,
  type AssistantTurn,
  type AuthState,
  type AuthStatus,
  type Decision,
} from '../lib/claude/auth-health.ts'
import { newestInboundMs } from '../lib/claude/inbound.ts'
import { notify, resolveNotify } from './notify.ts'
import { resolveAlertContext } from './ops-alert.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { withMachineLock } from '../lib/system/machine-lock.ts'
import { exhaustedPlanReset, planLimits } from '../lib/claude/plan-limits.ts'
import { usageLimitReadiness } from '../lib/bot/bot-readiness.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { appendThreadLine, readThread, type ChatMessage } from './chat.ts'

// idle-clear leaves a trail of fresh, empty sessions with no assistant turn, so
// the newest file is often not the one holding the newest assistant record.
const LOOKBACK_FILES = 60

function newestInFile(file: string): AssistantTurn | null {
  const small = readTail(file, TAIL_BYTES)
  if (!small) return null
  const hit = newestAssistantTurn(small.text, small.truncated)
  if (hit || !small.truncated) return hit
  // A long tool-result burst can push the newest assistant turn out of a small
  // window; widen once, never read from the front.
  const big = readTail(file, WIDE_TAIL_BYTES)
  return big ? newestAssistantTurn(big.text, big.truncated) : null
}

/** The newest assistant turn across the newest LOOKBACK_FILES top-level sessions. Sub-agent
 *  transcripts are ignored. Never throws; null = unknown. */
export function findNewestAssistantTurn(botDir: string, root = projectsRoot()): AssistantTurn | null {
  try {
    const dir = transcriptDir(botDir, root)
    if (!dir) return null
    const files: { path: string; m: number }[] = []
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const path = join(dir, f)
      try {
        const st = statSync(path)
        if (st.isFile()) files.push({ path, m: st.mtimeMs })
      } catch {}
    }
    files.sort((a, b) => b.m - a.m)
    for (const { path } of files.slice(0, LOOKBACK_FILES)) {
      const t = newestInFile(path)
      if (t) return t
    }
    return null
  } catch {
    return null
  }
}

/** When the newest real inbound message arrived (lib/claude/inbound.ts), over the same newest sessions; null = none found. */
export function findNewestInboundMs(botDir: string, root = projectsRoot()): number | null {
  try {
    const dir = transcriptDir(botDir, root)
    if (!dir) return null
    const files: { path: string; m: number }[] = []
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      try {
        const st = statSync(join(dir, f))
        if (st.isFile()) files.push({ path: join(dir, f), m: st.mtimeMs })
      } catch {}
    }
    files.sort((a, b) => b.m - a.m)
    let best: number | null = null
    for (const { path } of files.slice(0, LOOKBACK_FILES)) {
      const small = readTail(path, TAIL_BYTES)
      if (!small) continue
      let ms = newestInboundMs(small.text, small.truncated)
      if (ms === null && small.truncated) {
        const big = readTail(path, WIDE_TAIL_BYTES)
        if (big) ms = newestInboundMs(big.text, big.truncated)
      }
      if (ms !== null && (best === null || ms > best)) best = ms
      if (best !== null) break // newest session holding one is the newest
    }
    return best
  } catch {
    return null
  }
}

export const statePath = (ctx: Pick<BotContext, 'stateDir'>) => join(ctx.stateDir, 'auth-health.json')

export async function readAuthState(ctx: Pick<BotContext, 'stateDir'>): Promise<AuthState | null> {
  try {
    const s = JSON.parse(await readFile(statePath(ctx), 'utf8'))
    if (s && s.v === 1) return { v: 1, outage: s.outage ?? null, pendingRecovery: s.pendingRecovery ?? null, ...(s.usageLimit ? { usageLimit: s.usageLimit } : {}) }
  } catch {}
  return null
}

async function writeState(ctx: BotContext, state: AuthState): Promise<void> {
  await writeFileAtomic(statePath(ctx), `${JSON.stringify(state, null, 1)}\n`)
}

export interface DeliverDeps {
  send?: (ctx: BotContext, message: string) => Promise<boolean>
  /** Find a machine-level channel when this bot has none. */
  resolveFallback?: (ctx: BotContext) => Promise<BotContext | null>
}

const deliverable = (c: BotContext) => {
  const k = resolveNotify(c).kind
  return k === 'telegram' || k === 'external'
}

/**
 * Deliver an auth alert: the bot's own operator channel, else the machine-level one with the
 * bot's name in front. With neither, log loudly and return false so the next tick retries.
 */
export async function deliverAuthAlert(ctx: BotContext, message: string, log: Logger, deps: DeliverDeps = {}): Promise<boolean> {
  const send = deps.send ?? notify
  if (deliverable(ctx)) return send(ctx, message)

  const resolveFallback =
    deps.resolveFallback ??
    ((c: BotContext) => resolveAlertContext(c.seeyouraiHome, c.harnessDir, alt => alt.botName !== c.botName && deliverable(alt)))
  const alt = await resolveFallback(ctx).catch(() => null)
  if (alt) return send(alt, `[${ctx.botName}] ${message}`)

  const loud = `auth-health: ALERT UNDELIVERABLE — no notify channel for ${ctx.botName} and no machine-level fallback: ${message.split('\n')[0]}`
  process.stderr.write(`${loud}\n`)
  await log(loud)
  return false
}

export interface AuthHealthDeps extends DeliverDeps {
  now?: Date
  projectsRoot?: string
  limits?: typeof planLimits
}

async function checkUsageLimit(
  ctx: BotContext, log: Logger, deps: AuthHealthDeps, prev: AuthState | null,
  status: Extract<AuthStatus, { kind: 'broken' }>, now: Date,
): Promise<Decision['reason']> {
  const previous = prev?.usageLimit
  const sameWindow = previous && (previous.resetsAt
    ? Date.parse(status.ts) < Date.parse(previous.resetsAt)
    : prev.outage?.key === previous.key)
  const legacy = !previous && prev?.outage?.kind === 'rate_limit' ? prev.outage : null
  const limit = sameWindow ? { ...previous } : {
    key: legacy?.key ?? status.key, kind: 'rate_limit', start: legacy?.start ?? status.ts, text: legacy?.text ?? status.text,
    alerted: legacy?.alerted ?? false, chatAlerted: false,
    resetsAt: await (deps.limits ?? planLimits)({ home: ctx.seeyouraiHome })
      .then(plan => exhaustedPlanReset(plan, status.ts)).catch(() => null),
  }
  const state: AuthState = { v: 1, outage: null, pendingRecovery: null, usageLimit: limit }
  if (limit.resetsAt && Date.parse(limit.resetsAt) <= now.getTime()) {
    if (JSON.stringify(state) !== JSON.stringify(prev)) await writeState(ctx, state)
    return 'healthy'
  }
  const save = async () => {
    const { key, kind, start, text, alerted } = limit
    state.outage = { key, kind, start, text, alerted }
    await writeState(ctx, state)
  }
  if (!sameWindow || prev?.outage?.key !== limit.key) await save()

  const clock = alertClock(ctx.raw)
  const quiet = isQuietHours(now, clock)
  if (limit.chatAlerted && (limit.alerted || quiet)) return limit.alerted ? 'already-alerted' : 'hold-alert'
  const readiness = usageLimitReadiness(limit.resetsAt, clock)
  const message = `⚠️ ${ctx.botName}: ${readiness.detail}\n${readiness.fix.text}`
  if (!limit.chatAlerted) {
    try {
      // Reuse the main thread used by job notices. A stable ID also covers a tick
      // interrupted after appending the notice but before saving the delivery flag.
      const { seeyouraiHome: home, botName: bot } = ctx
      const id = createHash('sha256').update(`usage-limit:${limit.key}`).digest('hex').slice(0, 16)
      if (!(await readThread(home, bot, 'main', 0)).some(m => m.id === id)) {
        await appendThreadLine<ChatMessage>(home, bot, 'main', { id, ts: now.toISOString(), direction: 'out', text: message })
      }
      limit.chatAlerted = true
      await save()
    } catch (e) {
      await log(`auth-health: usage-limit dashboard notice failed (will retry next tick): ${String(e)}`)
    }
  }
  if (!limit.alerted && !quiet) {
    limit.alerted = await deliverAuthAlert(ctx, message, log, deps).catch(() => false)
    if (limit.alerted) await save()
    await log(`auth-health: usage-limit ${limit.alerted ? 'sent' : 'NOT delivered to notify channel (will retry next tick)'}: ${message.split('\n')[0]}`)
  }
  return 'alert'
}

/** One tick of the auth watch for one bot. Best-effort; returns the decision (or 'disabled'). */
export async function authHealthCheck(ctx: BotContext, log: Logger, deps: AuthHealthDeps = {}): Promise<Decision['reason'] | 'disabled'> {
  if (!authWatchEnabled(ctx.raw ?? {})) return 'disabled'
  return withMachineLock(`${statePath(ctx)}.lock`, () => checkAuthHealth(ctx, log, deps))
}

async function checkAuthHealth(ctx: BotContext, log: Logger, deps: AuthHealthDeps): Promise<Decision['reason']> {
  const now = deps.now ?? new Date()
  const turn = findNewestAssistantTurn(ctx.botDir, deps.projectsRoot ?? providerProjectsRoot(ctx.provider) ?? projectsRoot())
  const status = statusFromTurn(turn)
  const prev = await readAuthState(ctx)
  if (status.kind === 'broken' && status.errorKind === 'rate_limit' && !ctx.provider && harnessOf(ctx.raw ?? {}).harness.kind === 'claude-code') {
    return checkUsageLimit(ctx, log, deps, prev, status, now)
  }
  const d = decide(prev, status, now, { botName: ctx.botName, tmuxSession: ctx.tmuxSession, ...(ctx.provider ? { endpoint: ctx.provider.url } : {}) }, alertClock(ctx.raw ?? {}))

  let toWrite = d.next
  if (d.message) {
    const sent = await deliverAuthAlert(ctx, d.message, log, deps).catch(() => false)
    if (!sent) toWrite = d.ifUnsent
    await log(`auth-health: ${d.reason} ${sent ? 'sent' : 'NOT delivered (will retry next tick)'}: ${d.message.split('\n')[0]}`)
  }
  if (prev?.usageLimit && (prev.usageLimit.resetsAt || status.kind === 'unknown')) {
    toWrite = { ...toWrite, usageLimit: prev.usageLimit }
  }
  // Only state transitions are logged (a held alert overnight must not write a
  // line per minute); a send attempt is always logged above.
  if (JSON.stringify(toWrite) !== JSON.stringify(prev)) {
    if (!d.message) {
      const detail = status.kind === 'broken' ? ` (${status.errorKind} since ${toWrite.outage?.start ?? status.ts})` : ''
      await log(`auth-health: ${d.reason}${detail}`)
    }
    await writeState(ctx, toWrite)
  }
  return d.reason
}
