// Fleet changes: the lead bot changing other bots on this computer, on the owner's OK.
//
// What a change may be, exactly: set the model, set the effort level, or restart, for bots on THIS
// computer. Nothing else goes through here (never permissions or trust, sign-in, removing a bot, who
// the lead is, or another computer), and there is no generic "set a key" door.
//
// Who may ask for what (decideChange):
//   - the owner (at a terminal, not inside a bot's session): applied at once.
//   - a bot changing only itself (model or effort): applied at once, as before (no scope needed).
//   - the lead bot with full scope (lib/bot/lead-bot.ts) changing any other bot, or several: a PENDING
//     request; nothing changes until the owner approves it on their signed-in dashboard
//     (commands/fleet-routes.ts) or with `seeyourai fleet approve <id>` at their own terminal.
//   - any other bot: refused.
//   - a command with no bot name and no terminal (who is asking is unknown): a pending request too.
//
// A request is one JSON file in <home>/fleet-requests/. Once applied or declined it stays there, and
// the Activity feed reads it (fleetChangeEvents): who asked, what changed, which bots, who said yes.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { effortOf, modelOf, withFlagValue } from '../lib/bot/bot-cmd.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { leadBot, leadHasFullScope } from '../lib/bot/lead-bot.ts'
import { otherTool } from '../lib/bot/permission-default.ts'
import { configSet } from './bots.ts'
import type { ActivityEvent } from './activity.ts'

export type FleetAction = 'set-model' | 'set-effort' | 'restart'
export const FLEET_ACTIONS: readonly FleetAction[] = ['set-model', 'set-effort', 'restart']
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** Who is asking. A bot's session carries BOT_NAME; the owner is someone at a terminal without it. */
export type Asker = { kind: 'bot'; bot: string } | { kind: 'owner' } | { kind: 'unknown' }

export function askerOf(env: Readonly<Record<string, string | undefined>>, atTerminal: boolean): Asker {
  if (env.BOT_NAME) return { kind: 'bot', bot: env.BOT_NAME }
  return atTerminal ? { kind: 'owner' } : { kind: 'unknown' }
}

export interface FleetResult {
  bot: string
  /** What happened, in a few words ("model opus → sonnet", "restarts when idle"). */
  did: string
  /** Left as it was (not a Claude Code bot, no launch command, gone). */
  skipped?: boolean
}

export interface FleetRequest {
  id: string
  createdAt: string
  /** The bot that asked, `owner`, or `unknown`. */
  askedBy: string
  action: FleetAction
  /** The model or effort level; absent for a restart. */
  value?: string
  /** Also restart each bot once its launch command is changed (when idle, from the dashboard). */
  restart?: boolean
  bots: string[]
  status: 'pending' | 'applied' | 'declined'
  decidedAt?: string
  /** `owner`: the owner's yes (or their own command); `self`: a bot's change to itself. */
  decidedBy?: 'owner' | 'self'
  results?: FleetResult[]
}

export class FleetError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export interface FleetDeps {
  seeyouraiHome: string
  botsDir: string
  now?: () => Date
  newId?: () => string
}

/** Restart one bot; answers what was done. The dashboard queues it for when the bot is idle; the CLI restarts it now. */
export type Restarter = (bot: string) => Promise<string>

const dirOf = (home: string) => join(home, 'fleet-requests')
const ID_RE = /^fr-[0-9a-z-]+$/
const BOT_RE = /^[A-Za-z0-9._-]+$/
/** A model name Claude Code accepts: an alias (`sonnet`, `opus[1m]`) or a pinned id. One word, no shell. */
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[1m\])?$/

/** Every bot declared on this computer, by name. */
export function declaredBots(botsDir: string): string[] {
  try {
    return readdirSync(botsDir).filter(f => f.endsWith('.env') && !f.startsWith('.')).map(f => f.slice(0, -4)).sort()
  } catch {
    return []
  }
}

/** The action said as a person would ("set the model to sonnet and restart them"). */
export function describeChange(r: Pick<FleetRequest, 'action' | 'value' | 'restart'>): string {
  const then = r.restart ? ' and restart' : ''
  if (r.action === 'set-model') return `set the model to ${r.value}${then}`
  if (r.action === 'set-effort') return `set the effort to ${r.value}${then}`
  return 'restart'
}

export interface ChangeInput {
  asker: Asker
  action: FleetAction
  value?: string
  /** Which bots; absent or empty = every bot on this computer. */
  bots?: string[]
  restart?: boolean
}

/** Checks the change itself and names its bots; throws FleetError (400/404) when it is not one we make. */
function validate(input: ChangeInput, botsDir: string): { value?: string; bots: string[] } {
  if (!FLEET_ACTIONS.includes(input.action)) throw new FleetError(`unknown change: ${input.action}`, 400)
  let value: string | undefined
  if (input.action === 'set-model') {
    value = (input.value ?? '').trim()
    if (!MODEL_RE.test(value)) throw new FleetError(`not a model name: ${input.value ?? ''}`, 400)
  } else if (input.action === 'set-effort') {
    value = (input.value ?? '').trim().toLowerCase()
    if (!(EFFORT_LEVELS as readonly string[]).includes(value)) throw new FleetError(`effort is one of ${EFFORT_LEVELS.join(', ')}`, 400)
  }
  const named = [...new Set((input.bots ?? []).map(b => b.trim()).filter(Boolean))]
  const bots = named.length ? named : declaredBots(botsDir)
  if (!bots.length) throw new FleetError('no agents on this computer', 404)
  for (const b of bots) {
    if (!BOT_RE.test(b) || b.startsWith('.') || b.includes('@')) throw new FleetError(`only agents on this computer: ${b}`, 400)
    if (!existsSync(botEnvPath(botsDir, b))) throw new FleetError(`unknown agent: ${b}`, 404)
  }
  return { value, bots }
}

export type Decision = { kind: 'apply'; by: 'owner' | 'self'; request: FleetRequest } | { kind: 'ask'; request: FleetRequest }

/**
 * Who may do this, and how: applied now (the owner, or a bot's change to itself) or a pending
 * request for the owner. Throws FleetError 403 when the asker may not ask at all. A pending request is
 * saved; an applied one is saved by applyChange.
 */
export async function decideChange(input: ChangeInput, d: FleetDeps): Promise<Decision> {
  const { value, bots } = validate(input, d.botsDir)
  const now = (d.now ?? (() => new Date()))()
  const request: FleetRequest = {
    id: (d.newId ?? newRequestId)(now),
    createdAt: now.toISOString(),
    askedBy: input.asker.kind === 'bot' ? input.asker.bot : input.asker.kind,
    action: input.action,
    ...(value !== undefined ? { value } : {}),
    ...(input.restart && input.action !== 'restart' ? { restart: true } : {}),
    bots,
    status: 'pending',
  }
  if (input.asker.kind === 'owner') return { kind: 'apply', by: 'owner', request }
  if (input.asker.kind === 'bot') {
    const me = input.asker.bot
    if (bots.length === 1 && bots[0] === me) {
      if (input.action === 'restart' || input.restart) {
        throw new FleetError(`An agent does not restart its own session from a command: follow the seeyourai skill's restart.md (it ends this session and the watchdog starts it again).`, 400)
      }
      return { kind: 'apply', by: 'self', request }
    }
    const lead = leadBot(d.seeyouraiHome, d.botsDir)
    if (lead !== me) {
      throw new FleetError(`${me} may change only itself. Changing other agents is for the lead agent${lead ? ` (${lead})` : ''}, with full scope from the owner.`, 403)
    }
    if (!leadHasFullScope(d.seeyouraiHome, d.botsDir)) {
      throw new FleetError(`${me} is the lead agent, but the owner has not given it full scope. They turn it on in ${me}'s Settings → Lead agent on their dashboard, or with  seeyourai agent lead ${me} --full-scope  in their own terminal.`, 403)
    }
  }
  await saveRequest(d.seeyouraiHome, request)
  return { kind: 'ask', request }
}

export function newRequestId(now: Date): string {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `fr-${stamp}-${randomBytes(3).toString('hex')}`
}

async function saveRequest(home: string, r: FleetRequest): Promise<void> {
  await mkdir(dirOf(home), { recursive: true })
  await writeFile(join(dirOf(home), `${r.id}.json`), JSON.stringify(r, null, 2) + '\n', { mode: 0o600 })
}

function parseRequest(text: string): FleetRequest | null {
  try {
    const r = JSON.parse(text) as FleetRequest
    return r && typeof r.id === 'string' && ID_RE.test(r.id) && Array.isArray(r.bots) && FLEET_ACTIONS.includes(r.action) ? r : null
  } catch {
    return null
  }
}

export async function loadRequest(home: string, id: string): Promise<FleetRequest | null> {
  if (!ID_RE.test(id)) return null
  try {
    return parseRequest(await readFile(join(dirOf(home), `${id}.json`), 'utf8'))
  } catch {
    return null
  }
}

/** Every request on file, newest first; `status` keeps one kind. */
export function listRequests(home: string, status?: FleetRequest['status']): FleetRequest[] {
  let files: string[]
  try { files = readdirSync(dirOf(home)).filter(f => f.endsWith('.json')) } catch { return [] }
  const out: FleetRequest[] = []
  for (const f of files) {
    let r: FleetRequest | null = null
    try { r = parseRequest(readFileSync(join(dirOf(home), f), 'utf8')) } catch { /* unreadable: skipped */ }
    if (r && (!status || r.status === status)) out.push(r)
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
}

const NOT_CLAUDE = 'left as it is: not a Claude Code agent on Claude models'

/** One bot's launch command, with the model or effort changed. Its .env is the only file touched. */
async function changeOne(botsDir: string, bot: string, action: 'set-model' | 'set-effort', value: string): Promise<FleetResult> {
  let raw: Record<string, string>
  try { raw = parseEnvFile(await readFile(botEnvPath(botsDir, bot), 'utf8')) } catch { return { bot, did: 'left as it is: it is gone', skipped: true } }
  if (otherTool(raw) || raw.BOT_PROVIDER_URL || raw.BOT_PROVIDER_MODEL) return { bot, did: NOT_CLAUDE, skipped: true }
  const cmd = raw.BOT_CMD ?? ''
  if (!cmd.trim()) return { bot, did: 'left as it is: it has no launch command', skipped: true }
  const flag = action === 'set-model' ? '--model' : '--effort'
  const before = (action === 'set-model' ? modelOf(cmd) : effortOf(cmd)) ?? 'default'
  const what = action === 'set-model' ? 'model' : 'effort'
  if (before === value) return { bot, did: `${what} already ${value}` }
  await configSet(botsDir, bot, 'BOT_CMD', withFlagValue(cmd, flag, value))
  return { bot, did: `${what} ${before} → ${value}` }
}

/** Makes the change and saves the request as applied. Model and effort apply at each bot's next start. */
export async function applyChange(r: FleetRequest, by: 'owner' | 'self', d: FleetDeps & { restart: Restarter }): Promise<FleetRequest> {
  const results: FleetResult[] = []
  for (const bot of r.bots) {
    if (!existsSync(botEnvPath(d.botsDir, bot))) { results.push({ bot, did: 'left as it is: it is gone', skipped: true }); continue }
    if (r.action === 'restart') {
      results.push({ bot, did: await d.restart(bot).catch(e => `restart failed: ${e instanceof Error ? e.message : String(e)}`) })
      continue
    }
    const one = await changeOne(d.botsDir, bot, r.action, r.value ?? '')
    if (r.restart && !one.skipped) one.did += `; ${await d.restart(bot).catch(e => `restart failed: ${e instanceof Error ? e.message : String(e)}`)}`
    results.push(one)
  }
  const done: FleetRequest = { ...r, status: 'applied', decidedAt: (d.now ?? (() => new Date()))().toISOString(), decidedBy: by, results }
  await saveRequest(d.seeyouraiHome, done)
  return done
}

const deciding = new Set<string>()

/** The owner's answer to a pending request. The CALLER has made sure it is the owner (fleet-routes.ts, cli/fleet.ts). */
export async function answerRequest(id: string, approve: boolean, d: FleetDeps & { restart: Restarter }): Promise<FleetRequest> {
  if (deciding.has(id)) throw new FleetError('this request is being answered already', 409)
  deciding.add(id)
  try {
    const r = await loadRequest(d.seeyouraiHome, id)
    if (!r) throw new FleetError(`no such request: ${id}`, 404)
    if (r.status !== 'pending') throw new FleetError(`already ${r.status}`, 409)
    if (approve) return await applyChange(r, 'owner', d)
    const declined: FleetRequest = { ...r, status: 'declined', decidedAt: (d.now ?? (() => new Date()))().toISOString(), decidedBy: 'owner' }
    await saveRequest(d.seeyouraiHome, declined)
    return declined
  } finally {
    deciding.delete(id)
  }
}

const whoAsked = (r: FleetRequest) => (r.askedBy === 'owner' ? 'you' : r.askedBy === 'unknown' ? 'a command with no agent or terminal' : r.askedBy)

/**
 * The Activity feed's lines for fleet changes: one per bot an applied change touched (who asked, what
 * changed, the other bots, who said yes), and one for a declined request, on the bot that asked.
 */
export function fleetChangeEvents(home: string, only?: string): ActivityEvent[] {
  const out: ActivityEvent[] = []
  for (const r of listRequests(home)) {
    if (r.status === 'pending' || !r.decidedAt) continue
    const what = describeChange(r)
    if (r.status === 'declined') {
      const bot = r.askedBy === 'owner' || r.askedBy === 'unknown' ? r.bots[0]! : r.askedBy
      if (!only || only === bot || r.bots.includes(only)) out.push({ ts: r.decidedAt, bot, kind: 'system', text: `Declined: ${whoAsked(r)} asked to ${what} for ${r.bots.join(', ')}` })
      continue
    }
    const said = r.decidedBy === 'self' ? 'its own change' : r.askedBy === 'owner' ? 'your change' : `asked by ${whoAsked(r)}, approved by you`
    for (const res of r.results ?? []) {
      if (only && only !== res.bot) continue
      const others = r.bots.filter(b => b !== res.bot)
      out.push({ ts: r.decidedAt, bot: res.bot, kind: 'system', text: `Fleet change: ${res.did} (${said}${others.length ? `; also ${others.join(', ')}` : ''})` })
    }
  }
  return out
}
