// A Host's proposed settings change, and the owner's tap that applies it (docs/HOST.md).
//
// PROPOSE. `seeyourai internal host propose` → POST /api/maintainer/propose (maintainer-routes.ts). The
// change is checked with the Settings page's own parser (parseDefaultsPatch); turning permission
// checks off is never proposed. The proposal is saved in `<home>/maintainer-proposals.json` and a
// Yes/No decision card (lib/channels/chat-decision.ts) is posted in the Host's thread, its line
// carrying `maintainerProposal: <id>`.
//
// MORE KINDS (maintainer-actions.ts): `delete` (paths moved to the trash) and `agent-config` (one agent's
// variables), proposed the same way and applied by the daemon on Yes. `do` applies one AT ONCE when every
// rule passes and posts a receipt card with an Undo button (a settled-by-the-owner record like the rest);
// what the rules refuse for `do`, or the Host marks --ask, becomes the usual Yes/No card.
//
// TAP. A tap on that card comes through the chat answer route (chat-routes.ts), which asks
// proposalAnswerRefusal first: the Settings page's rights, and with sign-in on a signed-in Full or
// Owner session, so neither the Host nor another program here can say yes. settleProposal then
// refuses a card that is not the proposal's own, a record whose change no longer reads as the card
// does, an expired (24 hours), stale or settled proposal; appends the tap; and on Yes writes the
// change with the Settings page's own writeDefaults, checked again inside the lock. No closes it.

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { actsOnItsOwn } from '../lib/bot/maintainer-role.ts'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { checkDecision, decisionText, MAX_CONTEXT, parseDecision, type Decision } from '../lib/channels/chat-decision.ts'
import { sanitizeId } from '../lib/channels/thread-id.ts'
import { parseDefaultsPatch, type DefaultsPatch, type InstallDefaults } from '../lib/bot/install-defaults.ts'
import { appendThreadLine, findThreadMessage, type ChatMessage } from './chat.ts'
import { readDefaults, writeDefaults } from './install-defaults.ts'
import {
  actionText, ActionError, appendDecision, applyConfig, applyDelete, askInstead, buildConfig, buildDelete, checkConfigFresh, checkDeleteFresh,
  decisionSubject, similarRefusal, sizeWords, sweepTrash, TRASH_DAYS, undoConfig, undoDelete, type Action, type ActionEnv, type ActionKind, type ConfigAction, type DeleteAction,
} from './maintainer-actions.ts'
import { no, requireFull, requireFullDevice, requireFullScope, type RouteCtx } from './route-kit.ts'

export const PROPOSALS_FILE = 'maintainer-proposals.json'
export const PROPOSAL_TTL_MS = 24 * 60 * 60_000
const KEEP = 100
export const YES = 'Yes, change it'
export const NO = 'No'

export type ProposalState = 'open' | 'applied' | 'declined' | 'undone'
export type ProposalKind = 'settings' | ActionKind

export interface Proposal {
  id: string
  /** The Host, and the thread and card the proposal was posted as. */
  bot: string
  thread: string
  card: string
  /** Absent on a proposal made before the other kinds = settings. */
  kind?: ProposalKind
  /** The delete or agent-config change (kind says which). */
  action?: Action
  /** Done at once by `do`: the card is its receipt (Undo / Fine), not a question. */
  auto?: boolean
  /** The owner's answer to a receipt. */
  reviewed?: 'undone' | 'kept'
  patch: DefaultsPatch
  /** What those settings were when it was proposed: a Yes on a setting changed since is refused (stale). */
  before: DefaultsPatch
  /** The card's question, as the change reads in words. */
  question: string
  why: string
  at: number
  state: ProposalState
  settledAt?: number
}

export const ProposalError = ActionError
export type ProposalError = ActionError
export const UNDO = 'Undo'
export const FINE = 'Fine'

const LABEL: Record<keyof InstallDefaults, string> = {
  model: 'model', effort: 'effort', permissionMode: 'permission mode', remoteControl: 'Remote Control',
  startAtLogin: 'start at login', stopAccountSync: 'stop account sync', dreaming: 'dreaming', creditAi: 'credit the AI in commits',
}

const valueWords = (v: string | boolean | null | undefined): string => (v === null || v === undefined ? 'not set' : v === true ? 'on' : v === false ? 'off' : v)

/** The change in words: the card's question. */
export function changeText(patch: DefaultsPatch): string {
  const parts = (Object.keys(LABEL) as (keyof InstallDefaults)[]).filter(k => k in patch).map(k => `${LABEL[k]} to ${valueWords(patch[k])}`)
  return `Change this computer's default ${parts.join(', ')}?`
}

/** The change a proposal may make: what the Settings page takes, and never permission checks off. */
export function checkProposedPatch(body: unknown): { patch: DefaultsPatch } | { error: string } {
  const parsed = parseDefaultsPatch(body)
  if ('error' in parsed) return parsed
  if ('creditAi' in parsed.patch) return { error: 'whether commits credit the AI is the owner\'s own choice: it is changed in Settings, or with `seeyourai credit-ai`' }
  if ('permissionMode' in parsed.patch && parsed.patch.permissionMode !== 'auto') {
    return { error: 'the Host may only propose the permission mode auto; skipping permission checks is turned on by the owner in Settings' }
  }
  return parsed
}

const pick = (d: InstallDefaults, patch: DefaultsPatch): DefaultsPatch =>
  Object.fromEntries(Object.keys(patch).map(k => [k, d[k as keyof InstallDefaults]])) as DefaultsPatch
const same = (a: DefaultsPatch, b: DefaultsPatch): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])

/** The card a proposal is: its question, why, Yes and No. */
export function proposalDecision(question: string, why: string, choices: string[] = [YES, NO]): Decision {
  const c = checkDecision({ question, context: why || undefined, choices })
  if (!c.ok) throw new ProposalError(c.error)
  return c.decision
}

// ---- the store ---------------------------------------------------------------------

const fileOf = (home: string) => join(home, PROPOSALS_FILE)

export function readProposals(home: string): Proposal[] {
  try {
    const v = JSON.parse(readFileSync(fileOf(home), 'utf8')) as { proposals?: unknown }
    return Array.isArray(v.proposals) ? (v.proposals as Proposal[]).filter(p => p && typeof p.id === 'string') : []
  } catch {
    return []
  }
}

async function saveProposals(home: string, list: Proposal[]): Promise<void> {
  await writeFileAtomic(fileOf(home), JSON.stringify({ proposals: list.slice(-KEEP) }, null, 2) + '\n', { mode: 0o600 })
}

// One change at a time per install: reading, checking and writing the proposals and the config.
let chain: Promise<unknown> = Promise.resolve()
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn)
  chain = run.catch(() => {})
  return run
}

// ---- propose --------------------------------------------------------------------------

export interface ProposeInput {
  bot: string; thread: unknown; why: unknown
  /** settings (the default): `set` is the defaults patch. agent-config: `set` is { KEY: value }. */
  kind?: unknown
  set?: unknown
  paths?: unknown
  agent?: unknown
  unset?: unknown
  restart?: unknown
  /** `do` only: the Host marked it to ask first. */
  ask?: unknown
  env?: Partial<ActionEnv>
}

const envOf = (home: string, i: { env?: Partial<ActionEnv> }, now: number): ActionEnv => ({ home, now, ...i.env })

function cleanWhy(input: ProposeInput): string {
  const why = typeof input.why === 'string' ? input.why.replace(/\s+/g, ' ').trim() : ''
  if (why.length > MAX_CONTEXT) throw new ProposalError(`why is ${why.length} characters; at most ${MAX_CONTEXT}`)
  return why
}
function cleanThread(input: ProposeInput): string {
  if (typeof input.thread !== 'string' || !input.thread.trim()) throw new ProposalError('thread: the chat thread to ask in')
  return sanitizeId(input.thread.trim())
}
function kindOf(input: ProposeInput): ProposalKind {
  const k = input.kind === undefined ? 'settings' : input.kind
  if (k !== 'settings' && k !== 'delete' && k !== 'agent-config') throw new ProposalError('kind: settings, delete or agent-config')
  return k
}

const buildAction = (kind: ActionKind, input: ProposeInput, env: ActionEnv): Promise<Action> =>
  kind === 'delete' ? buildDelete(input.paths, env) : buildConfig({ agent: input.agent, set: input.set, unset: input.unset, restart: input.restart }, env)

async function postCard(home: string, p: Proposal, decision: Decision, now: number): Promise<ChatMessage> {
  const card: ChatMessage = { direction: 'out', text: decisionText(decision), ts: new Date(now).toISOString(), id: p.card, decision, maintainerProposal: p.id }
  await appendThreadLine(home, p.bot, p.thread, card)
  return card
}

const newProposal = (input: ProposeInput, thread: string, base: Omit<Proposal, 'id' | 'bot' | 'thread' | 'card' | 'at' | 'state'>, now: number): Proposal => ({
  id: `p-${randomBytes(4).toString('hex')}`, bot: input.bot, thread, card: randomBytes(4).toString('hex'), at: now, state: 'open', ...base,
})

/** Saves an open proposal and posts its Yes/No card. */
async function openCard(home: string, input: ProposeInput, thread: string, base: Omit<Proposal, 'id' | 'bot' | 'thread' | 'card' | 'at' | 'state'>, now: number): Promise<{ proposal: Proposal; card: ChatMessage }> {
  const proposal = newProposal(input, thread, base, now)
  const decision = proposalDecision(base.question, base.why)
  await saveProposals(home, [...readProposals(home), proposal])
  return { proposal, card: await postCard(home, proposal, decision, now) }
}

function settingsChange(home: string, input: ProposeInput): { patch: DefaultsPatch; before: DefaultsPatch } {
  const checked = checkProposedPatch(input.set)
  if ('error' in checked) throw new ProposalError(checked.error)
  const before = pick(readDefaults(home), checked.patch)
  if (same(before, checked.patch)) throw new ProposalError('that is already how this computer is set', 409)
  return { patch: checked.patch, before }
}

/** Saves the proposal and posts its card. Throws ProposalError with what is wrong. */
export function propose(home: string, input: ProposeInput, now = Date.now()): Promise<{ proposal: Proposal; card: ChatMessage }> {
  return locked(async () => {
    const thread = cleanThread(input)
    const why = cleanWhy(input)
    const kind = kindOf(input)
    if (kind === 'settings') {
      const { patch, before } = settingsChange(home, input)
      return openCard(home, input, thread, { patch, before, question: changeText(patch), why }, now)
    }
    const action = await buildAction(kind, input, envOf(home, input, now))
    return openCard(home, input, thread, { kind, action, patch: {}, before: {}, question: actionText(action), why }, now)
  })
}

/** What the receipt says, in one line the card can hold. */
export function receiptText(a: Action, note = ''): string {
  const text = a.kind === 'delete'
    ? `Moved ${a.items.length === 1 ? '1 item' : `${a.items.length} items`} to the trash (kept ${TRASH_DAYS} days, frees ${sizeWords(a.freed ?? a.total)} when emptied): ${a.items.map(i => i.real).join(', ')}`
    : actionText(a).replace(/\?$/, '').replace(/^For /, 'Changed ') + (note ? `. ${note}` : '')
  return (text.length > 190 ? text.slice(0, 189) + '…' : text) + '. Undo?'
}

/** Has the owner turned on "Act on its own" for this Host? Off when unreadable. */
export function actsEnabled(home: string, bot: string): boolean {
  try { return actsOnItsOwn(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), bot), 'utf8'))) } catch { return false } // unreadable env file: ask
}

const askedWhy = (reason: string, why: string): string => {
  const t = `Asking first: ${reason}. ${why}`.trim()
  return t.length > MAX_CONTEXT ? t.slice(0, MAX_CONTEXT - 1) + '…' : t
}

export interface DoResult { proposal: Proposal; card: ChatMessage; done: boolean; /** Why it asked instead of acting. */ asked?: string; receipt?: string }

/**
 * `do`: when every rule passes, applies the change AT ONCE and posts a receipt card (Undo / Fine); a
 * rule that refuses it for `do`, or `ask`, posts the Yes/No card as `propose` does. A change that is
 * refused outright (a forbidden path, a secret key) throws, as it does for `propose`.
 */
export async function doNow(home: string, input: ProposeInput, now = Date.now()): Promise<DoResult> {
  // "Act on its own" is off unless the owner turned it on: then `do` is `propose`.
  if (!actsEnabled(home, input.bot)) {
    const { proposal, card } = await propose(home, input, now)
    return { proposal, card, done: false, asked: 'you have not turned on "Act on its own" for the Host' }
  }
  return locked(async () => {
    const thread = cleanThread(input)
    const why = cleanWhy(input)
    const kind = kindOf(input)
    const env = envOf(home, input, now)
    let action: Action | undefined
    let patch: DefaultsPatch = {}
    let before: DefaultsPatch = {}
    let reason: string | null
    if (kind === 'settings') {
      ({ patch, before } = settingsChange(home, input))
      reason = input.ask === true ? 'marked to ask first' : similarRefusal(home, { kind: 'settings', keys: Object.keys(patch) })
      if (reason) return { ...(await openCard(home, input, thread, { patch, before, question: changeText(patch), why: askedWhy(reason, why) }, now)), done: false, asked: reason }
    } else {
      action = await buildAction(kind, input, env)
      reason = input.ask === true ? 'marked to ask first' : askInstead(home, action)
      if (reason) return { ...(await openCard(home, input, thread, { kind, action, patch: {}, before: {}, question: actionText(action), why: askedWhy(reason, why) }, now)), done: false, asked: reason }
    }
    // Every rule passed: apply now.
    const id = `p-${randomBytes(4).toString('hex')}`
    let question: string
    if (!action) {
      await writeDefaults(home, patch)
      question = changeText(patch).replace(/^Change this computer's default /, 'Changed this computer\'s default ').replace(/\?$/, '. Undo?')
    } else {
      let note = ''
      if (action.kind === 'delete') {
        action = await applyDelete(action, id, env)
        await sweepTrash(home, now).catch(() => {})
      } else note = await applyConfig(action, env)
      question = receiptText(action, note)
    }
    const decision = proposalDecision(question, why, [UNDO, FINE])
    const proposal: Proposal = { ...newProposal(input, thread, { kind, ...(action ? { action } : {}), patch, before, question, why, auto: true }, now), id, state: 'applied', settledAt: now }
    await saveProposals(home, [...readProposals(home), proposal])
    await appendDecision(home, {
      id, kind, event: 'applied', how: 'auto', why,
      ...(action ? decisionSubject(action) : { keys: Object.keys(patch) }), ...(action?.kind === 'delete' ? { freed: action.freed } : {}),
    }, now)
    return { proposal, card: await postCard(home, proposal, decision, now), done: true, receipt: question }
  })
}

// ---- the tap -------------------------------------------------------------------------

/**
 * Who may answer a proposal: who may change the Settings page (requireFull, and a session at Full),
 * never another computer or a person; with sign-in on, only a signed-in Full or Owner session, so the
 * Host and other programs on this computer cannot say yes. Null = allowed.
 */
export function proposalAnswerRefusal(ctx: RouteCtx): Response | null {
  if (ctx.via === 'host') return no('a settings change is answered on this computer\'s own dashboard', 403)
  if (ctx.scope === 'member' || ctx.person) return no('only the owner can answer this', 403)
  return requireFull(ctx.access) ?? (ctx.signIn === true ? requireFullDevice(ctx) : requireFullScope(ctx))
}

/** The proposal a card line carries, or null when it is an ordinary card. */
export async function proposalCard(home: string, bot: string, thread: string, card: unknown): Promise<ChatMessage | null> {
  if (typeof card !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(card)) return null
  const line = await findThreadMessage(home, bot, thread, card)
  return line && line.direction === 'out' && typeof line.maintainerProposal === 'string' ? line : null
}

export interface Settled { proposal: Proposal; applied: boolean; /** Undone (a receipt's Undo). */ undone?: boolean; /** What the daemon did, to say in the thread. */ report?: string }

/** The question a record reads as, from what it will do: the card must say the same. Null = no such change. */
function questionOf(p: Proposal): string | null {
  const kind = p.kind ?? 'settings'
  if (p.auto) return p.question
  if (kind === 'settings') {
    const checked = checkProposedPatch(p.patch)
    return 'error' in checked ? null : changeText(checked.patch)
  }
  return p.action && p.action.kind === kind ? actionText(p.action) : null
}

const refresh = <T>(fn: () => Promise<T>): Promise<T> => fn().catch(e => { throw e instanceof ActionError ? e : new ProposalError(e instanceof Error ? e.message : String(e), 500) })

/**
 * The owner's answer to a proposal's card. `answer` appends the tap (chat.ts answerCard: refused when
 * the card is already answered). Everything is checked before it, and again inside the lock.
 * A receipt (`do`) is answered with 0 = Undo, 1 = Fine.
 */
export function settleProposal(home: string, bot: string, threadId: string, line: ChatMessage, choice: unknown, answer: () => Promise<unknown>, now = Date.now(), envIn: Partial<ActionEnv> = {}): Promise<Settled> {
  return locked(async () => {
    const thread = sanitizeId(threadId)
    const env: ActionEnv = { home, now, ...envIn }
    const list = readProposals(home)
    const p = list.find(x => x.id === line.maintainerProposal)
    if (!p) throw new ProposalError('there is no such proposal', 404)
    // The card must be the proposal's own: the same agent, thread and card, reading as the record says.
    if (p.bot !== bot || p.thread !== thread || p.card !== line.id) throw new ProposalError('this card is not the proposal it names', 409)
    const receipt = p.auto === true
    if (receipt ? p.state === 'undone' || p.reviewed : p.state !== 'open') throw new ProposalError(`this proposal is already ${p.state === 'applied' && p.reviewed ? p.reviewed : p.state}`, 409)
    // A question is open for a day; a receipt's Undo stays until what it undoes is gone (the trash is emptied after 7 days).
    if (!receipt && (now - p.at > PROPOSAL_TTL_MS || now < p.at)) throw new ProposalError('this proposal has expired; ask the Host again', 409)
    const question = questionOf(p)
    if (question === null) throw new ProposalError('this proposal cannot be applied: it no longer reads as a change the Host may make', 409)
    // Word for word, both as the page draws it (the decision) and as text: what the owner saw is what is applied.
    const want = proposalDecision(question, p.why, receipt ? [UNDO, FINE] : [YES, NO])
    if (question !== p.question || line.text !== decisionText(want) || JSON.stringify(parseDecision(line.decision)) !== JSON.stringify(want)) throw new ProposalError('the card does not match the saved proposal', 409)
    if (typeof choice !== 'number' || (choice !== 0 && choice !== 1)) throw new ProposalError('choice is 0 (yes) or 1 (no)')
    const yes = choice === 0
    const kind = p.kind ?? 'settings'
    const subject = p.action ? decisionSubject(p.action) : { keys: Object.keys(p.patch) }
    const save = async (settled: Proposal) => saveProposals(home, list.map(x => (x.id === p.id ? settled : x)))

    if (receipt) {
      if (!yes) { // Fine: kept
        await answer()
        const settled: Proposal = { ...p, reviewed: 'kept' }
        await save(settled)
        await appendDecision(home, { id: p.id, kind, event: 'kept', how: 'tap', ...subject }, now)
        return { proposal: settled, applied: true }
      }
      // Undo: checked before the tap is recorded.
      let partly: { action: DeleteAction; report: string } | null = null
      if (p.action?.kind === 'delete') {
        const r = await refresh(() => undoDelete(p.action as DeleteAction, env))
        if (r.failed.length) {
          if (!r.restored.length) throw new ProposalError(`nothing could be put back: ${r.failed.map(f => f.why).join('; ')}`, 409)
          partly = { action: { ...(p.action as DeleteAction), items: r.failed.map(f => f.item) }, report: `Put back ${r.restored.length} of ${r.restored.length + r.failed.length}. Still in the trash: ${r.failed.map(f => `${f.item.real} (${f.why})`).join('; ')}. Undo again to retry those.` }
        }
      } else if (p.action?.kind === 'agent-config') await refresh(() => undoConfig(p.action as ConfigAction, env))
      else await writeDefaults(home, p.before)
      if (partly) {
        // Not answered: the receipt stays, naming only what is left in the trash, so a later Undo retries just those.
        const left: Proposal = { ...p, action: partly.action }
        await save(left)
        await appendDecision(home, { id: p.id, kind, event: 'undone', how: 'tap', paths: partly.action.items.map(i => i.real), why: 'partly: some items could not be put back' }, now)
        return { proposal: left, applied: true, report: partly.report }
      }
      await answer()
      const settled: Proposal = { ...p, state: 'undone', reviewed: 'undone', settledAt: now }
      await save(settled)
      await appendDecision(home, { id: p.id, kind, event: 'undone', how: 'tap', ...subject }, now)
      return { proposal: settled, applied: false, undone: true, report: 'Undone: it is back as it was.' }
    }

    let report: string | undefined
    let action = p.action
    if (yes) {
      if (kind === 'settings') {
        const checked = checkProposedPatch(p.patch) as { patch: DefaultsPatch }
        if (!same(pick(readDefaults(home), checked.patch), p.before)) throw new ProposalError('those settings changed since this was proposed; ask the Host again', 409)
      } else if (action?.kind === 'delete') await refresh(() => checkDeleteFresh(action as DeleteAction, env))
      else if (action?.kind === 'agent-config') await refresh(() => checkConfigFresh(action as ConfigAction, env))
    }
    await answer()
    if (yes) {
      if (kind === 'settings') await writeDefaults(home, (checkProposedPatch(p.patch) as { patch: DefaultsPatch }).patch)
      else if (action?.kind === 'delete') {
        action = await refresh(() => applyDelete(action as DeleteAction, p.id, env))
        report = receiptText(action).replace(/\. Undo\?$/, '.')
      } else if (action?.kind === 'agent-config') {
        report = `${actionText(action).replace(/\?$/, '').replace(/^For /, 'Changed ')}. ${await refresh(() => applyConfig(action as ConfigAction, env))}`
      }
    }
    const settled: Proposal = { ...p, ...(action ? { action } : {}), state: yes ? 'applied' : 'declined', settledAt: now }
    await save(settled)
    await appendDecision(home, { id: p.id, kind, event: yes ? 'applied' : 'declined', how: 'tap', ...subject, why: p.why, ...(action?.kind === 'delete' && yes ? { freed: action.freed } : {}) }, now)
    return { proposal: settled, applied: yes, ...(report ? { report } : {}) }
  })
}
