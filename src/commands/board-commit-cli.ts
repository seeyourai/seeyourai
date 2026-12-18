// `seeyourai board commit | snooze | drop | quiet` (docs/design/commitments-and-goals.md, part 1): the verbs of a
// commitment card, kept out of board-cli.ts, which only routes them here.
//
//   commit "<what>" --who you|agent --due <date> --from <message id> [--thread T]
//                                       track something the owner said they would do (you), or the agent promised (agent)
//   snooze <id> --until <date>           move its date later
//   drop <id> [--why "<reason>"]         close it as dropped: a real outcome, with a note, never made again from that message
//   quiet <id>                           stop asking about it; the card stays open
//
// Who may commit, checked here by code (never by the prompt):
//   - not a job or a clone (SEEYOURAI_JOB, SEEYOURAI_INSTANCE), not a locked-down agent, not one with BOT_COMMITMENTS=off;
//   - an agent only on its own board (BOT_NAME is the board's agent);
//   - and only from a message the owner wrote in THIS agent's dashboard chat in the last 7 days (lib/bot/commitment-owner.ts).
// The same caller check (not a job or a clone, only this agent on its own board, not locked down, not turned off)
// holds for snooze, drop and quiet, and for done, move and edit on a commitment card (the writer refuses those, on the
// card it found: lib/bot/board.ts commitmentGuard). A note is still allowed.

import { readFile } from 'node:fs/promises'
import { botEnvPath, botsDirOf, type BotRef } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { authDir, loadAuth } from '../lib/access/auth-store.ts'
import { checkOwnerMessage, type PeopleHere } from '../lib/bot/commitment-owner.ts'
import { ownerPerson } from '../lib/access/people.ts'
import { DUE_HELP, dueWords } from '../lib/bot/commitment-model.ts'
import { alertClock } from '../lib/claude/auth-health.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import type { Board, BoardAction, BoardChange } from '../lib/bot/board.ts'
import { threadsDir } from './chat.ts'

export const COMMITMENT_VERBS = ['commit', 'snooze', 'drop', 'quiet'] as const
export type CommitmentVerb = (typeof COMMITMENT_VERBS)[number]
/** The value flags each verb takes (besides --bot). */
export const COMMITMENT_FLAGS: Record<CommitmentVerb, string[]> = { commit: ['who', 'due', 'from', 'thread'], snooze: ['until'], drop: ['why', 'reason'], quiet: [] }

export class CommitRefusal extends Error {}

export interface CommitCtx {
  home: string
  env: Record<string, string | undefined>
  now: () => Date
  bot: BotRef
  board: Board
  /** The positional arguments after the verb. */
  pos: string[]
  /** One value flag, or undefined. */
  one: (name: string) => string | undefined
  act: (a: BoardAction) => Promise<BoardChange>
  /** Who has a person record on this computer; the default reads the sign-in file. */
  people?: () => Promise<PeopleHere>
}

/**
 * Who has a person record here: no member people (only the owner signs in to its dashboard), and whether the owner
 * has a record, with when each was made, so the due check judges a message by the people here when it was written
 * (commitment-owner.ts peopleAt; `board commit` uses the members as they are now). A record with no readable time
 * counts as always there. Fails closed: an unreadable sign-in file counts as members and an owner record, always
 * (nothing without a person counts).
 */
export async function peopleOf(home: string): Promise<PeopleHere> {
  const auth = await loadAuth(authDir(home))
  if (auth.damaged) return { soloOwner: false, ownerRecord: true }
  const since = (p: { createdAt?: unknown }) => (typeof p.createdAt === 'number' && Number.isFinite(p.createdAt) ? p.createdAt : -Infinity)
  const members = Object.values(auth.people ?? {}).filter(p => p.role === 'member')
  const owner = ownerPerson(auth)
  return { soloOwner: !members.length, ownerRecord: owner !== undefined, ...(owner ? { ownerSince: since(owner) } : {}), membersSince: members.map(since) }
}

/** Why this session may not change commitments at all, or null. */
export function commitmentSessionRefusal(env: Record<string, string | undefined>): string | null {
  if (env.SEEYOURAI_JOB || env.SEEYOURAI_INSTANCE) return 'a job or a clone may not make or change commitments; the agent it works for does, from the owner\'s own message'
  return null
}

/** Why this agent may not make commitments, from its declaration, or null. Fails closed: an unreadable declaration refuses. */
export async function commitAgentRefusal(home: string, bot: string, env: Record<string, string | undefined>): Promise<string | null> {
  const caller = env.BOT_NAME?.trim()
  if (caller && caller.toLowerCase() !== bot.toLowerCase()) return `an agent makes commitments only on its own board, from its own chat (${caller} is not ${bot})`
  let raw: Record<string, string>
  try { raw = parseEnvFile(await readFile(botEnvPath(botsDirOf(home), bot), 'utf8')) } catch { return `${bot} has no declaration here to check it may make commitments` }
  if ((raw.BOT_COMMITMENTS ?? '').trim().toLowerCase() === 'off') return `commitments are turned off for ${bot} (BOT_COMMITMENTS=off)`
  if (isRestrictedBot(raw, raw.BOT_CMD || 'claude')) return `${bot} is locked down: it does not make commitments`
  return null
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export async function runCommitmentVerb(verb: CommitmentVerb, c: CommitCtx): Promise<string> {
  const session = commitmentSessionRefusal(c.env)
  if (session) throw new CommitRefusal(session)
  // Every verb: only this agent, on its own board, not locked down, not turned off.
  const agentNo = await commitAgentRefusal(c.home, c.bot.name, c.env)
  if (agentNo) throw new CommitRefusal(agentNo)
  const extra = (n: number) => { if (c.pos.length > n) throw new CommitRefusal(`too many arguments for '${verb}'`) }
  const idOf = () => {
    if (!c.pos[0]) throw new CommitRefusal(`which card? seeyourai board ${verb} <id>`)
    return c.pos[0]
  }
  switch (verb) {
    case 'commit': {
      extra(1)
      const title = c.pos[0]?.trim()
      if (!title) throw new CommitRefusal('what is it? seeyourai board commit "<what>" --who you|agent --due <date> --from <message id>')
      const who = c.one('who')?.trim().toLowerCase()
      if (who !== 'you' && who !== 'agent') throw new CommitRefusal('--who you (the owner said they would do it) or --who agent (you promised it)')
      const due = c.one('due')
      if (!due) throw new CommitRefusal(`--due is needed: ${DUE_HELP}. With no date said, pick one you can defend and say why on the card`)
      // The owner's record as when the message was written; the members as they are NOW: one removed and added again
      // must not let an old line through as the owner's own (the due check judges both as of the message).
      const { membersSince: _now, ...people } = await (c.people ?? (() => peopleOf(c.home)))()
      const check = checkOwnerMessage({ threadsDir: threadsDir(c.home, c.bot.name), from: c.one('from'), thread: c.one('thread'), now: c.now(), ...people })
      if (!check.ok) throw new CommitRefusal(`not made: ${check.why}`)
      const r = await c.act({ action: 'commit', title, who, agent: c.bot.name, due, msg: { thread: check.msg.thread, id: check.msg.id, ts: check.msg.ts.toISOString(), text: check.msg.text, ...(check.msg.chose ? { chose: true } : {}) } })
      const card = r.board.tasks.find(t => t.id === r.id)
      const words = dueWords(card?.due, c.now(), alertClock(loadGlobalConfig(c.home)).timeZone)?.text ?? `due ${card?.due ?? due}`
      if (r.existing) return `${r.id} already tracks that, from the same message (${words}). Nothing new was made.`
      return `${capital(r.summary)}.\nTell the owner in one line (${words}), so they can change or drop it: seeyourai board snooze ${r.id} --until <date>, or drop ${r.id}.`
    }
    case 'snooze': {
      extra(1)
      const id = idOf()
      const until = c.one('until')
      if (!until) throw new CommitRefusal(`--until is needed: ${DUE_HELP}`)
      const r = await c.act({ action: 'snooze', id, until })
      return r.summary ? capital(r.summary) : `${id} is already due then.`
    }
    case 'drop': {
      extra(1)
      const id = idOf()
      const why = (c.one('why') ?? c.one('reason'))?.trim()
      return capital((await c.act({ action: 'drop', id, ...(why ? { why } : {}) })).summary)
    }
    case 'quiet': {
      extra(1)
      const id = idOf()
      const r = await c.act({ action: 'quiet', id })
      return r.summary ? capital(r.summary) : `${id} is already quiet: no reminders.`
    }
  }
}
