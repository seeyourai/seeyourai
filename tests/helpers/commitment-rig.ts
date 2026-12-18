// The test rig of the commitments due check (tests/commitment-due*.test.ts, tests/commitment-noise.test.ts): pure
// cards and agents for the planner, and a temp home of real files (agents, boards, chats) for the tick. Invented
// names only.

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from '../tmp'
import { planNudges, type DueAgent, type DueCard, type PlanInput, type Verified } from '../../src/lib/bot/commitment-due.ts'
import { nudgeEntry } from '../../src/lib/bot/commitment-model.ts'
import type { AlertClock } from '../../src/lib/claude/auth-health.ts'
import { commitmentTick, type CommitmentTickDeps } from '../../src/commands/commitment-tick.ts'
import { changeBoard } from '../../src/lib/bot/board.ts'
import { resolveBotContext, type BotContext } from '../../src/lib/bot/config.ts'
import type { PeopleHere } from '../../src/lib/bot/commitment-owner.ts'

export const NEVER_QUIET: AlertClock = { timeZone: 'Etc/UTC', quietStartMin: 0, quietEndMin: 0 }
export const UTC: AlertClock = { timeZone: 'Etc/UTC', quietStartMin: 22 * 60, quietEndMin: 7 * 60 }
export const at = (s: string) => new Date(s)
export const OWNER = 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa'
export const MEMBER = 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb'
export const PEOPLE: PeopleHere = { soloOwner: false, ownerRecord: true }

let n = 0
export function card(o: Partial<DueCard> = {}): DueCard {
  n++
  return { board: 'b-help', id: `HELP-${n}`, title: 'Book the electrician', status: 'To Do', statuses: ['To Do', 'In Progress', 'Done'], labels: ['commitment'], assignee: ['@human'], due: '2026-12-11', source: `web chat main, message m${n}, 2026-12-05 10:00`, nudges: [], ...o }
}
export const agent = (name: string, o: Partial<DueAgent> = {}): DueAgent => ({ name, board: `b-${name.slice(0, 4)}`, allowed: true, ready: true, ...o })
export const HELPER = agent('helperbot', { board: 'b-help' })
export const okFor = (agents: readonly DueAgent[]) => (c: DueCard): Verified => ({ ok: true, agent: agents.find(a => a.board === c.board)!.name, said: at('2026-12-05T10:00:00Z'), quote: `next I have to ${c.title.toLowerCase()}`, thread: 'main' })
export function plan(o: Partial<PlanInput> & { now: Date }) {
  const agents = o.agents ?? [HELPER]
  return planNudges({ clock: NEVER_QUIET, cards: [], ledger: [], verify: okFor(agents), ...o, agents })
}
export const asked = (when: string, due: string, kind: 'first' | 'again' = 'first') => nudgeEntry({ at: at(when), due, kind })
export const ownerLine = (id: string, text: string, ts: string) => ({ id, direction: 'in', text, ts, via: 'this computer', auth: 'passkey', person_id: OWNER, role: 'owner', level: 'owner' })
export const soloLine = (id: string, text: string, ts: string) => ({ id, direction: 'in', text, ts, via: 'this computer', auth: 'password', level: 'owner' })

export interface Rig {
  home: string
  ctx: (name: string) => Promise<BotContext>
  dir: (name: string) => string
  /** Makes a commitment card the way `board commit` does, from message `id` of `name`'s chat. */
  commit: (name: string, id: string, title: string, due: string, o?: { who?: 'you' | 'agent'; line?: Record<string, unknown> }) => Promise<string>
  cardFile: (name: string, id: string) => Promise<string>
  cardText: (name: string, id: string) => Promise<string>
  /** One pass of the due check; what it typed, as `<agent>: <prompt>`. */
  tick: (now: Date | (() => Date), o?: Partial<CommitmentTickDeps> & { names?: string[] }) => Promise<string[]>
  logs: string[]
}

export async function rig(names: string[], fn: (r: Rig) => Promise<void>, envs: Record<string, string> = {}): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-due-'))
  try {
    await mkdir(join(home, 'bots'), { recursive: true })
    for (const name of names) {
      await mkdir(join(home, 'folders', name), { recursive: true })
      await writeFile(join(home, 'bots', `${name}.env`), `BOT_DIR=${join(home, 'folders', name)}\nBOT_CMD=true\n${envs[name] ?? ''}`)
      await mkdir(join(home, 'channels', name, 'web', 'threads'), { recursive: true })
    }
    const dir = (name: string) => join(home, 'folders', name)
    const ctx = (name: string) => resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: join(home, 'bots', `${name}.env`), botNameOverride: name, env: { SEEYOURAI_HOME: home } })
    const logs: string[] = []
    const commit: Rig['commit'] = async (name, id, title, due, o = {}) => {
      const ts = '2026-11-20T10:00:00.000Z' // three weeks before the ticks: the age limit of making one does not apply when due
      const text = `The shed is built. Next I have to ${title.toLowerCase()}.`
      await writeFile(join(home, 'channels', name, 'web', 'threads', 'main.jsonl'), `${JSON.stringify({ ...ownerLine(id, text, ts), ...(o.line ?? {}) })}\n`, { flag: 'a' })
      const r = await changeBoard(dir(name), { action: 'commit', title, who: o.who ?? 'you', agent: name, due, msg: { thread: 'main', id, ts, text } }, at('2026-11-20T10:05:00Z'), `@${name}`, { bot: name, by: 'bot', timeZone: 'Etc/UTC' })
      return r.id!
    }
    const cardFile: Rig['cardFile'] = async (name, id) => {
      const tasks = join(dir(name), 'backlog', 'tasks')
      return join(tasks, (await readdir(tasks)).find(x => x.toLowerCase().startsWith(`${id.toLowerCase()} `))!)
    }
    const cardText: Rig['cardText'] = async (name, id) => readFile(await cardFile(name, id), 'utf8')
    const tick: Rig['tick'] = async (now, o = {}) => {
      const prompts: string[] = []
      const agents = await Promise.all((o.names ?? names).map(ctx))
      await commitmentTick({
        home, agents, now, log: async (l: string) => { logs.push(l) }, clock: NEVER_QUIET, people: async () => PEOPLE,
        ready: async () => true, canType: async () => true, cannotAnswer: async () => null, deliver: async (c, p) => { prompts.push(`${c.botName}: ${p}`); return true },
        ...o,
      })
      return prompts
    }
    await fn({ home, ctx, dir, commit, cardFile, cardText, tick, logs })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
