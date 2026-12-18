// The due check of commitments, once a minute (docs/design/commitments-and-goals.md, part 2, which has the rules).
// Run by the machine tick (commands/tick.ts tickAll), under its lock, after every agent's schedules. It reads the
// boards, the agents and the computer's ledger, asks lib/bot/commitment-due.ts (pure) what to send, and does it:
//   0. it finishes what an earlier pass left: an ask still `pending` (it stopped while typing) counts as asked, and an
//      ask of the ledger that its card does not have is written to it;
//   1. only after the cheap checks (quiet hours, the daily limits) are the agents of a board with a card left asked
//      whether they can be typed to now, and the owner check run again (a card that fails it is `held`, said once);
//   2. per send, right before typing: each card read again, ONE `pending` ledger entry (none: nothing typed), the typing;
//      nothing typed is no ask (the entry goes, the agent is skipped for SKIP_MS), anything else is, on the cards too.
// A wait is logged when its reason changes (the ledger file keeps the reasons across ticks). Tests pass `ready`,
// `canType`, `deliver`, `people` and the clock: nothing here may start or message a real agent in a test.

import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { alertClock, isQuietHours, type AlertClock } from '../lib/claude/auth-health.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { isDisabled } from '../lib/bot/disabled.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { sleepStateOf } from '../lib/bot/sleep-state.ts'
import { boardDir } from '../lib/bot/board-spaces.ts'
import { changeBoard, isDone, loadBoard } from '../lib/bot/board.ts'
import { HELD_ENTRY, isCommitment, isHeld, isQuiet, sourceKey } from '../lib/bot/commitment-model.ts'
import { checkOwnerMessage, type PeopleHere } from '../lib/bot/commitment-owner.ts'
import { FUTURE_HOLD_MS, atNow, dueNow, holdNote, nudgePrompt, planNudges, type DueAgent, type DueCard, type DueSend, type DueWait, type LedgerAsk, type LedgerCard, type Plan, type Verified } from '../lib/bot/commitment-due.ts'
import { capturePane, hasSession, paneInMode, pasteBlock, sendEnter, sendKeysLiteral, tmuxAvailable } from '../lib/system/tmux.ts'
import { inputBox } from '../lib/bot/prompt-detect.ts'
import { runsClaudeCode } from '../lib/bot/pane-free.ts'
import { providerStateDir, sessionConfigDir, typeWithCare } from '../lib/bot/provider.ts'
import { boxHolds, injectTyped, pendingText } from './inject.ts'
import { keepImagePaths } from './run-schedule.ts'
import { peopleOf } from './board-commit-cli.ts'
import { threadsDir } from './chat.ts'
import { readAuthState } from './auth-health-check.ts'
import { oneAtATime, turnOpenNow } from '../lib/claude/turn.ts'

/** Who the harness's notes and entries on a card are written as. */
export const NUDGE_AUTHOR = 'seeyourai'
/** How long the ledger keeps an ask. */
const LEDGER_KEEP_MS = 60 * 24 * 60 * 60_000
/** A held card's message is read again at most this often. */
export const HELD_RECHECK_MS = 60 * 60_000
/** An agent that took nothing of a prompt is not tried again for this long; the others go on. */
export const SKIP_MS = 10 * 60_000

/** The computer's record of commitments asks: the daily limit's own, which a deleted card cannot undo. */
export const ledgerPath = (home: string) => join(home, '.watchdog', 'commitments.json')

/**
 * The ledger file: the asks, and across ticks (separate processes) the last reason each thing waits (`waits`), when a
 * held card was last checked (`checked`) and which agents are skipped (`skip`), each as `<ISO time>\t<why>`.
 */
export interface LedgerFile {
  asks: LedgerAsk[]
  skip: Record<string, string>
  waits: Record<string, string>
  checked: Record<string, string>
  /** Entries left out because their time could not be read. */
  dropped: number
}

const strings = (v: unknown): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) : {})
const isAsk = (a: LedgerAsk | null): a is LedgerAsk => !!a && typeof a.agent === 'string' && Array.isArray(a.cards) && a.cards.every(c => typeof c?.entry === 'string')
const timeOf = (v: string) => new Date(v.split('\t')[0]!).getTime()

/** The ledger as read; an ask whose time cannot be read is left out (and counted, so the caller says so once). */
export function readLedgerFile(path: string): LedgerFile {
  try {
    const o = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const all = Array.isArray(o.asks) ? o.asks.filter(isAsk) : []
    const asks = all.filter(e => Number.isFinite(timeOf(String(e.at))))
    return { asks, skip: strings(o.skip), waits: strings(o.waits), checked: strings(o.checked), dropped: all.length - asks.length }
  } catch {
    return { asks: [], skip: {}, waits: {}, checked: {}, dropped: 0 }
  }
}

export const readLedger = (path: string): LedgerAsk[] => readLedgerFile(path).asks

async function writeLedgerFile(path: string, f: LedgerFile, now: Date): Promise<void> {
  const keep = (r: Record<string, string>, ms: number) => Object.fromEntries(Object.entries(r).filter(([, v]) => now.getTime() - timeOf(v) < ms))
  const asks = f.asks.filter(e => now.getTime() - timeOf(e.at) < LEDGER_KEEP_MS)
  await mkdir(dirname(path), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify({ asks, skip: keep(f.skip, 0), waits: f.waits, checked: keep(f.checked, 24 * 60 * 60_000) }, null, 1)}\n`)
}

export interface CommitmentTickDeps {
  home: string
  /** This computer's agents (tickAll's): only these are looked at. */
  agents: readonly BotContext[]
  /** The clock, read when the check starts and again before each send. A Date is a fixed clock (tests). */
  now?: Date | (() => Date)
  log: Logger
  /** Awake and running: the default asks the sleep record and tmux. */
  ready?: (ctx: BotContext) => Promise<boolean>
  /** At its input box right now, so a prompt can be typed: the default reads the screen (atBox). Asked before planning and again right before typing. */
  canType?: (ctx: BotContext) => Promise<boolean>
  /** Why it cannot answer now (signed out, out of its plan), or null: the default reads the agent's auth-health record. */
  cannotAnswer?: (ctx: BotContext, now: Date) => Promise<string | null>
  /** Types the prompt: true when some of it went in (or may have); false, or why, when nothing of it did. */
  deliver?: (ctx: BotContext, prompt: string) => Promise<boolean | string>
  people?: () => Promise<PeopleHere>
  /** The computer's alert clock; the default is the install's config. */
  clock?: AlertClock
  ledger?: string
}

const alive = async (ctx: BotContext): Promise<boolean> =>
  sleepStateOf(ctx.botDir) === 'awake' && tmuxAvailable() && (await hasSession(ctx.tmuxSession))

/**
 * On a turn, by its own turn record, in a session that takes one message per turn: its box is drawn empty while it
 * works, and typing would answer "later" every minute.
 */
export function onATurn(ctx: BotContext): boolean {
  const dir = providerStateDir(ctx.seeyouraiHome, ctx.botName)
  return typeWithCare(ctx) && oneAtATime(dir) && turnOpenNow(dir) === true
}

/**
 * Can a prompt be typed now? Not on a turn, not while someone scrolls the pane (copy mode), and only at an empty input
 * box, or one that holds exactly our own text that was not sent (typing submits it, never a second copy).
 */
export async function atBox(ctx: BotContext): Promise<boolean> {
  if (onATurn(ctx)) return false
  if (!runsClaudeCode(ctx)) return true // another tool draws no box we can read
  if ((await paneInMode(ctx.tmuxSession)) !== '0') return false
  const screen = await capturePane(ctx.tmuxSession, { escapes: true })
  if (screen === null) return false
  const box = inputBox(screen)
  if (box.state === 'ready') return true
  const ours = typeWithCare(ctx) ? pendingText(providerStateDir(ctx.seeyouraiHome, ctx.botName)) : null
  return ours !== null && boxHolds(box, ours)
}

/** Signed out, or out of its plan, by the record the auth-health check keeps for the agent. */
async function authCannot(ctx: BotContext, now: Date): Promise<string | null> {
  const s = await readAuthState(ctx)
  if (!s?.outage) return null
  // A plan limit whose reset has passed is over, even before the next turn clears the record.
  if (s.outage.kind === 'rate_limit') return s.usageLimit?.resetsAt && Date.parse(s.usageLimit.resetsAt) <= now.getTime() ? null : 'it is out of its plan'
  return s.outage.kind === 'authentication_failed' ? 'it is signed out (its login expired)' : `its model calls fail (${s.outage.kind.replace(/[^\w-]/g, '').slice(0, 40)})`
}

/** Types the prompt. True: some of it went in, or may have. Else why nothing of it did. */
async function typeIn(ctx: BotContext, prompt: string): Promise<true | string> {
  const text = keepImagePaths(prompt)
  if (typeWithCare(ctx)) {
    const r = await injectTyped(ctx.tmuxSession, text, providerStateDir(ctx.seeyouraiHome, ctx.botName), sessionConfigDir(ctx))
    return r.ok || r.typed ? true : r.reason.split(':')[0]!
  }
  if (text.includes('\n')) { if (!(await pasteBlock(ctx.tmuxSession, text))) return 'tmux refused the paste' }
  else await sendKeysLiteral(ctx.tmuxSession, text)
  await sendEnter(ctx.tmuxSession)
  return true
}

/** May this agent have its commitments asked about at all? The same rules as making one (commands/board-commit-cli.ts). */
export const commitmentsAllowed = (ctx: Pick<BotContext, 'raw'>): boolean =>
  !isDisabled(ctx.raw) && (ctx.raw.BOT_COMMITMENTS ?? '').trim().toLowerCase() !== 'off' && !isRestrictedBot(ctx.raw, ctx.raw.BOT_CMD || 'claude')

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** Why a write failed, the same each time it fails the same way (an error's text can name a random temp file). */
const cause = (e: unknown) => { const code = (e as { code?: unknown } | null)?.code; return typeof code === 'string' ? `error ${code}` : errText(e) }
const sameWho = (a: readonly string[], b: readonly string[]) => {
  const k = (x: readonly string[]) => x.map(s => s.trim().replace(/^@/, '').toLowerCase()).sort().join('\n')
  return k(a) === k(b)
}

/** One pass. Never throws for one card or one agent; returns what it planned (for the tests). */
export async function commitmentTick(d: CommitmentTickDeps): Promise<Plan | null> {
  const { log, home } = d
  const clockNow = (): Date => (d.now instanceof Date ? d.now : d.now ? d.now() : new Date())
  // Read again here: the tick's own time was taken before every agent's schedules ran.
  const now = clockNow()
  const clock = d.clock ?? alertClock(loadGlobalConfig(home))
  const mine = d.agents.filter(c => !!c.botEnvPath)
  const boardOf = new Map(mine.map(c => [c.botName, boardDir(c.botDir)]))
  const ledgerFile = d.ledger ?? ledgerPath(home)
  const state = readLedgerFile(ledgerFile)
  let dirty = state.dropped > 0
  /** Said after the ledger is saved: said once, since the file then no longer has the reason. */
  const toSay: string[] = []
  const waits: DueWait[] = []
  if (state.dropped) toSay.push(`${state.dropped} entr${state.dropped === 1 ? 'y' : 'ies'} of the ledger had no readable time and ${state.dropped === 1 ? 'was' : 'were'} left out`)
  const saveLedger = async () => { await writeLedgerFile(ledgerFile, state, now); dirty = false }

  // One read per board folder; a shared one is read once, through its first agent.
  const readers = new Map<string, BotContext>()
  for (const c of mine) if (!readers.has(boardOf.get(c.botName)!)) readers.set(boardOf.get(c.botName)!, c)
  const cards: DueCard[] = []
  const unread = new Set<string>()
  const readBoard = async (board: string, ctx: BotContext) => {
    const b = await loadBoard(ctx.botDir, ctx.botName)
    return b.tasks.filter(isCommitment).map((t): DueCard => ({ board, id: t.id, title: t.title, status: t.status, statuses: b.statuses, labels: t.labels, assignee: t.assignee, ...(t.due ? { due: t.due } : {}), ...(t.source ? { source: t.source } : {}), ...(t.nudges ? { nudges: t.nudges } : {}) }))
  }
  for (const [board, ctx] of readers) {
    try {
      cards.push(...(await readBoard(board, ctx)))
    } catch (e) {
      unread.add(board)
      waits.push({ key: `read:${board}`, why: `${ctx.botName}'s board could not be read: ${cause(e)}` })
    }
  }
  const cardOf = (board: string, id: string) => cards.find(x => x.board === board && x.id === id)
  const write = (board: string, act: Parameters<typeof changeBoard>[1]) => {
    const ctx = readers.get(board)
    if (!ctx) throw new Error('no agent of this computer reads that board')
    return changeBoard(ctx.botDir, act, now, NUDGE_AUTHOR, { bot: ctx.botName, by: 'bot', nudger: true })
  }
  /** Writes an ask's entry on its card, once. One that cannot be written stays in the ledger (where it counts) and is tried next pass. */
  const writeAsk = async (c: LedgerCard): Promise<void> => {
    if (c.written || unread.has(c.board)) return
    const card = cardOf(c.board, c.id)
    // A card that is gone, or on a board no agent here reads any more, is skipped.
    if (card && readers.has(c.board) && !(card.nudges ?? []).includes(c.entry)) {
      try {
        await write(c.board, { action: 'nudge', id: c.id, add: c.entry })
      } catch (e) {
        waits.push({ key: `write:${c.board}/${c.id}`, why: `${c.id}: its ask could not be written on it (${cause(e)}); it counts as asked all the same` })
        return
      }
      card.nudges = [...(card.nudges ?? []), c.entry]
    }
    c.written = true
    dirty = true
  }

  // 0. A clock that was wrong: an entry dated far ahead is rewritten to now, once, on the cards and in the ledger.
  for (const c of cards) {
    for (const from of c.nudges ?? []) {
      const to = atNow(from, now)
      if (!to) continue
      try {
        await write(c.board, { action: 'nudge', id: c.id, replace: { from, to } })
        c.nudges = c.nudges!.map(n => (n === from ? to : n))
        await log(`commitments: ${c.id} had an ask dated more than a day after now (${from}): rewritten to now`)
      } catch (e) {
        waits.push({ key: `write:${c.board}/${c.id}`, why: `${c.id}: its future-dated ask could not be rewritten: ${cause(e)}` })
      }
    }
  }
  // ... and what an earlier pass left: a pending ask (it was being typed) counts as asked; asks not on their cards yet.
  for (const a of state.asks) {
    const far = timeOf(a.at) > now.getTime() + FUTURE_HOLD_MS
    if (far) toSay.push(`a ledger entry was dated ${a.at}, more than a day after now: rewritten to now`)
    if (a.state === 'pending') toSay.push(`the ask of ${a.cards.map(c => c.id).join(', ')} to ${a.agent} was being typed when the check stopped: it counts as asked`)
    if (far || a.state === 'pending') { if (far) a.at = now.toISOString(); a.state = 'asked'; dirty = true }
    for (const c of a.cards) {
      const to = atNow(c.entry, now)
      if (to) { c.entry = to; dirty = true }
      await writeAsk(c)
    }
  }

  // 1. The cheap checks: quiet hours and the daily limits, before any chat read or tmux call.
  // One that ends later than a skip can last was written by a clock that was wrong: it does not count.
  const skipped = (name: string) => {
    const left = state.skip[name] ? timeOf(state.skip[name]) - now.getTime() : 0
    return left > 0 && left <= SKIP_MS ? state.skip[name]!.split('\t')[1] ?? '' : null
  }
  const baseAgents: DueAgent[] = mine.map(ctx => {
    const own = ctx.raw.ALERT_QUIET_HOURS !== undefined || ctx.raw.ALERT_TIMEZONE !== undefined
    return { name: ctx.botName, board: boardOf.get(ctx.botName)!, allowed: commitmentsAllowed(ctx), ready: false, ...(own && isQuietHours(now, alertClock(ctx.raw)) ? { quiet: true } : {}) }
  })
  const gate = dueNow({ now, clock, cards, agents: baseAgents, ledger: state.asks })
  let plan: Plan | null = null
  if (gate.candidates.length) plan = await planAndSend()
  else waits.push(...gate.waits)

  // Each wait is said once, when its reason changes; one that ends is forgotten. With a ledger that cannot be
  // written nothing is remembered, so then one line every 20 minutes at most.
  for (const name of Object.keys(state.skip)) if (skipped(name) !== null) waits.push({ key: `skip:${name}`, why: `${name} took nothing of its prompt (${skipped(name)}): tried again 10 minutes later` })
  const next: Record<string, string> = {}
  for (const w of waits) next[w.key] = next[w.key] ? `${next[w.key]}; ${w.why}` : w.why
  const changed = Object.entries(next).filter(([k, why]) => state.waits[k] !== why).map(([, why]) => why)
  if (JSON.stringify(next) !== JSON.stringify(state.waits)) { state.waits = next; dirty = true }
  try {
    if (dirty) await saveLedger()
    for (const line of [...toSay, ...changed]) await log(`commitments: ${line}`)
  } catch (e) {
    if (now.getUTCMinutes() % 20 === 0) await log(`commitments: the ledger cannot be written (${cause(e)}), so nothing is asked; ${[...toSay, ...Object.values(next)].join('; ') || 'nothing else waits'}`)
  }
  return plan

  async function planAndSend(): Promise<Plan> {
    // Only the agents of a board with a card left: can each be typed to right now?
    const canType = d.canType ?? atBox
    const cannot = d.cannotAnswer ?? authCannot
    const agents: DueAgent[] = []
    for (const a of baseAgents) {
      const ctx = mine.find(c => c.botName === a.name)!
      if (!gate.boards.has(a.board) || !a.allowed || a.quiet || skipped(a.name) !== null) { agents.push(a); continue }
      let ready = await (d.ready ?? alive)(ctx).catch(() => false)
      if (ready) {
        const why = await cannot(ctx, now).catch(() => null)
        if (why) { waits.push({ key: `able:${a.name}`, why: `${a.name} is not asked to ask: ${why}` }); ready = false }
      }
      if (ready) ready = await canType(ctx).catch(() => false)
      agents.push({ ...a, ready })
    }

    const people = await (d.people ?? (() => peopleOf(home)))().catch((): PeopleHere => ({ soloOwner: false, ownerRecord: true }))
    const verify = (card: DueCard): Verified => {
      const key = `${card.board}/${card.id}`
      // A held card's message is read again at most once an hour; meanwhile it waits for the reason found last.
      const [lastAt = '', lastWhy = ''] = (state.checked[key] ?? '').split('\t')
      const ago = now.getTime() - new Date(lastAt).getTime() // below 0: written by a clock that was wrong
      if (isHeld(card) && lastWhy && ago >= 0 && ago < HELD_RECHECK_MS) return { ok: false, why: lastWhy }
      const v = verifyNow(card)
      if (v.ok) { if (key in state.checked) { delete state.checked[key]; dirty = true } }
      else if (isHeld(card)) { state.checked[key] = `${now.toISOString()}\t${v.why}`; dirty = true }
      return v
    }
    const verifyNow = (card: DueCard): Verified => {
      const src = sourceKey(card.source)
      if (!src) return { ok: false, why: 'its source: line names no message of the dashboard chat' }
      let why = ''
      for (const ctx of mine.filter(c => boardOf.get(c.botName) === card.board)) {
        const r = checkOwnerMessage({ threadsDir: threadsDir(home, ctx.botName), from: src, now, maxAgeDays: null, ...people })
        if (r.ok) return { ok: true, agent: ctx.botName, said: r.msg.ts, quote: r.msg.text, thread: r.msg.thread }
        if (!why || /^no message /.test(why)) why = r.why
      }
      return { ok: false, why: why || 'no agent of this computer has its message' }
    }
    const plan = planNudges({ now, clock, cards, agents, ledger: state.asks, verify })
    // Not ready only because it is skipped: its skip already says so (else the reason would come and go every 10 minutes).
    const onlySkipped = (key: string) => {
      const what = key.slice('ready:'.length)
      const of = baseAgents.filter(a => a.name === what || (a.board === what && a.allowed))
      return key.startsWith('ready:') && of.length > 0 && of.every(a => skipped(a.name) !== null)
    }
    waits.push(...plan.waits.filter(w => !onlySkipped(w.key)))

    // 2. Holds: said once on the card.
    for (const h of plan.holds) {
      await write(h.board, { action: 'nudge', id: h.id, add: `${HELD_ENTRY} ${now.toISOString()}`, note: holdNote(h.why) })
        .catch(e => waits.push({ key: `write:${h.board}/${h.id}`, why: `${h.id}: its hold could not be written: ${cause(e)}` }))
    }

    // 3. The sends.
    for (const send of plan.sends) {
      const ctx = mine.find(c => c.botName === send.agent)
      if (!ctx) continue
      if (isQuietHours(clockNow(), clock)) { waits.push({ key: 'quiet', why: 'the quiet hours began before it could be sent; asked when they end' }); break }
      await sendOne(send, ctx, canType)
    }
    return plan
  }

  async function sendOne(send: DueSend, ctx: BotContext, canType: (ctx: BotContext) => Promise<boolean>): Promise<void> {
    // Each card read again: one finished, quiet, or whose date or assignee changed since the plan is left out.
    let now2: DueCard[] = []
    try { now2 = await readBoard(boardOf.get(ctx.botName)!, ctx) } catch { /* none left: nothing is typed */ }
    const items = send.items.filter(i => {
      const c = now2.find(x => x.board === i.board && x.id === i.id)
      return c && !isDone(c.status, c.statuses) && !isQuiet(c) && (c.due ?? '').trim() === i.expect.due.trim() && sameWho(c.assignee, i.expect.assignee)
    })
    if (!items.length) return
    const skip = (why: string) => { state.skip[send.agent] = `${new Date(now.getTime() + SKIP_MS).toISOString()}\t${why}`; dirty = true }
    // Before the entry is written: a stop after it counts as asked, so as little as possible lies between it and the typing.
    if (!(await canType(ctx).catch(() => false))) return skip('not at its input box')
    const prompt = nudgePrompt({ ...send, items }, now, clock.timeZone)
    // ONE ledger entry before anything is typed; none written, nothing typed.
    const entry: LedgerAsk = { at: now.toISOString(), agent: send.agent, owner: send.owner, state: 'pending', cards: items.map(i => ({ board: i.board, id: i.id, entry: i.entry })) }
    state.asks.push(entry)
    try {
      await saveLedger()
    } catch (e) {
      state.asks.pop()
      waits.push({ key: 'ledger', why: `nothing is asked: the ledger cannot be written (${cause(e)})` })
      return
    }
    let typed: true | string
    try {
      const r = await (d.deliver ?? typeIn)(ctx, prompt)
      typed = r === true ? true : r === false ? 'nothing was typed' : r
    } catch {
      typed = true // not known: it counts as asked, so it is never sent twice
    }
    if (typed !== true) {
      // No ask: the entry goes, the cards stay as they are, and this agent waits while the others go on.
      state.asks.splice(state.asks.indexOf(entry), 1)
      skip(typed)
      await saveLedger().catch(() => {}) // now, so a stop does not leave it pending; tried again at the end
      return
    }
    entry.state = 'asked'
    dirty = true
    await saveLedger().catch(() => {}) // still pending on disk: the next pass counts it as asked all the same
    for (const c of entry.cards) await writeAsk(c)
    await log(`commitments: asked ${send.agent} about ${items.map(i => i.id).join(', ')}`)
  }
}
