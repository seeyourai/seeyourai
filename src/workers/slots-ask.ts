// An agent changes how many jobs a computer runs at once, because its owner asked it to (docs/WORKERS.md "Jobs at once").
//
//   POST /api/workers/<name>/slots-ask {agent, said, slots? | auto?, cap?, inUseCap?}   <name>: a worker, this-computer, cloud.<account>
//   POST /api/workers/slots-asked/<id>/undo                                             the owner's signed-in session only
//
// The daemon decides, from what it knows and never from what the request says about its sender: the calling PROCESS is in
// the named agent's own tmux session, that agent is the owner's alone, the words are the owner's (brain-care/owner-asked.ts),
// only the two numbers the Computers page offers change, on a computer that is switched on, 10 times a day. Every change is
// recorded (lib/core/slots-asked.ts) and Activity shows it with Undo. Anything else, and any error, changes nothing.
// The numbers are written by the same functions the owner's routes use.

import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { authDir, fromThisComputer, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { type BotContext, resolveBotContext, resolveBotRef } from '../agents/index.ts'
import { knownBots, homeOf } from '../commands/route-kit.ts'
import { assets } from '../lib/core/assets.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { CLOUD_PREFIX } from '../lib/core/local-worker.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { slotsAskedWords, type SlotsSetting, withSlotsAsked } from '../lib/core/slots-asked.ts'
import { changeCloudAccount, CLOUD_LIMIT_MAX, loadCloudAccounts } from './cloud/index.ts'
import { callerInPanes, type CloneCaller, type InstanceCallerDeps } from './job-caller.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { loadLocalJobs, LOCAL_WORKER, localJobsPath, MAX_LOCAL_AT_ONCE } from './local-jobs.ts'
import { loadWorkers, MAX_WORKER_SLOTS, setWorkerCapacity, WORKER_NAME_RE, workerCapacity } from './worker-tokens.ts'

/** How the caller and the owner's words are looked up. Tests pass fakes. */
export interface SlotsAskDeps extends Pick<InstanceCallerDeps, 'pidOfPort' | 'procInfo'> {
  panes?: (session: string) => Promise<number[]>
  projectsRoot?: string
}

/** Changes one agent may make in 24 hours. */
export const SLOTS_ASKS_PER_DAY = 10
const DAY = 24 * 60 * 60_000

const PAGE = 'your owner can set it on the dashboard, under Computers'
const PAGE_SENTENCE = `Your owner can set it on the dashboard, under Computers`
const refuse = (why: string, status = 403): Response => no(`Not changed: ${why}`, status)

type Why = 'locked' | 'shared' | 'unknown' | 'words'
/** Did the owner ask this agent for it? brain-care's `askedByOwner`, passed in by the route: workers do not load brain care for it. */
export type ByOwner = (o: { home: string; agent: string; agentDir: string; projectsRoot?: string }, bot: BotContext, said: string, now: number, withinMs: number) => Promise<{ ok: true; said: string } | { ok: false; why: Why }>

const WHY: Record<Why, string> = {
  locked: `you are locked down, so ${PAGE}.`,
  shared: `other people use you too, so ${PAGE}.`,
  unknown: `it could not be checked who uses you, so ${PAGE}.`,
  words: 'those words could not be taken as your owner\'s of the last 24 hours. They must be in a message typed to you, not quoted, pasted or edited, with at most 20 messages and no quote after it. Ask them to say it again, or to set it under Computers.',
}

interface Ask { slots?: number; auto?: true; cap?: number; inUseCap?: number }

/** One computer's two numbers, read and written with what the owner's own routes use. */
interface Computer {
  max: number
  off: boolean
  now: SlotsSetting
  /** The setting that was asked for, or why it cannot be asked this way. */
  wanted(a: Ask): SlotsSetting | string
  write(s: SlotsSetting): Promise<boolean>
}

/** For a computer that has only one number (this one, a cloud account). */
const oneNumber = (max: number, a: Ask, autoToo: boolean): SlotsSetting | string => {
  if (a.inUseCap !== undefined) return 'this computer has no "while someone is using it" number.'
  if (a.auto && !autoToo) return 'a cloud account has no Auto: give the number.'
  const n = a.slots ?? a.cap
  if (n === undefined || (a.slots !== undefined && a.cap !== undefined)) return 'give one number of jobs at once.'
  return n >= 1 && n <= max ? { cap: n } : `the number of jobs at once is 1 to ${max} there.`
}

async function computerAt(name: string, o: JobRouteOpts): Promise<Computer | string> {
  const home = homeOf(o), aDir = authDir(o.seeyouraiHome)
  if (name === LOCAL_WORKER) {
    const runner = o.localJobs
    if (!runner) return 'jobs on this computer are not available here.'
    // The loader reads a damaged file as the defaults: a change from that would write them over the owner's settings.
    const text = await readFile(localJobsPath(home), 'utf8').catch(e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '{}'; throw e })
    const kept: unknown = JSON.parse(text)
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return 'its settings file cannot be read.'
    const c = await loadLocalJobs(home)
    const now = { cap: c.maxAtOnce }
    return { max: MAX_LOCAL_AT_ONCE, off: !c.enabled, now, wanted: a => oneNumber(MAX_LOCAL_AT_ONCE, a, true), write: async s => { await runner.configure({ maxAtOnce: s.cap }); return true } }
  }
  if (name.startsWith(CLOUD_PREFIX)) {
    const account = name.slice(CLOUD_PREFIX.length)
    const found = (await loadCloudAccounts(aDir))?.find(a => a.name === account)
    if (!found) return 'there is no such Claude cloud account, or the list cannot be read (seeyourai worker cloud list).'
    const now = { cap: found.maxAtOnce }
    return { max: CLOUD_LIMIT_MAX, off: !!found.off, now, wanted: a => oneNumber(CLOUD_LIMIT_MAX, a, false), write: async s => (await changeCloudAccount(aDir, account, { maxAtOnce: s.cap })).ok }
  }
  const w = WORKER_NAME_RE.test(name) ? (await loadWorkers(aDir)).workers.find(x => x.name === name) : undefined
  if (!w) return 'there is no computer of that name (seeyourai worker list).'
  const c = workerCapacity(w)
  const now = { auto: c.auto, cap: c.cap, inUseCap: c.inUseCap }
  return {
    max: MAX_WORKER_SLOTS, off: !!w.off, now,
    wanted: a => {
      if (a.slots !== undefined && (a.auto || a.cap !== undefined)) return 'give a fixed number, or auto and --cap, not both.'
      const cap = a.slots ?? a.cap
      if (cap !== undefined && !(cap >= 1 && cap <= MAX_WORKER_SLOTS)) return `the number of jobs at once is 1 to ${MAX_WORKER_SLOTS} there.`
      if (a.inUseCap !== undefined && !(a.inUseCap >= 0 && a.inUseCap <= MAX_WORKER_SLOTS)) return `the "while someone is using it" number is off, or 1 to ${MAX_WORKER_SLOTS}.`
      if (cap === undefined && !a.auto && a.inUseCap === undefined) return 'say what to change: a number, auto, --cap or --in-use.'
      return { auto: a.slots !== undefined ? false : a.auto ?? now.auto!, cap: cap ?? now.cap, inUseCap: a.inUseCap ?? now.inUseCap! }
    },
    write: async s => !!(await setWorkerCapacity(aDir, name, s)),
  }
}

const same = (a: SlotsSetting, b: SlotsSetting): boolean => a.cap === b.cap && a.auto === b.auto && a.inUseCap === b.inUseCap

/** The request's fields, and no others: null when there is anything else or a wrong kind of value. */
function asked(b: Record<string, unknown>): Ask | null {
  const a: Ask = {}
  for (const [k, v] of Object.entries(b)) {
    if (k === 'agent' || k === 'said') continue
    if (k === 'auto' && v === true) a.auto = true
    else if ((k === 'slots' || k === 'cap' || k === 'inUseCap') && Number.isInteger(v)) a[k] = v as number
    else return null
  }
  return a
}

async function ask(req: Request, name: string, ctx: RouteCtx, o: JobRouteOpts, byOwner: ByOwner, clone: CloneCaller | undefined): Promise<Response> {
  // An agent's own command at this computer: never a browser, a device, a person, another computer or a clone (a job is refused before).
  if (clone || !fromThisComputer(ctx) || ctx.person || ctx.scope || req.headers.get('origin') !== null) return refuse(`only an agent of this computer can ask this, from its own session. ${PAGE_SENTENCE}.`)
  const raw: unknown = await req.json().catch(() => null)
  const b = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const a = asked(b)
  if (!a) return refuse('only the number of jobs at once and the "while someone is using it" number can be changed this way. Anything else is your owner\'s, under Computers.', 400)
  if (typeof b.said !== 'string' || !b.said.trim()) return refuse('say which words of your owner asked for it: --said "<their exact words>".', 400)
  const home = homeOf(o), now = (o.now ?? Date.now)()
  const botsDir = o.botsDir ?? botsDirOf(home)
  const ref = typeof b.agent === 'string' ? await resolveBotRef(b.agent, knownBots({ botsDir: o.botsDir, seeyouraiHome: home })) : undefined
  if (!ref) return refuse('there is no such agent on this computer.')
  const bot = await resolveBotContext({ selfHarnessDir: assets().root(), botEnvPath: botEnvPath(botsDir, ref.name), botNameOverride: ref.name, env: { ...process.env, SEEYOURAI_HOME: home } })
  if (!(await callerInPanes(req, home, bot.tmuxSession, o.slotsAsk))) return refuse(`it could not be shown that this comes from ${ref.name}'s own session. ${PAGE_SENTENCE}.`)
  const words = await byOwner({ home, agent: ref.name, agentDir: ref.dir, ...(o.slotsAsk?.projectsRoot ? { projectsRoot: o.slotsAsk.projectsRoot } : {}) }, bot, b.said, now, DAY)
  if (!words.ok) return refuse(WHY[words.why])

  return withSlotsAsked(home, async (list, save) => {
    if (!list) return refuse(`the record of such changes cannot be read, so ${PAGE}.`, 409)
    if (list.filter(r => r.agent === ref.name && now - r.at < DAY).length >= SLOTS_ASKS_PER_DAY) return refuse(`you made ${SLOTS_ASKS_PER_DAY} such changes in the last 24 hours, the most there is. ${PAGE_SENTENCE}.`, 429)
    const computer = await computerAt(name, o)
    if (typeof computer === 'string') return refuse(computer, 400)
    if (computer.off) return refuse('that computer is switched off for jobs, and only your owner switches it on, under Computers.', 409)
    const after = computer.wanted(a)
    if (typeof after === 'string') return refuse(after, 400)
    if (same(after, computer.now)) return Response.json({ ok: true, changed: false, text: 'It is set like that already.' }, nostore)
    const record = { id: `s-${randomBytes(4).toString('hex')}`, agent: ref.name, computer: name, at: now, said: words.said, before: computer.now, after }
    // Recorded first: a change nobody can see or take back must not happen.
    await save([...list, record])
    if (!(await computer.write(after).catch(() => false))) {
      // It may have been written all the same: the record goes only when the setting is surely as it was.
      const left = await computerAt(name, o).catch(() => null)
      if (!left || typeof left === 'string' || !same(left.now, after)) {
        if (left && typeof left !== 'string' && same(left.now, computer.now)) await save(list)
        return refuse('the setting could not be written.', 500)
      }
    }
    const text = slotsAskedWords(record)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: JOBS AT ONCE on '${name}' set by ${ref.name} on the owner's words (${record.id}): ${JSON.stringify(record.before)} -> ${JSON.stringify(after)}`)
    return Response.json({ ok: true, changed: true, id: record.id, text }, nostore)
  })
}

async function undo(id: string, o: JobRouteOpts): Promise<Response> {
  const home = homeOf(o)
  return withSlotsAsked(home, async (list, save) => {
    const record = list?.find(r => r.id === id)
    if (!list || !record) return no(list ? 'there is no such change' : 'the record of such changes cannot be read: set it under Computers', list ? 404 : 409)
    if (record.undoneAt !== undefined) return no('that was undone already', 409)
    const computer = await computerAt(record.computer, o)
    if (typeof computer === 'string') return no(`Not undone: ${computer}`, 409)
    if (!same(computer.now, record.after)) return no('It was changed since, so it was left as it is. Set it under Computers.', 409)
    if (!(await computer.write(record.before))) return no('Not undone: the setting could not be written.', 500)
    await save(list.map(r => r === record ? { ...r, undoneAt: (o.now ?? Date.now)() } : r))
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: JOBS AT ONCE on '${record.computer}' put back by the owner (${id})`)
    return Response.json({ ok: true }, nostore)
  })
}

/** The two routes above, or null when the request is for neither. */
export async function slotsAskRoutes(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts, byOwner: ByOwner, clone?: CloneCaller): Promise<Response | null> {
  const back = /^\/api\/workers\/slots-asked\/(s-[0-9a-f]{8})\/undo$/.exec(url.pathname)
  const m = back ? null : /^\/api\/workers\/([^/]+)\/slots-ask$/.exec(url.pathname)
  if (!back && !m) return null
  if (req.method !== 'POST') return no('POST only', 405)
  try {
    // Undo is the owner's own hand.
    if (back) return requireOwnerSession(ctx) ?? await undo(back[1]!, o)
    return await ask(req, decodeURIComponent(m![1]!), ctx, o, byOwner, clone)
  } catch (e) {
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: jobs at once: ${e instanceof Error ? e.message : String(e)}`)
    return refuse(`something could not be read or written, so ${PAGE}.`, 500)
  }
}
