// The I/O half of ai-setup/answering.ts. Once per bot per minute, with a few stats and one tail
// read. Alerts go directly to the operator's notify channel and plan limits also go to web chat.
//
// AUTH_WATCH=off in the bot's .env turns it off. ALERT_TIMEZONE (an IANA name) and
// ALERT_QUIET_HOURS ("23:00-06:00" or "off") change the times, default 22:00-07:00 host time.

import { planLeft } from '../plan/index.ts'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { providerProjectsRoot } from '../harness/index.ts'
import { harnessOf } from '../harness/which.ts'
import { projectsRoot } from '../lib/core/transcript.ts'
import { readAuthState, statePath } from './auth-state.ts'

export { authOutageTold, readAuthState, statePath } from './auth-state.ts'
import { authWatchEnabled, decide, decideFiltered, statusFromTurn, type AuthState, type AuthStatus, type Decision, type Filtered, type Who } from './answering.ts'
import { alertClock, isQuietHours } from '../lib/core/alert-clock.ts'
import { ownerHere, ownerOf } from '../owner/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { usageLimitReadiness } from '../session/index.ts'
import { chatOf } from '../chat/index.ts'
import { findNewestAssistantTurn } from '../lib/claude/newest-turn.ts'

async function writeState(ctx: BotContext, state: AuthState): Promise<void> {
  await writeFileAtomic(statePath(ctx), `${JSON.stringify(state, null, 1)}\n`)
}

export interface DeliverDeps {
  send?: (ctx: BotContext, message: string) => Promise<boolean>
  /** Find a machine-level channel when this bot has none. */
  resolveFallback?: (ctx: BotContext) => Promise<BotContext | null>
}

const deliverable = (c: BotContext) => ownerOf(c).reachable()

/**
 * Deliver an auth alert: the bot's own operator channel, else the machine-level one with the
 * bot's name in front. With neither, log loudly and return false so the next tick retries.
 */
export async function deliverAuthAlert(ctx: BotContext, message: string, log: Logger, deps: DeliverDeps = {}): Promise<boolean> {
  const send = deps.send ?? ((c: BotContext, m: string) => ownerOf(c).tell(m))
  if (deliverable(ctx)) return send(ctx, message)

  const resolveFallback =
    deps.resolveFallback ??
    ((c: BotContext) => ownerHere(c.seeyouraiHome, c.harnessDir).speaker(alt => alt.botName !== c.botName && deliverable(alt)))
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
  limits?: typeof planLeft.claude
}

/** Its own file: the outage state is rewritten by paths that know nothing of this. */
async function tellFiltered(ctx: BotContext, log: Logger, deps: AuthHealthDeps, status: AuthStatus, now: Date, who: Who, seed: boolean): Promise<void> {
  const path = join(ctx.stateDir, 'filtered-answers.json')
  const prev: Filtered | null = await readFile(path, 'utf8').then(JSON.parse).catch(() => null)
  const d = decideFiltered(prev, status, now, who, seed, alertClock(ctx.raw ?? {}))
  let next = d.next
  if (d.message) {
    const sent = await deliverAuthAlert(ctx, d.message, log, deps).catch(() => false)
    if (!sent) next = d.ifUnsent
    await log(`auth-health: filtered answer ${sent ? 'sent' : 'NOT delivered (will retry next tick)'}: ${d.message.split('\n')[0]}`)
  }
  if (next && JSON.stringify(next) !== JSON.stringify(prev)) await writeFileAtomic(path, JSON.stringify(next))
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
    resetsAt: await (deps.limits ?? planLeft.claude)({ home: ctx.seeyouraiHome })
      .then(plan => planLeft.usedUpUntil(plan, status.ts)).catch(() => null),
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
      await chatOf(home, bot).sayOnce('main', id, message, now.toISOString())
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
  const who: Who = { botName: ctx.botName, tmuxSession: ctx.tmuxSession, ...(ctx.provider ? { endpoint: ctx.provider.url } : {}) }
  await tellFiltered(ctx, log, deps, status, now, who, prev === null)
  if (status.kind === 'broken' && status.errorKind === 'rate_limit' && !ctx.provider && harnessOf(ctx.raw ?? {}).harness.account === 'claude-plan') {
    return checkUsageLimit(ctx, log, deps, prev, status, now)
  }
  const d = decide(prev, status, now, who, alertClock(ctx.raw ?? {}))

  let toWrite = d.next
  if (d.message) {
    const sent = await deliverAuthAlert(ctx, d.message, log, deps).catch(() => false)
    if (!sent) toWrite = d.ifUnsent
    await log(`auth-health: ${d.reason} ${sent ? 'sent' : 'NOT delivered (will retry next tick)'}: ${d.message.split('\n')[0]}`)
  }
  if (prev?.usageLimit && (prev.usageLimit.resetsAt || status.kind === 'unknown' || status.kind === 'filtered')) {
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
