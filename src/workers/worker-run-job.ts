// Running one job on a worker: the setup phase, the sandbox, the program, its events, the bundle and the files it brings back.

import { providerUrl } from '../harness/index.ts'
import { checkAccountFolder, ALL_ACCOUNTS_OFF, claudeAccountForWork, claudeAccountOnPlan, claudeAccounts, claudeAccountsRoot, claudeEnvFor, type ClaudeAccount, ClaudeAccountError, noteAccountRefused, readAuth } from '../ai-setup/index.ts'
import { processLauncher } from './launcher.ts'
import { constants, readdirSync, realpathSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { hostname, platform } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { sameOllamaModel } from '../harness/view.ts'
import {
  buildJobCommand, withJobTmp, homeDenyEntries, homeToolDirs, linuxbrewToolDirs, inside, privatePlaces, tmuxSocketDirs, claudeSharedTmp, claudeProjectDir, openLinkedDirs, openOwnDirs, jobSettings, makeGitDenyReal, sandboxGitDeny, REPO_HARNESSES, repoHarnessRefusal,
  toolServerCommand, type JobToolServer,
} from './job-command.ts'
import { findHarnessBin, parseOllamaTags, runOllamaTags } from '../harness/index.ts'
import { refusedHosts } from './allow-hosts.ts'
import { startEgressProxy, type EgressProxy } from './egress-proxy.ts'
import { JOB_JSON_PATH, MAX_SETUP_EVENT_LINES, planSetup, readJobJson, runSetupStep, SETUP_DIR_NAME, SETUP_LOG_NAME, setupDenyExtras } from './setup-phase.ts'
import { bridgeRunner } from './tool-bridge.ts'
import { removeShaders, sweepChecks, systemCacheDir } from './check-cleanup.ts'
import { CHECKS_ROOT_NAME, checkAsked, createJobChecks, isCheckCall, planCheck, runCheck, type CheckPlan, type JobChecks } from './check-phase.ts'
import { linkIntoGuarded, realPathUnopened } from '../lib/system/guarded-places.ts'
import { checkInit, describeFirstEvent, missingSandboxTool, sandboxExceptionRefusal, noticeNewCommands, localExtensionNames, localScanPlaces } from './init-guard.ts'
import { CAP_MAX_BUDGET_USD, CAP_MAX_TURNS, DEFAULT_MAX_BUDGET_USD, DEFAULT_MAX_TURNS, type JobTokens } from './job-runner.ts'
import { findJobApiKey, KeyFileError, WorkspaceIdError, KeyRuleError, noKeyMessage } from './job-key.ts'
import { sdkJobArgs, sdkJobEnv, withKeyHelper } from './job-sdk.ts'
import { lineSplitter } from './step-limits.ts'
import { carriedVerdict, strictestCarried, type CarriedVerdict } from './job-verdict.ts'
import { NEEDS_COMMITS, withToolReminder, type ToolResult } from './job-tools.ts'
import { JOB_ID_RE, MAX_RESULT_BYTES, type JobEvent, type JobHarness } from './job-store.ts'
import { PackageError, unlockForRemoval, unpackPackage, WEB_UNTRUSTED_LINE } from '../link/agent-package.ts'
import { linuxCard } from './gpu-check.ts'
import { checkSandboxRefusal } from './job-sandbox.ts'
import { browserJobNote, findJobBrowser, startsInCheck } from './browser-check.ts'
import { browserPreflight } from './browser-preflight.ts'
import { applyStart, bundleLostWhy, bundleNote, headOf, KEEP_DAYS, leftOutWords, skippedWords, makeJobBundle, tooBigWords, startedAt, makeUnfinishedBundle, sandboxedGit, untrustedConfig, untrustedGitDir, type KeptCheckout, type MadeBundle } from './job-bundle.ts'
import type { DiffStat } from './diff-stat.ts'
import { mainTaskNote } from './main-note.ts'
import { HostUnreachable, prepareJobWorktree, pruneJobWorktree, type Upstream } from './repo.ts'
import { parseStreamLine } from './stream-events.ts'
import { createLineMask, createTerminalFeed, maskTerminal, NO_FEED } from './terminal-feed.ts'
import { typedMessage } from './instance.ts'
import { createJobSession, jobConfigDir, sweepJobSessions, type JobSession } from './job-session.ts'
import { createTakeOver } from './take-over.ts'
import { TAKE_OVER } from './take-over-view.ts'
import { GROK_GIT_DENY, GROK_JOB_PROFILE, grokClosedGlobs, grokGlobOk, grokDenyEntries, makeGrokHome, realGrokDirs, removeGrokHome } from './grok-home.ts'
import { saveInboxFiles } from './inbox-files.ts'
import { findUnsavedWork, unsavedWorkWords } from './unsaved-work.ts'
import { WORKER_LEFT, WORKER_STOPPED } from './job-lost.ts'
import { watchPlanLimit } from './plan-limit.ts'
import { BEFORE_DIR_NAME } from './job-restart.ts'
import { leanKept, tidyKept } from './job-tidy.ts'
import { keepJobDir, keptRoot, makeJobDir, makeJobTmpDir, putBackBefore, refuseRemoval, removeJobDir, takeBefore, workerJobsRoot } from './workspace.ts'
import { closedCommandTmp, commandTmpRoot, fallbackTmpRoot, keepCommandTmp, listCommandTmps, makeCommandTmp, removeCommandTmp } from './job-tmp.ts'
import { keepForLater, outboxBundle, outboxDir } from './late-delivery.ts'
import { collectOutputs, makeOutputDir, MAX_LEFT_OUT, OUTPUT_DIR_NAME, outputsTaskLine, type OutputLeftOut } from './job-outputs.ts'
import { noteJobAccount } from './claude-account-users.ts'
import { trackJob, JOB_TAG_ENV, type JobSweeper } from './job-sweep.ts'
import { createJobGroups, type JobGroups } from './job-groups.ts'
import { jobUnit, ranOutWords, type JobUnit } from './job-unit.ts'
import { chooseJobSandbox, pathWithSandbox, type JobSandboxChoice } from './job-sandbox-apparmor.ts'
import { JobLink, RunDeps, WorkerJobPayload } from './worker-types.ts'
import { HEARTBEAT_MS, INIT_WAIT_MS, INSTANCE_LOST_MS, allowHostsOf, defaultSelfRun, oneLine, retry, runDir } from './worker-kit.ts'
import { aboutOfJob } from '../harness/which.ts'

/** What a worker keeps about the primary it joined: <home>/worker/primary.json, 0600. */
/** The real check, unless a test replaced it with setJobSandboxCheckForTests (the test preload does, so a Linux CI host with the restriction on does not refuse every job). */
let defaultJobSandbox: () => Promise<JobSandboxChoice> = () => chooseJobSandbox()

export function setJobSandboxCheckForTests(f: (() => Promise<JobSandboxChoice>) | undefined): void { defaultJobSandbox = f ?? (() => chooseJobSandbox()) }

/**
 * The job's link, telling `onAsking` when the job waits on a question: from an `ask` the primary took until a `wait` comes back
 * answered (or the job ended), or the job makes any other tool call (it is working again). A job waiting on a question is
 * idle, so the room check leaves it out of the CPU decision. `review`: what it waits for is its reviewer.
 */
const COPY_CALLS: readonly string[] = ['helper', 'helper_wait', 'land', 'land_wait']
export function trackAsking(link: JobLink, onAsking: (asking: boolean, review?: boolean) => void): JobLink {
  if (!link.tool) return link
  const tool = link.tool.bind(link)
  return {
    ...link,
    tool: async call => {
      const name = call && typeof call === 'object' ? (call as { tool?: unknown }).tool : undefined
      if (name !== 'ask' && name !== 'wait' && !COPY_CALLS.includes(name as string)) onAsking(false)
      const r = await tool(call)
      const res = r as ToolResult & { question?: unknown; answered?: unknown; ended?: unknown }
      if (name === 'ask' && r.ok && typeof res.question === 'string') onAsking(true)
      if ((name === 'helper' || name === 'land') && r.ok) onAsking(true, name === 'helper') // idle too: it waits for its reviewer, or its landing
      if ((name === 'wait' || name === 'helper_wait' || name === 'land_wait') && (!r.ok || res.answered === true || res.ended === true)) onAsking(false)
      else if (name === 'helper_wait' || name === 'land_wait') onAsking(true, name === 'helper_wait') // it did something else in between, and waits again
      return r
    },
  }
}

const claudeBinOf = (d: RunDeps): string | null => d.bins && 'claude' in d.bins ? d.bins.claude ?? null : (d.claudeBin ?? findHarnessBin('claude', d.env.PATH, d.userHome))

async function resolveJobHarness(harness: JobHarness, d: RunDeps, model?: string): Promise<{ ok: true; bin: string; ollama?: { url: string; model: string } } | { ok: false; error: string }> {
  const claudeBin = claudeBinOf(d)
  switch (harness) {
    case 'claude':
      return claudeBin ? { ok: true, bin: claudeBin } : { ok: false, error: 'Claude Code (claude) is not installed on this worker' }
    case 'ollama': {
      const { url, error } = providerUrl({ BOT_PROVIDER_URL: d.ollama?.url ?? d.env.BOT_PROVIDER_URL ?? '' })
      if (error) return { ok: false, error }
      // Check the current list: a worker's last AI Setup report may predate a stop, pull or removal.
      const models = await (d.ollama?.tags ?? runOllamaTags)(url).then(tags => parseOllamaTags(tags, true)).catch(() => null)
      if (!models) return { ok: false, error: 'Ollama is not running or could not list models on this worker. Start Ollama and check BOT_PROVIDER_URL.' }
      if (!claudeBin) return { ok: false, error: 'Claude Code (claude) is not installed on this worker (needed for Ollama)' }
      if (!models.length) return { ok: false, error: 'Ollama has no local models installed on this worker. Pull a local model first.' }
      const picked = model ? models.find(m => sameOllamaModel(m.id, model)) : models[0]
      if (!picked) return { ok: false, error: `Ollama model ${JSON.stringify(model)} is not installed locally on this worker. Available models: ${models.map(m => m.id).join(', ')}` }
      return { ok: true, bin: claudeBin, ollama: { url, model: picked.id } }
    }
    default: {
      // A program with jobs of its own (harness/adapter.ts job): its command, as this worker has it.
      const program = aboutOfJob(harness)!
      const bin = d.bins && harness in d.bins ? d.bins[harness] : findHarnessBin(program.bin!, d.env.PATH, d.userHome)
      return bin ? { ok: true, bin } : { ok: false, error: `${program.label} (${program.bin}) is not installed on this worker` }
    }
  }
}

/** The package fields of a job as the primary sent them, or undefined. */
export function packageOf(raw: unknown): WorkerJobPayload['package'] | undefined {
  const p = raw as Record<string, unknown> | null
  if (!p || typeof p.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(p.sha256)) return undefined
  return { sha256: p.sha256, files: Number(p.files) || 0, bytes: Number(p.bytes) || 0 }
}

/** The commits a job starts at, as the primary sent them, or undefined. */
export function startOf(raw: unknown): WorkerJobPayload['start'] | undefined {
  const s = raw as Record<string, unknown> | null
  const sha = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v)
  if (!s || typeof s.parent !== 'string' || !JOB_ID_RE.test(s.parent) || !sha(s.commit)) return undefined
  return { parent: s.parent, commit: s.commit, ...(sha(s.base) ? { base: s.base, ...(sha(s.from) ? { from: s.from } : {}) } : {}) }
}

/** The task's text for a job that finds its earlier folder here, as the primary sent it, or undefined. */
export function beforeOf(raw: unknown): WorkerJobPayload['before'] | undefined {
  const prompt = (raw as { prompt?: unknown } | null | undefined)?.prompt
  return typeof prompt === 'string' && prompt ? { prompt } : undefined
}

/** Where agent packages are unpacked: `.package/` in the jobs root (a name no job id can have). */
export const packageRoot = (d: Pick<RunDeps, 'home' | 'jobsRoot'>): string => join(d.jobsRoot ?? workerJobsRoot(d.home), '.package')

/** Remove one unpacked package (read-only, so unlocked first), by the same exact-folder rules as a job's folder. */
async function removePackageDir(d: RunDeps, id: string, log: (l: string) => void): Promise<void> {
  const root = packageRoot(d)
  if (await refuseRemoval(d.home, id, d.botDirs, root)) return
  await unlockForRemoval(join(root, id)).catch(() => {})
  const r = await removeJobDir(d.home, id, d.botDirs, root)
  if (!r.removed && r.why !== 'not there') log(`job ${id}: left its package folder in place: ${r.why}`)
  await rmdir(root).catch(() => {}) // only when empty
}

/** The process groups of this worker's jobs, written down while they run (a folder of its own: `local-jobs/pids` is the dashboard's). */
export const workerJobGroups = (d: Pick<RunDeps, 'home' | 'groupMembers'>, log: (l: string) => void): JobGroups =>
  createJobGroups({ dir: join(d.home, 'worker', 'job-pids'), hold: true, log, ...(d.groupMembers ? { members: d.groupMembers } : {}) })

/** End what the jobs of an earlier run of this worker (or only job `only`) left running; returns those that may still run. */
export async function endLeftRunning(d: Pick<RunDeps, 'home' | 'jobsRoot'>, groups: JobGroups, only?: string): Promise<Set<string>> {
  const root = d.jobsRoot ?? workerJobsRoot(d.home)
  return groups.endLeft([await realpath(root).catch(() => root)], only)
}

/** Remove one folder (`isPkg`: an unpacked package) an earlier run left, or keep it when it holds git work. `idle`: asked again right before anything moves or goes. */
async function sweepFolder(d: RunDeps, name: string, base: string, isPkg: boolean, log: (l: string) => void, idle: () => boolean = () => true): Promise<void> {
  if (isPkg) await unlockForRemoval(join(base, name)).catch(() => {})
  // A folder a stopped worker left may hold an instance's git work that exists nowhere else: keep it (3 days, at most 5), never delete it.
  if (!isPkg && !await refuseRemoval(d.home, name, d.botDirs, base)) {
    // The folder of a run before it goes back to `.kept` first (runJob giveBack), or all of it stays.
    const stuck = await putBackBefore(d.home, name, d.botDirs, base, join(base, name)).then(() => null, e => (e instanceof Error ? e.message : String(e)))
    if (stuck) { log(`left a folder from an earlier run in place, it holds earlier work that could not be moved aside: ${join(base, name)}: ${stuck}`); return }
    const w = await findUnsavedWork(join(base, name), d.scanGit ? { git: d.scanGit } : {})
    if (!idle()) return
    if (w.keep) {
      const k = await keepJobDir(d.home, name, d.botDirs, base)
      log(k.kept ? `kept a folder left by an earlier run, it holds git work (${w.why}): ${k.dir}, for ${KEEP_DAYS} days` : `left a folder from an earlier run in place, it holds git work (${w.why}) and could not be moved aside: ${k.why}`)
      return
    }
  }
  if (!idle()) return
  const r = await removeJobDir(d.home, name, d.botDirs, base)
  if (r.removed) log(`removed a folder left by an earlier run: ${join(base, name)}`)
  else if (r.why !== 'not there') log(`could not remove ${join(base, name)}: ${r.why}`)
}

/**
 * Before job `id` starts here: when an earlier run of it is still written down, end what that left and clear its folder. Returns why the
 * job must not start beside it, or null.
 */
export async function clearEarlierRun(d: RunDeps, groups: JobGroups, id: string, log: (l: string) => void): Promise<string | null> {
  if (!groups.recorded(id)) return null
  if ((await endLeftRunning(d, groups, id)).has(id)) return 'what an earlier run of this job started on this worker may still run, so it was not started there again'
  const root = d.jobsRoot ?? workerJobsRoot(d.home)
  for (const isPkg of [false, true]) await sweepFolder(d, id, isPkg ? join(root, '.package') : root, isPkg, log)
  return null
}

/**
 * What a worker that was stopped hard left behind: first the programs of its jobs, then the folders (and packages, temp folders
 * and settings files). No job runs yet, so every job-id folder in the jobs root is old, but that of a job that may still run,
 * which stays as it is. Skipped while another run holds the machine's job lock.
 */
export async function sweepLeftovers(d: RunDeps, log: (l: string) => void, groups: JobGroups = workerJobGroups(d, log)): Promise<void> {
  const root = d.jobsRoot ?? workerJobsRoot(d.home)
  // Before any folder is moved or removed: a leftover is known by where it stands.
  const mayRun = await endLeftRunning(d, groups)
  await tidyKept({ home: d.home, botDirs: d.botDirs, rootDir: root, log, ...(d.scanGit ? { git: d.scanGit } : {}), readDeny: [join(d.home, 'worker')] })
  for (const t of await listCommandTmps(root, d.tmpBase)) if (!mayRun.has(t.id)) await removeCommandTmp({ home: d.home, id: t.id, botDirs: d.botDirs, jobsRoot: root, base: d.tmpBase, log })
  for (const [base, isPkg] of [[root, false], [join(root, '.package'), true]] as const) {
    for (const name of await readdir(base).catch(() => [] as string[])) {
      if (mayRun.has(name.replace(/\.grok$/, ''))) continue
      const g = !isPkg && /^(j-[a-z0-9]+)\.grok$/.exec(name)
      if (g) {
        const r = await removeGrokHome(base, g[1]!)
        if (r.removed) log(`removed a Grok home left by an earlier run: ${join(base, name)}`)
        else log(`could not remove ${join(base, name)}: ${r.why}`)
        continue
      }
      if (JOB_ID_RE.test(name)) await sweepFolder(d, name, base, isPkg, log).catch(e => log(`could not clear ${join(base, name)}: ${e instanceof Error ? e.message : String(e)}`))
    }
  }
  // Each session is in the folder of the account its job ran on.
  let accounts: Pick<ClaudeAccount, 'dir'>[] = [{ dir: null }]
  try { accounts = claudeAccounts(d.home) } catch { /* its list cannot be read: a job says so when it starts */ }
  for (const account of accounts) {
    for (const id of await sweepJobSessions(jobConfigDir(claudeEnvFor(account, d.env), d.userHome), root).catch(() => [] as string[])) log(`removed the session of job ${id}, left by an earlier run`)
  }
  // The copies of checks that were running (check-phase.ts): nothing in them is anybody's work.
  await sweepChecks(join(root, CHECKS_ROOT_NAME), log)
  for (const name of await readdir(runDir(d.home)).catch(() => [] as string[])) {
    if (/^j-[a-z0-9]+\.(settings\.json|key|claude|bridge|bundle|pack\.bundle|start|account)$/.test(name) && !mayRun.has(name.slice(0, name.indexOf('.')))) await rm(join(runDir(d.home), name), { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * The housekeeping of a worker that is not idle: what ended jobs left goes now, not at the next quiet moment, which may never come.
 * `busy`: the jobs and clones that run or wait here, read again right before each folder. `folders` false: something else may hold a
 * job here (another program of this home, a self-check not finished), so only the kept folders are looked at. A job with a written
 * down process group may still run and is left alone. Kept folders past their time go; the others lose their heavy parts.
 */
export async function tidyBusy(d: RunDeps, log: (l: string) => void, groups: JobGroups, busy: () => ReadonlySet<string>, folders: boolean): Promise<void> {
  const root = d.jobsRoot ?? workerJobsRoot(d.home)
  await tidyKept({ home: d.home, botDirs: d.botDirs, rootDir: root, busy, log, ...(d.scanGit ? { git: d.scanGit } : {}), readDeny: [join(d.home, 'worker')], ...(d.now ? { now: d.now() } : {}) })
  if (!folders) return
  const idle = (id: string) => () => !busy().has(id) && !groups.recorded(id)
  for (const [base, isPkg] of [[root, false], [join(root, '.package'), true]] as const) {
    for (const name of await readdir(base).catch(() => [] as string[])) {
      if (JOB_ID_RE.test(name) && idle(name)()) await sweepFolder(d, name, base, isPkg, log, idle(name)).catch(e => log(`could not clear ${join(base, name)}: ${e instanceof Error ? e.message : String(e)}`))
    }
  }
  for (const t of await listCommandTmps(root, d.tmpBase)) if (idle(t.id)()) await removeCommandTmp({ home: d.home, id: t.id, botDirs: d.botDirs, jobsRoot: root, base: d.tmpBase, log })
}

/** A tool's answer with the words waiting for the job, when the job will read them there (not the rounds of a wait, nor its last call). */
async function withTold(result: Promise<ToolResult>, call: unknown, waiting: string[]): Promise<ToolResult> {
  const r = await result
  const tool = call && typeof call === 'object' ? (call as { tool?: unknown }).tool : undefined
  if (!r.ok || !waiting.length || (tool !== 'note' && tool !== 'link' && tool !== 'propose')) return r
  return { ...r, told: waiting.splice(0) }
}

/** Run one job in its own folder, sandboxed, and report through `link`. Returns 'revoked' when the link says the worker is no longer accepted. */
/** The caps an Agent SDK job runs under here: what the primary sent, never above the caps, else the defaults. */
const clampBudget = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(CAP_MAX_BUDGET_USD, v) : DEFAULT_MAX_BUDGET_USD)

/** The cost and tokens of a job's sessions together. */
const spent = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined ? b : b === undefined ? a : a + b)
const addTokens = (a: JobTokens | undefined, b: JobTokens | undefined): JobTokens | undefined => {
  if (!a || !b) return a ?? b
  const cacheRead = spent(a.cacheRead, b.cacheRead), cacheCreation = spent(a.cacheCreation, b.cacheCreation)
  return { input: a.input + b.input, output: a.output + b.output, ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheCreation !== undefined ? { cacheCreation } : {}) }
}

const clampTurns = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(CAP_MAX_TURNS, Math.floor(v)) : DEFAULT_MAX_TURNS)

/**
 * Setup (folder, clone or fetch, worktree, package) can take longer than the primary waits for a
 * sign of life, so the job beats from the moment it is claimed and says each step in its log; the
 * run's own beat takes over when the child starts. `stopped` is set when the primary no longer
 * wants the job (gone, worker revoked, or cancelled): setup stops and cleans up.
 */
interface Setup {
  /** The next batch number; the run goes on from here. Take it only after stop(): a setup report still queued
   *  numbers itself when it is sent, and the primary drops a batch numbered below one it already has. */
  nextSeq(): number
  /** `fetched`: it says that the repo's host was reached. */
  step(text: string, fetched?: true): void
  /** The one line a `--with-main` job says when main was not merged in (main-note.ts). */
  note(text: string): void
  stopped: null | 'gone' | 'revoked' | 'cancel'
  signal: AbortSignal
  stop(): Promise<void>
}

function startSetup(job: WorkerJobPayload, link: JobLink, d: RunDeps, log: (l: string) => void): Setup {
  let seq = 0
  let chain: Promise<void> = Promise.resolve()
  const ac = new AbortController()
  const st: Setup = { nextSeq: () => ++seq, step: () => {}, note: () => {}, stopped: null, signal: ac.signal, stop: async () => {} }
  const send = (events: JobEvent[]) => {
    chain = chain.then(async () => {
      if (st.stopped) return
      try {
        const res = await link.report({ seq: ++seq, events })
        if (res === 'revoked') st.stopped = 'revoked'
        else if (res === 'gone') st.stopped = 'gone'
        else if (res.cancel) st.stopped = 'cancel'
      } catch (e) {
        log(`job ${job.id}: could not report (${e instanceof Error ? e.message : String(e)}); will try again`)
      }
      if (st.stopped) ac.abort()
    })
  }
  st.step = (raw, fetched) => {
    const text = maskTerminal(raw, { head: 500, secrets: [job.jobKey] }).text
    log(`job ${job.id}: ${oneLine(text, 200)}`)
    send([{ type: 'progress', text: text.slice(0, 500), ...(fetched ? { fetched } : {}) }])
  }
  // The step already says it in the log; this puts it on the job while it runs (`job status`).
  st.note = mainNote => send([{ type: 'progress', text: mainNote, mainNote: true }])
  const stopBeat = (d.setupBeat ?? ((fn: () => void) => { const t = setInterval(fn, HEARTBEAT_MS); return () => clearInterval(t) }))(() => send([]))
  // The claim itself is the first beat; the first report would also mark the job running before its child exists.
  // Every caller waits for the reports already queued: the run numbers its batches after them (see nextSeq).
  let stopping: Promise<void> | null = null
  st.stop = () => (stopping ??= (async () => { stopBeat(); await chain })())
  return st
}

/**
 * The places a job (or its setup step) may not read: the worker's private places, other jobs' folders and packages, and with
 * `net` the rest of the user's home but toolchains (homeDenyEntries). Real paths, as the sandboxes match them.
 */
async function jobOffLimits(d: RunDeps, dir: string, jobId: string, pkgRoot: string, net: boolean, /** The Claude Code config folder the job's Claude Code runs with: its own session folder in it stays readable (claudeProjectDir). */ claudeConfigDir?: string): Promise<{ privateDirs: string[]; otherJobSet: Set<string>; closedRoots: string[]; denyGlobs: string[]; ownReadDirs: string[] }> {
  // The run folder exists before the places a job may not read are listed from the home, so it is always among them.
  await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
  const real = async (p: string) => realpath(p).catch(() => p)
  // Other jobs' folders (their checkouts) are private to them: a job reads only its own.
  const jobsRootReal = await real(d.jobsRoot ?? workerJobsRoot(d.home))
  const otherJobs = (await readdir(jobsRootReal).catch(() => [] as string[])).filter(n => !n.startsWith('.') && !n.startsWith(jobId))
  // Other jobs' agent packages too (this job's own is read through its own folder name).
  const pkgRootReal = await real(pkgRoot)
  const otherPackages = (await readdir(pkgRootReal).catch(() => [] as string[])).filter(n => n !== jobId)
  // And the temp folders of their commands.
  const otherTmps = (await listCommandTmps(jobsRootReal, d.tmpBase)).filter(t => t.id !== jobId)
  // Checkouts kept after their commits could not be sent are other jobs' folders too (named even before the first one is there).
  const otherJobPaths = [...otherJobs.map(n => join(jobsRootReal, n)), keptRoot(d.home, jobsRootReal), ...otherPackages.map(n => join(pkgRootReal, n)), ...otherTmps.map(t => t.path)]
  const userReal = await real(d.userHome)
  const homeLs = net ? await readdir(userReal).catch(() => [] as string[]) : []
  const homeKids: Record<string, string[]> = {}
  if (net) for (const k of ['.local', '.cargo']) if (homeLs.includes(k)) homeKids[k] = await readdir(join(userReal, k)).catch(() => [] as string[])
  const claudeTmp = claudeSharedTmp({ uid: process.getuid?.() ?? 0, platform: process.platform, user: d.env.USER ?? d.env.LOGNAME })
  const listed = privatePlaces({ jobDir: dir, otherJobDirs: otherJobPaths, claudeDirs: await Promise.all(claudeTmp.dirs.map(real)), ...(net ? { extraDirs: homeDenyEntries({ userHome: userReal, entries: homeLs, children: homeKids }) } : {}), userHome: userReal, seeyouraiHome: await real(d.home), homeEntries: await readdir(d.home).catch(() => []), botDirs: [...d.botDirs, ...(d.extraPrivate ?? []), join(await real(d.home), 'worker')], tmuxDirs: await Promise.all(tmuxSocketDirs({ uid: process.getuid?.() ?? 0, platform: process.platform, tmuxTmpdir: d.env.TMUX_TMPDIR }).map(real)) })
  await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
  // The seeyourai home and the jobs folder hold this job's own folder, so the list above cannot name them, and a job started
  // later is not on it. Claude Code jobs get them closed whole, with the job's own folder and package opened again (jobSettings).
  // Never the user's home or a folder above it (a seeyourai home set to the user's home would close the toolchains too).
  // The job's own Claude Code session folder (where a large command output is saved for it to read back) is inside the worker's
  // ~/.claude, which is private: that place leaves the list for everything beside the way down to the folder, and is closed whole.
  // A real path, as the sandbox matches: an Ollama job's config folder is made only after this, so its parent is resolved.
  // A link to another drive or a guarded folder on the way to that session folder (the config folder, or `projects` in it) is
  // never opened here (it would hold the whole program): ~/.claude stays closed whole, so the job cannot read back large
  // output, and it cannot be taken over either (that needs the session folder).
  const realConfig = claudeConfigDir && !linkIntoGuarded(claudeProjectDir(claudeConfigDir, dir) ?? claudeConfigDir, { home: d.userHome, platform: d.platform }) ? await realpath(claudeConfigDir).catch(async () => join(await real(dirname(claudeConfigDir)), basename(claudeConfigDir))) : null
  let own = realConfig ? claudeProjectDir(realConfig, dir) : null
  // Fail closed: a folder that already holds files is not the job's alone (another working folder whose name Claude Code writes the
  // same way would share it), and the sandbox's allowRead wins over denyRead, so those files could not be kept closed. Leave it
  // closed with the rest of ~/.claude: that job just cannot read back large output.
  if (own) { try { if (readdirSync(own).length) own = null } catch { /* absent: nothing in it */ } }
  // A link in the home to the drive (or a folder) this job is on would close the job's own folder: what is beside it is closed instead.
  const tmpRoots = [commandTmpRoot(jobsRootReal, d.tmpBase), fallbackTmpRoot(jobsRootReal)]
  const jobOwn = [dir, join(pkgRootReal, jobId), ...tmpRoots.map(r => join(r, jobId)), ...(own ? [own] : [])]
  const linked = openLinkedDirs({
    privateDirs: listed, own: jobOwn, userHome: userReal, listed: [userReal, await real(d.home), jobsRootReal, pkgRootReal, ...tmpRoots],
    real: p => {
      const at = realPathUnopened(p, { home: d.userHome, platform: d.platform })
      // The words of a link into a guarded place can differ from the disk's in upper and lower case. Only a place that holds the job is opened to ask.
      if (at === p || !jobOwn.some(x => inside(x.toLowerCase(), at.toLowerCase()))) return at
      try { return realpathSync(at) } catch { return at }
    },
    list: p => readdirSync(p),
  })
  const opened = openOwnDirs({ privateDirs: linked.privateDirs, own: own ? [own] : [], list: p => { try { return readdirSync(p) } catch { return [] } } })
  const privateDirs = opened.privateDirs
  const closedRoots = [...new Set([await real(d.home), jobsRootReal, pkgRootReal, await real(join(d.userHome, '.seeyourai')), ...await closedCommandTmp(d.jobsRoot ?? workerJobsRoot(d.home), d.tmpBase), ...linked.closed, ...opened.closed])].filter(r => !inside(userReal, r))
  return { privateDirs, otherJobSet: new Set(otherJobPaths), closedRoots, denyGlobs: claudeTmp.globs, ownReadDirs: own ? [own] : [] }
}

/**
 * What a sandbox the worker writes itself (setup, a check) may not read: the job's own list with the whole home closed but
 * toolchains, shared temp folders and volumes, and every agent package. The job list drops any place that holds the checkout
 * (Claude Code's deny would win over the job's own folder); these sandboxes open their own folder again after the list, so they
 * get those whole: the seeyourai home and the jobs root, which also covers every other job's checkout, including one made later.
 */
async function stepReadDeny(d: RunDeps, dir: string, jobId: string, pkgRoot: string): Promise<string[]> {
  const { privateDirs, closedRoots } = await jobOffLimits(d, dir, jobId, pkgRoot, true)
  const holders = await Promise.all([d.home, d.jobsRoot ?? workerJobsRoot(d.home), join(d.userHome, '.seeyourai')].map(p => realpath(p).catch(() => p)))
  return [...new Set([...privateDirs, ...closedRoots, ...holders, ...await closedCommandTmp(d.jobsRoot ?? workerJobsRoot(d.home), d.tmpBase), ...await (d.setupDenyExtras ?? setupDenyExtras)(await realpath(d.userHome).catch(() => d.userHome)), await mkdir(pkgRoot, { recursive: true, mode: 0o700 }).then(() => realpath(pkgRoot)).catch(() => pkgRoot)])]
}

/** How long a done call waits to hear whether the job's commits are too big: less than the job's tool waits for an answer (job-tools-server.ts). */
const SIZE_LOOK_MS = 30_000
/** What a running job is told when its commits could not be packed. */
export const NOT_PACKED = 'your commits could not be packed: leave everything in .git as plain git made it (no links, no settings of your own), commit, and try again'

/** Characters of the program's stderr that are kept: far more than the end that is shown. */
const STDERR_KEPT = 16_000

/** How long before its time limit a job is told of it; a tenth of the limit when that is less. */
export const TIME_WARNING_MS = 5 * 60_000
/** What it is told. */
export const timeWarning = (leftMs: number): string =>
  `Your time is nearly up: about ${leftMs < 90_000 ? `${Math.round(leftMs / 1000)} seconds` : `${Math.round(leftMs / 60_000)} minutes`} left. Commit what works now, then finish: call done and say what is not finished.`

/**
 * After the limit, what the job had not committed must be sent, or given up, within this long. The primary ends a job CANCEL_GRACE_MS
 * (60 s) after the limit, and this worker hears of the limit up to a heartbeat (10 s) later: the last 10 s are for the end report.
 */
export const UNFINISHED_BY_MS = 40_000

/** How long the end of a job waits for the last lines of its terminal to be sent. */
const TERMINAL_END_MS = 3_000

/** The Claude account a job signs in with: a Claude Code job on a plan sign-in. An API-key job, Ollama and the other tools have none. */
async function accountOfJob(job: WorkerJobPayload, d: RunDeps): Promise<{ account?: ClaudeAccount; name?: string; /** The ones before it in the owner's order, and why not they. */ passed?: string }> {
  if ((job.harness ?? 'claude') !== 'claude' || job.runner === 'agent-sdk') return {}
  const { account, passed } = await claudeAccountForWork({ home: d.home, env: d.env, userHome: d.userHome, claude: () => claudeBinOf(d), now: d.now ?? Date.now })
  if (!account) throw new ClaudeAccountError(ALL_ACCOUNTS_OFF.replace('there', 'on this computer'))
  checkAccountFolder(account)
  // With one account there is nothing to tell apart, so nothing is said.
  return { account, ...(claudeAccounts(d.home).length > 1 ? { name: account.name } : {}), ...(passed.length ? { passed: passed.map(p => `${p.name}: ${p.why}`).join('; ') } : {}) }
}

export async function runJob(job: WorkerJobPayload, link: JobLink, d0: RunDeps, log: (l: string) => void): Promise<'ok' | 'revoked'> {
  const setup = startSetup(job, link, d0, log)
  let unnote: (() => Promise<void>) | undefined
  try {
    // Read once, here: the job stays on this account to its end, whatever the owner chooses meanwhile.
    let on: Awaited<ReturnType<typeof accountOfJob>>
    try {
      on = await accountOfJob(job, d0)
      // An added account stays on the owner's list while a job runs on it.
      if (on.account?.dir) unnote = await noteJobAccount(d0.home, job.id, on.account.id)
    } catch (e) {
      const why = maskTerminal(e instanceof Error ? e.message : String(e), { head: MAX_RESULT_BYTES, secrets: [job.jobKey] }).text
      log(`job ${job.id}: failed — ${oneLine(why, 160)}`)
      await link.finish({ status: 'failed', result: `${why}. The job did not start.`, reason: oneLine(why, 200), exitCode: null }).catch(() => {})
      d0.onState?.({ job: job.id, state: 'finished', detail: 'failed' })
      return 'ok'
    }
    if (on.name) setup.step(`Claude account: ${on.name}${on.passed ? ` (${on.passed})` : ''}`)
    // Everything below takes the account from the environment, as it always took this computer's own sign-in.
    const d = on.account ? { ...d0, env: claudeEnvFor(on.account, d0.env) } : d0
    // The first account's folder, when this computer keeps it elsewhere than ~/.claude, is closed to every job but its own.
    const places = [claudeAccountsRoot(d0.home), ...(d0.env.CLAUDE_CONFIG_DIR ? [await realpath(d0.env.CLAUDE_CONFIG_DIR).catch(() => d0.env.CLAUDE_CONFIG_DIR!)] : [])]
    return await runJobInner(job, link, { ...d, extraPrivate: [...(d0.extraPrivate ?? []), ...places] }, log, setup, on)
  } finally {
    await unnote?.().catch(() => {})
    await setup.stop()
  }
}

async function runJobInner(job: WorkerJobPayload, link: JobLink, d: RunDeps, log: (l: string) => void, setup: Setup, on: Awaited<ReturnType<typeof accountOfJob>>): Promise<'ok' | 'revoked'> {
  const now = d.now ?? Date.now
  /** The primary counts a job's time limit from its claim, which is about now. */
  const claimedAt = now()
  /** What the job's terminal shows, for whoever looks (workers/terminal-feed.ts): apart from the job's events, and nothing waits for it. */
  const feedDirs: string[] = []
  const feed = job.terminal && link.terminal
    ? createTerminalFeed({ send: link.terminal, secrets: () => [secret, job.jobKey], dirs: () => feedDirs, check: input => { const a = checkPlan.kind === 'run' ? checkAsked(input, checkPlan) : null; return a?.ok ? a.words : undefined }, now, log: l => log(`job ${job.id}: ${l}`) })
    : NO_FEED
  const logStep = setup.step
  setup.step = text => { logStep(text); feed.note(text) }
  const settingsFile = join(runDir(d.home), `${job.id}.settings.json`)
  const ollamaConfigDir = join(runDir(d.home), `${job.id}.claude`)
  const grokRoot = d.jobsRoot ?? workerJobsRoot(d.home)
  let grokMade = false
  const harness: JobHarness = job.harness ?? 'claude'
  const needsBrowser = job.needs?.includes('browser') === true
  const sdk = job.runner === 'agent-sdk'
  const keyFile = join(runDir(d.home), `${job.id}.key`)
  let secret = ''
  let workspaceId: string | undefined

  log(`job ${job.id}: started — ${oneLine(job.prompt, 120)}`)
  /** Whatever leaves this job loses its secrets while it is still whole, and is cut only after. */
  const mask = (text: string, max = MAX_RESULT_BYTES) => maskTerminal(text, { head: max, secrets: [secret, job.jobKey] }).text

  const failEarly = async (rawMsg: string, rawReason?: string, more: { unreachable?: true } = {}) => {
    const msg = mask(rawMsg)
    const reason = rawReason === undefined ? undefined : mask(rawReason)
    log(`job ${job.id}: failed — ${oneLine(msg, 160)}`)
    if (setup.stopped === 'gone' || setup.stopped === 'revoked') { d.onState?.({ job: job.id, state: 'finished', detail: setup.stopped }); return }
    feed.note(msg)
    await feed.end(TERMINAL_END_MS)
    await link.finish({ status: 'failed', result: msg, ...(reason ? { reason: oneLine(reason, 200) } : {}), exitCode: null, ...more }).catch(() => {})
    d.onState?.({ job: job.id, state: 'finished', detail: 'failed' })
  }
  const failBrowser = async (why: string, todo = '') => {
    const reason = `Browser preflight failed: ${why}`
    await failEarly(`${reason}. The agent did not start.${todo ? ` ${todo}` : ''}`, reason)
  }

  if (d.onlyHarnesses && !d.onlyHarnesses.includes(harness)) {
    await failEarly(`${harness} jobs require a worker computer (only ${d.onlyHarnesses.join(' or ')} run here)`)
    return 'ok'
  }
  // Checked again here, as the primary does: there is nothing to merge main into without a repo and a branch.
  if (job.withMain && (!job.repo || !job.ref)) {
    await failEarly('--with-main needs a repo and a --ref (the branch main is merged into)')
    return 'ok'
  }
  // Checked again here (the primary refuses it too): a repo is untrusted content, never run by a tool with its sandbox off.
  if (job.repo && !REPO_HARNESSES.includes(harness)) {
    await failEarly(repoHarnessRefusal(harness))
    return 'ok'
  }
  // The Agent SDK runs Claude Code underneath: no other harness, and a refusal (never a looser run) for anything it cannot hold to.
  if (sdk && harness !== 'claude') {
    await failEarly(`the Agent SDK runner only runs Claude Code jobs, not ${harness}`)
    return 'ok'
  }
  // Claude Code's Bash sandbox under Ubuntu's AppArmor user-namespace restriction: seeyourai's own bwrap copy, or a refusal here, before any model call.
  let sandboxFirst: string | undefined
  if ((harness === 'claude' || harness === 'ollama') && (d.platform ?? platform()) === 'linux') {
    const c = await (d.jobSandbox ?? defaultJobSandbox)()
    if (!c.ok) { await failEarly(sandboxExceptionRefusal(c.state)); return 'ok' }
    sandboxFirst = c.pathFirst
  }
  const persistent = !!job.instance
  // A steerable job takes `job say` messages as further turns while it works; it is still a job: it has its timeout and ends with its result.
  const steer = !persistent && job.steerable === true && harness === 'claude' && !sdk && !!link.inbox
  // Told when its time is nearly up. Not a helper (a reviewer): it has nothing to commit, and its answer is all that counts.
  const warnable = !!job.repo && !persistent && (!job.start || !!job.start.base)
  // A Claude Code job reads further turns on its input, with or without an inbox, so that it can be told.
  const streamed = persistent || steer || (warnable && harness === 'claude' && !sdk)
  if (persistent && (harness !== 'claude' || sdk)) {
    await failEarly('a live instance runs on Claude Code from an agent package only (no API-key runner)')
    return 'ok'
  }
  // Web search is a tool of Anthropic's API, given to Claude Code by `claude -p` only: never dropped without a word.
  if (job.web && (harness !== 'claude' || sdk)) {
    await failEarly('web search (--web) is for Claude Code jobs only (not the API-key runner or another tool)')
    return 'ok'
  }
  if (persistent && !link.inbox) {
    await failEarly('a live instance needs an inbox to be sent messages through')
    return 'ok'
  }
  if (needsBrowser && harness !== 'claude' && harness !== 'ollama') {
    await failBrowser(`${harness} does not use Claude Code's Bash sandbox`)
    return 'ok'
  }
  const browser = needsBrowser
    ? await (d.findBrowser ?? findJobBrowser)({ env: d.env, userHome: d.userHome, platform: platform() })
    : null
  if (needsBrowser && !browser) {
    await failBrowser('the headless browser reported by this computer is no longer available')
    return 'ok'
  }
  /** Whether this job gets the check tool, and the repo's own check. Known once the repo is there, before the agent starts. */
  let checkPlan: CheckPlan = { kind: 'none' }
  let checks: JobChecks | undefined
  const resolved = await resolveJobHarness(harness, d, job.model)
  if (!resolved.ok) {
    await failEarly(resolved.error)
    return 'ok'
  }
  if (sdk) {
    let found: { key: string; from: string; workspaceId?: string } | null = null
    try { found = await (d.apiKey ?? (a => findJobApiKey({ home: d.home, agent: a, ...(d.localJobs ? { local: true } : {}), ...(d.primaryNodeId ? { primaryNodeId: d.primaryNodeId } : {}) })))(job.agent) }
    catch (e) {
      // A key file that is refused is said as that, never as "no key" and never replaced by another key.
      await failEarly(e instanceof KeyRuleError ? e.message : e instanceof WorkspaceIdError ? `the workspace id was refused: ${e.message}` : e instanceof KeyFileError ? `the API key file was refused: ${e.message}` : noKeyMessage(job.agent))
      return 'ok'
    }
    if (!found) {
      await failEarly(noKeyMessage(job.agent))
      return 'ok'
    }
    secret = found.key
    workspaceId = found.workspaceId
    log(`job ${job.id}: runner Agent SDK, billed to the API key from ${found.from}`)
  }

  // Hosts the job may reach must not lead to this computer or its private network: resolved now, before anything is set up.
  const wantHosts = allowHostsOf(job.allowHosts)
  if (wantHosts.length) {
    const bad = await refusedHosts(wantHosts, d.resolveHost)
    if (bad.length) {
      for (const b of bad) log(`job ${job.id}: refused host ${b.host}: ${b.why}`)
      await failEarly(`the job asked for network hosts this worker refuses: ${bad.map(b => `${b.host} (${b.why})`).join('; ')}`)
      return 'ok'
    }
  }

  let dir: string
  try {
    dir = await makeJobDir(d.home, job.id, d.jobsRoot)
    feedDirs.push(...new Set([await realpath(dir).catch(() => dir), dir]))
  } catch (e) {
    await failEarly(`the worker could not make the job's folder: ${e instanceof Error ? e.message : String(e)}`)
    return 'ok'
  }

  /** Words for the job that ride on its next tool result (a job with no inbox of its own hears of a stopped command this way). */
  const toTell: string[] = []
  let cloneDir: string | null = null
  /** When a setup step began (wall clock): the agent's own sweep counts the job's processes from there. */
  let setupStartedAt: number | undefined
  /** The commit a repo job was given: what its own commits are counted from. */
  let baseSha: string | null = null
  /** `--with-main`: the two commits of the merge commit that is the base, and the line said when there was none to be had. */
  let upstream: Upstream | undefined
  let remoteTips: string[] = []
  let mainTip: string | undefined
  let mainNote: string | undefined
  let conflicts: string[] | undefined
  /** What the job could not read (set once known): the sandbox the folder's git work is looked at in hides the same places. */
  let scanDeny: string[] = []
  /** A live instance's folder has been looked through for git work, and kept when it held some (never twice). */
  let unsavedChecked: { kept: KeptCheckout | null; why: string } | null = null
  let revoked = false
  /** The dashboard is stopping: this job is left as it is, for the next start. */
  let left = false
  /** Its earlier folder is in this one, and goes back to `.kept` unless the job ends done: not blocked, and with no commits lost. */
  let tookBefore = false
  let endedDone = false
  let saidBlocked = false
  /** Move the earlier folder back to `.kept`; in words, why it is still in this one (which must then stay), or null. */
  const giveBack = async (): Promise<string | null> => {
    if (!tookBefore || endedDone) return null
    try { await putBackBefore(d.home, job.id, d.botDirs, d.before!, dir); return null } catch (e) {
      return `the work from before the interruption is still on ${hostname()} at ${join(dir, BEFORE_DIR_NAME, 'checkout')}: it could not be moved to ${keptRoot(d.home, d.before)} (${e instanceof Error ? e.message : String(e)})`
    }
  }
  // The primary no longer wants this job: nothing further is set up, and the folders go in the finally below.
  const stoppedInSetup = async (): Promise<'ok' | 'revoked'> => {
    log(`job ${job.id}: stopped during setup (${setup.stopped}); cleaning up`)
    if (setup.stopped === 'cancel') await link.finish({ status: 'cancelled', result: '', reason: 'cancelled', exitCode: null }).catch(() => {})
    d.onState?.({ job: job.id, state: 'finished', detail: setup.stopped ?? 'stopped' })
    return setup.stopped === 'revoked' ? 'revoked' : 'ok'
  }
  // Where an agent package is unpacked: read-only, beside the jobs' folders and never inside one.
  const pkgRoot = packageRoot(d)
  let pkgDir: string | null = null
  /** The temp folder of the job's commands (Claude Code and Ollama jobs). */
  let commandTmp: string | undefined
  let stopKeepingTmp = () => {}
  /** Look through a live instance's folder (no repo of its own) for git work found nowhere else, and keep the folder if there is some. Once. */
  const keepUnsavedWork = async (): Promise<{ kept: KeptCheckout | null; why: string } | null> => {
    if (!persistent || job.repo) return null
    if (unsavedChecked) return unsavedChecked
    const w = await findUnsavedWork(dir, { readDeny: scanDeny, ...(d.scanGit ? { git: d.scanGit } : {}) })
    if (!w.keep) return (unsavedChecked = { kept: null, why: '' })
    const k = await keepJobDir(d.home, job.id, d.botDirs, d.jobsRoot)
    if (k.kept) log(`job ${job.id}: its folder held git work (${w.why}); kept at ${k.dir} for ${KEEP_DAYS} days`)
    else log(`job ${job.id}: its folder held git work (${w.why}) but could not be kept: ${k.why}`)
    return (unsavedChecked = { why: w.why, kept: k.kept ? { computer: hostname(), dir: k.dir, days: KEEP_DAYS } : null })
  }
  /** Its checkout holds work that did not get away and could not be moved to `.kept`: why it must stay where it is. */
  let mustStay: string | null = null
  /** The job's Claude Code session, kept while it runs when its owner may take it over. */
  let session: JobSession | null = null
  /** A trusted computer's agent network: the worker's own any-host proxy, for the job's life. */
  let openProxy: EgressProxy | null = null
  try {
    // The repo's file as it was before the agent started.
    let jobJson: Awaited<ReturnType<typeof readJobJson>> = { kind: 'none' }
    if (job.repo) {
      try {
        const wt = await prepareJobWorktree({ home: d.home, jobDir: dir, repo: job.repo, ref: job.ref, ...(job.withMain ? { withMain: true } : {}), allowLocal: d.allowLocalRepo, exec: d.gitExec, onStep: setup.step, signal: setup.signal, now, ...(d.checkoutTimeoutMs ? { checkoutTimeoutMs: d.checkoutTimeoutMs } : {}) })
        cloneDir = wt.cloneDir
        upstream = wt.upstream
        remoteTips = wt.remoteTips
        mainTip = wt.mainTip
        mainNote = wt.mainNote
        conflicts = wt.conflicts
        if (mainNote) {
          setup.note(mainNote)
          const finish = link.finish
          link = { ...link, finish: body => finish({ ...body, mainNote }) }
        }
        baseSha = await headOf(dir)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (setup.stopped) return await stoppedInSetup()
        await failEarly(msg, msg, e instanceof HostUnreachable ? { unreachable: true } : {})
        return 'ok'
      }
      if (setup.stopped) return await stoppedInSetup()
      // The repo's setup step (workers/setup-phase.ts): only for a repo the computer that queued the job trusts, before
      // anything else is given to the job. A failed setup ends the job here: the agent never starts on a half-installed tree.
      jobJson = await readJobJson(dir)
      const plan = planSetup({ grant: job.setup, jobJson, allowHosts: allowHostsOf(job.allowHosts) })
      if (plan.kind === 'skip') setup.step(plan.note)
      else if (plan.kind === 'fail') {
        await failEarly(plan.reason, plan.reason)
        return 'ok'
      } else if (plan.kind === 'run') {
        for (const n of plan.notes) setup.step(n)
        // The owner's own command is not repeated where agents read the log; the repo's is the repo's.
        setup.step(`Setup: ${plan.from === 'owner' ? 'the owner\'s command (--setup)' : `${maskTerminal(plan.run, { head: 300 }).text} (${JOB_JSON_PATH})`}; network: ${plan.open ? 'any public host over HTTPS (trusted computer)' : plan.hosts.length ? plan.hosts.join(', ') : 'none'}; limit ${Math.round(plan.timeoutSec / 60) || 1} min`)
        // This job's agent package is unpacked only after setup and its leftovers are gone.
        const setupDeny = await stepReadDeny(d, dir, job.id, pkgRoot)
        let shown = 0
        const out = await runSetupStep({
          jobId: job.id, jobDir: dir, run: plan.run, hosts: plan.hosts, ...(plan.open ? { open: true } : {}), timeoutSec: plan.timeoutSec, readDeny: setupDeny, toolDirs: [...homeToolDirs(d.userHome), ...linuxbrewToolDirs()],
          path: d.env.PATH ?? '/usr/bin:/bin', signal: setup.signal, now, log,
          // Its process group is recorded as a job's, as the agent's is (local jobs: the daemon refuses a call from inside a job).
          onStarted: pid => d.onState?.({ job: job.id, state: 'setup-started', pid }),
          ...(d.resolveHost ? { resolve: d.resolveHost } : {}), ...(d.setupDial ? { dial: d.setupDial } : {}), ...(d.setupTimer ? { timer: d.setupTimer } : {}),
          onLine: l => {
            if (shown < MAX_SETUP_EVENT_LINES) setup.step(`setup | ${l}`)
            else if (shown === MAX_SETUP_EVENT_LINES) setup.step(`setup | (more output in ${SETUP_DIR_NAME}/${SETUP_LOG_NAME} in the checkout)`)
            shown++
          },
        })
        if (!out.ok) {
          if (out.stopped || setup.stopped) return await stoppedInSetup()
          await failEarly(`${out.reason}. The agent did not start.\n\nLast lines of the setup log:\n${out.tail.join('\n')}`, out.reason)
          return 'ok'
        }
        setupStartedAt = out.startedAt
        setup.step(`Setup done in ${out.seconds}s; its log is ${SETUP_DIR_NAME}/${SETUP_LOG_NAME} in the checkout`)
      }
      if (setup.stopped) return await stoppedInSetup()
      // A helper, or a job that goes on from a finished one: only now, after setup ran at the commit the change builds on (so the change cannot alter what setup runs), the
      // checkout moves to those commits. What a helper adds is counted from there; a job that goes on is counted from where the first one began.
      if (job.start) {
        const at = join(runDir(d.home), `${job.id}.start`)
        const { base: from0, from, ...at0 } = job.start
        const what = from0 ? 'the commits to go on from' : 'the commits to review'
        let why: string | null
        try {
          const data = await link.fetchStart?.()
          await mkdir(at, { recursive: true, mode: 0o700 })
          if (data) await writeFile(join(at, 'start.bundle'), data, { mode: 0o600 })
          const { privateDirs, closedRoots } = await jobOffLimits(d, dir, job.id, pkgRoot, true)
          const git = { jobDir: dir, file: join(at, 'start.bundle'), readDeny: [...privateDirs, ...closedRoots], ...(d.scanGit ? { git: d.scanGit } : {}) }
          why = data ? await applyStart({ ...at0, ...git }) : 'the primary did not send them'
          if (!why && from0) {
            const began = await startedAt({ ...git, base: from0, commit: job.start.commit, ...(from ? { from } : {}) })
            if (began.ok) upstream = began.upstream
            else why = began.why
          }
        } catch (e) { why = e instanceof Error ? e.message : String(e) } finally { await rm(at, { recursive: true, force: true }).catch(() => {}) }
        if (why) { await failEarly(`${what} could not be put in place: ${why}`, `${what} could not be put in place`); return 'ok' }
        baseSha = from0 ?? job.start.commit
        setup.step(`At commit ${job.start.commit.slice(0, 12)} of job ${job.start.parent}, to ${from0 ? 'go on from' : 'review'}`)
      }
    }
    // The check tool: also for a job that did not say --needs browser, which gets nothing else from the browser found here. Looking
    // for one reads a folder or two; nothing is started.
    const os = d.platform ?? platform()
    const toolDirs = [...homeToolDirs(d.userHome), ...linuxbrewToolDirs()]
    let checkBrowser = browser && startsInCheck(browser, os, toolDirs) ? browser : null
    if (!browser && job.repo && !persistent && job.trustedComputer === true && (os === 'darwin' || os === 'linux') && (harness === 'claude' || harness === 'ollama')) {
      const found = await (d.findBrowser ?? findJobBrowser)({ env: d.env, userHome: d.userHome, platform: os })
      if (found && startsInCheck(found, os, toolDirs)) checkBrowser = { executable: found.executable, readPath: found.readPath }
    }
    if (harness === 'claude' || harness === 'ollama') {
      checkPlan = planCheck({ jobJson, repo: !!job.repo, trustedComputer: job.trustedComputer === true, platform: os, browser: checkBrowser !== null, wanted: needsBrowser, tools: !!link.tool && d.toolServer !== null, instance: persistent,
        noSandbox: os === 'linux' && checkBrowser && job.repo && !persistent && job.trustedComputer === true ? await (d.checkRefusal ?? checkSandboxRefusal)() : null })
    }
    if (checkPlan.kind === 'skip') setup.step(checkPlan.note)
    if (checkPlan.kind === 'run') setup.step(`The agent may look at pages in a headless browser (${checkBrowser!.executable})${checkPlan.repo ? `, or run the repo's check: ${maskTerminal(checkPlan.repo.run, { head: 300 }).text} (${JOB_JSON_PATH})` : ''}`)
    const noCard = checkPlan.kind === 'run' && os === 'linux' ? (await (d.checkCard ?? linuxCard)()).why : undefined
    if (noCard) setup.step(`Its 3D pages are drawn in software: ${noCard}`)
    const browserNote = browserJobNote({ browser: os === 'darwin' ? checkBrowser : browser ?? (checkPlan.kind === 'run' ? checkBrowser : null), own: !!browser, trusted: job.trustedComputer === true, platform: platform(), ...(checkPlan.kind === 'run' ? { check: { run: checkPlan.repo?.run } } : {}) })

    // The agent package: fetched over the same link, its hash checked, then written into a
    // READ-ONLY folder outside the job's own and given to Claude Code as extra system prompt.
    let promptFile: string | undefined
    let pluginDir: string | undefined
    let pkgSkills: string[] = []
    if (job.package) {
      if (harness !== 'claude' && harness !== 'ollama') {
        await failEarly('an agent package is only sent to jobs run by Claude Code or Ollama')
        return 'ok'
      }
      try {
        const gz = await link.fetchPackage?.()
        if (!gz) throw new PackageError('the package could not be fetched from the primary')
        pkgDir = await makeJobDir(d.home, job.id, pkgRoot)
        const done = await unpackPackage(gz, { sha256: job.package.sha256, jobId: job.id, destDir: pkgDir, now: now(), liveSkills: true, browserNote })
        promptFile = done.promptFile
        pluginDir = done.pluginDir
        pkgSkills = done.skills
        for (const t of done.stripped) setup.step(`Skill file cleaned: ${t}`)
        pkgDir = done.dest
        log(`job ${job.id}: package ${done.files} files, ${done.bytes} bytes, ${job.package.sha256.slice(0, 12)}`)
        setup.step(`Unpacked the agent package (${done.files} files)`)
        // What the job got, in the job log: the size by part, and how the skills and the MCP list reach it.
        setup.step(`Package size: ${done.bytes} bytes (${Object.entries(done.parts).map(([k, n]) => `${k} ${n}`).join(', ')}), read-only, outside ${job.repo ? 'the repo checkout' : 'the job folder'}`)
        setup.step(done.pluginDir ? `Skills live (loaded with --plugin-dir): ${done.skills.join(', ')}` : 'No skills in the package')
        setup.step(done.mcp.length ? `The agent's MCP servers are listed with secrets removed and NOT started in this job: ${done.mcp.join(', ')}` : 'No MCP servers listed')
      } catch (e) {
        await failEarly(`the agent package was refused: ${e instanceof Error ? e.message : String(e)}`)
        return 'ok'
      }
    } else if (job.agent && harness !== 'claude' && harness !== 'ollama') setup.step(`Skills, notes and instructions are not sent to ${harness} jobs (only Claude Code reads the package): this job has the prompt alone`)

    if (setup.stopped) return await stoppedInSetup()
    // The job's tool server (ask, propose, note, link, done), for Claude Code and Ollama jobs: it talks to the runner
    // through a folder inside the job folder, and the runner sends its calls to the primary with the job's key.
    let toolServer: JobToolServer | undefined
    let bridge: ReturnType<typeof bridgeRunner> | undefined
    /** Say something in the job's log: a setup step now, an event of the run once it runs. */
    let say = (text: string) => setup.step(text)
    if ((harness === 'claude' || harness === 'ollama') && link.tool && d.toolServer !== null) {
      const argv = d.toolServer ?? [...defaultSelfRun(d), 'internal', 'job-tools']
      await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
      // The bridge is in the run folder too: the job's sandbox cannot write there, so it cannot forge a request or an answer.
      const bdir = join(runDir(d.home), `${job.id}.bridge`)
      await rm(bdir, { recursive: true, force: true }).catch(() => {})
      await mkdir(bdir, { recursive: true, mode: 0o700 })
      toolServer = toolServerCommand({ runDir: runDir(d.home), argv, bridgeDir: bdir, ...(d.toolServer ? {} : { emptyConfig: '/dev/null' }), ...(checkPlan.kind === 'run' ? { check: true } : {}) })
      if (checkPlan.kind === 'run' && checkBrowser) {
        const browser = checkBrowser
        const checksRoot = join(await realpath(d.jobsRoot ?? workerJobsRoot(d.home)), CHECKS_ROOT_NAME)
        checks = createJobChecks({
          say: text => say(text), repo: checkPlan.repo, noRepo: checkPlan.noRepo,
          // The list of what it may not read is made for each check: other jobs come and go while this one runs.
          run: async (signal, work) => (d.runCheck ?? runCheck)({ jobId: job.id, jobDir: dir, root: checksRoot, ...work, browser, readDeny: await stepReadDeny(d, dir, job.id, pkgRoot), toolDirs, path: d.env.PATH ?? '/usr/bin:/bin', cacheDir: systemCacheDir, signal, log }),
          clear: () => removeShaders(checksRoot, job.id).catch(e => log(`job ${job.id}: could not remove its shader folder: ${e instanceof Error ? e.message : String(e)}`)),
        })
      }
      // A check is this computer's to run: its calls are answered here, whether the job has one or not, and never sent on.
      bridge = bridgeRunner(bdir, call => !isCheckCall(call) ? withTold(callWithCommits(call).then(r => heardDone(call, r)), call, toTell) : checks ? checks.tool(call) : Promise.resolve({ ok: false, error: 'this job has no check to run', status: 404 }))
    }

    /** It called done: what it left uncommitted it left on purpose. */
    let saidDone = false
    /** The job may say with its done call that it is blocked: its program still exits 0. */
    const heardDone = (call: unknown, r: ToolResult): ToolResult => {
      const c = call as { tool?: unknown; blocked?: unknown } | null
      if (r.ok && c?.tool === 'done') { saidDone = true; saidBlocked = c.blocked === true }
      return r
    }
    /** What git may not read in the job's folder, while the job runs and after it: everything the job may not. Set before the job starts. */
    let packDeny: string[] = []
    /** What every pack of its commits is told beside the commit they are counted from. */
    const packFrom = () => ({ ...(upstream ? { upstream } : {}), remoteTips, ...(mainTip ? { mainTip } : {}), readDeny: packDeny, ...(d.scanGit ? { git: d.scanGit } : {}), ...(d.maxBundleBytes ? { maxBytes: d.maxBundleBytes } : {}) })
    let packing: Promise<unknown> = Promise.resolve()
    const tooBigToJob = (made: Extract<MadeBundle, { kind: 'toobig' }>) => mask(`your commits are too big to send (${tooBigWords(made)})`)
    let toldTooBig = false
    /** Its first done call, when its commits would not come back: why, so that it can still make them smaller. Told once; what cannot be found out in time stops nothing. */
    const tooBigToEnd = async (): Promise<string | null> => {
      if (toldTooBig || !job.repo || !baseSha) return null
      const base = baseSha
      const file = join(runDir(d.home), `${job.id}.size.bundle`)
      const look = packing.then(async () => {
        try {
          const made = await makeJobBundle({ jobDir: dir, ...(commandTmp ? { tmpDir: commandTmp } : {}), jobId: job.id, baseSha: base, ...packFrom(), outFile: file })
          return made.kind === 'toobig' ? tooBigToJob(made) : null
        } catch { return null } finally { await rm(file, { force: true }).catch(() => {}) }
      })
      packing = look
      let timer: ReturnType<typeof setTimeout> | undefined
      const why = await Promise.race([look, new Promise<null>(r => { timer = setTimeout(() => r(null), SIZE_LOOK_MS) })])
      clearTimeout(timer)
      if (!why) return null
      toldTooBig = true
      return `${why}. The job has not ended. As they are, they will NOT come back: take large files that do not belong in the repo out of your commits (amend or squash, so that no commit holds them), then call done again. If they must stay, call done again and say so`
    }
    /** A call that is about the job's commits (NEEDS_COMMITS) takes them along: packed here, now, from its checkout, and sent first. */
    const callWithCommits = async (call: unknown): Promise<ToolResult> => {
      const name = call && typeof call === 'object' ? (call as { tool?: unknown }).tool : undefined
      if (name === 'done') {
        const why = await tooBigToEnd()
        if (why) return { ok: false, error: why, status: 422 }
      }
      if (!NEEDS_COMMITS.includes(name as string) || !job.repo || !baseSha || !link.sendPack) return link.tool!(call)
      const base = baseSha
      const file = join(runDir(d.home), `${job.id}.pack.bundle`)
      const pack = packing.then(async (): Promise<ToolResult | null> => {
        try {
          const made = await makeJobBundle({ jobDir: dir, ...(commandTmp ? { tmpDir: commandTmp } : {}), jobId: job.id, baseSha: base, ...packFrom(), outFile: file })
          if (made.kind === 'none') return { ok: false, error: 'there is no commit of yours yet: commit your work first', status: 409 }
          // The job still runs and could have swapped a folder for a link while its .git was read here, outside the sandbox: why it failed may name
          // what it cannot see itself, so it is told one fixed sentence and the detail stays in this computer's log.
          if (made.kind === 'failed') log(`job ${job.id}: its commits could not be packed while it ran: ${mask(made.why)}`)
          if (made.kind !== 'ok') return { ok: false, error: made.kind === 'toobig' ? tooBigToJob(made) : NOT_PACKED, status: 422 }
          // A reviewer reads the change from the merge it started on, which only travels under commits made on top of it.
          if (made.baseGone) return { ok: false, error: 'your commits no longer hold the merge you started from (an amend, a rebase or a squash took it out), so nobody could review them: put your changes in commits on top of it', status: 422 }
          const sent = await link.sendPack!({ file, commits: made.commits, base, ...(upstream ? { from: upstream.from } : {}) })
          return sent.ok ? null : { ok: false, error: sent.error, status: sent.status ?? 502 }
        } catch (e) { log(`job ${job.id}: its commits could not be sent: ${e instanceof Error ? e.message : String(e)}`); return { ok: false, error: 'your commits could not be sent: try once more', status: 502 } } finally { await rm(file, { force: true }).catch(() => {}) }
      })
      packing = pack
      return (await pack) ?? link.tool!(call)
    }

    const real = async (p: string) => realpath(p).catch(() => p)
    // A trusted computer (the primary's word, sent with the job): normal network for the agent, through the worker's own proxy
    // (any public host over HTTPS, never this computer or its network). Only Claude Code's sandbox (Claude Code, Ollama) is
    // pointed at it; other tools keep their own closed network.
    if (job.trustedComputer === true && (harness === 'claude' || harness === 'ollama')) {
      // No proxy, no network: never a looser run than asked for.
      openProxy = await startEgressProxy({ hosts: [], anyHost: true, ...(d.resolveHost ? { resolve: d.resolveHost } : {}), ...(d.setupDial ? { dial: d.setupDial } : {}) })
        .catch((e: unknown) => { setup.step(`Trusted computer, but its network proxy could not start (${e instanceof Error ? e.message : String(e)}): this job has no network`); return null })
      if (openProxy) setup.step('Network: normal for this job (trusted computer): any public host over HTTPS, nothing on this computer or its network')
    } else if (job.trustedComputer === true) setup.step(`Trusted computer, but ${harness} jobs keep a closed network (only Claude Code's sandbox can be opened)`)
    // A job that may reach the network gets the rest of the user's home closed too (homeDenyEntries).
    // So does a job with web search: what it reads could go out in a search, so it reads as little of the home as one with network.
    // A clone (instance) on a trusted computer gets web search too, by default (it is a Claude Code run; an untrusted computer's clone stays without).
    const web = job.web === true || (persistent && job.trustedComputer === true && harness === 'claude' && !sdk)
    const allowHosts = allowHostsOf(job.allowHosts)
    // The config folder the job's Claude Code runs with (Claude Code, Ollama's Claude Code and the Agent SDK's): as jobEnv passes it.
    const claudeConfigDir = harness === 'ollama' ? ollamaConfigDir : harness === 'claude' ? jobConfigDir(d.env, d.userHome) : undefined
    const { privateDirs, otherJobSet, closedRoots, denyGlobs, ownReadDirs } = await jobOffLimits(d, dir, job.id, pkgRoot, allowHosts.length > 0 || openProxy !== null || web, claudeConfigDir)
    // Kept only in a folder that is this job's alone (jobOffLimits opened it to the job): with none, the job runs as before and cannot be taken over.
    if (job.takeOver && harness === 'claude' && !sdk && !persistent && ownReadDirs[0]) session = createJobSession({ configDir: claudeConfigDir!, dir: ownReadDirs[0] })
    packDeny = scanDeny = [...privateDirs, ...closedRoots]
    if (allowHosts.length && !openProxy) setup.step(`Network allowed for this job: ${allowHosts.join(', ')}`)
    if (web) setup.step('Web search allowed for this job (it runs on Anthropic\'s side: no network is opened on this computer)')
    // Claude Code's commands get a temp folder beside the job's (jobEnvFile says why not in it). Another program's sandbox knows only the job's folder.
    const claudeSandbox = harness === 'claude' || harness === 'ollama'
    if (claudeSandbox) {
      const jobsRoot = d.jobsRoot ?? workerJobsRoot(d.home)
      commandTmp = await makeCommandTmp({ home: d.home, id: job.id, jobsRoot, base: d.tmpBase, log })
      stopKeepingTmp = keepCommandTmp(commandTmp, jobsRoot, { base: d.tmpBase })
    }
    // Linux: the git files the job may not write are made real first, or the sandbox's placeholders for them stop its git (makeGitDenyReal).
    if (job.repo && claudeSandbox && os === 'linux') await makeGitDenyReal(dir)
    const settings = jobSettings({ jobDir: dir, sandboxGitDeny: await sandboxGitDeny(dir, os), ...(commandTmp ? { commandTmp } : {}), privateDirs, closedRoots, denyGlobs, ...(openProxy ? { openProxyPort: openProxy.port } : allowHosts.length ? { allowHosts } : {}), ...(pkgDir ? { packageDir: pkgDir } : {}), withTools: !!toolServer, ...(pluginDir && !sdk ? { skills: true } : {}), ...(web ? { web: true } : {}), trustedComputer: job.trustedComputer, browser: browser ?? undefined, ownReadDirs })
    // The job's own temp folder lives in the checkout (Claude Code's own files, package caches, the env file). The probe uses the job sandbox settings,
    // before adding the SDK's API-key helper.
    const tmpDir = await makeJobTmpDir(dir, commandTmp)
    // The folder for files the job brings back, when the primary keeps them (an older one does not say so, and the job is not told).
    const outputs = job.files === true && !persistent && !!link.sendFile
    if (outputs) await makeOutputDir(dir)
    // Only in Claude Code's sandbox, as on the primary's own computer: the other tools' own ones were not looked at for a second checkout.
    if (d.before && claudeSandbox) tookBefore = await takeBefore(d.home, job.id, d.botDirs, d.before, dir)
    if (tookBefore && job.before) setup.step(`The folder of its first run was still on this computer: it is in ${BEFORE_DIR_NAME}/checkout`)
    // Only a trusted computer's browser job got anything widened, so only it is checked; elsewhere the job runs as before.
    // On a Mac no browser can start in Claude Code's own sandbox (Chromium must register a system service, and no setting allows that): the
    // check tool starts it, in the check's sandbox. So there is nothing to try here, and without the tool there is no browser to give.
    if (browser && job.trustedComputer === true && os === 'darwin') {
      if (checkPlan.kind !== 'run') {
        const no = checkPlan.kind === 'skip' ? checkPlan : { note: 'the browser check is not available to this job', todo: '' }
        await failBrowser(no.note, no.todo)
        return 'ok'
      }
    } else if (browser && job.trustedComputer === true) {
      await writeFileAtomic(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 })
      let probeDir: string | undefined
      let why: string | null
      try {
        // The installed binary can live under the closed seeyourai home. Stage a temporary copy in the job's
        // writable area so compiled installs can probe without opening another sandbox read path.
        const binary = compiledBinary()
        let compiled: string | undefined
        if (binary) {
          probeDir = await mkdtemp(join(tmpDir, 'probe-launcher-'))
          compiled = join(probeDir, 'seeyourai')
          await copyFile(binary, compiled, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        }
        why = await (d.browserPreflight ?? browserPreflight)({
          claudeBin: resolved.bin, settingsFile, cwd: dir, tmpDir, executable: browser.executable, ambient: sandboxFirst ? { ...d.env, PATH: pathWithSandbox(d.env.PATH, sandboxFirst) } : d.env,
          signal: setup.signal, compiled, bind: platform() === 'linux',
        })
      } catch (e) {
        why = e instanceof Error ? e.message : String(e)
      } finally {
        if (probeDir) await rm(probeDir, { recursive: true, force: true }).catch(() => {})
      }
      if (setup.stopped) return await stoppedInSetup()
      if (why !== null) {
        await failBrowser(why)
        return 'ok'
      }
      setup.step(`Browser preflight passed. Headless browser: ${browser.executable}`)
    }
    // The key: a file in the run folder (the job's sandbox may not read it), named by the key helper, gone with the job.
    if (sdk) await writeFileAtomic(keyFile, `${secret}\n`, { mode: 0o600 })
    await writeFileAtomic(settingsFile, JSON.stringify(sdk ? withKeyHelper(settings, keyFile, workspaceId) : settings, null, 2), { mode: 0o600 })
    if (harness === 'ollama') await mkdir(ollamaConfigDir, { recursive: true, mode: 0o700 })

    // A Grok job gets its own Grok home (sign-in copy + its sandbox profile with the private places denied), gone with the job.
    let grok: { home: string; profile: string } | undefined
    if (harness === 'grok') {
      const userReal = await real(d.userHome)
      const grokDirs = realGrokDirs({ userHome: userReal, grokHome: d.env.GROK_HOME ? await real(d.env.GROK_HOME) : undefined })
      // The private places for Claude include the whole ~/.grok; a Grok job gets each entry of it but the one holding the grok program.
      const wholeGrok = new Set(grokDirs)
      const grokEntries = await grokDenyEntries({ dirs: grokDirs, binary: resolved.bin })
      const gh = await makeGrokHome({
        root: grokRoot, id: job.id,
        authSource: join(d.env.GROK_HOME || join(d.userHome, '.grok'), 'auth.json'),
        deny: [
          ...[...new Set([...privateDirs.filter(p => !wholeGrok.has(p)), ...grokEntries])].filter(p => !inside(dir, p) && (!inside(grokRoot, p) || otherJobSet.has(p)) && !inside(p, grokRoot)),
          // The checkout's hooks and pointers elsewhere, closed (Grok's profile cannot make a file read-only, only closed;
          // git runs without these). Its config and .gitmodules must stay readable for git, so they are not on the list.
          ...GROK_GIT_DENY.map(f => join(dir, f)),
        ],
        denyGlobs: [...grokClosedGlobs({ closedRoots, own: [dir, join(await real(grokRoot), `${job.id}.grok`)] }), ...denyGlobs.filter(grokGlobOk)],
      })
      grokMade = true
      if (!gh.signedIn) log(`job ${job.id}: no Grok sign-in found to copy; Grok will report being signed out`)
      grok = { home: gh.dir, profile: GROK_JOB_PROFILE }
    }

    // The job has the ask tool: its task ends with one line saying a question written in the reply is lost (an instance keeps its own header).
    // A web job with no agent package (whose instructions say it) is told in its task that what the web returns is data.
    // So is a clone that has web search from its computer's trust: its package was built without --web, so it does not say it.
    const prompt = [web && (!pkgDir || job.web !== true) ? WEB_UNTRUSTED_LINE : undefined, !pkgDir ? browserNote : undefined, outputs ? outputsTaskLine() : undefined, mainNote ? mainTaskNote(mainNote, conflicts) : undefined, tookBefore && job.before ? job.before.prompt : job.prompt]
      .filter((part): part is string => part !== undefined).join('\n\n')
    const taskText = toolServer && !persistent ? withToolReminder(prompt) : prompt
    if (sdk && pluginDir) setup.step('The API-key runner reads skills as text (the Agent SDK is not given the skills plugin): they stay listed in the prompt')
    /** The program with `text` as its task; `kept` = the session it starts, or goes on with. Its limits are the same every time. */
    const commandFor = (text: string, kept?: { id: string; resume: boolean }): { args: string[]; env: Record<string, string>; stdin?: string } => sdk
      ? {
          args: sdkJobArgs({ selfRun: d.jobSdk ?? defaultSelfRun(d), claudeBin: resolved.bin, settingsFile, cwd: dir, maxBudgetUsd: clampBudget(job.maxBudgetUsd), maxTurns: clampTurns(job.maxTurns), model: job.model, promptFile, toolServer }),
          env: withJobTmp(sdkJobEnv(d.env), tmpDir),
          stdin: text,
        }
      : buildJobCommand({
          harness,
          bin: resolved.bin,
          prompt: text,
          settingsFile,
          model: resolved.ollama?.model ?? job.model,
          ambient: d.env,
          promptFile,
          ...(pluginDir ? { pluginDir } : {}),
          ...(streamed ? { streamInput: true } : {}),
          ...(web ? { web: true } : {}),
          ...(toolServer ? { toolServer } : {}),
          ...(grok ? { grok } : {}),
          tmpDir,
          ollama: resolved.ollama ? { url: resolved.ollama.url, configDir: ollamaConfigDir } : undefined,
          ...(kept ? { session: kept } : {}),
        })
    const cmd = commandFor(taskText, await session?.args())
    // The Agent SDK child starts in the run folder, which the job cannot write: a repo's own bunfig.toml or .env never meets it. Claude Code itself gets the job's folder as its working folder (--cwd).
    // Scanned before the child starts and again when its report arrives; a file made in between counts, and either scan failing stops the job.
    const scanPlaces = localScanPlaces({ jobDir: dir, userHome: d.userHome, ...(cmd.env.HOME ? { ambientHome: cmd.env.HOME } : {}), ...(cmd.env.CLAUDE_CONFIG_DIR ? { configDir: cmd.env.CLAUDE_CONFIG_DIR } : {}) })
    const syncedNames = new Set<string>()
    const syncRoots = new Set([join(d.userHome, '.claude', 'skills'), ...(cmd.env.HOME ? [join(cmd.env.HOME, '.claude', 'skills')] : []), ...(cmd.env.CLAUDE_CONFIG_DIR ? [join(cmd.env.CLAUDE_CONFIG_DIR, 'skills')] : [])])
    const unread = new Set<string>()
    const guardedHome = { home: d.userHome, platform: d.platform }
    const namesBefore = localExtensionNames(scanPlaces.roots, scanPlaces.direct, syncedNames, syncRoots, unread, guardedHome)
    // Looked up before the child starts: nothing may be awaited between the spawn and the readers below, or a fast child's output can be gone before they attach.
    // What paid for it, when this computer knows: the key it injected, or a plan sign-in. Nothing when unknown.
    const jobBilling: 'plan' | 'api-key' | undefined = sdk ? 'api-key'
      : harness !== 'claude' || resolved.ollama ? undefined
        // The saved plan name is the first account's: an added one is asked itself.
        : on.account?.dir && !d.authKind ? await claudeAccountOnPlan({ home: d.home, env: d.env, userHome: d.userHome, claude: () => resolved.bin, now }, on.account).then(p => p ? 'plan' as const : undefined)
        : await (d.authKind ?? (async () => (await readAuth({ botDir: join(d.home, 'worker'), env: cmd.env, home: d.home, claudeHome: cmd.env.CLAUDE_CONFIG_DIR || join(d.userHome, '.claude') }).catch(() => null))?.kind))().catch(() => undefined)
    // An instance keeps its stdin open for the rest of its life: its first turn is the prompt, the rest come from its inbox.
    const userTurn = (text: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`
    interface Program {
      child: ReturnType<typeof processLauncher.start>
      unit: JobUnit
      /** The worker itself killed it. */
      killed?: true
      sweeper: JobSweeper | null
      startedAt: number
      /** Only it has gone (what it left running is ended next). */
      gone: Promise<void>
      /** It and everything it left running are gone: its exit code. */
      exited: Promise<number | null>
    }
    /** The job's program now; null between two of them (its owner has taken the job over). */
    let live: Program | null = null
    /** After the last program ended, the job's processes could be listed: nothing of it runs any more. */
    let listed = false
    const openUnit = () => (d.jobUnit ?? jobUnit)(job.id, log)
    const launch = (c: ReturnType<typeof commandFor>, unit: JobUnit): Program => {
      // Only the Claude Code a job starts gets seeyourai's own bwrap copy first on PATH; everything else keeps /usr/bin/bwrap.
      const env = sandboxFirst ? { ...c.env, PATH: pathWithSandbox(c.env.PATH, sandboxFirst) } : c.env
      const child = unit.start(() => processLauncher.start({ argv: c.args, cwd: sdk ? runDir(d.home) : dir, env: { ...env, [JOB_TAG_ENV]: job.id } }))
      // Everything that stands in the job's folder or came from the harness is found again at the end: a process that left the group (setsid) is killed too.
      const sweeper = child.pid ? trackJob({ rootPid: child.pid, dir, id: job.id, log, ...(setupStartedAt !== undefined ? { since: setupStartedAt } : {}) }) : null
      // When the child exits, anything it left running in its group goes too; then the pipes close.
      const closed = new Promise<void>(r => { child.on('close', () => r()); child.on('error', () => r()) })
      const ended = new Promise<number | null>(r => { child.on('exit', code => r(code)); child.on('error', () => r(null)) })
      const exited = ended.then(async code => {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* none left */ }
        const left = await sweeper?.sweep().catch(() => null) ?? null
        listed = left !== null
        if (left) log(`job ${job.id}: ${left} process${left === 1 ? '' : 'es'} had left the job's process group and ${left === 1 ? 'was' : 'were'} killed`)
        await closed
        return code
      })
      child.stdin.on('error', () => {})
      if (streamed) child.stdin.write(userTurn(c.stdin ?? ''))
      else if (c.stdin !== undefined) child.stdin.end(c.stdin)
      else child.stdin.end()
      d.onState?.({ job: job.id, state: 'started', pid: child.pid })
      return (live = { child, unit, sweeper, startedAt: now(), gone: ended.then(() => {}), exited })
    }
    let workerStopped = false
    let killedFor: 'cancel' | 'revoked' | 'timeout' | 'guard' | 'lost' | null = null
    let killedAt = 0
    const kill = (why: 'cancel' | 'revoked' | 'timeout' | 'guard' | 'lost') => {
      if (killedFor) return
      killedFor = why
      killedAt = now()
      // The whole process group: the harness and anything it started.
      const child = live?.child
      try { if (child?.pid) process.kill(-child.pid, 'SIGKILL') } catch { try { child?.kill('SIGKILL') } catch { /* gone */ } }
      over.end()
      d.onState?.({ job: job.id, state: 'killed', detail: why })
    }
    /** What came for the job while its owner had it, or just before and perhaps unread: it reads this when it is handed back. */
    const held: string[] = []
    /** Messages written to the program that it may not have read yet: `seen` = a tool's result came after, where it reads them. */
    let written: { text: string; seen: boolean }[] = []
    /** `warned`: told, once, that its time is nearly up; `warnDue`: a turn that answers only that may still come. */
    let warned = false, warnDue = false
    /** This program was told something else besides its task: a later answer may be to that. */
    let toldMore = false
    const deliver = (text: string): void => {
      if (over.active() || !live) { held.push(text); return }
      if (session) written.push({ text, seen: false })
      try { live.child.stdin.write(userTurn(text)) } catch { /* it is going away */ }
    }
    /** End the program alone, so that its session can be gone on with: the running command first (as Stop this command does), then the program, asked to stop and given time to write down what it has. */
    const stopProgram = async (): Promise<void> => {
      const p = live
      if (!p) return
      held.unshift(...written.map(w => w.text))
      written = []
      const running = () => feed.running().filter(r => r.stop)
      for (const r of running()) {
        const c = feed.command(r.id)
        if (c?.check) checks?.stopCurrent()
        else if (c) void p.sweeper?.stopCommand({ command: c.text, at: c.at, first: c.first }).catch(() => {})
      }
      // Until the program has written down that it ended, and no longer: it must not begin something else.
      for (let i = 0; i < 60 && running().length && live === p; i++) await new Promise(r => setTimeout(r, 50))
      if (live !== p) return
      try { p.child.kill('SIGTERM') } catch { /* gone */ }
      const waited = await Promise.race([p.gone.then(() => true), new Promise<false>(r => { setTimeout(() => r(false), 5_000).unref?.() })])
      if (!waited && live === p) { p.killed = true; try { process.kill(-p.child.pid!, 'SIGKILL') } catch { /* gone */ } }
    }
    const over = createTakeOver({
      can: session !== null, now, note: t => say(t), said: t => feed.owner(t),
      stop: () => { void stopProgram() },
      poke: () => { void flush() },
    })

    /** The stops already acted on: the primary repeats one with every heartbeat until it is replaced. */
    const stops = new Set<string>()
    /** The owner asked to end the one command that runs now: its processes end, the job is told and goes on. */
    const stopCommand = async (s: { id: string; at: number }): Promise<void> => {
      const which = `${s.id}:${s.at}`
      if (stops.has(which) || killedFor) return
      stops.add(which)
      const c = feed.command(s.id)
      if (!c) return // it ended by itself meanwhile
      const words = oneLine(mask(c.text), 200)
      const told = () => {
        say(`The owner stopped this command: ${words}`)
        const tell = `The owner stopped this command, it looked stuck: ${words} . That it failed is no mistake of yours. Do not run it again the same way: go on with the task, another way or with a time limit.`
        // While the owner has the job they see it themselves, and the session has the command's own end.
        if (over.active()) return
        if (streamed) { toldMore = true; try { live?.child.stdin.write(userTurn(typedMessage('the owner', tell))) } catch { /* it is going away */ } } else toTell.push(tell)
      }
      try {
        if (c.check) {
          if (checks?.stopCurrent()) told()
          else feed.notStopped(s.id, 'the check had just ended')
          return
        }
        const r = await (live?.sweeper?.stopCommand({ command: c.text, at: c.at, first: c.first, onEnding: told }) ?? { why: 'the job has no process' })
        if ('why' in r) { log(`job ${job.id}: a command was not stopped: ${r.why}`); feed.notStopped(s.id, r.why) }
        else log(`job ${job.id}: ${r.ended} process${r.ended === 1 ? '' : 'es'} of a stopped command ended`)
      } catch (e) { feed.notStopped(s.id, e instanceof Error ? e.message : String(e)) }
    }

    // Events go back in numbered batches; a batch that did not get through is sent again as it was.
    const queue: JobEvent[] = []
    say = raw => { const text = mask(raw, 500); log(`job ${job.id}: ${oneLine(text, 200)}`); feed.note(text); queue.push({ type: 'progress', text: text.slice(0, 500) }) }
    // An instance that has not heard from the primary for this long ends itself: never a copy left running with no one to answer to.
    let lastHeard = now()
    let batch: { seq: number; events: JobEvent[] } | null = null
    let inFlight: Promise<void> | null = null
    /** True when the primary answered. */
    const send = async (): Promise<boolean> => {
      // The child can print before setup's last steps are sent: those go first, or a step would be lost.
      if (!batch) { await setup.stop(); batch = { seq: setup.nextSeq(), events: queue.splice(0, 200) } }
      try {
        const taken = over.report()
        const res = await link.report({ ...batch, ...(taken ? { takeOver: taken } : {}) })
        lastHeard = now()
        if (res === 'revoked') { revoked = true; kill('revoked'); return true }
        if (res === 'gone') { kill('cancel'); batch = null; return true }
        batch = null
        d.onState?.({ job: job.id, state: 'reported' })
        if (res.cancel) kill(res.timedOut ? 'timeout' : 'cancel')
        else {
          if (res.stopCommand) void stopCommand(res.stopCommand)
          if (session || job.takeOver) over.hear(res.takeOver)
        }
        return true
      } catch (e) {
        log(`job ${job.id}: could not report (${e instanceof Error ? e.message : String(e)}); will send again`)
        return false
      }
    }
    const flush = (): Promise<void> => {
      // After one that failed, the next heartbeat sends again: at once would be a loop without a pause while the primary is away.
      let ok = false
      inFlight ??= send().then(v => { ok = v }).finally(() => { inFlight = null; if (ok && queue.length && !killedFor) void flush() })
      return inFlight
    }

    let resultText = ''
    /** Its final words were longer than what is kept: said to the primary, which then reads no verdict from them. */
    let resultCut = false
    /** What its final words said before masking, when masking changed it. */
    let resultVerdict: CarriedVerdict | undefined
    let resultOk: boolean | null = null
    let costUsd: number | undefined
    let tokens: JobTokens | undefined
    /** What sessions before this one came to. A result counts its whole session, also what came before a `--resume`, so only the last one of each counts. */
    let before: { costUsd?: number; tokens?: JobTokens } = {}
    let limitHit: 'budget' | 'turns' | undefined
    /** Its plan hit a limit, or its sign-in was refused (plan-limit.ts): only a one-shot Claude Code job on the plan of this computer's sign-in. */
    let planWatch = watchPlanLimit(now)
    let modelUsed = resolved.ollama?.model
    const plainOut: string[] = []
    let initSeen = false
    let guardWhy = ''
    let initNotice: Promise<void> = Promise.resolve()
    const guardStop = (why: string, plain = false) => {
      // The first reason stands: lines the dying child still wrote (already in the same read, or written before the kill landed) must not replace it.
      if (guardWhy) return
      guardWhy = mask(plain ? `stopped: ${why}` : `stopped: Claude Code loaded more than it was asked to (${why})`)
      log(`job ${job.id}: ${guardWhy}`)
      kill('guard')
    }
    const plainLine = createLineMask(6000, () => [secret, job.jobKey])
    /** Words that come in pieces are joined into lines before they are masked: a secret may lie across two pieces. */
    const pieceLine = createLineMask(6000, () => [secret, job.jobKey])
    /** Which step the piece line being joined is from: another step's words are another line. */
    let pieceStep: unknown
    const pieces = lineSplitter(line => {
      const shown = pieceLine(line)
      if (!shown?.trim()) return
      feed.say(shown)
      log(`job ${job.id}: ${oneLine(shown, 200)}`)
      queue.push({ type: 'progress', text: shown.slice(0, 6000) })
    })
    const handleLine = (line: string): boolean => {
      // The first start-up report is checked against what we asked for; anything else loaded stops the job.
      // Nothing but system notices may come before it (a real run starts with a UI notice), and it must come.
      if ((harness === 'claude' || harness === 'ollama') && !initSeen) {
        let o: Record<string, unknown> | null = null
        try { const v = JSON.parse(line); if (v && typeof v === 'object') o = v as Record<string, unknown> } catch { /* not JSON */ }
        if (o) {
          if (o.type === 'system' && o.subtype === 'init') {
            initSeen = true
            // Scanned now, when the report arrives (after start-up), so a file made since the job began is seen; an unreadable folder gives undefined and stops the job.
            const namesNow = localExtensionNames(scanPlaces.roots, scanPlaces.direct, syncedNames, syncRoots, unread, guardedHome)
            const localNames = namesBefore && namesNow ? [...new Set([...namesBefore, ...namesNow])] : undefined
            if (!localNames) { guardStop('a skill, agent or command folder could not be read, so user files could not be ruled out'); return false }
            const c = checkInit(o, { withTools: !!toolServer, localNames, syncedNames: [...syncedNames], unread: [...unread], ...(sdk ? { keyHelper: true } : {}), ...(pluginDir && !sdk ? { skillsPlugin: { dir: pluginDir, skills: pkgSkills } } : {}), ...(web ? { web: true } : {}) })
            if (typeof o.model === 'string') modelUsed = o.model.slice(0, 120)
            if (!persistent && typeof o.claude_code_version === 'string') queue.push({ type: 'text', text: `Claude Code ${mask(o.claude_code_version).slice(0, 40)}` })
            if (!c.ok) { guardStop(c.why); return false }
            // A new bare command with nothing else unexpected is taken as Claude Code's own; say so once per name.
            // The owner sees it in the job's transcript (the same path as the Claude Code version line); the names told
            // so far are kept under the worker's own folder so a restart does not tell them again.
            const cmds = [...(c.newCommands ?? []).map(n => `/${n}`), ...(c.newSkills ?? []).map(n => `skill ${n}`), ...(c.newAgents ?? []).map(n => `agent ${n}`)]
            if (cmds.length) {
              initNotice = noticeNewCommands(cmds, join(d.home, 'worker', 'seen-commands.json')).then(fresh => {
                if (!fresh.length) return
                const msg = `Claude Code ${oneLine(String(o.claude_code_version ?? '?'), 40)} has slash commands, skills or agents not on the built-in list, let through as its own (no plugin, MCP server or user file came with them): ${fresh.slice(0, 6).join(', ')}; add them to init-guard.ts`
                log(`job ${job.id}: ${msg}`)
                queue.push({ type: 'text', text: msg })
              }).catch(() => {})
            }
          } else if (o.type === 'result' && o.is_error === true) {
            // Claude Code failed to start (sign-in, sandbox, a missing tool): say what it said, not that it loaded too much.
            const text = typeof o.result === 'string' ? o.result : ''
            guardStop(missingSandboxTool(n => (d.which ?? Bun.which)(n, { PATH: d.env.PATH ?? '' }), d.platform ?? platform()) ??
              `Claude Code did not start: ${oneLine(mask(text), 200) || 'it reported an error'}`, true)
            return false
          } else if (o.type !== 'system') {
            guardStop(missingSandboxTool(n => (d.which ?? Bun.which)(n, { PATH: d.env.PATH ?? '' }), d.platform ?? platform()) ?? describeFirstEvent(o, mask), true)
            return false
          }
        }
      }
      const claude = harness === 'claude' || harness === 'ollama'
      if (claude) feed.line(line)
      if (harness === 'claude' && !sdk && !persistent) planWatch.line(line)
      if (written.length) {
        const kind = /^\s*\{\s*"type"\s*:\s*"(user|assistant)"/.exec(line)?.[1]
        if (kind === 'user') for (const w of written) w.seen = true
        else if (kind === 'assistant') written = written.filter(w => !w.seen)
      }
      // Whatever the job printed loses its secrets before it is cut, queued, logged or sent anywhere: a cut first could leave part of one.
      // A tool's line carries what it was called with (a command, a path): masked as a command line is, paths from the job's folder.
      const p = parseStreamLine(line, {
        text: t => mask(t),
        tool: t => mask(feedDirs.reduce((s, at) => s.split(`${at}/`).join(''), t), 200),
      })
      if (p.kind === 'events' && p.piece !== undefined) {
        const had = queue.length
        if (p.step !== pieceStep) pieces.end()
        pieceStep = p.step
        pieces.push(p.piece)
        return queue.length > had
      }
      if (p.kind !== 'none') {
        pieces.end()
        // The feed masks more than the events do (by shape too), so it gets the words whole and cuts them itself.
        const whole = claude ? null : parseStreamLine(line, { whole: true })
        if (whole && whole.kind !== 'none') for (const ev of whole.events) if (ev.type === 'progress' || ev.type === 'error') feed.say(ev.text)
        // A steerable job is done when its turn is: closing its input lets Claude Code exit (a message after this is too late, and says so by the job ending).
        if (streamed && !persistent && p.kind === 'result') {
          try { live?.child.stdin.end() } catch { /* gone */ }
          // Tell the primary the turn is over, so `job say` says so instead of queueing a message nobody will read. (Not while its owner has it: it goes on after.)
          if (steer && !over.active()) void Promise.resolve(link.inbox!(0, 0, undefined, true)).catch(() => {})
        }
        // What it is told (the warning, a message, a stopped command) may come as its last turn ends, and is then answered in a turn of its own.
        // The finished answer always stays; the later one goes only when nothing but the warning can have been what it answers, else both are kept.
        const again = !persistent && (warned || toldMore) && resultOk !== null
        const toWarning = again && warnDue && !toldMore
        if (p.kind === 'result') warnDue &&= resultOk === null
        if (p.kind === 'result' && toWarning) costUsd = spent(before.costUsd, p.costUsd)
        else if (p.kind === 'result') { const said = again && resultText ? `${resultText}\n\n${p.text}` : p.text; const masked = mask(said); resultText = masked.slice(0, MAX_RESULT_BYTES); resultVerdict = strictestCarried(again ? resultVerdict : undefined, carriedVerdict(said, resultText)); resultCut = (again && resultCut) || said.length > MAX_RESULT_BYTES; resultOk = p.ok; costUsd = spent(before.costUsd, p.costUsd); tokens = addTokens(before.tokens, p.tokens); limitHit = p.limit }
        for (const ev of p.events) {
          if (ev.type === 'progress') log(`job ${job.id}: ${oneLine(ev.text, 200)}`)
          else if (ev.type === 'error') log(`job ${job.id}: error: ${oneLine(ev.text, 200)}`)
        }
        // A live instance's own words are its answer to the owner: sent as `text` events, which the primary posts to the
        // instance's thread as the clone's messages. As `progress` they became compact note rows the owner did not see.
        const safe = persistent ? p.events.map((ev): JobEvent => (ev.type === 'progress' ? { type: 'text', text: ev.text } : ev)) : p.events
        queue.push(...safe)
        return safe.length > 0
      }
      if (harness !== 'claude' && harness !== 'ollama' && line.trim() && !line.trimStart().startsWith('{')) {
        plainOut.push(line)
        pieces.end()
        const shown = plainLine(line)
        if (shown === null) return false
        feed.say(shown)
        log(`job ${job.id}: ${oneLine(shown, 200)}`)
        queue.push({ type: 'progress', text: shown.slice(0, 6000) })
        return true
      }
      return false
    }
    let partial = ''
    let stderrTail = ''
    /** Read what a program prints. Called right after it is started: nothing may be awaited in between. */
    const read = (child: Program['child']): void => {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        partial += chunk
        if (partial.length > 4 * 1024 * 1024) partial = partial.slice(-1024 * 1024).replace(/^\S+/, '') // not half a word: it could be half a secret
        let nl: number
        let got = false
        while ((nl = partial.indexOf('\n')) >= 0) {
          const line = partial.slice(0, nl)
          partial = partial.slice(nl + 1)
          if (handleLine(line)) got = true
        }
        if (got) void flush()
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (c: string) => {
        stderrTail += c
        // Masked when it is used, so more is kept than is shown, and never from the middle of a word.
        if (stderrTail.length > STDERR_KEPT) stderrTail = stderrTail.slice(-STDERR_KEPT).replace(/^\S+/, '')
      })
    }
    const firstUnit = await openUnit()
    // An earlier folder is one the job could write, .git and all: Claude Code runs no git of its own as it starts (see below).
    read(launch(tookBefore ? { ...cmd, env: { ...cmd.env, CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' } } : cmd, firstUnit).child)

    // Told to stop (Ctrl-C, the service stopping): the job goes first, never left running.
    const onAbort = () => { if (!killedFor) workerStopped = true; kill('cancel') }
    d.signal?.addEventListener('abort', onAbort)
    if (d.signal?.aborted) onAbort()
    const started = now()
    await setup.stop() // the run's own beat takes over
    /** Told once, some minutes before the limit: by its input, or with its next tool result; a program with neither is not told. */
    const limitMs = job.timeoutSec * 1000
    const warnMs = limitMs - Math.min(TIME_WARNING_MS, limitMs / 10)
    const warnOfTime = (): void => {
      warned = true
      const words = timeWarning(Math.max(1, limitMs - (now() - claimedAt - over.pausedMs())))
      if (streamed) { deliver(typedMessage('the job runner', words)); warnDue = true }
      else if ((harness === 'claude' || harness === 'ollama') && bridge) toTell.push(words)
    }
    const stopBeat = (d.beat ?? ((fn: () => void) => { const t = setInterval(fn, HEARTBEAT_MS); return () => clearInterval(t) }))(() => {
      if (warnable && !warned && !killedFor && !saidDone && resultOk === null && now() - claimedAt - over.pausedMs() > warnMs) warnOfTime()
      if (!persistent && now() - started - over.pausedMs() > job.timeoutSec * 1000) kill('timeout')
      if (persistent && now() - lastHeard > (d.instanceLostMs ?? INSTANCE_LOST_MS)) kill('lost')
      if (live && !initSeen && (harness === 'claude' || harness === 'ollama') && now() - live.startedAt > INIT_WAIT_MS) guardStop('no start-up report within 45 seconds')
      over.tick()
      void flush()
    })
    // While its owner has it, what they write should not wait for the slow beat.
    const quick = session ? setInterval(() => { if (over.active()) { over.tick(); void flush() } }, TAKE_OVER.beatMs) : undefined
    // The instance's inbox: what the owner and the agent say to it becomes its next turns; `ended` is the primary's word to stop.
    const inboxAc = new AbortController()
    const inboxLoop = persistent || steer ? (async () => {
      let after = 0
      while (!killedFor && !inboxAc.signal.aborted) {
        try {
          const r = await link.inbox!(after, d.waitS ?? 25, inboxAc.signal)
          lastHeard = now()
          if (r === 'revoked') { revoked = true; kill('revoked'); return }
          if (r === 'gone') { kill('cancel'); return }
          for (const m of r.messages) {
            after = Math.max(after, m.n)
            // Files that came with it are saved in the job's folder; the clone is told the paths like a chat attachment is.
            const saved = m.files?.length ? await saveInboxFiles(dir, m.n, m.files).catch(() => []) : []
            toldMore = true
            deliver([m.text, ...saved].filter(Boolean).join('\n'))
          }
          // This waits at the primary, so it hears of the time limit before the heartbeat does: it must know which of the two it is.
          if (r.ended) { kill(r.timedOut ? 'timeout' : 'cancel'); return }
          if (!r.messages.length && (d.waitS ?? 25) === 0) await retry(200, inboxAc.signal, d.pause)
        } catch (e) {
          if (inboxAc.signal.aborted || killedFor) return
          log(`instance ${job.instance}: the inbox did not answer (${e instanceof Error ? e.message : String(e)}); trying again`)
          await retry(2_000, inboxAc.signal, d.pause)
        }
      }
    })() : Promise.resolve()
    const stopBridge = bridge ? (d.bridgeEvery ?? ((fn: () => void) => { const t = setInterval(fn, 200); return () => clearInterval(t) }))(() => { void bridge!.tick() }) : () => {}
    const untrustedCheckout = async (): Promise<string | null> => {
      if (!listed) return 'this computer could not say whether something of the job still runs and may change it'
      const there = async (name: string) => !!(await lstat(join(dir, name)).catch(() => null))
      // Git takes a folder with these in it for a repository of its own, also when its .git is no good.
      if (await there('HEAD') && (await there('objects') || await there('commondir'))) return 'the folder itself is made to look like a git repository'
      const gitDir = join(dir, '.git')
      if (!(await there('.git'))) return null
      return (await untrustedGitDir(gitDir, commandTmp ? { tmpDir: commandTmp } : {})) ?? untrustedConfig(d.scanGit ?? sandboxedGit({ jobDir: dir, outDir: dir, readDeny: packDeny }), dir)
    }
    let code: number | null = null
    let by: 'owner' | 'job' = 'job'
    let ranOut = false
    for (;;) {
      const p: Program = live!
      code = await p.exited
      ranOut = !killedFor && !p.killed && p.unit.ranOut(p.child.signalCode)
      live = null
      if (partial) { handleLine(partial); partial = '' }
      pieces.end()
      // Nothing of a program that was stopped runs any more, and its session is whole. A job nobody took over ends here.
      if (session) feed.stopped()
      const turnFailed = by === 'owner' && resultOk === null && !over.stopping()
      // Its last words are the reason; what a program prints as it starts comes before them.
      const why = turnFailed ? mask(stderrTail, STDERR_KEPT).trim().split('\n').at(-1) : undefined
      if (turnFailed) say(`That turn ended before it was done: ${ranOut ? ranOutWords('it') : `${harness} exited ${code ?? 'abnormally'}`}${why ? `: ${oneLine(why, 300)}` : ''}`)
      const step = killedFor ? null : await over.next()
      const kept = step && !killedFor ? await session!.args() : null
      const unit = kept ? await openUnit() : null
      if (!step || !kept || !unit || killedFor) break
      // The first program began before the job had written anything. This one begins in a folder the job could change, and may
      // run git there outside the job's sandbox: no .git that would make git run a program or read elsewhere.
      const gitWhy = await untrustedCheckout()
      if (gitWhy) { guardStop(`it could not go on, because git in its folder is not as it was: ${gitWhy}`, true); break }
      if (killedFor) break
      if (!kept.resume) before = { costUsd, tokens }
      by = step.by
      const late = by === 'job' ? held.splice(0) : []
      const text = [
        // Stopped before anything was written down: there is no session to go on with, so this one begins with the task.
        ...(kept.resume ? [] : [`Your task, for when you work by yourself:\n\n${taskText}`]),
        step.text,
        ...(late.length ? [`These messages came for you in the meantime (you may have read the first of them already):\n${late.join('\n')}`] : []),
      ].join('\n\n')
      initSeen = false
      warnDue = false
      toldMore = false
      resultText = ''
      resultCut = false
      resultVerdict = undefined
      resultOk = null
      limitHit = undefined
      planWatch = watchPlanLimit(now)
      stderrTail = ''
      written = []
      const c = commandFor(text, kept)
      // And Claude Code runs no `git status` or `git log` of its own as it starts (it puts them in a session's first words): the
      // two that could run a filter the job set up, in a nested repository say. What is left (ls-files, remote) reads only.
      read(launch({ ...c, env: { ...c.env, CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' } }, unit).child)
      if (over.stopping()) void stopProgram()
    }
    clearInterval(quick)
    // A check still running is the job's too: it ends with it, and nothing of it is left, before the checkout is read.
    await checks?.stop()
    inboxAc.abort()
    await inboxLoop.catch(() => {})
    stopBridge()
    await bridge?.idle(10_000)
    stopBeat()
    d.signal?.removeEventListener('abort', onAbort)
    if (workerStopped && d.leave?.()) {
      left = true
      log(`job ${job.id}: the dashboard is stopping; its folder is left for the next start`)
      return 'ok'
    }
    // Sent beside the commits and files below; the end waits for it a moment at most.
    const feedEnd = feed.end(TERMINAL_END_MS)
    await initNotice
    if (inFlight) await inFlight
    if (!revoked && (queue.length || batch)) await flush()
    if (!revoked) {
      const plain = resultText ? '' : plainOut.join('\n')
      if (plain.length > MAX_RESULT_BYTES) resultCut = true
      const text = resultText || mask(plain).slice(0, MAX_RESULT_BYTES)
      const hasOutput = text.trim().length > 0
      const ok = !killedFor && (resultOk !== null ? resultOk && code === 0 : code === 0) && hasOutput
      // An instance is not judged by output: ended on purpose = cancelled, lost or crashed = failed, a clean exit = done.
      const status = persistent
        ? (killedFor ? (killedFor === 'lost' || killedFor === 'guard' ? 'failed' : 'cancelled') : code === 0 ? 'done' : 'failed')
        // The worker itself stopped: nobody cancelled this job, so it failed, and whoever asked is told.
        : killedFor ? (killedFor === 'timeout' || killedFor === 'guard' || workerStopped ? 'failed' : 'cancelled') : ok ? 'done' : 'failed'
      const tail = mask(stderrTail.trim(), STDERR_KEPT).slice(-500)
      const failMsg = code !== 0
        ? `${ranOut ? ranOutWords('this job') : `${harness} exited ${code ?? 'abnormally'}`}${tail ? `: ${tail}` : ''}`
        : tail
          ? `${harness} printed nothing: ${tail}`
          : `${harness} printed nothing; is it signed in / installed?`
      const limitWhy = limitHit === 'budget' ? `stopped at its spending cap of $${clampBudget(job.maxBudgetUsd)}` : limitHit === 'turns' ? `stopped at its cap of ${clampTurns(job.maxTurns)} turns` : ''
      // The files it left in its files folder: read here (outside the sandbox, the job is over). Read before the commits are packed:
      // packing that is refused moves the checkout away (keepCheckout), and the files must not be lost with it. Sent after the
      // commits: a stopped job has little time left, and its commits matter most.
      let filesLeft: OutputLeftOut[] | undefined
      const outFiles = outputs ? await collectOutputs(dir).catch(e => ({ files: [], left: [{ name: OUTPUT_DIR_NAME, why: `it could not be read (${e instanceof Error ? e.message : String(e)})` }] })) : null
      // A repo job's commits die with its checkout: pack them here (outside the sandbox, the job is over) and send them first, so the result can say where they are.
      let commitsNote = ''
      let commitsLost: string | undefined
      // The commits did not get away: keep the checkout (3 days, at most 5, oldest first) instead of deleting it, and say where.
      const keepCheckout = async (): Promise<KeptCheckout | null> => {
        // The earlier folder first: this one is deleted once its commits are delivered late, and would take that work with it.
        const stuck = await giveBack()
        if (stuck) { log(`job ${job.id}: its checkout stays where it is: ${stuck}`); mustStay = stuck; return null }
        const k = await keepJobDir(d.home, job.id, d.botDirs, d.jobsRoot)
        if (!k.kept) { log(`job ${job.id}: could not keep its checkout, so it stays where it is: ${k.why}`); mustStay = `it holds work that did not get away, and could not be moved aside (${k.why})`; return null }
        log(`job ${job.id}: its checkout is kept at ${k.dir} for ${KEEP_DAYS} days`)
        return { computer: hostname(), dir: k.dir, days: KEEP_DAYS }
      }
      let diffStat: DiffStat | undefined
      /** Commits that could not reach the primary now, moved to the outbox to go with the end, late (workers/late-delivery.ts). */
      let lateBundle: { commits: number; keep?: true } | null = null
      /** Only the time limit, and only without a done call: what the job had not committed is to come too. */
      let unfinishedToo = false
      // A live instance without a repo may have cloned and committed in its own folder: keep that folder when it holds work that exists nowhere else.
      if (persistent && !job.repo) {
        const u = await keepUnsavedWork()
        if (u?.kept || u?.why) {
          commitsLost = unsavedWorkWords(u.why, u.kept)
          commitsNote = `\n\n[${commitsLost}]`
        }
      }
      if (job.repo && !baseSha) {
        // Without the commit it started from, nothing can be counted: say so, never stay silent.
        const made: MadeBundle = { kind: 'failed', why: 'the worker never learned which commit the job started from' }
        const kept = await keepCheckout()
        commitsLost = bundleLostWhy(made, null, [secret], kept) ?? undefined
        commitsNote = bundleNote(made, null, job.id, kept)
      }
      if (job.repo && baseSha) {
        const file = join(runDir(d.home), `${job.id}.bundle`)
        let made: MadeBundle = { kind: 'none' }
        let sent: { ok: true } | { ok: false; error: string; retry?: true } | null = null
        try {
          await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
          made = await makeJobBundle({ jobDir: dir, ...(commandTmp ? { tmpDir: commandTmp } : {}), jobId: job.id, baseSha, ...packFrom(), outFile: file })
          if (made.kind === 'ok') {
            sent = link.sendBundle ? await link.sendBundle({ file, commits: made.commits }).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), retry: true as const })) : { ok: false, error: 'this link cannot carry them' }
            log(`job ${job.id}: ${made.commits} commit(s), bundle ${made.bytes} bytes: ${sent.ok ? 'sent' : `not sent (${mask(sent.error)})`}`)
            // The primary did not answer (or answered that it could not take them now), and it takes ends late: the bundle waits in the outbox.
            if (!sent.ok && sent.retry && job.late && d.lateEnrollment) {
              await mkdir(outboxDir(d.home), { recursive: true, mode: 0o700 })
              await rename(file, outboxBundle(d.home, job.id))
              lateBundle = { commits: made.commits, ...(killedFor === 'timeout' && !saidDone ? { keep: true as const } : {}) }
            }
          } else if (made.kind !== 'none') log(`job ${job.id}: commits not sent: ${made.kind === 'failed' ? mask(made.why) : `bundle ${made.bytes} bytes is over the limit`}`)
        } catch (e) { made = { kind: 'failed', why: e instanceof Error ? e.message : String(e) } } finally { await rm(file, { force: true }).catch(() => {}) }
        const lost = made.kind === 'failed' || made.kind === 'toobig' || (made.kind === 'ok' && !!sent && !sent.ok)
        // Commits that wait to be delivered late are kept here too, until the primary has them: the report says they came back.
        const kept = lost ? await keepCheckout() : null
        unfinishedToo = killedFor === 'timeout' && !saidDone && !lost
        if (lateBundle) sent = { ok: true }
        commitsNote = bundleNote(made, sent, job.id, kept)
        commitsLost = bundleLostWhy(made, sent, [secret], kept) ?? undefined
        if (lateBundle?.keep) commitsNote += `\n\n[${leftOutWords('the primary could not be reached', kept)}]`
        // What the commits changed, only for commits that came back (workers/diff-stat.ts).
        if (made.kind === 'ok' && sent?.ok && made.stat) diffStat = made.stat
      }
      if (outFiles) {
        const left = [...outFiles.left]
        let sent = 0
        for (const f of outFiles.files) {
          const r = await link.sendFile!({ name: f.name, data: f.data }).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
          if (r.ok) sent++
          else left.push({ name: f.name, why: `the primary did not take it: ${r.error}` })
        }
        if (sent || left.length) log(`job ${job.id}: ${sent} file(s) sent${left.length ? `, ${left.length} left out` : ''}`)
        if (left.length) filesLeft = left.slice(0, MAX_LEFT_OUT).map(l => ({ name: l.name, why: mask(l.why).slice(0, 200) }))
      }
      // Last, when the job's own commits and files are with the primary, and only in the time that is left: neither can be lost by it.
      if (unfinishedToo) {
        const file = join(runDir(d.home), `${job.id}.unfinished.bundle`)
        const ms = () => killedAt + UNFINISHED_BY_MS - now()
        let why = ''
        /** Folders that were left out of it. */
        let skipped = ''
        /** It was sent, and no answer says whether it arrived. */
        let unsure = false
        try {
          if (!job.unfinished) why = 'the primary runs an older version that does not know an unfinished commit'
          else if (!listed) why = 'this computer could not say whether something of the job still runs and may change it'
          else if (ms() <= 0) why = 'there was no time left for it'
          else {
            const made = await makeUnfinishedBundle({ jobDir: dir, ...(commandTmp ? { tmpDir: commandTmp } : {}), jobId: job.id, baseSha: baseSha!, ...packFrom(), outFile: file, timeoutSec: job.timeoutSec, secrets: [secret, job.jobKey], ms: ms() })
            if (made.kind !== 'left') skipped = made.skipped ?? ''
            if (made.kind === 'left') why = made.why
            else if (made.kind === 'ok') {
              const sent = !link.sendBundle ? { ok: false as const, error: 'this link cannot carry it' } : ms() <= 0 ? { ok: false as const, error: 'there was no time left for it' }
                : await link.sendBundle({ file, commits: made.commits, unfinished: true, ms: ms() }).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), retry: true as const }))
              unsure = !sent.ok && 'retry' in sent && !!sent.retry
              if (sent.ok) {
                commitsNote = bundleNote(made, sent, job.id)
                diffStat = made.stat
                log(`job ${job.id}: what it had not committed was sent as one more commit, marked unfinished`)
              } else why = unsure ? sent.error : `it could not be sent (${sent.error})`
            }
          }
        } catch (e) { why = e instanceof Error ? e.message : String(e) } finally { await rm(file, { force: true }).catch(() => {}) }
        if (why || skipped) {
          const kept = await keepCheckout()
          const words = why ? leftOutWords(why, kept, unsure) : skippedWords(skipped, kept)
          commitsNote += `\n\n[${words}]`
          log(`job ${job.id}: ${mask(words)}`)
          queue.push({ type: 'progress', text: mask(words, 500) })
          await flush()
        }
      }
      if (commitsLost) { log(`job ${job.id}: ${commitsLost}`); queue.push({ type: 'progress', text: commitsLost.slice(0, 500) }); await flush() }
      endedDone = status === 'done' && !saidBlocked && !commitsLost
      const stuck = await giveBack()
      if (stuck) commitsNote += `\n\n[${stuck[0]!.toUpperCase()}${stuck.slice(1)}]`
      const said = (persistent ? resultText : killedFor === 'guard' ? guardWhy : limitWhy && !hasOutput ? limitWhy : hasOutput ? text : (status === 'failed' && !killedFor ? failMsg : '')) + commitsNote
      const result = mask(said)
      const rawVerdict = strictestCarried(resultText ? resultVerdict : carriedVerdict(plain, text), carriedVerdict(said, result))
      // The reason shown on the run row: only our own words (never what the model wrote), one short line.
      const stderrLine = oneLine(tail.split('\n').filter(l => l.trim()).at(-1) ?? '', 100)
      const reason = status === 'done' ? undefined
        : persistent && killedFor === 'lost' ? 'the instance lost its connection to the primary'
        : persistent && workerStopped ? 'the worker stopped, so the instance ended'
        : workerStopped ? (await d.leftPrimary?.().catch(() => false) ? WORKER_LEFT : WORKER_STOPPED)
        : killedFor === 'guard' ? guardWhy
        : killedFor === 'timeout' ? `timed out after ${job.timeoutSec}s`
        : killedFor ? undefined
        : limitWhy && !hasOutput ? limitWhy
        : ranOut ? ranOutWords('this job')
        : code !== 0 ? `${harness} exited ${code ?? 'abnormally'}${stderrLine ? `: ${stderrLine}` : ''}`
        : hasOutput ? `${harness} reported that the job failed`
        : `${harness} printed nothing${stderrLine ? `: ${stderrLine}` : ''}`
      log(`job ${job.id}: ${status}${result ? ` — ${oneLine(result, 160)}` : ''}`)
      const stopped = status === 'failed' && !killedFor && resultOk !== true && !limitHit && jobBilling !== 'api-key' ? planWatch.ended() : null
      // Known here before anybody hears of the end, so the next job goes on to the next account when the owner allows that.
      // Not for the week of one model: the account still has room for the others.
      if (stopped && on.name && !planWatch.oneModel()) noteAccountRefused(d.home, on.account!.id, { at: now(), ...(stopped.signIn ? { signIn: true as const } : stopped.resetsAt !== undefined ? { until: stopped.resetsAt } : {}) })
      const endBody = { status, result, ...(resultCut ? { resultCut: true as const } : {}), ...(rawVerdict ? { rawVerdict } : {}), ...(jobBilling ? { billing: jobBilling } : {}), ...(on.name ? { claudeAccount: on.name, claudeAccountId: on.account!.id } : {}), ...(commitsLost ? { commitsLost } : {}), ...(diffStat ? { diffStat } : {}), ...(filesLeft ? { filesLeft } : {}), ...(reason ? { reason: oneLine(reason, 200) } : {}), exitCode: code, ...(costUsd !== undefined ? { costUsd } : {}), ...(tokens ? { tokens } : {}), ...(modelUsed ? { modelUsed } : {}), ...(limitHit ? { limitHit } : {}), ...(stopped?.signIn ? { signInRefused: true as const } : stopped ? { planLimit: stopped } : {}) }
      // A primary that takes ends late: an end that does not get through (or whose commits wait) is kept and sent again, never lost.
      const keepLate = async (why: string) => {
        try {
          if (!d.lateEnrollment) throw new Error('no primary to keep it for')
          await keepForLater(d.home, { id: job.id, jobKey: job.jobKey, enrollment: d.lateEnrollment, at: now(), body: endBody, ...(lateBundle ? { bundle: lateBundle } : {}) })
          log(`job ${job.id}: its end is kept to be delivered when the primary answers (${why})`)
          d.lateKept?.()
        } catch (e) { log(`job ${job.id}: could not keep its end to send later (${e instanceof Error ? e.message : String(e)})`) }
      }
      await feedEnd
      if (lateBundle) await keepLate('its commits did not get through')
      else await link.finish(endBody).catch(async e => {
        const why = e instanceof Error ? e.message : String(e)
        if (job.late && !persistent && d.lateEnrollment) await keepLate(why)
        else log(`job ${job.id}: could not report the end (${why})`)
      })
      d.onState?.({ job: job.id, state: 'finished', detail: status })
    }
  } finally {
    await checks?.stop()
    await openProxy?.close().catch(() => {})
    // Before the job's folder: whatever happens to that (kept for its commits, say), the session never goes with it.
    await session?.remove().catch(e => log(`job ${job.id}: its session could not be deleted: ${e instanceof Error ? e.message : String(e)}`))
    await rm(settingsFile, { force: true }).catch(() => {})
    if (sdk) await rm(keyFile, { force: true }).catch(() => {})
    await rm(join(runDir(d.home), `${job.id}.bridge`), { recursive: true, force: true }).catch(() => {})
    if (harness === 'ollama') await rm(ollamaConfigDir, { recursive: true, force: true }).catch(() => {})
    if (harness === 'grok' || grokMade) {
      const g = await removeGrokHome(grokRoot, job.id).catch(e => ({ removed: false, why: e instanceof Error ? e.message : String(e) }))
      if (!g.removed) log(`job ${job.id}: left its Grok home in place: ${g.why}`)
    }
    if (pkgDir) await removePackageDir(d, job.id, log)
    stopKeepingTmp()
    if (commandTmp) await removeCommandTmp({ home: d.home, id: job.id, botDirs: d.botDirs, jobsRoot: d.jobsRoot ?? workerJobsRoot(d.home), base: d.tmpBase, log })
    if (left) {
      d.onState?.({ job: job.id, state: 'cleaned', detail: 'left for the next start' })
      return 'ok'
    }
    // Again for a job that ended before its report. What cannot go back is not deleted: the next start tries once more (local-jobs-service.ts, and sweepFolder on a worker).
    const stuck = await giveBack()
    // However the instance ended (revoked, a failure, the worker stopping), a folder with git work in it is kept, not deleted.
    await keepUnsavedWork().catch(e => log(`job ${job.id}: could not check its folder for git work: ${e instanceof Error ? e.message : String(e)}`))
    // Git work that could not be kept is not deleted either: it stays where it is, and the log says so.
    const uc = unsavedChecked as { kept: KeptCheckout | null; why: string } | null // set inside keepUnsavedWork, which TypeScript cannot see
    const r = uc && uc.why && !uc.kept
      ? { removed: false as const, why: `it holds git work that could not be moved aside (${uc.why.slice(0, 120)})` }
      : stuck ? { removed: false as const, why: stuck }
      : mustStay ? { removed: false as const, why: mustStay }
      : await removeJobDir(d.home, job.id, d.botDirs, d.jobsRoot)
    if (!r.removed && r.why !== 'not there') log(`job ${job.id}: left its folder in place: ${r.why}`)
    // A folder of it that is kept loses at once what can be made again.
    for (const rootDir of new Set([d.jobsRoot, ...(tookBefore ? [d.before] : [])])) {
      await leanKept({ home: d.home, botDirs: d.botDirs, ...(rootDir ? { rootDir } : {}), name: job.id, log, readDeny: scanDeny, ...(d.scanGit ? { git: d.scanGit } : {}) }).catch(e => log(`job ${job.id}: its kept folder is as it was: ${e instanceof Error ? e.message : String(e)}`))
    }
    if (cloneDir) await pruneJobWorktree(cloneDir, d.gitExec)
    d.onState?.({ job: job.id, state: 'cleaned', detail: r.removed ? 'removed' : r.why })
  }
  return revoked ? 'revoked' : 'ok'
}
