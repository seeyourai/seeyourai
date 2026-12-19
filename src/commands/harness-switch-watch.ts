// After "Switch & restart": did the agent really come up on the new tool? A record of the switch is kept in
// the agent's state (outside its own folder, like the trust grant); the daemon's tick walks the records.
// The agent is "up" when it is ready AND answers one hidden test message on the web channel. If it does not
// within 5 minutes, is stuck on a sign-in, has exited, or its plan is used up, it is switched back to what it
// ran before, restarted, and the owner is told why. A daemon restart in between loses nothing: the record is
// on disk and the next tick carries on (or rolls back, if the time is already up).

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { providerStateDir } from '../lib/bot/provider.ts'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { outOfCreditReason } from '../lib/ai-setup/credit.ts'
import type { AiSetup } from '../lib/ai-setup/types.ts'
import type { HarnessSwitchStatus } from '../lib/harness/switch-status.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { clearTrustGrant, stateInsideBotDir } from '../lib/harness/trust-grant.ts'
import { waitUntilReady, type BotNow } from './bot-ready.ts'
import { declaredBot } from './bot-lifecycle.ts'
import { appendMessage, appendThreadLine, readThreadSince, replyAfter, SWITCH_CHECK_THREAD, type ChatMessage } from './chat.ts'
import { PICKS, switchHarness, TOOL_OF, realProbe, type HarnessProbe, type Picked } from './bot-harness.ts'

/** How long a switched agent has to answer the test message, counted from when it was SENT. */
export const SWITCH_DEADLINE_MS = 5 * 60_000
/** The whole switch, from the click: a test message that can never be sent still ends. */
export const SWITCH_HARD_CAP_MS = 15 * 60_000
/** A gap between two ticks longer than this means the computer slept: the answer timer starts over (once per gap). */
const SLEEP_GAP_MS = 2 * 60_000
/** A session that is not there this long after the switch has exited, not merely not started yet. */
const EXIT_GRACE_MS = 90_000
export const CANARY_TEXT = 'Reply with just OK. This is an automatic check that you started.'

export interface SwitchRecord {
  from: Picked
  fromModel: string | null
  to: Picked
  model: string | null
  at: number
  deadline: number
  /** The hidden test message, once sent. */
  canary?: { id: string; at: number }
}

/** What the page shows. */
export type SwitchStatus = HarnessSwitchStatus & { to?: Picked }

const RECORD = 'harness-switch.json'
const LAST = 'harness-switch-last.json'
const LABEL: Record<Picked, string> = { 'claude-code': 'Claude', 'claude-agent-sdk': 'the Agent SDK', antigravity: 'Antigravity', grok: 'Grok Build', codex: 'Codex', ollama: 'Ollama', pi: 'Pi' }

const isPick = (x: unknown): x is Picked => typeof x === 'string' && (PICKS as readonly string[]).includes(x)

export function readSwitchRecord(stateDir: string): SwitchRecord | null {
  try {
    const r = JSON.parse(readFileSync(join(stateDir, RECORD), 'utf8')) as Partial<SwitchRecord> | null
    if (!r || !isPick(r.from) || !isPick(r.to) || typeof r.at !== 'number' || typeof r.deadline !== 'number') return null
    return {
      from: r.from, to: r.to, at: r.at, deadline: r.deadline,
      fromModel: typeof r.fromModel === 'string' ? r.fromModel : null,
      model: typeof r.model === 'string' ? r.model : null,
      ...(r.canary && typeof r.canary.id === 'string' && typeof r.canary.at === 'number' ? { canary: { id: r.canary.id, at: r.canary.at } } : {}),
    }
  } catch { return null }
}

export function writeSwitchRecord(stateDir: string, r: SwitchRecord): void {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(join(stateDir, RECORD), `${JSON.stringify(r)}\n`, { mode: 0o600 })
  rmSync(join(stateDir, LAST), { force: true }) // a new switch starts a new story
}

export const newSwitchRecord = (p: { from: Picked; fromModel: string | null; to: Picked; model: string | null }, at: number): SwitchRecord => ({ ...p, at, deadline: at + SWITCH_HARD_CAP_MS })

export const clearSwitchRecord = (stateDir: string): void => rmSync(join(stateDir, RECORD), { force: true })

interface Last { outcome: 'ok' | 'switched-back'; from: Picked; to: Picked; reason?: string; at: number }
const writeLast = (stateDir: string, l: Last): void => {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(join(stateDir, LAST), `${JSON.stringify(l)}\n`, { mode: 0o600 })
}

/** What the switch panel shows for this agent. */
export function switchStatusOf(stateDir: string): SwitchStatus {
  const r = readSwitchRecord(stateDir)
  if (r) return { status: r.canary ? 'working' : 'starting', to: r.to, deadline: r.deadline }
  try {
    const l = JSON.parse(readFileSync(join(stateDir, LAST), 'utf8')) as Partial<Last> | null
    if (l && l.outcome === 'switched-back' && isPick(l.from) && isPick(l.to) && typeof l.reason === 'string' && typeof l.at === 'number') return { status: 'switched-back', to: l.to, from: l.from, reason: l.reason, at: l.at }
  } catch { /* none */ }
  return { status: 'none' }
}

export interface SwitchWatchDeps {
  home: string
  botsDir?: string
  harnessDir: string
  now: () => number
  /** Is the agent up? Default: bot-ready's waitUntilReady for a few seconds (it believes a verdict the second time). */
  ready: (bot: string) => Promise<BotNow | null>
  /** What this computer's AI tools report (plan left). */
  readAiSetup?: () => Promise<AiSetup>
  probe: HarnessProbe
  /** Restart the agent, the same way "Switch & restart" does. */
  restart: (bot: string) => Promise<{ ok: boolean; error?: string }>
  /** Tell the owner, urgently. Default: a line in the agent's voice thread that reaches the phone. */
  notify: (bot: string, text: string) => Promise<void>
  /** Send the hidden test message; returns its id. */
  sendCanary: (bot: string) => Promise<string>
  /** Has the agent answered it? */
  canaryAnswered: (bot: string, id: string) => Promise<boolean>
  /** Is the agent's state folder inside its own folder (where the agent could write a record)? */
  insideBotDir?: (bot: string, stateDir: string) => boolean
  log: (line: string) => void
}

const failure = (why: string): string => why

/** Why the switch has failed, or null while it may still succeed. */
async function trouble(rec: SwitchRecord, st: BotNow | null, d: SwitchWatchDeps): Promise<string | null> {
  const now = d.now()
  const label = LABEL[rec.to]
  if (d.readAiSetup && TOOL_OF[rec.to]) {
    try {
      const setup = await d.readAiSetup()
      const tool = setup.tools.find(t => t.id === TOOL_OF[rec.to])
      const out = rec.to === 'ollama' || rec.to === 'claude-agent-sdk' ? null : outOfCreditReason(tool?.usage, now, setup.readAt)
      if (out) return failure(`${label} plan used up (${out})`)
    } catch { /* an unreadable meter is not a failure */ }
  }
  if (st?.state === 'stuck') {
    if (st.stuck === 'login') return failure(`${label} is stuck on its sign-in`)
    if (st.stuck === 'exits') return failure(`${label} exits as soon as it starts`)
  }
  if (st?.state === 'stopped' && now - rec.at > EXIT_GRACE_MS) return failure(`${label} is not running`)
  if (now >= rec.deadline) {
    const blind = st?.state === 'ready' && !rec.canary && st.ageSec === null
    return failure(`${label} did not come up within ${Math.round((rec.deadline - rec.at) / 60_000)} minutes${blind ? ' (it looked ready, but when its session started is unknown, so no test message was sent)' : ''}`)
  }
  if (rec.canary && now >= rec.canary.at + SWITCH_DEADLINE_MS) return failure(`${label} did not answer within ${Math.round(SWITCH_DEADLINE_MS / 60_000)} minutes`)
  return null
}

export interface SwitchWatch {
  /** One pass over every agent that has a record. */
  tick(): Promise<void>
}

export function createSwitchWatch(d: SwitchWatchDeps): SwitchWatch {
  const busy = new Set<string>()
  let lastTick: number | null = null

  /** Is this still the switch the tick started with? A newer switch or a cleared one means: leave it. */
  const current = (stateDir: string, rec: SwitchRecord): boolean => readSwitchRecord(stateDir)?.at === rec.at

  async function rollBack(bot: string, stateDir: string, rec: SwitchRecord, why: string): Promise<void> {
    if (!current(stateDir, rec)) return
    const back = `${LABEL[rec.from]}`
    let told = `Switched ${bot} back to ${back}: ${why}.`
    try {
      const envPath = botEnvPath(d.botsDir ?? botsDirOf(d.home), bot)
      await switchHarness({ envPath, bot, seeyouraiHome: d.home, harnessDir: d.harnessDir }, { harness: rec.from, model: rec.fromModel ?? '' }, d.probe)
      clearTrustGrant(stateDir)
      const r = await d.restart(bot).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))
      if (!r.ok) told = `Switched ${bot} back to ${back}: ${why}. It did not restart: ${r.error ?? 'unknown'}. Restart it from its page.`
      writeLast(stateDir, { outcome: 'switched-back', from: rec.from, to: rec.to, reason: why, at: d.now() })
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e)
      told = `${bot} could not start on ${LABEL[rec.to]} (${why}), and switching it back to ${back} failed: ${err}. Open its settings.`
      try { writeLast(stateDir, { outcome: 'switched-back', from: rec.from, to: rec.to, reason: `${why}; switching back failed: ${err}`, at: d.now() }) } catch { /* the record is cleared below all the same */ }
    } finally {
      if (current(stateDir, rec)) clearSwitchRecord(stateDir)
    }
    d.log(`harness switch: ${bot}: ${told}`)
    await d.notify(bot, told).catch(e => d.log(`harness switch: ${bot}: could not tell the owner: ${e instanceof Error ? e.message : String(e)}`))
  }

  async function one(bot: string, gap: boolean): Promise<void> {
    const stateDir = providerStateDir(d.home, bot)
    let rec = readSwitchRecord(stateDir)
    if (!rec) return
    if (d.insideBotDir?.(bot, stateDir)) { clearSwitchRecord(stateDir); return } // a record the agent could write is not trusted
    // The answer comes first: a late tick (a sleeping computer) must not roll back an agent that did answer.
    if (rec.canary && await d.canaryAnswered(bot, rec.canary.id)) {
      if (!current(stateDir, rec)) return
      try { writeLast(stateDir, { outcome: 'ok', from: rec.from, to: rec.to, at: d.now() }) } finally { clearSwitchRecord(stateDir) }
      d.log(`harness switch: ${bot}: up on ${rec.to}`)
      return
    }
    // After a sleep the answer timer starts over, once; the hard cap does not.
    if (gap && rec.canary && d.now() >= rec.canary.at + SWITCH_DEADLINE_MS && d.now() < rec.deadline) {
      rec = { ...rec, canary: { ...rec.canary, at: d.now() } }
      if (!current(stateDir, rec)) return
      writeSwitchRecord(stateDir, rec)
    }
    const st = await d.ready(bot).catch(() => null)
    const why = await trouble(rec, st, d)
    if (why) return rollBack(bot, stateDir, rec, why)
    if (st?.state !== 'ready' || rec.canary) return
    // The session of the old tool, not yet restarted, is not the switch working.
    if (st.ageSec === null || d.now() - st.ageSec * 1000 < rec.at - 5000) return
    const id = await d.sendCanary(bot)
    if (!current(stateDir, rec)) return
    writeSwitchRecord(stateDir, { ...rec, canary: { id, at: d.now() } })
  }

  return {
    async tick() {
      const gap = lastTick !== null && d.now() - lastTick > SLEEP_GAP_MS
      lastTick = d.now()
      let names: string[] = []
      try { names = readdirSync(join(d.home, 'providers')) } catch { return }
      for (const bot of names) {
        if (busy.has(bot) || !existsSync(join(d.home, 'providers', bot, RECORD))) continue
        busy.add(bot)
        try { await one(bot, gap) } catch (e) { d.log(`harness switch: ${bot}: ${e instanceof Error ? e.message : String(e)}`) } finally { busy.delete(bot) }
      }
    },
  }
}

/** A thread without the lines the harness wrote about a message, which are not the agent answering. */
export const ownLines = (msgs: ChatMessage[]): ChatMessage[] =>
  msgs.filter(m => { const x = m as ChatMessage & { unmatched?: unknown; unsure?: unknown }; return !(x?.direction === 'out' && (x.undelivered || x.unmatched != null || x.unsure != null)) })

/** The real parts: bot-ready's check, the web thread for the test message, a note to the phone. */
export function realSwitchWatchDeps(o: {
  home: string
  botsDir?: string
  harnessDir: string
  readAiSetup?: () => Promise<AiSetup>
  restart: SwitchWatchDeps['restart']
  log?: (line: string) => void
}): SwitchWatchDeps {
  const botsDir = o.botsDir ?? botsDirOf(o.home)
  return {
    home: o.home, botsDir: o.botsDir, harnessDir: o.harnessDir,
    now: Date.now,
    ready: async bot => {
      const b = await declaredBot(o.home, bot, botsDir)
      return b ? waitUntilReady(b, { timeoutMs: 3000, pollMs: 1000 }) : null
    },
    ...(o.readAiSetup ? { readAiSetup: o.readAiSetup } : {}),
    probe: realProbe,
    restart: o.restart,
    notify: async (bot, text) => {
      await appendThreadLine(o.home, bot, 'voice', { direction: 'out', text, ts: new Date().toISOString(), id: randomBytes(4).toString('hex'), priority: 'urgent' })
    },
    sendCanary: async bot => (await appendMessage(o.home, bot, SWITCH_CHECK_THREAD, 'in', CANARY_TEXT, undefined, undefined, undefined, undefined, undefined, undefined, 'harness')).id!,
    // The agent's own answer only: not a notice the web server wrote into the thread (undelivered, unmatched, unsure). A fallback line is the agent's real answer when it forgot the reply tool.
    canaryAnswered: async (bot, id) => !!replyAfter(ownLines((await readThreadSince(o.home, bot, SWITCH_CHECK_THREAD, id)) ?? []), id),
    insideBotDir: (bot, stateDir) => { try { const raw = parseEnvFile(readFileSync(botEnvPath(botsDir, bot), 'utf8')); return stateInsideBotDir(stateDir, declaredBotDir(o.home, bot, raw)) } catch { return false } },
    log: o.log ?? (l => console.error(`daemon: ${l}`)),
  }
}
