// A job the router placed waits for THAT computer, even when another one frees up. The daemon looks every few seconds
// (moveWaitingJobs): a job still waiting on a computer with no room goes to one that has room now.
//
// Safe only while nobody was given the job: job-store.ts waitingMovable says when, and jobs.moveWaiting asks it again and moves
// the job in one step of the chain that hands jobs out, so a job is moved or claimed, never both. A named computer (--on, a card's
// on: label), a clone, an API-key job and one any worker has had all stay. A job that lost its worker (job-lost.ts) moves like one that never had one.
//
// The new computer is chosen as at the start: the same placement with the job's own tier or model, tool, needs, repo and setup,
// asked afresh. One whose AI plan hit its limit (job-limit.ts) does not go to a computer on that same plan, and is let go here once
// its own computer's plan has room again. One whose sign-in was refused goes only to a computer that says it is signed in, and is let
// go once its own says so. What the start checked per computer is asked again too (allowedOn), before the choice and in the locked step.
//
// A REVIEWER (job-helper.ts) goes first, because the job it is for holds a place until it answers, and only to a computer the owner
// trusts at that moment: it carries that job's commits. When no computer has room it goes to the one its job waits on, where it may
// start beside it when only the CPU share says no.

import { byMove } from './job-lines.ts'
import { authDir } from '../access/index.ts'
import { claudeAccountNow, withoutAccounts } from '../ai-setup/index.ts'
import type { AccountChoice, AiSetup, ClaudeAccountView } from '../ai-setup/view.ts'
import { homeOf } from '../commands/route-kit.ts'
import { jobNameOf } from '../harness/which.ts'
import { computerLabel, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { reviewsThere } from './job-helper.ts'
import { mostNow } from './in-use.ts'
import { lastStart, mayHaveKey, roomSeen, signInSeen } from './job-limit.ts'
import { keysThere, placementLook } from './job-placement.ts'
import { configOf, type JobRouteOpts } from './job-route-kit.ts'
import { asBefore, setupGoesToo } from './job-setup-move.ts'
import { stillRunsHere } from './job-start.ts'
import { MAX_QUEUE_MOVES, planHolds, startsOver, waitingMovable, type Job, type LimitHold } from './job-store.ts'
import { loadLocalJobs } from './local-jobs.ts'
import { workerAccountNow } from './placement-signals.ts'
import { placedNote, updatingWords, type Placement, type PlacementCandidate, type PlacementRequest } from './placement.ts'
import { cannotReach, cannotRead } from './repo-access.ts'
import { placedWords } from './run-record.ts'
import { jobTrustedThere } from './trusted-computers.ts'
import { workerHasRoom, workerLoad } from './worker-list.ts'
import { loadWorkers, workerCapacity } from './worker-tokens.ts'

/** A connected computer with room asks for a waiting job within seconds. One that has not for this long has no room, whatever its last report says. */
const NOT_TAKEN_MS = 60_000

/** What the job asked of a computer when it was placed. */
export function requestOf(job: Job): PlacementRequest {
  const harness = job.harness ?? 'claude'
  // By its model, as it was started: a plan's cap for new work does not hold up a job that is already running.
  if (job.helper) return { ...asBefore(job), ...(job.model ? { model: job.model } : {}), harness }
  // Local names a tool, not a model: a model given with it is what must be there.
  const what = job.tier && !(job.tier === 'local' && job.model) ? { tier: job.tier } : job.model ? { model: job.model } : {}
  return { ...asBefore(job), ...what, harness, ...(job.setupRun ? { setup: true as const } : {}) }
}

/** The enrollment a computer has now (this computer has none: ''), or null when it takes no jobs nobody placed. */
export async function enrollmentOf(o: JobRouteOpts, computer: string): Promise<string | null> {
  if (computer === LOCAL_WORKER) return (await loadLocalJobs(homeOf(o))).autoRoute === false ? null : ''
  if (o.hidden?.({ name: computer })) return null
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === computer)
  return w && w.autoRoute !== false ? w.tokenHash : null
}

/** Could this job have been started on that computer? Its starter's right to this one, no less trust than where it waits, its setup command, its repo and that repo's host. */
export async function allowedOn(o: JobRouteOpts, job: Job, computer: string): Promise<boolean> {
  if (computer === LOCAL_WORKER && !await stillRunsHere(o, job.localOk)) return false
  if ((job.helper || await jobTrustedThere(homeOf(o), job)) && !await jobTrustedThere(homeOf(o), { ...job, worker: computer })) return false
  if (job.repo && (await cannotRead(homeOf(o), job.repo, (o.now ?? Date.now)())).has(computer)) return false
  if (job.repo && (await cannotReach(homeOf(o), job.repo, (o.now ?? Date.now)())).has(computer)) return false
  return setupGoesToo(o, job, computer)
}

/** Has this computer room for one more job now? This one's own runner says; a worker by its setting, its last report and the jobs on it (`open`). `beside`: for the reviewer of a job that waits there (local-jobs.ts autoRoom). */
export async function hasRoomNow(o: JobRouteOpts, c: PlacementCandidate, open: readonly Job[], beside = false): Promise<{ cap?: number } | null> {
  if (c.local) return o.localJobs && (c.available || (beside && (await o.localJobs.status()).reviewerRoom)) ? {} : null
  if (!c.available) return null
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === c.computer)
  if (!w) return null
  const info = (await o.workerCommands?.cachedInfo(w.name, w.tokenHash))?.info ?? null
  return workerHasRoom({ ...workerLoad(open, w.name, info, (o.now ?? Date.now)()), busy: c.busy, capacity: workerCapacity(w), info, ...(beside ? { beside: true } : {}) }) ? { cap: beside ? workerCapacity(w).cap : mostNow(workerCapacity(w), info) } : null
}

/** Each computer with room for one more job now. One job at a time each: a computer with a job already waiting gets no other, unless that one waits for its plan or a sign-in. */
async function computersWithRoom(o: JobRouteOpts, all: readonly PlacementCandidate[], open: readonly Job[], now: number): Promise<Map<string, { cap?: number }>> {
  const out = new Map<string, { cap?: number }>()
  for (const c of all) {
    if (c.notAuto || open.some(j => j.worker === c.computer && j.status === 'queued' && !j.clone && !j.instance && !planHolds(j, j.worker, now))) continue
    const room = await hasRoomNow(o, c, open)
    if (room) out.set(c.computer, room)
  }
  return out
}

/** The Claude sign-in of a computer, as far as it says: the account (masked, never stored), its meter, and which of its accounts new jobs use. */
interface ClaudeThere { account?: string; setup: AiSetup | null; /** `out`: every account there that is on is. */ primary?: Pick<ClaudeAccountView, 'id' | 'name' | 'first' | 'signedIn' | 'usage'> & { out?: true } }

async function claudeOf(o: JobRouteOpts, computer: string): Promise<ClaudeThere> {
  let setup: AiSetup | null = null
  let primary: ClaudeThere['primary']
  const used = (c: AccountChoice): ClaudeThere['primary'] => c.account ? { id: c.account.id, name: c.account.name, first: c.account.id === 'first', signedIn: c.account.signedIn, usage: c.account.usage as ClaudeAccountView['usage'], ...(c.out ? { out: true as const } : {}) } : undefined
  if (computer === LOCAL_WORKER) {
    const read = await o.readAiSetup?.().catch(() => null)
    setup = read ? withoutAccounts(read) : null
    // Its meter is that of the account used now: that is the one read here.
    const tool = setup?.tools.find(t => jobNameOf(t.id) === 'claude')
    try {
      const c = claudeAccountNow(homeOf(o), (o.now ?? Date.now)())
      primary = used(c)
      if (primary && !c.next) primary = { ...primary, signedIn: !tool || tool.signedIn === 'unknown' ? null : tool.signedIn !== null, usage: tool?.usage ?? null }
    } catch { /* its list cannot be read: nothing is known */ }
  } else {
    const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === computer)
    const info = w ? (await o.workerCommands?.cachedInfo(w.name, w.tokenHash))?.info : null
    setup = info?.aiSetup ?? null
    const c = workerAccountNow(info, (o.now ?? Date.now)())
    primary = c ? used(c) : info?.claudeAccounts?.find(a => a.primary)
  }
  const signedIn = setup?.tools.find(t => jobNameOf(t.id) === 'claude')?.signedIn
  const account = signedIn && signedIn !== 'unknown' ? signedIn.account?.trim().toLowerCase() : undefined
  return { setup, ...(account ? { account } : {}), ...(primary ? { primary } : {}) }
}

/** Has the plan that refused a job room again there, or is it signed in again (signInSeen; for the last start it has left, proven)? By its time alone when the tool named one (planHolds counts that), else by the meter. Or: is another account used there now, with room? */
function backAgain(job: Job, hold: LimitHold, there: ClaudeThere, now: number): string | null {
  const p = there.primary
  // One that is out as well is no other: with every account out the job waits, as with one.
  const other = !!p && !p.out && (hold.accountId !== undefined ? p.id !== hold.accountId : hold.account === undefined ? !p.first : p.name !== hold.account)
  if (other && (!hold.signIn || (p.signedIn && (!lastStart(job) || !!p.usage?.length))) && !p.usage?.some(w => w.remainingPct <= 0 && !(Date.parse(w.resetsAt ?? '') <= now))) return `${computerLabel(hold.worker)} uses another Claude account now`
  if (hold.signIn) return !other && signInSeen(there.setup, now, { after: hold.at, proven: lastStart(job) }) ? `${computerLabel(hold.worker)} is signed in again` : null
  return hold.until === undefined && !other && roomSeen(there.setup, hold.at, now) ? `the AI plan of ${computerLabel(hold.worker)} has room again` : null
}

/**
 * Which computers have a plan or a sign-in that refused this job and is not back: the one that said so, and, for a plan, any other on that same account. Ask it of
 * the job a reviewer is for, too: a reviewer that ends on the limit is not started again, and the job may start only so many.
 */
export async function plansRefusing(o: JobRouteOpts, job: Job, now: number, claude = (computer: string): Promise<ClaudeThere> => claudeOf(o, computer)): Promise<(computer: string) => Promise<boolean>> {
  const held = new Set<string>(), accounts = new Set<string>()
  for (const h of job.interrupted?.limit?.holds ?? []) {
    if (!planHolds(job, h.worker, now)) continue
    const there = await claude(h.worker)
    // Only a waiting job is let go by releaseHeld: one that runs elsewhere keeps its old holds.
    if (backAgain(job, h, there, now)) continue
    held.add(h.worker)
    // Another computer on that account has a sign-in of its own.
    if (there.account && !h.signIn) accounts.add(there.account)
  }
  return async c => {
    if (held.has(c) || !accounts.size) return held.has(c)
    const { account } = await claude(c)
    return !!account && accounts.has(account)
  }
}

/** Let the jobs go that wait for a plan with room again, or for a sign-in, named computers too. True when one was let go. */
async function releaseHeld(o: JobRouteOpts, open: readonly Job[], claude: (computer: string) => Promise<ClaudeThere>, now: number): Promise<boolean> {
  let any = false
  for (const job of open) {
    if (job.status !== 'queued') continue
    for (const hold of job.interrupted?.limit?.holds ?? []) {
      if (!planHolds(job, hold.worker, now)) continue
      const why = backAgain(job, hold, await claude(hold.worker), now)
      if (why) { await o.jobs.roomAgain(job.id, hold.worker, why); any = true }
    }
  }
  return any
}

/** Where a waiting job would go now. `soon`: its own computer has room and has not had a minute to take it, so it is left there. */
interface Choice {
  p: Extract<Placement, { ok: true }>
  here: PlacementCandidate
  hereHasRoom: boolean
  heldHere: boolean
  untrusted: boolean
  beside: { cap?: number } | null
  soon: boolean
}

/** One reading of the computers, and what may be done with a waiting job on it. The page asks by the same rules as the mover. */
async function chooser(o: JobRouteOpts, open: readonly Job[], now: number, claude: (computer: string) => Promise<ClaudeThere>) {
  let look = placementLook(o, configOf(o))
  const all = await look.candidates()
  const room = await computersWithRoom(o, all, open, now)
  /** `early`: also answer for a job that is left where it is for now. */
  const choose = async (job: Job, early = false): Promise<Choice | null> => {
    const other = (c: string) => c !== job.worker && c !== job.moved?.from && c !== job.unreached?.worker
    // For a reviewer when nobody has room: the computer its job waits on.
    const home = job.helper ? all.find(c => c.computer === open.find(p => p.id === job.parent)?.worker && other(c.computer) && !room.has(c.computer)) : undefined
    // Not to a computer whose plan refused it (a reviewer: refused the job it is for), nor to another one on that same account.
    const refuses = await plansRefusing(o, (job.helper && open.find(p => p.id === job.parent)) || job, now, claude)
    // One whose sign-in was ever refused is not tried where nobody knows whether there is one, also when its own computer was let go since.
    const signIn = !job.helper && !!job.interrupted?.limit?.signIns
    const by = mayHaveKey(job)
    const keys = by ? await keysThere(o, by) : null
    const free: string[] = []
    for (const c of room.keys()) if (other(c) && (keys?.get(c) === 'can' || (!await refuses(c) && (!signIn || signInSeen((await claude(c)).setup, now, { proven: lastStart(job) }))))) free.push(c)
    if (!free.length && !home) return null
    // Its computer is gone (revoked: the sweep ends the job; hidden: the owner's business), or takes it any moment.
    const here = all.find(c => c.computer === job.worker)
    if (!here) return null
    // A reviewer does not stay where the owner took the trust away: it is not handed out there.
    const untrusted = !!job.helper && !await jobTrustedThere(homeOf(o), job)
    const heldHere = planHolds(job, job.worker, now)
    const hereHasRoom = !untrusted && !heldHere && !!await hasRoomNow(o, here, open)
    const since = Math.max(job.requeued?.at ?? job.interrupted?.at ?? job.createdAt, job.unreached?.at ?? 0, ...(job.interrupted?.limit?.holds ?? []).map(h => h.worker === job.worker && h.until ? h.until + NOT_TAKEN_MS : 0))
    const soon = hereHasRoom && now - since < NOT_TAKEN_MS
    if (soon && !early) return null
    const may = async (c: string) => (!job.helper || reviewsThere(all.find(x => x.computer === c)!, keys?.get(c) === 'can')) && await allowedOn(o, job, c)
    const fit: string[] = []
    for (const c of free) if (await may(c)) fit.push(c)
    let beside: { cap?: number } | null = null
    if (!fit.length && home && !open.some(j => j.worker === home.computer && j.status === 'queued' && !j.clone && !j.instance && !planHolds(j, j.worker, now)) && await may(home.computer)) {
      beside = await hasRoomNow(o, home, open, true)
      if (beside) fit.push(home.computer)
    }
    if (!fit.length) return null
    // Placed as if it had not started yet.
    const p = await look.place({ ...requestOf(job), exclude: all.map(c => c.computer).filter(c => !fit.includes(c)) }, job, beside ? home!.computer : undefined)
    // The package, the permissions and the record were made for this tool and model: another one is another job.
    if (!p.ok || !fit.includes(p.computer) || p.harness !== (job.harness ?? 'claude') || (p.model ?? undefined) !== job.model || p.runner) return null
    return { p, here, hereHasRoom, heldHere, untrusted, beside, soon }
  }
  return { all, room, choose, /** Read the computers again: something moved. */ again: () => { look = placementLook(o, configOf(o)) } }
}

/** What would happen to a waiting job that could start on another computer now. `moves`: by itself, within a minute. */
export interface MoveOffer { on: string; moves: boolean }

/**
 * For the page: which of these waiting jobs (ids) could run on another computer now, and whether the mover will
 * see to it at its next look. `places`: how many more jobs each computer starts now; no computer is offered to more jobs than that. Moves nothing.
 */
export async function moveOffers(o: JobRouteOpts, ids: readonly string[], places: ReadonlyMap<string, number>): Promise<Map<string, MoveOffer>> {
  const out = new Map<string, MoveOffer>()
  const left = new Map(places)
  // Every job, as the mover reads them: one of an agent the caller cannot see holds its place too.
  const open = await o.jobs.list()
  const byId = new Map(open.map(j => [j.id, j]))
  // Only jobs that may move, and only when another computer has a free place: nothing is read for the rest.
  const could = (j: Job): boolean => waitingMovable(j, j.worker) === null && [...left].some(([c, n]) => n > 0 && c !== j.worker)
  if (!ids.some(id => { const j = byId.get(id); return !!j && could(j) })) return out
  // All that wait, in the mover's own order, whichever of them the page lists: a free place goes to the job that gets it.
  const movable = open.filter(could).sort(byMove)
  const asked = new Set(ids)
  const now = (o.now ?? Date.now)()
  const seen = new Map<string, Promise<ClaudeThere>>()
  const runner = o.localJobs
  // A page that asks every few seconds takes the runner's last look at this machine.
  const quick = runner ? { ...o, localJobs: { ...runner, status: () => runner.status({ recent: true }) } } : o
  const { room, choose } = await chooser(quick, open, now, c => seen.get(c) ?? seen.set(c, claudeOf(quick, c)).get(c)!)
  for (const c of room.keys()) if (!((left.get(c) ?? 0) > 0)) room.delete(c)
  const settled = new Set<string>()
  // First those the mover sends on, one to a computer each time. What is then free is said of those it leaves where they are for now.
  for (const early of [false, true]) for (const job of movable) {
    if (settled.has(job.id) || (!room.size && !job.helper)) continue
    const choice = await choose(job, early)
    if (!choice || choice.soon !== early) continue
    settled.add(job.id)
    const on = choice.p.computer
    if (asked.has(job.id)) out.set(job.id, { on, moves: !early })
    left.set(on, (left.get(on) ?? 1) - 1)
    if (!early || left.get(on)! <= 0) room.delete(on)
  }
  return out
}

/** Move the waiting jobs that can start sooner elsewhere, in the order of job-lines.ts byMove, at most one to each computer a call. Returns the moved ones. */
export async function moveWaitingJobs(o: JobRouteOpts): Promise<Job[]> {
  const now = (o.now ?? Date.now)()
  let open = await o.jobs.list()
  const seen = new Map<string, Promise<ClaudeThere>>()
  const claude = (c: string) => seen.get(c) ?? seen.set(c, claudeOf(o, c)).get(c)!
  if (await releaseHeld(o, open, claude, now)) open = await o.jobs.list()
  const waiting = open.filter(j => waitingMovable(j, j.worker) === null).sort(byMove)
  if (!waiting.length) return []
  const { room, choose, again } = await chooser(o, open, now, claude)
  const moved: Job[] = []
  for (const job of waiting) {
    const choice = await choose(job)
    if (!choice) continue
    const { p, here, hereHasRoom, heldHere, untrusted, beside } = choice
    const enrollment = await enrollmentOf(o, p.computer)
    const why = untrusted ? 'you no longer trust' : heldHere ? (job.interrupted!.limit!.holds.some(h => h.worker === job.worker && h.signIn) ? 'had an expired sign-in' : 'had hit the limit of its AI plan') : here.available ? (hereHasRoom ? 'had not taken it for a minute' : here.inUse && here.busy >= (here.slots ?? 1) ? 'someone was using' : 'had no room for it') : (here.updating ? updatingWords(here.updating) : here.unavailable ?? 'was not available').replace(/^is /, 'was ').replace(/^has /, 'had ')
    const note = `Moved from ${computerLabel(job.worker)}, which ${why}, to ${computerLabel(p.computer)}, ${beside ? 'where it can start beside the job that waits for it' : 'which has room now'}. ${startsOver(job) ? 'It starts there from the beginning' : 'No worker had started it'} (move ${(job.requeued?.times ?? 0) + 1} of at most ${MAX_QUEUE_MOVES}).`
    const r = await o.jobs.moveWaiting(job.id, job.worker, { computer: p.computer, ...(beside ?? room.get(p.computer)), placed: placedWords(`Moved from ${computerLabel(job.worker)}, which ${why}. ${placedNote(p)}`) }, note, async fresh => {
      const e = await enrollmentOf(o, p.computer)
      if (e === null || e !== enrollment) return `${p.computer} is not the computer it was when it was chosen`
      return await allowedOn(o, fresh, p.computer) ? null : `the job may not run on ${p.computer} any more`
    })
    if (r.ok) { moved.push(r.job); room.delete(p.computer); again() }
  }
  return moved
}
