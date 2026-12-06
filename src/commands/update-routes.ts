// The dashboard's "Harness version": is there an update, and the Update button.
//
//   GET  /api/harness/update   this checkout, what an update would bring (the remote is
//                              fetched at most every 10 minutes, or with ?refresh=1 at most
//                              once a minute), why it cannot be updated, and the last run
//                              with its output.
//   POST /api/harness/update   {expect: <the new commit the page showed>}. Takes the update
//                              lock, records the run, then starts `seeyourai update --yes`
//                              as a job of its own (update-job.ts) and answers 202. That job
//                              restarts this daemon, so it must not be this daemon's child.
//
// A binary install (install.sh --binary) has no checkout: GET says this version and the
// latest release's (asked of GitHub at most every 10 minutes, as the fetch is), and POST
// {version: <the release tag the page showed>} starts `seeyourai update --yes --version <tag>`
// the same way, which replaces the binary (update-binary.ts).
//
// Full access only, and only from our own pages (Origin), like the other routes that change
// the machine (bot-admin-routes.ts, setup-routes.ts). GET too: the commit list and the
// reasons it is blocked describe this machine.
//
//   POST /api/peer/update-to-latest   another computer's seeyourai asking this one to update
//                              itself to the latest release (its Home "Update" button for
//                              this computer, peer-update-routes.ts). For daemons only: the
//                              call must be a host call (host-credential.ts isHostCall: no
//                              Origin, no Sec-Fetch, an IP as Host, the header no web page can
//                              add) from another machine the gate let in as a peer (listed
//                              host with sign-in on; the network perimeter with it off, the
//                              same trust that delivers mail). The body is never read: this
//                              computer looks the latest release up itself and runs the same
//                              update as POST above (same lock, same job, same rollback).
//                              A release install only; one accepted request per 5 minutes.

import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { declaredHosts, isLoopback, isOwnOrigin } from '../lib/access/request-guard.ts'
import { isHostCall } from '../lib/access/host-credential.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { assets, compiledBinary } from '../lib/core/assets.ts'
import { describeBinaryPlan, planBinaryUpdate, releaseTag } from '../lib/core/binary-install.ts'
import { latestRelease } from './update-binary.ts'
import { real } from '../lib/system/service-file.ts'
import { lockHolderMe, takeUpdateLocks, updateHolder } from './update-lock.ts'
import { planUpdate, type PlanResult } from './update-plan.ts'
import { readUpdateState, SHA_RE, updateFiles, writeUpdateState, type UpdateState } from './update-state.ts'
import { cleanUpUpdateJob, jobEnv, startUpdateJob, updateJobPlistPath, type JobStart } from './update-job.ts'
import { errorText, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface UpdateRouteDeps {
  plan?: (dir: string, o: { fetch: boolean }) => Promise<PlanResult>
  /** Start the command as its own job, its output into `logFile`. */
  start?: (cmd: string[], env: Record<string, string | undefined>, o: { home: string; id: string; logFile: string }) => Promise<JobStart>
  now?: () => number
  /** Clear a finished job's plist and launchd record. */
  cleanUp?: (home: string) => Promise<unknown>
  /** A binary install's: the latest release's version, or why it cannot be told. Default: latestRelease. */
  latest?: () => Promise<{ version: string | null; why?: string }>
  /** Where a peer's request is logged, accepted or refused. Default: stderr (the daemon's log). */
  log?: (line: string) => void
}

export interface UpdateRouteOpts {
  harnessDir: string
  seeyouraiHome: string
  port: number
  /** What runs `seeyourai` from this checkout. */
  runner: string[]
  /** The dashboard's declared names (SEEYOURAI_DASHBOARD_HOSTS), as the request guard uses them. */
  declared?: readonly string[]
  deps?: UpdateRouteDeps
  /** This dashboard is a binary install (that path): it is updated to a release. Default: this process. */
  binary?: string | null
}

/** Where another computer asks this one to update itself to the latest release. */
export const PEER_UPDATE_PATH = '/api/peer/update-to-latest'
/** After an update starts, a peer's next request is refused for this long: a confused peer cannot loop it. */
export const PEER_UPDATE_EVERY_MS = 5 * 60_000

const FETCH_EVERY_MS = 10 * 60_000
const REFRESH_EVERY_MS = 60_000
const TAIL_LINES = 60
const lastFetch = new Map<string, number>()
const lastLatest = new Map<string, { version: string | null; why?: string }>()

function tail(path: string, n = TAIL_LINES): string[] {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).slice(-n)
  } catch {
    return []
  }
}

export async function updateRoutes(req: Request, url: URL, ctx: RouteCtx, o: UpdateRouteOpts): Promise<Response | null> {
  if (url.pathname === PEER_UPDATE_PATH) return peerUpdate(req, ctx, o)
  if (url.pathname !== '/api/harness/update') return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  // The caller's address, for the Origin check behind a proxy on this machine.
  if (!isOwnOrigin(req, ctx.peerIp, o.declared ?? declaredHosts())) return no('not from this dashboard', 403)
  const d = o.deps ?? {}
  const now = d.now ?? Date.now

  // No checkout, no git: a binary is replaced by a release's.
  const binary = o.binary !== undefined ? o.binary : compiledBinary()
  if (binary) return binaryRoute(req, url, o, binary)

  if (req.method === 'POST') {
    let expect: unknown
    try { expect = ((await req.json()) as { expect?: unknown })?.expect } catch { /* no body */ }
    if (typeof expect !== 'string' || !SHA_RE.test(expect)) return no('say which commit to update to: {"expect": "<sha>"}', 400)
    return startRun(o, o.harnessDir, ['--expect', expect], { newSha: expect })
  }
  if (req.method !== 'GET') return no('GET or POST only', 405)

  const { alive, run } = await lastRun(o, o.harnessDir)
  const version = repoVersion(o.harnessDir).version
  const base = { dir: o.harnessDir, version, run }
  // While it runs, git is mid-change: say only that.
  if (alive) return Response.json({ ...base, updating: true }, nostore)

  const last = lastFetch.get(o.harnessDir) ?? 0
  const fetch = now() - last > FETCH_EVERY_MS || (url.searchParams.get('refresh') === '1' && now() - last > REFRESH_EVERY_MS)
  if (fetch) lastFetch.set(o.harnessDir, now())
  const checkedAt = new Date(lastFetch.get(o.harnessDir) ?? now()).toISOString()
  try {
    const r = await (d.plan ?? ((dir, x) => planUpdate(dir, x)))(o.harnessDir, { fetch })
    if (r.kind === 'vendored') return Response.json({ ...base, checkedAt, available: false, blocked: `vendored in ${r.superproject}: update it from the bot repo`, vendored: true }, nostore)
    if (r.kind === 'blocked') return Response.json({ ...base, checkedAt, available: false, blocked: r.reason, branch: r.branch ?? null, sha: r.sha?.slice(0, 7) ?? null }, nostore)
    const p = r.plan
    return Response.json({
      ...base,
      checkedAt,
      branch: p.branch,
      sha: p.oldSha.slice(0, 7),
      target: p.target,
      available: !p.upToDate,
      // In full: the Update button sends it back, and the run refuses any other commit.
      newSha: p.newSha,
      ahead: p.ahead,
      behind: p.behind,
      commits: p.commits,
      depsChanged: p.depsChanged,
      blocked: null,
    }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}

/** Is a run going (someone holds the lock), and the home's last run of `dir` (the checkout, or the binary), with its output. */
async function lastRun(o: UpdateRouteOpts, dir: string) {
  const home = o.seeyouraiHome
  const files = updateFiles(home)
  const alive = !!updateHolder(home, dir)
  // A finished dashboard job leaves its plist and launchd's record of it: cleared once nothing runs.
  if (!alive && existsSync(updateJobPlistPath(home))) await (o.deps?.cleanUp ?? (h => cleanUpUpdateJob(h)))(home).catch(() => {})
  // The home's last run, if it was of what this dashboard runs: another checkout's is not this one's.
  const state = (() => {
    const s = readUpdateState(home)
    return s?.dir && real(s.dir) === real(dir) ? s : null
  })()
  const run = state
    ? {
        ...state,
        // Says it is running, but nothing holds the lock: it was ended part way.
        interrupted: state.state === 'running' && !alive,
        log: tail(files.output),
        // The job's own output (a dashboard run's only: a command-line run's is in its terminal).
        ...(state.state === 'running' && !alive && state.from === 'dashboard' ? { childLog: tail(files.child, 20) } : {}),
      }
    : null
  return { alive, run }
}

/**
 * Take the locks of `dir` (the checkout, or the binary) for the run the job will be (it takes
 * them over by this id), record the run, and start `seeyourai update --yes <args>` as its own job.
 */
async function startRun(o: UpdateRouteOpts, dir: string, args: string[], s: Partial<UpdateState>): Promise<Response> {
  const home = o.seeyouraiHome
  const id = randomUUID()
  let got: ReturnType<typeof takeUpdateLocks>
  try {
    got = takeUpdateLocks(home, dir, lockHolderMe(id, { handoff: true }))
  } catch (e) {
    return no(`could not take the update lock: ${errorText(e)}`, 500)
  }
  if (!got.ok) return no(`an update is already running${got.holder ? ` (started ${got.holder.at})` : ''}; its lock is ${got.file}`, 409)
  const at = new Date().toISOString()
  // The record before the job: the page sees the run at once, and the job carries it on. After
  // the job has started, only the job writes it (it records how it was started itself).
  await writeUpdateState(home, { id, pid: process.pid, state: 'running', startedAt: at, from: 'dashboard', dir, ...s }).catch(() => {})
  // Only what git and bun need: not the daemon's whole environment, nor any bot's tmux.
  const env = { ...jobEnv(process.env), SEEYOURAI_HOME: home, SEEYOURAI_PORT: String(o.port), SEEYOURAI_UPDATE_JOB: '1' }
  try {
    const job = await (o.deps?.start ?? ((c, e, x) => startUpdateJob(c, e, x)))([...o.runner, 'update', '--yes', ...args, '--run-id', id], env, { home, id, logFile: updateFiles(home).child })
    return Response.json({ ok: true, id, how: job.how }, { status: 202, ...nostore })
  } catch (e) {
    const reason = `could not start the update: ${errorText(e)}`
    got.release()
    await writeUpdateState(home, { id, pid: process.pid, state: 'done', startedAt: at, finishedAt: new Date().toISOString(), from: 'dashboard', dir, outcome: 'failed', reason }).catch(() => {})
    return no(reason, 500)
  }
}

/** The panel in a binary install: this version, the latest release's, and the button that installs it. */
async function binaryRoute(req: Request, url: URL, o: UpdateRouteOpts, binary: string): Promise<Response> {
  const d = o.deps ?? {}
  const now = d.now ?? Date.now
  if (req.method === 'POST') {
    let version: unknown
    try { version = ((await req.json()) as { version?: unknown })?.version } catch { /* no body */ }
    const tag = typeof version === 'string' ? releaseTag(version) : null
    if (!tag) return no('say which release to install: {"version": "vYYYY.M.N"}', 400)
    return startRun(o, binary, ['--version', tag], { target: tag, newVersion: tag.slice(1) })
  }
  if (req.method !== 'GET') return no('GET or POST only', 405)
  const current = binaryVersion(o)
  const { alive, run } = await lastRun(o, binary)
  const base = { dir: binary, binary: true, version: current, run }
  if (alive) return Response.json({ ...base, updating: true }, nostore)

  const latest = await latestFor(o, binary, url.searchParams.get('refresh') === '1' ? REFRESH_EVERY_MS : FETCH_EVERY_MS)
  const checkedAt = new Date(lastFetch.get(binary) ?? now()).toISOString()
  if (!latest.version) return Response.json({ ...base, checkedAt, available: false, blocked: latest.why ?? 'the latest release could not be told' }, nostore)
  const plan = planBinaryUpdate(current, latest.version)
  return Response.json({
    ...base,
    checkedAt,
    latest: latest.version,
    target: `v${latest.version}`,
    // An older latest (this is a newer build, or a beta): installing it is a downgrade, and says so.
    available: plan.kind === 'change',
    downgrade: plan.kind === 'change' && plan.direction === 'downgrade',
    summary: describeBinaryPlan(plan),
    blocked: null,
  }, nostore)
}

/** The version a binary install runs. */
function binaryVersion(o: UpdateRouteOpts): string {
  return assets().build()?.version ?? repoVersion(o.harnessDir).version
}

/** The latest release, asked again when the last answer is older than `maxAgeMs` (one cache for the panel and a peer's request). */
async function latestFor(o: UpdateRouteOpts, binary: string, maxAgeMs: number): Promise<{ version: string | null; why?: string }> {
  const d = o.deps ?? {}
  const now = d.now ?? Date.now
  if (!lastLatest.has(binary) || now() - (lastFetch.get(binary) ?? 0) > maxAgeMs) {
    lastFetch.set(binary, now())
    lastLatest.set(binary, await (d.latest ?? (() => latestRelease()))().catch(e => ({ version: null, why: errorText(e) })))
  }
  return lastLatest.get(binary)!
}

/** Why this computer did not update when a peer asked. */
export type PeerUpdateRefusal = 'not-a-peer' | 'not-a-daemon' | 'source-checkout' | 'updating' | 'too-soon' | 'lookup-failed' | 'up-to-date' | 'downgrade' | 'failed'

/** A peer's request, being answered: one at a time per binary. */
const peerAnswering = new Set<string>()
/** When this daemon last accepted a peer's request, per binary. */
const peerAccepted = new Map<string, number>()

/**
 * POST /api/peer/update-to-latest: another computer asking this one to update itself to the
 * latest release. Everything is decided here; the request says nothing but "please".
 */
async function peerUpdate(req: Request, ctx: RouteCtx, o: UpdateRouteOpts): Promise<Response> {
  const d = o.deps ?? {}
  const now = d.now ?? Date.now
  const log = d.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const who = `${ctx.peerIp ?? 'an unknown address'}${ctx.via === 'host' && ctx.host ? ` (${ctx.host.name})` : ''}`
  const refuse = (reason: PeerUpdateRefusal, error: string, status: number) => {
    log(`update: REFUSED another computer's request from ${who} to update to the latest release: ${error}`)
    return Response.json({ ok: false, accepted: false, reason, error }, { status, ...nostore })
  }
  if (req.method !== 'POST') return no('POST only', 405)

  // Who: another machine's seeyourai, as the gate let it in. With sign-in on, only a listed
  // host (via 'host': the local Tailscale said which machine, and it is on the list); with it
  // off, the network perimeter (via 'perimeter'), the trust that delivers mail. Not a signed-in
  // browser, not this machine (its own update is POST /api/harness/update), not a request no
  // gate looked at.
  if ((ctx.via !== 'host' && ctx.via !== 'perimeter') || !ctx.peerIp || isLoopback(ctx.peerIp)) {
    return refuse('not-a-peer', 'only another computer\'s seeyourai may ask this computer to update', 403)
  }
  // A daemon's call, which no web page can make: a page cannot add the call header to another
  // site's request without CORS (never answered), and a browser adds Origin / Sec-Fetch. No
  // cookie either: a daemon never carries one.
  if (!isHostCall(req) || req.headers.has('cookie')) {
    return refuse('not-a-daemon', 'this is for another computer\'s seeyourai, not for a web page', 403)
  }

  const binary = o.binary !== undefined ? o.binary : compiledBinary()
  if (!binary) return refuse('source-checkout', 'this computer runs seeyourai from a source checkout, not a release install; update it on this computer', 409)
  if (peerAnswering.has(binary) || updateHolder(o.seeyouraiHome, binary)) return refuse('updating', 'an update is already running on this computer', 409)

  // A run started in the last few minutes, by anyone: this daemon's memory, and the home's
  // record of the last run (which outlives a restart, so a failing update cannot be looped).
  // A start in the future (a clock that moved back) counts as now.
  const lastStart = Math.min(now(), Math.max(peerAccepted.get(binary) ?? 0, (() => {
    const s = readUpdateState(o.seeyouraiHome)
    const t = s?.dir && real(s.dir) === real(binary) ? Date.parse(s.startedAt) : NaN
    return Number.isFinite(t) ? t : 0
  })()))
  const wait = lastStart + PEER_UPDATE_EVERY_MS - now()
  if (lastStart && wait > 0) return refuse('too-soon', `an update started on this computer ${Math.max(1, Math.round((now() - lastStart) / 60_000))} min ago; ask again in ${Math.ceil(wait / 60_000)} min`, 429)

  peerAnswering.add(binary)
  try {
    // Its own lookup of the latest official release: at most a minute old.
    const latest = await latestFor(o, binary, REFRESH_EVERY_MS)
    if (!latest.version) return refuse('lookup-failed', `could not tell the latest release: ${latest.why ?? 'no answer'}`, 503)
    const current = binaryVersion(o)
    const plan = planBinaryUpdate(current, latest.version)
    if (plan.kind === 'current') return refuse('up-to-date', `already on the latest release (${current})`, 409)
    if (plan.direction !== 'update') return refuse('downgrade', `the latest release (${latest.version}) is older than this computer's ${current}; it is not installed`, 409)
    const tag = releaseTag(latest.version)
    if (!tag) return refuse('lookup-failed', `the latest release's version is not a release tag: ${latest.version}`, 503)

    const r = await startRun(o, binary, ['--version', tag], { target: tag, newVersion: tag.slice(1) })
    const answer = (await r.json()) as { id?: string; error?: string }
    if (r.status !== 202) return refuse(r.status === 409 ? 'updating' : 'failed', answer.error ?? `HTTP ${r.status}`, r.status)
    peerAccepted.set(binary, now())
    log(`update: ACCEPTED another computer's request from ${who}: updating ${current} → ${latest.version} (run ${answer.id})`)
    return Response.json({ ok: true, accepted: true, from: current, to: latest.version, id: answer.id }, { status: 202, ...nostore })
  } finally {
    peerAnswering.delete(binary)
  }
}
