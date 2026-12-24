// A rule an AGENT proposes from its owner's words (`seeyourai learn "<rule>" --said "<their exact words>"`): in force at once, with the
// same setting (BOT_LEARN_AUTO), log and Undo as the owner's own /learn (learn-auto.ts), when all of these hold, in this order:
//   the setting is on, and the agent is the owner's alone: not locked down, on no member's list;
//   the words are found in a message of the owner, from what the server kept (owner-words.ts);
//   the rule is not of a kind that always waits, nor one the owner took back (brain/owner-rule.ts);
//   the agent is under its limit for the day;
//   a model with no tools finds that the rule says what the message says (one call, outside the agent's lock);
//   and, back inside the lock, all of it is looked at again and is the same: the proposal, the chats, the instructions, the setting.
// Anything else, and any error, leaves the proposal waiting with the reason on it (`waits`). It is saved as waiting BEFORE any of
// this starts, so a crash loses nothing.

import { randomBytes } from 'node:crypto'
import { authDir, loadAuth, personAgentNamesNow } from '../access/index.ts'
import { botRefs, resolveBotContext, type BotContext } from '../agents/index.ts'
import { inTurn, listChanges, readChange, saveChange, whyUnsettled, type ChangeRecord } from '../brain/brain-changes.ts'
import { addedRule } from '../brain/learning-review.ts'
import { alwaysWaits, INSTRUCTIONS_MAX, NOT_FINISHED, OWNER_CHECKS_PER_DAY, OWNER_RULES_PER_DAY, readRuleCheck, ruleCheckPrompt, ruleCheckSystemPrompt, ruleKey } from '../brain/owner-rule.ts'
import { acceptTaught, FILE_MOVED_ON, readGrowth, rootInstructions, sha256, type GrowthEntry } from '../brain/teach.ts'
import { knownBots } from '../commands/route-kit.ts'
import { parseJournalConfig } from '../journal/index.ts'
import { askModel, journalTokenPath } from '../journal/run.ts'
import { claudeOneshot, type Oneshot } from '../lib/claude/claude-oneshot.ts'
import { assets } from '../lib/core/assets.ts'
import { botEnvPath } from '../lib/core/declared.ts'
import { inTurn as oneAtATime } from '../lib/core/in-turn.ts'
import { maskSecrets, secretKinds } from '../lib/core/mask-secrets.ts'
import { checkModel } from './dream-check.ts'
import { learnAutoOf } from './learn-auto.ts'
import { findOwnerWords, type Found, type OwnerChats } from './owner-words.ts'

const DAY = 24 * 60 * 60_000

const CANNOT_TELL = 'It could not be checked who uses this agent.'

export interface OwnerRuleDeps {
  /** The tool-less model call. Tests pass a fake. */
  ask?: Oneshot
  freeMemory?: () => Promise<number | null>
  projectsRoot?: string
  /** For tests: acceptTaught's. */
  beforeRename?: () => Promise<void>
}

export interface OwnerRuleOpts extends OwnerRuleDeps { home: string; botsDir: string; agent: string; agentDir: string; now: () => number; log: (line: string) => void }

const contextOf = (o: OwnerRuleOpts): Promise<BotContext> =>
  resolveBotContext({ selfHarnessDir: assets().root(), botEnvPath: botEnvPath(o.botsDir, o.agent), botNameOverride: o.agent, env: { ...process.env, SEEYOURAI_HOME: o.home } })

/** Why this agent's rules all wait: the setting, or that it is not the owner's alone. Null: they need not. */
async function agentWaits(o: OwnerRuleOpts, ctx: BotContext): Promise<string | null> {
  if (!learnAutoOf(ctx.raw)) return 'You chose to decide everything yourself for this agent.'
  if (ctx.restricted) return 'This agent is locked down, so every rule needs your yes.'
  const auth = await loadAuth(authDir(o.home))
  if (auth.damaged) return CANNOT_TELL
  const shared = Object.values(auth.people ?? {}).some(p => p.role !== 'owner' && personAgentNamesNow(p, o.home).includes(o.agent))
  return shared ? 'Other people use this agent too, so every rule needs your yes.' : null
}

const byAgent = (r: ChangeRecord): boolean => r.kind === 'instructions' && r.trigger === 'agent'

interface Turned { /** Every text those changes had. */ rules: string[]; /** The messages they stood on. */ sources: Set<string> }

/** The rules the owner took back or turned down, and those they asked to have changed: neither they nor another from the same message come in by themselves. */
export function takenBack(records: readonly ChangeRecord[], growth: readonly GrowthEntry[]): { back: Turned; asked: Turned } {
  const texts = new Map<string, Set<string>>(), sources = new Map<string, string>(), out = new Set<string>(), asked = new Set<string>()
  const text = (id: string, t: string | null): void => { if (t) texts.set(id, (texts.get(id) ?? new Set()).add(t)) }
  for (const g of growth) {
    if (g.kind !== 'instructions') continue
    if ((g.event === 'proposed' || g.event === 'new-version' || g.event === 'accepted') && !g.undoes) text(g.change, addedRule(g))
    if (g.said) sources.set(g.change, g.said)
    if (g.event === 'flagged' || g.event === 'declined') out.add(g.change)
    if (g.event === 'accepted' && g.undoes) out.add(g.undoes)
    if (g.event === 'restored') out.delete(g.change)
  }
  for (const r of records) {
    if (r.kind !== 'instructions' || r.undoes) continue
    for (const t of [...(r.texts ?? []), r.content]) text(r.id, t)
    if (r.said) sources.set(r.id, r.said.source)
    if ((r.flagged && !r.restored) || r.state === 'declined') out.add(r.id)
    if (r.asked || r.revised?.asked) asked.add(r.id)
  }
  const of = (ids: Set<string>): Turned => ({ rules: [...ids].flatMap(id => [...(texts.get(id) ?? [])]), sources: new Set([...ids].flatMap(id => sources.get(id) ?? [])) })
  return { back: of(out), asked: of(asked) }
}

const messageOf = (source: string): string => source.split(' ')[0]!

const CHANGED = 'Something changed while it was checked, so it was not put in force.'
const FILE_CHANGED = 'The agent\'s instructions changed while it was checked.'

/** All that decides, but for the model and the limits. `why`: it waits. */
interface Facts { found?: Extract<Found, { ok: true }>; why?: string; text: string; back: string[] }

/** Looked at twice, before the model is asked and again when nothing can change any more: the two must be the same. Reads only. */
async function facts(o: OwnerRuleOpts, ctx: BotContext, rec: ChangeRecord, named: string): Promise<Facts> {
  const none = { text: '', back: [] }
  const closed = await agentWaits(o, ctx)
  if (closed) return { ...none, why: closed }
  const chats: OwnerChats = { home: o.home, agent: o.agent, agentDir: o.agentDir, telegramStateDir: ctx.telegramStateDir, now: o.now(), ...(ctx.raw.TELEGRAM_CHAT_ID ? { ownerChat: ctx.raw.TELEGRAM_CHAT_ID } : {}), ...(o.projectsRoot ? { projectsRoot: o.projectsRoot } : {}) }
  const found = findOwnerWords(chats, named)
  if (!found.ok) return { ...none, why: found.why }
  if (secretKinds(found.said).length) return { ...none, why: 'Your words look like they hold a secret, so they are not kept here.' }
  const no = (why: string): Facts => ({ ...none, found, why })
  const others = (await botRefs(knownBots({ botsDir: o.botsDir, seeyouraiHome: o.home }))).map(r => r.name).filter(n => n !== o.agent)
  const always = alwaysWaits(rec.content, found.said, others)
  if (always) return no(always)
  const { back, asked } = takenBack(await listChanges(o.home, o.agent), await readGrowth(o.home, o.agent))
  const same = (t: Turned): boolean => t.rules.some(r => ruleKey(r) === ruleKey(rec.content))
  const from = (t: Turned): boolean => [...t.sources].some(s => messageOf(s) === messageOf(found.message.source))
  if (same(back)) return no('You took this rule back or turned it down before.')
  if (from(back)) return no('You took back or turned down a rule from this same message before.')
  if (same(asked) || from(asked)) return no('You asked for changes to this rule, or to one from the same message.')
  const f = await rootInstructions(o.agentDir)
  if (f.text.length > INSTRUCTIONS_MAX) return no('The agent\'s instructions are too long to check a new rule against.')
  return { found, text: f.text, back: back.rules }
}

/** `rec`: the proposal as it was checked, and as it must still be. */
type Look = { ok: true; rec: ChangeRecord; facts: Facts } | { ok: false; why: string }

const as = (r: unknown): string => JSON.stringify(r)

/** Everything there is to look at, cheapest first. It writes only what it found out about the proposal: whose words, and when it was checked. */
async function look(o: OwnerRuleOpts, made: ChangeRecord, named: string): Promise<Look> {
  const no = (why: string): Look => ({ ok: false, why })
  let rec = made
  /** False: it is not the proposal that is being checked any more. */
  const note = (more: Partial<ChangeRecord>): Promise<boolean> => inTurn(o.home, o.agent, async () => {
    if (as(await readChange(o.home, o.agent, rec.id)) !== as(rec)) return false
    rec = { ...rec, ...more }
    await saveChange(o.home, rec)
    return true
  })
  if (rec.state !== 'queued' || rec.op !== 'add' || rec.asked || rec.revised || !byAgent(rec) || rec.source !== `agent:${o.agent}`) return no(NOT_FINISHED)
  const ctx = await contextOf(o)
  const seen = await facts(o, ctx, rec, named)
  const { found } = seen
  if (found && !(await note({ said: { text: found.said, source: found.message.source, at: found.message.at, rule: rec.content } }))) return no(CHANGED)
  if (seen.why || !found) return no(seen.why ?? NOT_FINISHED)

  const records = await listChanges(o.home, o.agent, o.now())
  const today = (t: number | undefined): boolean => t !== undefined && o.now() - t < DAY
  if (records.filter(r => byAgent(r) && r.auto && today(r.decidedAt)).length >= OWNER_RULES_PER_DAY) return no(`${OWNER_RULES_PER_DAY} rules took effect by themselves in the last 24 hours already, and that is the most.`)
  if (records.filter(r => byAgent(r) && today(r.checkedAt)).length >= OWNER_CHECKS_PER_DAY) return no(`${OWNER_CHECKS_PER_DAY} rules were checked in the last 24 hours already, and that is the most.`)
  if (!(await note({ checkedAt: o.now() }))) return no(CHANGED)

  const cfg = parseJournalConfig(ctx.raw)
  const masked = (m: { text: string; at: number }) => ({ text: maskSecrets(m.text), at: m.at })
  const user = ruleCheckPrompt({ rule: rec.content, message: masked(found.message), later: found.later.map(masked), instructions: maskSecrets(seen.text), takenBack: seen.back.slice(-30) }, () => randomBytes(6).toString('hex'))
  const ask = o.ask ?? claudeOneshot({ path: ctx.childEnv.PATH, tokenFile: journalTokenPath(o.home) })
  const ans = await askModel({ ctx, cfg, deps: { ask, ...(o.freeMemory ? { freeMemory: o.freeMemory } : {}) } }, ruleCheckSystemPrompt, user, checkModel(cfg.model))
  if (!ans.ok) {
    o.log(`daemon: learn: ${o.agent}: ${rec.id} could not be checked: ${ans.error}`)
    return no('It could not be checked just now whether it says what you said.')
  }
  o.log(`daemon: learn: ${o.agent}: ${rec.id} checked against the owner's words (${ans.cost})`)
  const against = readRuleCheck(ans.text)
  return against ? no(against) : { ok: true, rec, facts: seen }
}

/** The proposal as it is afterwards: accepted, or still queued with `waits`. Never throws: whatever goes wrong, it waits. */
export function learnFromOwner(rec: ChangeRecord, named: string, o: OwnerRuleOpts): Promise<ChangeRecord> {
  // One rule of an agent at a time, the question to the model too: the next is checked against a file that has this one in it.
  return oneAtATime(`learn ${o.home} ${o.agent}`, async () => {
    let seen: Look
    try { seen = await look(o, rec, named) } catch (e) {
      o.log(`daemon: learn: ${o.agent}: ${rec.id}: ${e instanceof Error ? e.message : String(e)}`)
      seen = { ok: false, why: NOT_FINISHED }
    }
    return inTurn(o.home, o.agent, async () => {
      const live = await readChange(o.home, o.agent, rec.id)
      if (!live || live.state !== 'queued') return live ?? rec
      const wait = async (waits: string): Promise<ChangeRecord> => { const kept = { ...live, waits }; await saveChange(o.home, kept).catch(() => {}); return kept }
      if (!seen.ok) return wait(seen.why)
      try {
        // The owner may have pressed something on the card, or written "forget that", while the model was asked.
        if (as(live) !== as(seen.rec)) return await wait(CHANGED)
        const now = await facts(o, await contextOf(o), live, named)
        if (now.why) return await wait(now.why)
        if (now.text !== seen.facts.text) return await wait(FILE_CHANGED)
        if (as(now) !== as(seen.facts)) return await wait(CHANGED)
        const r = await acceptTaught(live, { home: o.home, agentDir: o.agentDir, now: o.now(), by: 'seeyourai', auto: true, contentHash: sha256(live.content), fileHash: live.fileHash ?? '', against: sha256(now.text), ...(o.beforeRename ? { beforeRename: o.beforeRename } : {}) })
        return r.ok ? r.rec : await wait(r.error === FILE_MOVED_ON ? FILE_CHANGED : `It could not be written: ${r.error}.`)
      } catch (e) {
        o.log(`daemon: learn: ${o.agent}: ${rec.id} was not written: ${e instanceof Error ? e.message : String(e)}`)
        const now = await readChange(o.home, o.agent, rec.id)
        if (now && now.state !== 'queued') return now
        return wait(await whyUnsettled(o.home, live) ? 'It was cut off while it was written. Look at it again in a moment.' : 'It could not be written to the agent\'s instructions.')
      }
    })
  })
}
