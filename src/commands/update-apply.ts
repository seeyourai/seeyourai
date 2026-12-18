// `seeyourai update`, step two: check the new code in a temporary checkout; only then move this
// one, install, restart the dashboard, health check; roll back on failure. Then the real
// dependencies the command passes in (install, code check, the dashboard's health), and the
// update of a harness vendored as a submodule of a bot repo.

import { existsSync } from 'node:fs'
import { mkdtemp, rmdir, symlink } from 'node:fs/promises'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { daemonProof, readDaemonKey } from '../lib/access/daemon-proof.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { readDeclared, sessionOf } from '../lib/bot/bot-roster.ts'
import { execCapture } from '../lib/system/proc.ts'
import { releaseTags } from '../lib/core/release-version.ts'
import { real } from '../lib/system/service-file.ts'
import { runtimeBuildOf } from '../lib/core/runtime-current.ts'
import { defaultExec, firstLine, gitIn, short, whyNotClean, type Exec, type UpdatePlan } from './update-plan.ts'

export type Outcome =
  | 'updated'            // new code in place and, if the dashboard is a service, answering on it
  | 'rolled-back'        // something failed after the move; the old code is back (and answering, if restarted)
  | 'rollback-unhealthy' // rolled back only in part: see `restored`
  | 'failed'             // nothing was changed (the new code failed its checks, or could not be moved to)

/** Which process answers on /healthz, on which commit and as which version; null fields = it does not say. */
export interface DaemonStatus { pid: number | null; sha: string | null; version?: string | null }

/**
 * What counts as the dashboard being back: on commit `sha` (a checkout) or as `version` (a
 * release binary, which has no commit). strict: it must report them (new code does).
 */
export type HealthWant = { notPid: number | null; strict: boolean } & ({ sha: string } | { version: string })

export type Health = { ok: true; pid: number | null } | { ok: false; why: string }

/** How this home's dashboard is restarted, decided before anything is changed. */
export type DaemonControl =
  | {
      service: true
      describe: string
      /** The running dashboard, proven this home's; null = none answers as ours. */
      status: () => Promise<DaemonStatus | null>
      restart: () => Promise<void>
      healthy: (want: HealthWant) => Promise<Health>
    }
  | { service: false; why: string }

export interface ApplyDeps {
  exec?: Exec
  authorize?: () => Promise<void>
  /** bun install --frozen-lockfile in a checkout. */
  install: (dir: string) => Promise<{ ok: boolean; detail: string }>
  /** Does the code in `dir` start? null = yes, else why not. Run on the temporary checkout. */
  check: (dir: string) => Promise<string | null>
  daemon: () => Promise<DaemonControl>
  log: (line: string) => void
  /** Where the temporary checkout goes; default the OS temp dir. */
  tmpRoot?: string
  /** Aborted = stop: before the move nothing is changed, after it the old code is put back. Its reason names the signal. */
  signal?: AbortSignal
}

export interface ApplyResult {
  outcome: Outcome
  oldSha: string
  newSha: string
  /** Why it was rolled back, or failed. */
  reason?: string
  /** After a rollback: is the checkout back at oldSha? */
  restored?: boolean
  /** What the operator should still do (restart the dashboard themself, or recover it). */
  todo?: string
  /** When the dashboard answered on the new code (ms since epoch); absent: it was not restarted. */
  healthyAt?: number
}

/** The commands that put the checkout back by hand, for when the rollback could not. */
export function restoreHint(p: UpdatePlan): string {
  const g = `git -C "${p.dir}"`
  const m = p.move
  if (m.kind === 'ff') return `${g} reset --keep ${p.oldSha}`
  if (m.kind === 'detach') return p.branch ? `${g} checkout ${p.branch}` : `${g} checkout --detach ${p.oldSha}`
  return `${g} checkout --detach ${p.oldSha} && ${m.had ? `${g} branch --force ${m.branch} ${m.had}` : `${g} branch -D ${m.branch}`}`
}

/** Check the new code in a throwaway worktree of `newSha`; null = it passed. The live checkout is not touched. */
async function checkInWorktree(p: UpdatePlan, d: ApplyDeps, exec: Exec): Promise<string | null> {
  const { write } = gitIn(p.dir, exec)
  const say = d.log
  const parent = await mkdtemp(join(d.tmpRoot ?? tmpdir(), 'seeyourai-update-'))
  const wt = join(parent, 'checkout')
  const add = await write('worktree', 'add', '--quiet', '--detach', wt, p.newSha)
  if (add.code !== 0) {
    await rmdir(parent).catch(() => {})
    return `a temporary checkout of ${short(p.newSha)} could not be made: ${firstLine(add)}`
  }
  try {
    if (p.depsChanged) {
      say('installing the new dependencies in a temporary checkout (bun install --frozen-lockfile)…')
      const i = await d.install(wt)
      if (!i.ok) return `bun install --frozen-lockfile failed for the new code: ${i.detail}`
    } else if (existsSync(join(p.dir, 'node_modules'))) {
      // Same dependencies: borrow them. Only read: the checks build in memory.
      await symlink(join(p.dir, 'node_modules'), join(wt, 'node_modules'), 'dir')
    }
    say(`checking the new code starts (in ${wt})…`)
    return await d.check(wt)
  } finally {
    // --force: it has untracked files (node_modules). A symlink is removed, not followed.
    const rm = await write('worktree', 'remove', '--force', wt)
    if (rm.code === 0) await rmdir(parent).catch(() => {})
    else say(`the temporary checkout ${wt} was not removed (${firstLine(rm)}). Delete it, then run: git -C "${p.dir}" worktree prune`)
  }
}

export async function applyUpdate(p: UpdatePlan, d: ApplyDeps): Promise<ApplyResult> {
  const exec = d.exec ?? defaultExec
  const { write: git } = gitIn(p.dir, exec)
  const say = d.log
  const base = { oldSha: p.oldSha, newSha: p.newSha }
  const control = await d.daemon()
  const failed = (reason: string): ApplyResult => { say(reason); return { ...base, outcome: 'failed', reason } }
  const stopped = (): string | null => (d.signal?.aborted ? `stopped (${String(d.signal.reason ?? 'interrupted')})` : null)
  /** `work`, or null as soon as the run is stopped (what it waits on is let run out on its own). */
  const unlessStopped = <T>(work: Promise<T>): Promise<T | null> => {
    const s = d.signal
    if (!s) return work
    if (s.aborted) return Promise.resolve(null)
    return Promise.race([work, new Promise<null>(r => s.addEventListener('abort', () => r(null), { once: true }))])
  }

  // A managed update may have been revoked during the fetch.
  try { await d.authorize?.() } catch { return failed('worker update authorization failed') }

  // 1. The new code, checked where nothing runs from.
  const bad = await checkInWorktree(p, d, exec)
  if (stopped()) return failed(`${stopped()} before anything was changed`)
  if (bad) return failed(`the new code failed its checks, so nothing was changed: ${bad}`)
  say('the new code starts')

  // 2. Nothing changed here meanwhile. (A file edited from now on is kept by the rollback.)
  const dirty = await whyNotClean(p.dir, p.oldSha, p.newSha, exec)
  if (dirty) return failed(`while the new code was checked, this checkout changed, so nothing was changed: ${dirty}`)
  if (stopped()) return failed(`${stopped()} before anything was changed`)
  const before = control.service ? await control.status().catch(() => null) : null

  // Back to where it was. Never --hard: `reset --keep` and `checkout` keep local edits, or refuse.
  const undoMove = async (): Promise<string | null> => {
    const m = p.move
    const steps: string[][] =
      m.kind === 'ff' ? [['reset', '--quiet', '--keep', p.oldSha]]
      : m.kind === 'detach' ? [p.branch ? ['checkout', '--quiet', p.branch] : ['checkout', '--quiet', '--detach', p.oldSha]]
      : [['checkout', '--quiet', '--detach', p.oldSha], m.had ? ['branch', '--quiet', '--force', m.branch, m.had] : ['branch', '--quiet', '-D', m.branch]]
    for (const s of steps) {
      const r = await git(...s)
      if (r.code !== 0) return `git ${s.join(' ')} failed: ${(r.stderr || r.stdout).split('\n').slice(0, 3).join(' ')}`
    }
    const now = (await git('rev-parse', 'HEAD')).stdout
    return now === p.oldSha ? null : `HEAD is at ${short(now)}, not ${short(p.oldSha)}`
  }

  let restarted = false
  const rollback = async (reason: string): Promise<ApplyResult> => {
    say(`ROLLING BACK to ${short(p.oldSha)}: ${reason}`)
    const edited = (await gitIn(p.dir, exec).read('diff', '-z', '--name-only', 'HEAD', '--')).stdout.split('\0').filter(Boolean)
    if (edited.length) say(`keeping local edits made meanwhile to ${edited.slice(0, 5).join(', ')}${edited.length > 5 ? ', …' : ''}`)
    const undone = await undoMove()
    if (undone) {
      say(`ROLLBACK FAILED: ${undone}`)
      const still = (await git('rev-parse', 'HEAD')).stdout
      return {
        ...base, outcome: 'rollback-unhealthy', reason, restored: false,
        todo: `The checkout was NOT restored: it is still at ${short(still)} (${undone}).${edited.length ? ' Local edits were made to it meanwhile; keep or discard them first.' : ''} To put it back: ${restoreHint(p)}`,
      }
    }
    say(`code is back at ${short(p.oldSha)}`)
    if (p.depsChanged) {
      const i = await d.install(p.dir)
      if (!i.ok) {
        say(`bun install --frozen-lockfile for the old code failed: ${i.detail}`)
        return { ...base, outcome: 'rollback-unhealthy', reason, restored: true, todo: `The checkout was restored to ${short(p.oldSha)}, but its dependencies were not (${i.detail}). Run: cd "${p.dir}" && bun install --frozen-lockfile${restarted ? ', then seeyourai daemon restart' : ''}` }
      }
      say('dependencies reinstalled for the old code')
    }
    if (!control.service || !restarted) return { ...base, outcome: 'rolled-back', reason, restored: true }
    say(`restarting the dashboard on the old code (${control.describe})…`)
    try {
      await control.restart()
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      say(`the dashboard did not restart: ${why}`)
      return { ...base, outcome: 'rollback-unhealthy', reason, restored: true, todo: `The checkout was restored to ${short(p.oldSha)}, but the dashboard did not restart (${why}). Run: seeyourai daemon restart` }
    }
    // The old code may not say which commit it runs; it must not say it runs the new one.
    const h = await control.healthy({ sha: p.oldSha, notPid: null, strict: false })
    if (h.ok) {
      say('the dashboard answers again on the old code')
      return { ...base, outcome: 'rolled-back', reason, restored: true }
    }
    say(`the dashboard does not answer on the old code either: ${h.why}`)
    return { ...base, outcome: 'rollback-unhealthy', reason, restored: true, todo: `The checkout was restored to ${short(p.oldSha)}, but the dashboard does not answer (${h.why}). Run: seeyourai daemon restart, then seeyourai doctor` }
  }

  // 3. Move. From here this checkout holds code the dashboard does not run yet: keep it short.
  const m = p.move
  const steps: string[][] =
    m.kind === 'ff' ? [['merge', '--quiet', '--ff-only', p.newSha]]
    : m.kind === 'detach' ? [['checkout', '--quiet', '--detach', p.newSha]]
    : [['checkout', '--quiet', '-B', m.branch, p.newSha], ['branch', '--quiet', `--set-upstream-to=${m.upstream}`, m.branch]]
  try { await d.authorize?.() } catch { return failed('worker update authorization failed') }
  if (stopped()) return failed(stopped()!)
  for (const s of steps) {
    const r = await git(...s)
    if (r.code !== 0) {
      const reason = `git ${s.join(' ')} failed: ${firstLine(r)}`
      // A failed first step changed nothing; a later one did.
      if (s === steps[0]) return failed(`${reason}. Nothing was changed.`)
      return rollback(reason)
    }
  }
  if (d.authorize) {
    const head = await git('rev-parse', 'HEAD')
    if (head.code !== 0 || head.stdout !== p.newSha) return rollback('checkout did not match the official release commit')
  }
  say(`checkout now at ${short(p.newSha)}${m.kind === 'detach' ? ' (detached)' : ` on ${m.branch}`}`)
  // From here a stop puts the old code back, by the same rollback a failure gets.
  if (stopped()) return rollback(stopped()!)

  if (p.depsChanged) {
    say('installing dependencies (bun install --frozen-lockfile)…')
    // Not cut short: a rollback must not reset the checkout under a running install.
    const i = await d.install(p.dir)
    if (stopped()) return rollback(stopped()!)
    if (!i.ok) return rollback(`bun install --frozen-lockfile failed: ${i.detail}`)
    say('dependencies installed')
  }
  if (stopped()) return rollback(stopped()!)

  if (!control.service) {
    say(`the dashboard was not restarted: ${control.why}`)
    return { ...base, outcome: 'updated', todo: `The dashboard was not restarted, so it does not run the new code: ${control.why}` }
  }
  say(`restarting the dashboard (${control.describe})…`)
  restarted = true
  try {
    await control.restart()
  } catch (e) {
    return rollback(`the dashboard did not restart: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (stopped()) return rollback(stopped()!)
  const h = await unlessStopped(control.healthy({ sha: p.newSha, notPid: before?.pid ?? null, strict: true }))
  if (!h) return rollback(stopped() ?? 'stopped') // stopped while it waited; an answer that came first stands
  if (!h.ok) return rollback(`the dashboard is not answering on the new code: ${h.why}`)
  say(`the dashboard answers on the new code${h.pid ? ` (pid ${h.pid})` : ''}`)
  return { ...base, outcome: 'updated', healthyAt: Date.now() }
}

// ---------------------------------------------------------------- the real deps

/** The bun that runs things: a compiled binary is not one. */
export function bunPath(): string {
  return /\bbun(\.exe)?$/.test(process.execPath) ? process.execPath : (Bun.which('bun') ?? 'bun')
}

/** `bun install` in a checkout. frozen (the default): exactly the versions the commit pins, or a failure, never a rewritten lockfile. */
export async function bunInstall(dir: string, exec: Exec = defaultExec, o: { frozen?: boolean } = {}): Promise<{ ok: boolean; detail: string }> {
  // bunPath(): under launchd/systemd PATH may lack Homebrew's bin.
  const r = await exec([bunPath(), 'install', ...(o.frozen === false ? [] : ['--frozen-lockfile'])], { cwd: dir, timeoutMs: 300_000 })
  return { ok: r.code === 0, detail: (r.stderr || r.stdout).split('\n').filter(Boolean).slice(-1)[0] ?? `exit ${r.code}` }
}

/** The CLI of the code in `dir` starts, and the dashboard's page bundle builds (what the daemon does on demand). */
export async function checkNewCode(dir: string): Promise<string | null> {
  const cli = join(dir, 'src', 'cli.ts')
  if (!existsSync(cli)) return `${cli} is missing`
  const v = await execCapture([bunPath(), cli, 'version'], { timeoutMs: 60_000 })
  if (v.code !== 0) {
    const lines = (v.stderr || v.stdout).split('\n').map(l => l.trim()).filter(Boolean)
    return `the new CLI does not start (seeyourai version: ${lines.find(l => /^(error|\w*Error)\b/.test(l)) ?? lines[0] ?? `exit ${v.code}`})`
  }
  const ui = join(dir, 'src', 'ui', 'main.tsx')
  if (existsSync(ui)) {
    try {
      const b = await Bun.build({ entrypoints: [ui], target: 'browser', minify: true, define: { 'process.env.NODE_ENV': '"production"' } })
      if (!b.success) return `the dashboard page does not build: ${String(b.logs[0]?.message ?? b.logs[0] ?? 'unknown error')}`
    } catch (e) {
      // Bun.build throws an AggregateError ("Bundle failed") whose errors say what.
      const first = e instanceof AggregateError ? e.errors[0] : e
      return `the dashboard page does not build: ${String((first as { message?: unknown })?.message ?? first).split('\n')[0]}`
    }
  }
  return null
}

/** Ask the dashboard on `port` which process it is and which commit it started on. null = nothing
 *  answers as seeyourai; ours = it proved it holds this home's daemon key. */
export async function askDaemon(port: number, home: string, fetcher: typeof fetch = fetch): Promise<(DaemonStatus & { ours: boolean }) | null> {
  const nonce = randomBytes(16).toString('hex')
  try {
    const r = await fetcher(`http://localhost:${port}/healthz?nonce=${nonce}`, { signal: AbortSignal.timeout(2000) })
    const j = (await r.json()) as { service?: string; proof?: unknown; pid?: unknown; sha?: unknown; version?: unknown }
    if (!r.ok || j.service !== 'seeyourai') return null
    const key = readDaemonKey(home)
    const want = key ? Buffer.from(daemonProof(key, nonce)) : null
    const got = typeof j.proof === 'string' ? Buffer.from(j.proof) : null
    const ours = !!want && !!got && want.length === got.length && timingSafeEqual(want, got)
    return { ours, pid: ours && typeof j.pid === 'number' ? j.pid : null, sha: ours && typeof j.sha === 'string' ? j.sha : null, version: ours && typeof j.version === 'string' ? j.version : null }
  } catch {
    return null
  }
}

/** How long the restarted dashboard has to answer: SEEYOURAI_UPDATE_HEALTH_SECONDS, default 30. */
export function healthWindowMs(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.SEEYOURAI_UPDATE_HEALTH_SECONDS)
  return Number.isFinite(n) && n >= 5 && n <= 600 ? Math.round(n * 1000) : 30_000
}

/** Poll until this home's dashboard answers as `want` says, up to `withinMs` (healthWindowMs()). */
export async function pollHealthy(
  port: number,
  home: string,
  want: HealthWant,
  o: { withinMs?: number; graceMs?: number; everyMs?: number; fetcher?: typeof fetch } = {},
): Promise<Health> {
  const within = o.withinMs ?? healthWindowMs()
  const until = Date.now() + within
  await Bun.sleep(o.graceMs ?? 1500) // the old process may answer for a moment after a restart is asked for
  let why = 'nothing answered on /healthz'
  while (Date.now() < until) {
    const a = await askDaemon(port, home, o.fetcher)
    if (a) {
      if (!a.ours) why = "something answered on /healthz, but could not prove it is this home's dashboard"
      else if ('version' in want && a.version !== want.version) why = `the dashboard answered as ${a.version ? `version ${a.version}` : 'a version it does not say'}, not ${want.version}`
      else if ('sha' in want && a.sha !== want.sha && (want.strict || a.sha !== null)) why = `the dashboard answered from ${a.sha ? short(a.sha) : 'a commit it does not say'}, not ${short(want.sha)}`
      else if (want.strict && a.pid === null) why = 'the dashboard does not say which process it is'
      else if (want.notPid !== null && a.pid === want.notPid) why = `the old process (pid ${a.pid}) is still the one answering`
      else return { ok: true, pid: a.pid }
    }
    await Bun.sleep(o.everyMs ?? 500)
  }
  return { ok: false, why: `${why} (after ${Math.round(within / 1000)}s)` }
}

/**
 * Update a harness vendored as a submodule of a bot repo, whose superproject planUpdate found:
 * check `ref` out (default origin/main; `latest` = the newest release tag), install its
 * dependencies, and say how to pin it by committing the submodule bump in the bot repo.
 * Returns the lines to show; throws when there is nothing to check out.
 */
export async function updateVendored(
  dir: string,
  ref: string | undefined,
  superproject: string,
  install: (dir: string) => Promise<{ ok: boolean; detail: string }> = d => bunInstall(d, defaultExec, { frozen: false }),
): Promise<string[]> {
  const lines: string[] = []
  const { read, write } = gitIn(dir, defaultExec)
  if ((await write('fetch', '--quiet', '--tags', 'origin')).code !== 0) lines.push('update-harness: fetch failed, using local refs')
  let target = ref ?? 'origin/main'
  if (target === '--latest' || target === 'latest') {
    const latest = releaseTags((await read('tag', '--list')).stdout.split('\n'))[0]
    if (!latest) throw new Error('update-harness: no release tags (vYYYY.M.N) found to update to')
    target = latest
    lines.push(`newest release tag: ${target}`)
  }
  lines.push(`updating harness at ${dir} → ${target}`)
  if ((await write('checkout', '--quiet', target)).code !== 0) throw new Error(`update-harness: checkout of ${target} failed`)
  const now = (await read('describe', '--tags', '--always')).stdout || (await read('rev-parse', '--short', 'HEAD')).stdout || '?'
  lines.push(`harness now at ${now} (${target})`)
  // A new checkout can add or bump dependencies, and the daemon's on-demand bundle 500s if
  // one is missing. Best-effort: a failure is said, and the checkout stands.
  if (existsSync(join(dir, 'package.json'))) {
    lines.push('installing dependencies (bun install)…')
    const i = await install(dir)
    lines.push(i.ok ? 'dependencies installed' : `bun install failed (deps may be stale): ${i.detail}`)
  }
  lines.push(
    'a submodule in an agent repo — pin it by committing the submodule bump in the agent repo:',
    `  git -C "${superproject}" add "${dir}"`,
    `  git -C "${superproject}" commit -m "Bump harness to ${now}"`,
  )
  return lines
}

/** Running bots that use this harness checkout: each runs the code it started with. */
/** What an update says of the bots still running the old code: never restarted for it. */
export function botsLines(bots: string[]): string[] {
  if (!bots.length) return []
  return [
    `Running on the old code until their next restart: ${bots.join(', ')}.`,
    'Each picks the new code up when it next restarts, or now with: seeyourai agent restart <agent>',
  ]
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * After an update: which agents run on the old code, and the ask to restart them. Never
 * throws, and a failure is a printed line, not silence.
 */
export async function agentsAfterUpdate(
  d: { runningBots: () => Promise<string[]>; afterUpdate?: (bots: string[], version: string) => Promise<string[]> },
  version: string,
): Promise<string[]> {
  let running: string[]
  try {
    running = await d.runningBots()
  } catch (e) {
    return [`Could not tell which agents are running (${why(e)}): restart each onto the new code with: seeyourai agent restart <agent>`]
  }
  const lines = botsLines(running)
  if (!running.length || !d.afterUpdate) return lines
  try {
    lines.push(...await d.afterUpdate(running, version))
  } catch (e) {
    lines.push(`Could not ask the running agents to prepare for a restart (${why(e)}): restart each when it is idle with: seeyourai agent restart <agent>`)
  }
  return lines
}

/** The declared agents with a session, on this install: no SEEYOURAI_DIR, or one that is this install. */
export async function botsOnThisHarness(botsDir: string, harnessDir: string, hasSession: (s: string) => Promise<boolean>, o: { home?: string } = {}): Promise<string[]> {
  const mine = real(harnessDir)
  // A binary runs from <home>/runtime/<build>/, a folder per build: an agent declared on any build's folder
  // (or on runtime/current, which names the new build once it has run) runs this binary.
  const inRuntime = (p: string) => !!o.home && (runtimeBuildOf(o.home, p) !== null || runtimeBuildOf(real(o.home), real(p)) !== null)
  const binaryHere = inRuntime(harnessDir)
  const out: string[] = []
  for (const { name, env } of (await readDeclared(botsDir, { sort: true, unreadable: 'empty' })) ?? []) {
    if (env.SEEYOURAI_DIR) {
      const dir = expandTilde(env.SEEYOURAI_DIR)
      if (real(dir) !== mine && !(binaryHere && inRuntime(dir))) continue
    }
    if (await hasSession(sessionOf(name, env)).catch(() => false)) out.push(name)
  }
  return out
}
