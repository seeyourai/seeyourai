// A Maintainer's proposed settings change, and the owner's tap that applies it (docs/MAINTAINER.md).
//
// PROPOSE. `seeyourai maintainer propose` → POST /api/maintainer/propose (maintainer-routes.ts). The
// change is checked with the Settings page's own parser (parseDefaultsPatch); turning permission
// checks off is never proposed. The proposal is saved in `<home>/maintainer-proposals.json` and a
// Yes/No decision card (lib/channels/chat-decision.ts) is posted in the Maintainer's thread, its line
// carrying `maintainerProposal: <id>`.
//
// TAP. A tap on that card comes through the chat answer route (chat-routes.ts), which asks
// proposalAnswerRefusal first: the Settings page's rights, and with sign-in on a signed-in Full or
// Owner session, so neither the Maintainer nor another program here can say yes. settleProposal then
// refuses a card that is not the proposal's own, a record whose change no longer reads as the card
// does, an expired (24 hours), stale or settled proposal; appends the tap; and on Yes writes the
// change with the Settings page's own writeDefaults, checked again inside the lock. No closes it.

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { checkDecision, decisionText, MAX_CONTEXT, parseDecision, type Decision } from '../lib/channels/chat-decision.ts'
import { sanitizeId } from '../lib/channels/thread-id.ts'
import { parseDefaultsPatch, type DefaultsPatch, type InstallDefaults } from '../lib/bot/install-defaults.ts'
import { appendThreadLine, findThreadMessage, type ChatMessage } from './chat.ts'
import { readDefaults, writeDefaults } from './install-defaults.ts'
import { no, requireFull, requireFullDevice, requireFullScope, type RouteCtx } from './route-kit.ts'

export const PROPOSALS_FILE = 'maintainer-proposals.json'
export const PROPOSAL_TTL_MS = 24 * 60 * 60_000
const KEEP = 100
export const YES = 'Yes, change it'
export const NO = 'No'

export type ProposalState = 'open' | 'applied' | 'declined'

export interface Proposal {
  id: string
  /** The Maintainer, and the thread and card the proposal was posted as. */
  bot: string
  thread: string
  card: string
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

export class ProposalError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

const LABEL: Record<keyof InstallDefaults, string> = {
  model: 'model', effort: 'effort', permissionMode: 'permission mode', remoteControl: 'Remote Control',
  startAtLogin: 'start at login', stopAccountSync: 'stop account sync', dreaming: 'dreaming',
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
  if ('permissionMode' in parsed.patch && parsed.patch.permissionMode !== 'auto') {
    return { error: 'the Maintainer may only propose the permission mode auto; skipping permission checks is turned on by the owner in Settings' }
  }
  return parsed
}

const pick = (d: InstallDefaults, patch: DefaultsPatch): DefaultsPatch =>
  Object.fromEntries(Object.keys(patch).map(k => [k, d[k as keyof InstallDefaults]])) as DefaultsPatch
const same = (a: DefaultsPatch, b: DefaultsPatch): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])

/** The card a proposal is: its question, why, Yes and No. */
export function proposalDecision(question: string, why: string): Decision {
  const c = checkDecision({ question, context: why || undefined, choices: [YES, NO] })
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

export interface ProposeInput { bot: string; thread: unknown; set: unknown; why: unknown }

/** Saves the proposal and posts its card. Throws ProposalError with what is wrong. */
export function propose(home: string, input: ProposeInput, now = Date.now()): Promise<{ proposal: Proposal; card: ChatMessage }> {
  return locked(async () => {
    if (typeof input.thread !== 'string' || !input.thread.trim()) throw new ProposalError('thread: the chat thread to ask in')
    const thread = sanitizeId(input.thread.trim())
    const why = typeof input.why === 'string' ? input.why.replace(/\s+/g, ' ').trim() : ''
    if (why.length > MAX_CONTEXT) throw new ProposalError(`why is ${why.length} characters; at most ${MAX_CONTEXT}`)
    const checked = checkProposedPatch(input.set)
    if ('error' in checked) throw new ProposalError(checked.error)
    const before = pick(readDefaults(home), checked.patch)
    if (same(before, checked.patch)) throw new ProposalError('that is already how this computer is set', 409)
    const question = changeText(checked.patch)
    const decision = proposalDecision(question, why)
    const proposal: Proposal = {
      id: `p-${randomBytes(4).toString('hex')}`, bot: input.bot, thread, card: randomBytes(4).toString('hex'),
      patch: checked.patch, before, question, why, at: now, state: 'open',
    }
    await saveProposals(home, [...readProposals(home), proposal])
    const card: ChatMessage = { direction: 'out', text: decisionText(decision), ts: new Date(now).toISOString(), id: proposal.card, decision, maintainerProposal: proposal.id }
    await appendThreadLine(home, input.bot, thread, card)
    return { proposal, card }
  })
}

// ---- the tap -------------------------------------------------------------------------

/**
 * Who may answer a proposal: who may change the Settings page (requireFull, and a session at Full),
 * never another computer or a person; with sign-in on, only a signed-in Full or Owner session, so the
 * Maintainer and other programs on this computer cannot say yes. Null = allowed.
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

export interface Settled { proposal: Proposal; applied: boolean }

/**
 * The owner's answer to a proposal's card. `answer` appends the tap (chat.ts answerCard: refused when
 * the card is already answered). Everything is checked before it, and again inside the lock.
 */
export function settleProposal(home: string, bot: string, threadId: string, line: ChatMessage, choice: unknown, answer: () => Promise<unknown>, now = Date.now()): Promise<Settled> {
  return locked(async () => {
    const thread = sanitizeId(threadId)
    const list = readProposals(home)
    const p = list.find(x => x.id === line.maintainerProposal)
    if (!p) throw new ProposalError('there is no such proposal', 404)
    // The card must be the proposal's own: the same agent, thread and card, reading as the record says.
    if (p.bot !== bot || p.thread !== thread || p.card !== line.id) throw new ProposalError('this card is not the proposal it names', 409)
    if (p.state !== 'open') throw new ProposalError(`this proposal is already ${p.state}`, 409)
    if (now - p.at > PROPOSAL_TTL_MS || now < p.at) throw new ProposalError('this proposal has expired; ask the Maintainer again', 409)
    const checked = checkProposedPatch(p.patch)
    if ('error' in checked) throw new ProposalError(`this proposal cannot be applied: ${checked.error}`, 409)
    const question = changeText(checked.patch)
    // Word for word, both as the page draws it (the decision) and as text: what the owner saw is what is applied.
    const want = proposalDecision(question, p.why)
    if (question !== p.question || line.text !== decisionText(want) || JSON.stringify(parseDecision(line.decision)) !== JSON.stringify(want)) throw new ProposalError('the card does not match the saved proposal', 409)
    if (typeof choice !== 'number' || (choice !== 0 && choice !== 1)) throw new ProposalError('choice is 0 (yes) or 1 (no)')
    const yes = choice === 0
    if (yes && !same(pick(readDefaults(home), checked.patch), p.before)) throw new ProposalError('those settings changed since this was proposed; ask the Maintainer again', 409)
    await answer()
    if (yes) await writeDefaults(home, checked.patch)
    const settled: Proposal = { ...p, state: yes ? 'applied' : 'declined', settledAt: now }
    await saveProposals(home, list.map(x => (x.id === p.id ? settled : x)))
    return { proposal: settled, applied: yes }
  })
}
