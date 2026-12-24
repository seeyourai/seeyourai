// The owner talks to this computer's Steward from the PRIMARY's dashboard (docs/STEWARD.md#from-your-primary). This is the
// worker's end: what its own connection to the primary (src/workers/steward-loop.ts) may ask of the Steward here.
//
// WHO. The primary checked that it is its owner's own signed-in session. This computer checks what it can: only the enrolled
// primary's pinned connection calls this, only while that primary marks this computer trusted, and only while the switch here
// is on. The switch is read again for every message, so off here means refused here, whatever the primary says.
//
// WHERE. One thread of the Steward's own chat per primary, and only that thread ever goes up: what a person types to the
// Steward at this computer is never shown on the primary.
//
// The Steward knows its owner by the line's `auth` (access/sender.ts OWNER_ON_PRIMARY), which only this computer's daemon writes.

import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { OWNER_ON_PRIMARY, type Sender } from '../access/view.ts'
import { type ChatMessage, chatOf } from '../chat/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { globalConfigPath } from '../lib/core/global-config.ts'
import { ensureMaintainer, ensureSays, type EnsureDeps, hostSwitchState, setConfigLine } from './make.ts'
import { proposalCard, settleProposal } from './proposals.ts'
import { maintainerOf } from './store.ts'
import type { StewardAnswer, StewardAsk, StewardLink, StewardPort, StewardSession } from './view.ts'

/** In ~/.seeyourai/config: `off` = the primary's owner may not talk to the Steward here. Absent = on, once the primary marks this computer trusted. */
export const FROM_PRIMARY_SETTING = 'STEWARD_FROM_PRIMARY'
/** The newest messages the primary is given; older ones it asks for a page at a time. */
export const LOOK_MESSAGES = 100

/** The switch, as the owner of this computer set it. No config is on; one that cannot be read is off (loadGlobalConfig would call it empty, so on). */
export function fromPrimaryOn(home: string): boolean {
  try {
    const v = parseEnvFile(readFileSync(globalConfigPath(home), 'utf8'))[FROM_PRIMARY_SETTING] ?? ''
    return !['off', 'no', 'false', '0'].includes(v.trim().toLowerCase())
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' }
}
export const setFromPrimary = (home: string, on: boolean): Promise<void> => setConfigLine(home, FROM_PRIMARY_SETTING, on ? null : 'off')

const noteFile = (home: string): string => join(home, 'worker', 'steward-primary.json')

/** What the primary last said of itself, for the switch's words: its name, and whether it marks this computer trusted. */
export function ownerLinkNote(home: string): StewardLink | null {
  try {
    const n = JSON.parse(readFileSync(noteFile(home), 'utf8')) as Partial<StewardLink>
    return typeof n.nodeId === 'string' && typeof n.primary === 'string' ? { nodeId: n.nodeId, primary: n.primary, trusted: n.trusted === true } : null
  } catch { return null }
}

/** The thread this primary's owner writes in. By the primary's machine, so another primary joined later never sees it. */
export const ownerThread = (nodeId: string): string => `primary-${createHash('sha256').update(nodeId).digest('hex').slice(0, 10)}`

export interface StewardForPrimaryDeps {
  home: string
  /** What making the Steward needs besides the home. */
  ensure: () => Omit<EnsureDeps, 'seeyouraiHome'>
  /** Is this agent's session up, and how many tool prompts wait for a tap here? */
  status: (bot: string) => Promise<{ running: boolean; asking?: number }>
  /** This agent's session as its own Terminal page opens it. `terminal` false: its program has none (it runs on the Claude Agent SDK). Null: no such agent. */
  session: (bot: string) => Promise<(StewardSession & { running: boolean; terminal: boolean }) | null>
}

const refuse = (error: string, status: number): StewardAnswer => ({ ok: false, error, status })
const sig = (file: string): Promise<string> => stat(file).then(s => `${s.size}:${s.mtimeMs}`, () => '-')

export function stewardForPrimary(d: StewardForPrimaryDeps): StewardPort {
  const { home } = d
  const allowed = (l: StewardLink): boolean => l.trusted && fromPrimaryOn(home)
  let noted = ''
  /** Keep the primary's name and mark for the switch in Settings; written only when they change. */
  const note = async (l: StewardLink): Promise<void> => {
    const text = JSON.stringify({ nodeId: l.nodeId, primary: l.primary, trusted: l.trusted })
    if (noted === text) return
    await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
    await writeFileAtomic(noteFile(home), `${text}\n`, { mode: 0o600 })
    noted = text
  }
  const senderOf = (l: StewardLink): Sender => ({ device: `the owner, through ${l.primary}`, via: l.primary, auth: OWNER_ON_PRIMARY })

  /** The Steward's name here, made and started when there is none yet. */
  const steward = async (): Promise<{ name: string } | { error: string }> => {
    const state = hostSwitchState(home)
    if (state === 'off') return { error: 'The Steward is turned off on that computer. Turn it on there, in Settings.' }
    if (state === 'removed') return { error: 'The Steward was removed on that computer. Turn it on there, in Settings, to have it back.' }
    const there = maintainerOf(home)
    if (there) return there
    // The owner's own first message, as the welcome's hello is: the default brain folder is settled when none is chosen.
    const r = await ensureMaintainer({ seeyouraiHome: home, ...d.ensure(), settleBrain: true })
    const now = maintainerOf(home)
    return now ?? { error: r.made ? 'The Steward could not be made on that computer.' : ensureSays(r) }
  }

  const answer = async (l: StewardLink, bot: string, a: Extract<StewardAsk, { kind: 'answer' }>): Promise<StewardAnswer> => {
    const chat = chatOf(home, bot)
    const thread = ownerThread(l.nodeId)
    const tap = async () => (await chat.answer(thread, { card: a.card, choice: a.choice, sender: senderOf(l) })).id
    // Its own proposals are applied by this computer's dashboard on Yes, checked as for a tap here (host/proposals.ts). What needs a
    // fresh sign-in on this computer (bypassing checks, "Act on its own") is never a card: the Steward may not propose it.
    const proposed = await proposalCard(home, bot, thread, a.card)
    if (!proposed) return { ok: true, id: await tap() }
    let id = ''
    const settled = await settleProposal(home, bot, thread, proposed, a.choice, async () => { id = await tap() })
    if (settled.report) await chat.add(thread, { direction: 'out', text: settled.report, ts: new Date().toISOString(), id: randomBytes(4).toString('hex') } satisfies ChatMessage)
    return { ok: true, id }
  }

  return {
    stamp: async l => {
      const bot = maintainerOf(home)?.name
      const paths = bot ? chatOf(home, bot).paths : null
      return [bot ?? '', l.trusted, l.primary, await sig(globalConfigPath(home)), ...(paths ? [await sig(paths.thread(ownerThread(l.nodeId))), await sig(join(paths.dir, 'receipts.jsonl'))] : [])].join('|')
    },
    look: async l => {
      await note(l).catch(() => {})
      if (!allowed(l)) return { state: { allowed: false, made: false, running: false }, messages: [], more: false }
      const bot = maintainerOf(home)?.name
      if (!bot) return { state: { allowed: true, made: false, running: false }, messages: [], more: false }
      const [page, s] = await Promise.all([
        chatOf(home, bot).page(ownerThread(l.nodeId), { limit: LOOK_MESSAGES }),
        d.status(bot).catch(() => ({ running: false, asking: 0 })),
      ])
      return { state: { allowed: true, made: true, running: s.running, ...(s.asking ? { asking: s.asking } : {}) }, messages: page.messages, more: page.hasMore }
    },
    ask: async (l, a) => {
      await note(l).catch(() => {})
      if (!l.trusted) return refuse('Your primary has not marked that computer trusted.', 403)
      if (!fromPrimaryOn(home)) return refuse('Talking to this Steward from the primary is turned off on that computer (its Settings, Steward).', 403)
      try {
        if (a.kind === 'send') {
          const s = await steward()
          if ('error' in s) return refuse(s.error, 409)
          const rec = await chatOf(home, s.name).hear(ownerThread(l.nodeId), a.text, { sender: senderOf(l), replyTo: a.replyTo })
          return { ok: true, id: rec.id }
        }
        const bot = maintainerOf(home)?.name
        if (!bot) return refuse('That computer has no Steward yet.', 404)
        if (a.kind === 'answer') return await answer(l, bot, a)
        const page = await chatOf(home, bot).page(ownerThread(l.nodeId), { before: a.before, limit: a.limit })
        return { ok: true, messages: page.messages, hasMore: page.hasMore }
      } catch (e) {
        // A refused tap (answered already, expired, changed since) says so in its own words, with its own status.
        const status = (e as { status?: unknown } | null)?.status
        return refuse(e instanceof Error ? e.message : String(e), typeof status === 'number' && status >= 400 && status < 600 ? status : 500)
      }
    },
    // The same two that let its chat through: the mark there, and the switch here.
    terminalAllowed: trusted => !trusted ? 'steward_untrusted' : !fromPrimaryOn(home) ? 'steward_off' : true,
    terminal: async () => {
      const bot = maintainerOf(home)?.name
      const s = bot ? await d.session(bot) : null
      if (!s) return 'steward_none'
      if (!s.running) return 'steward_stopped'
      return s.terminal ? { session: s.session, asleep: s.asleep } : 'steward_no_terminal'
    },
  }
}
