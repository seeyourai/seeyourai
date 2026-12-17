// The WORKER's side (docs/WORKERS.md): join a primary, then ask it for work and run one job at a
// time as a sandboxed one-off `claude -p` in <home>/jobs/<id>, streaming its events back.
//
// The worker dials out; nothing on it has to be reachable. It answers one primary only: the one
// it joined, pinned by that machine's Tailscale node id AND its certificate's key (HTTPS only,
// lib/jobs/worker-trust.ts); every call it makes is signed by its own key. Cancel and revoke come back on the
// replies to its own calls. Everything it touches is injected, so a test runs it in-process with a
// fake `claude` that prints stream-json.

import { readAuth } from '../lib/claude/auth-read.ts'
import { devCliRun } from '../lib/core/dev-run.ts'
import { randomBytes } from 'node:crypto'
import { processLauncher } from '../lib/jobs/launcher.ts'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { constants, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { bucketsToSend, samplesToSend } from '../lib/claude/plan-meter.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { appendFile, copyFile, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, statfs } from 'node:fs/promises'
import { arch, cpus, freemem, hostname, platform, release, totalmem, uptime, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { digest, timingSafeEqual } from '../lib/access/auth-store.ts'
import { assets, compiledBinary } from '../lib/core/assets.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { createNodeIdentifier, sameOwner, type Tailnet } from '../lib/access/host-credential.ts'
import { newWorkerKeys, parseJoinLink, peekCert, pinFingerprint, pinnedTls, probeCert, signWorkerRequest, workerUrl, DEFAULT_WORKER_PORT } from '../lib/jobs/worker-trust.ts'
import { normalizeShortCode } from '../lib/jobs/worker-tokens.ts'
import { providerUrl } from '../lib/bot/provider.ts'
import { parseOllamaTags, runOllamaTags, sameOllamaModel } from '../lib/harness/ollama-models.ts'
import { buildJobCommand, findHarnessBin, withJobTmp, homeDenyEntries, validateAllowHosts, inside, normalizeJobHarness, privatePlaces, tmuxSocketDirs, claudeSharedTmp, claudeProjectDir, openOwnDirs, jobSettings, REPO_HARNESSES, repoHarnessRefusal, toolServerCommand, type JobToolServer } from '../lib/jobs/job-command.ts'
import { refusedHosts, type HostResolver } from '../lib/jobs/allow-hosts.ts'
import { trustedComputerOf } from '../lib/jobs/trusted-computers.ts'
import { startEgressProxy, type EgressProxy } from '../lib/jobs/egress-proxy.ts'
import { JOB_JSON_PATH, MAX_SETUP_EVENT_LINES, planSetup, readJobJson, runSetupStep, SETUP_DIR_NAME, SETUP_LOG_NAME, setupDenyExtras, setupGrantOf, type SetupGrant } from '../lib/jobs/setup-phase.ts'
import type { Dial } from '../lib/jobs/egress-proxy.ts'
import { bridgeRunner } from '../lib/jobs/tool-bridge.ts'
import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import { checkInit, describeFirstEvent, missingSandboxTool, sandboxExceptionRefusal, noticeNewCommands, localExtensionNames, localScanPlaces } from '../lib/jobs/init-guard.ts'
import { CAP_MAX_BUDGET_USD, CAP_MAX_TURNS, DEFAULT_MAX_BUDGET_USD, DEFAULT_MAX_TURNS } from '../lib/jobs/job-runner.ts'
import { findJobApiKey, KeyFileError, WorkspaceIdError, KeyRuleError, noKeyMessage } from '../lib/jobs/job-key.ts'
import { sdkJobArgs, sdkJobEnv, withKeyHelper } from '../lib/jobs/job-sdk.ts'
import type { JobTokens, RunnerChoice } from '../lib/jobs/job-runner.ts'
import { redactSecrets } from '../lib/harness/sdk.ts'
import { withToolReminder, type ToolResult } from '../lib/jobs/job-tools.ts'
import { JOB_ID_RE, MAX_RESULT_BYTES, type JobEvent, type JobHarness, type JobNeed, type JobPackage } from '../lib/jobs/job-store.ts'
import { PackageError, PACKAGE_LIMITS, unlockForRemoval, unpackPackage, WEB_UNTRUSTED_LINE } from '../lib/jobs/agent-package.ts'
import { browserJobNote, findJobBrowser, hasUsableBrowser } from '../lib/jobs/browser-check.ts'
import { browserPreflight } from '../lib/jobs/browser-preflight.ts'
import { clearSelfCheck, ensureSelfCheck, readSelfCheck, type SelfCheckRun } from '../lib/jobs/worker-self-check.ts'
import { commandProof, COMMAND_NONCE_RE, describeCommand, OFFICIAL_RELEASE_SOURCE, parseCommandClaim, WORKER_BUSY, WORKER_EXTRA_COMMANDS, type WorkerCommandClaim, type WorkerInfo } from '../lib/jobs/worker-commands.ts'
import { boundInspect, INSPECT_LOG_LINES, INSPECT_LOG_READ_BYTES, lastLines, type WorkerInspect } from '../lib/jobs/worker-inspect.ts'
import { semverOrder } from '../lib/core/semver-order.ts'
import { bundleLostWhy, bundleNote, headOf, KEEP_DAYS, makeJobBundle, type BundleGit, type KeptCheckout, type MadeBundle } from '../lib/jobs/job-bundle.ts'
import type { DiffStat } from '../lib/jobs/diff-stat.ts'
import { prepareJobWorktree, pruneJobWorktree, type GitExec } from '../lib/jobs/repo.ts'
import { parseStreamLine } from '../lib/jobs/stream-events.ts'
import { GROK_GIT_DENY, GROK_JOB_PROFILE, grokClosedGlobs, grokGlobOk, grokDenyEntries, makeGrokHome, realGrokDirs, removeGrokHome } from '../lib/jobs/grok-home.ts'
import { saveInboxFiles } from '../lib/jobs/inbox-files.ts'
import type { InboxFile } from '../lib/jobs/job-files.ts'
import { findUnsavedWork, unsavedWorkWords } from '../lib/jobs/unsaved-work.ts'
import { keepJobDir, keptRoot, makeJobDir, makeJobTmpDir, pruneKept, refuseRemoval, removeJobDir, workerJobsRoot } from '../lib/jobs/workspace.ts'
import { deliverLate, dropAllLate, keepForLater, LATE_FIRST_WAIT_MS, lateAnswerOf, lateEnrollment, outboxBundle, outboxDir, type LateAnswer, type LateSender } from '../lib/jobs/late-delivery.ts'
import { collectOutputs, makeOutputDir, MAX_LEFT_OUT, OUTPUT_DIR_NAME, outputsTaskLine, type OutputLeftOut } from '../lib/jobs/job-outputs.ts'
import { trackJob, JOB_TAG_ENV } from '../lib/jobs/job-sweep.ts'
import { execCapture } from '../lib/system/proc.ts'
import { withMachineLock } from '../lib/system/machine-lock.ts'
import { hasSession } from '../lib/system/tmux.ts'
import type { AiSetup, AiToolId } from '../lib/ai-setup/types.ts'
import { withoutAccounts } from '../lib/ai-setup/validate.ts'
import { AI_TOOL_BINS, localAiSetupReader } from './ai-setup.ts'
import { startBot, stopBot } from './bot-lifecycle.ts'
import { listBots } from './bots.ts'
import { chooseJobSandbox, pathWithSandbox, type JobSandboxChoice } from '../lib/jobs/job-sandbox-apparmor.ts'
import { jobEnv, startUpdateJob } from './update-job.ts'
import { autoRoom, readMachine } from '../lib/jobs/local-jobs.ts'
import { parseCapacityHeader, type WorkerCapacity } from '../lib/jobs/worker-tokens.ts'
import { jobSlotsHeld, MAX_JOB_SLOTS, tryAllJobSlots, tryJobSlot, type Maintenance, type ManagementResult } from './worker-maintenance.ts'

/** What a worker keeps about the primary it joined: <home>/worker/primary.json, 0600. */
/** The real check, unless a test replaced it with setJobSandboxCheckForTests (the test preload does, so a Linux CI host with the restriction on does not refuse every job). */
let defaultJobSandbox: () => Promise<JobSandboxChoice> = () => chooseJobSandbox()
export function setJobSandboxCheckForTests(f: (() => Promise<JobSandboxChoice>) | undefined): void { defaultJobSandbox = f ?? (() => chooseJobSandbox()) }

export interface PrimaryFile {
  /** The primary's worker port, https, by tailnet address (never a name a resolver could move). */
  url: string
  /** `sha256-…` of the primary's certificate key, from the join link. */
  pin: string
  /** The primary's certificate, checked against the pin at join: the one certificate trusted. */
  cert: string
  token: string
  /** This worker's own Ed25519 private key (PKCS#8 PEM): every call is signed with it. */
  privateKey: string
  /** The primary machine's stable Tailscale node id: this worker takes work from it alone. */
  primaryNodeId: string
  /** This worker's name there. */
  name: string
  joinedAt: number
  /**
   * Set when the primary is signed in to ANOTHER person's Tailscale account (docs/WORKERS.md): the person here said yes to it
   * at join, and every later check accepts that one node (primaryNodeId) and nothing else of that account.
   */
  otherAccount?: { login: string }
}

export const primaryPath = (home: string): string => join(home, 'worker', 'primary.json')

/**
 * May this worker ask for another job now? Fixed: while fewer than `slots` run. Auto: also while memory and load stay under
 * the owner's shares, and the free-disk floor holds for ADDITIONAL jobs. With nothing running, one job is always allowed (a small
 * or busy machine, or one low on disk, would otherwise never take any; the primary still places jobs here). When the machine
 * cannot be read, one job at a time. `starts` (mutated) holds when recent jobs began, counted for 60 s at their estimated cost.
 * `blocked`: running jobs waiting on a question (idle): they still take a slot, but not the CPU decision's count, so a worker
 * whose every running job waits on a question takes the next one as an idle worker would.
 */
export async function roomForAnotherJob(o: {
  running: number
  blocked?: number
  slots: number
  capacity: WorkerCapacity | null
  starts: number[]
  now: () => number
  log: (line: string) => void
  state: { diskSaid: boolean }
  freeDiskBytes: () => Promise<number | null>
  machine: () => Promise<Awaited<ReturnType<typeof readMachine>>>
}): Promise<boolean> {
  if (o.running >= o.slots) return false
  const cap = o.capacity
  if (!cap?.auto) return true
  const t = o.now()
  const recent = o.starts.filter(x => t - x < 60_000)
  o.starts.length = 0
  o.starts.push(...recent)
  if (o.running > 0) {
    const disk = await o.freeDiskBytes()
    if (disk !== null && disk < cap.minFreeDiskGb * 1024 ** 3) {
      if (!o.state.diskSaid) { o.log(`not taking another job: ${(disk / 1024 ** 3).toFixed(1)} GB of disk is free, under the ${cap.minFreeDiskGb} GB the owner asked to keep`); o.state.diskSaid = true }
      return false
    }
  }
  o.state.diskSaid = false
  // Nothing running (jobs blocked on a question left out: they are idle): the next job is always allowed, however recent starts or
  // this machine's memory and load read.
  const working = Math.max(0, o.running - Math.min(o.running, o.blocked ?? 0))
  if (working === 0) return true
  const m = await o.machine()
  // The machine cannot be read: one job at a time, never a guess.
  if (!m) return false
  return autoRoom(m, cap, { starting: recent.length, running: working }).room > 0
}
/**
 * The job's link, telling `onAsking` when the job waits on a question: from an `ask` the primary took until a `wait` comes back
 * answered (or the job ended), or the job makes any other tool call (it is working again). A job waiting on a question is
 * idle, so the room check leaves it out of the CPU decision.
 */
export function trackAsking(link: JobLink, onAsking: (asking: boolean) => void): JobLink {
  if (!link.tool) return link
  const tool = link.tool.bind(link)
  return {
    ...link,
    tool: async call => {
      const name = call && typeof call === 'object' ? (call as { tool?: unknown }).tool : undefined
      if (name !== 'ask' && name !== 'wait') onAsking(false)
      const r = await tool(call)
      const res = r as ToolResult & { question?: unknown; answered?: unknown; ended?: unknown }
      if (name === 'ask' && r.ok && typeof res.question === 'string') onAsking(true)
      if (name === 'wait' && (!r.ok || res.answered === true || res.ended === true)) onAsking(false)
      return r
    },
  }
}

export const workerPausedPath = (home: string): string => join(home, 'worker', 'paused')
export const workerManageLogPath = (home: string): string => join(home, 'worker', 'manage.log')
const INIT_WAIT_MS = 45_000
/** An instance that has heard nothing from the primary for this long ends itself. */
export const INSTANCE_LOST_MS = 90_000
const runDir = (home: string) => join(home, 'worker', 'run')

export async function isWorkerPaused(home: string): Promise<boolean> {
  return (await readFile(workerPausedPath(home), 'utf8').catch(() => null)) !== null
}

export async function setWorkerPaused(home: string, paused: boolean): Promise<void> {
  if (!paused) {
    const was = await isWorkerPaused(home)
    await rm(workerPausedPath(home), { force: true })
    // Resuming is the owner's word to try again: a failed self-check is forgotten and runs anew.
    await clearSelfCheck(home).catch(() => {})
    // A job the pause stopped may have kept its end after it: that is not sent either. A worker that was not paused
    // (`worker start` after a lost connection) keeps what it still has to send.
    if (was) await dropAllLate(home)
    return
  }
  await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(workerPausedPath(home), 'paused\n', { mode: 0o600 })
  // Paused: nothing kept from before is delivered late any more (lib/jobs/late-delivery.ts); kept checkouts stay in .kept.
  await dropAllLate(home)
}

export async function loadPrimary(home: string): Promise<PrimaryFile | null> {
  const text = await readFile(primaryPath(home), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const p = JSON.parse(text) as Partial<PrimaryFile>
    // An older file (plain http, no pin, no key) is not a primary this worker may talk to: join again.
    return typeof p.url === 'string' && p.url.startsWith('https://') && typeof p.pin === 'string' && typeof p.cert === 'string' &&
      typeof p.privateKey === 'string' && typeof p.token === 'string' && typeof p.primaryNodeId === 'string' && typeof p.name === 'string'
      ? {
          url: p.url, pin: p.pin, cert: p.cert, token: p.token, privateKey: p.privateKey, primaryNodeId: p.primaryNodeId, name: p.name, joinedAt: typeof p.joinedAt === 'number' ? p.joinedAt : 0,
          ...(p.otherAccount && typeof p.otherAccount === 'object' && typeof p.otherAccount.login === 'string' ? { otherAccount: { login: p.otherAccount.login } } : {}),
        } : null
  } catch {
    return null
  }
}

/** The line shown on a worker whose primary.json predates join links (plain http, no pin, no key). */
export const LEGACY_PRIMARY_NOTE = 'This computer joined its primary before join links, so it is no longer accepted: ask the owner to revoke it there and add it again, then join with the new link.'

/** A primary.json is there but loadPrimary refuses it. */
export async function hasLegacyPrimary(home: string): Promise<boolean> {
  const text = await readFile(primaryPath(home), 'utf8').catch(() => null)
  return !!text && (await loadPrimary(home)) === null
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/**
 * How a worker calls its primary, and the only way: to that origin only (so never plain http),
 * trusting only the pinned certificate, with the bearer token and a fresh signature on every call.
 */
export function primaryFetch(primary: PrimaryFile, base: Fetch = fetch, now: () => number = Date.now): Fetch {
  const tls = pinnedTls(primary.cert, primary.pin)
  return async (url, init = {}) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.origin !== primary.url) throw new Error(`refused: ${u.origin} is not the primary this worker joined (${primary.url})`)
    if (init.body !== undefined && typeof init.body !== 'string' && !(init.body instanceof Uint8Array)) throw new Error('a worker sends text or byte bodies only')
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${primary.token}`)
    const signed = signWorkerRequest(primary.privateKey, init.method ?? 'GET', u.pathname + u.search, (init.body as string | Uint8Array | undefined) ?? '', now())
    for (const [k, v] of Object.entries(signed)) headers.set(k, v)
    return base(url, { ...init, headers, redirect: 'error', tls } as RequestInit)
  }
}

async function checkPrimaryIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>): Promise<void> {
  if (await primaryIdentity(primary, d) !== 'ok') throw new Error('the primary no longer matches the enrolled Tailscale node')
}

/**
 * Is the primary still the machine this worker enrolled with? 'unknown' when Tailscale (or the
 * name lookup) cannot say right now, as at startup or under load: nothing is sent to the primary
 * then, but nothing is given up either. 'mismatch' when Tailscale names another machine (or one that fails the owner checks); 'unknown' only for a lookup that failed.
 */
async function primaryIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>): Promise<'ok' | 'unknown' | 'mismatch'> {
  const url = new URL(primary.url)
  const pin = await pinPrimary(url, d, primary.otherAccount ? { otherAccount: { nodeId: primary.primaryNodeId } } : {}).catch(() => ({ error: 'lookup failed' }))
  if ('error' in pin) return 'answered' in pin ? 'mismatch' : 'unknown'
  return pin.nodeId === primary.primaryNodeId && pin.ip === bareHost(url) ? 'ok' : 'mismatch'
}

/** The most a worker loop waits for Tailscale to say who the primary is before it takes the answer as 'unknown' and asks again. */
export const IDENTITY_DEADLINE_MS = 20_000

/**
 * primaryIdentity for the worker loop: never waits past `deadline` or `signal` (then 'unknown'). A Tailscale
 * lookup that hung (its CLI waiting on the app) once wedged the loop before it sent anything: no poll, no
 * log line, a restart that could not end it, and the primary never heard from it again until the process restarted.
 */
function boundedIdentity(primary: PrimaryFile, d: Pick<JoinDeps, 'tailnet' | 'resolve'>, signal: AbortSignal, deadline: AbortSignal): Promise<'ok' | 'unknown' | 'mismatch'> {
  if (signal.aborted || deadline.aborted) return Promise.resolve('unknown')
  return new Promise(resolve => {
    const done = (v: 'ok' | 'unknown' | 'mismatch') => {
      signal.removeEventListener('abort', gaveUp)
      deadline.removeEventListener('abort', gaveUp)
      resolve(v)
    }
    const gaveUp = () => done('unknown')
    signal.addEventListener('abort', gaveUp, { once: true })
    deadline.addEventListener('abort', gaveUp, { once: true })
    primaryIdentity(primary, d).then(done, () => done('unknown'))
  })
}

/** How long an older primary's bare 401s (no `revoked` in the answer) must go on before the worker takes them as a revocation. */
export const LEGACY_REFUSAL_MS = 3 * 60_000

/**
 * What a 401 from the primary means. A current primary says `revoked: true` only when it no longer
 * knows this worker's token; any other refusal (Tailscale could not vouch for this machine just
 * then, a signature from a clock that is off) is passing, so the worker waits and tries again.
 */
export async function refusalOf(res: Response): Promise<'revoked' | 'refused' | 'legacy'> {
  const b = await res.clone().json().catch(() => null) as { revoked?: unknown } | null
  return b?.revoked === true ? 'revoked' : b?.revoked === false ? 'refused' : 'legacy'
}

export const REFUSAL_BACKOFF_MIN_MS = 15_000
export const REFUSAL_BACKOFF_MAX_MS = 5 * 60_000

/** Counts a run of refusals: revoked at once, an older primary's bare 401s only once they last LEGACY_REFUSAL_MS. */
function refusals(now: () => number) {
  let since: number | null = null
  let wait = REFUSAL_BACKOFF_MIN_MS
  let legacy = false
  return {
    ok: () => { since = null; wait = REFUSAL_BACKOFF_MIN_MS },
    /** How long to wait after a passing refusal (an older primary's bare 401s stay at 15 s so its revocation lands on time): 15 s, doubling to 5 min, back to 15 s on a good answer. */
    nextWait(): number { if (legacy) return REFUSAL_BACKOFF_MIN_MS; const w = wait; wait = Math.min(wait * 2, REFUSAL_BACKOFF_MAX_MS); return w },
    async revoked(res: Response): Promise<boolean> {
      const kind = await refusalOf(res)
      legacy = kind === 'legacy'
      if (kind === 'revoked') return true
      if (kind === 'refused') { since = null; return false }
      since ??= now()
      return now() - since >= LEGACY_REFUSAL_MS
    },
  }
}

/** Thrown when a paused worker is asked for something it does not take while paused. */
export class WorkerPausedError extends Error {
  constructor() { super('worker is paused') }
}

/**
 * How many times authorization asks again when the answer was only "cannot say right now" (Tailscale's lookup failed or
 * timed out, here or at the primary), and how long it waits between. A real no (another machine, a primary that no longer
 * has the command, a proof that does not match) is never asked again. Without this, one slow `tailscale` call (3 s timeout)
 * failed an update for good as authorization_failed, and the primary waited an hour to ask again.
 */
export const AUTHORIZE_TRIES = 3
export const AUTHORIZE_RETRY_MS = 2_000

/** A claim may have changed in transit or been revoked while the worker was preparing it. */
export async function authorizeWorkerCommand(
  home: string, primary: PrimaryFile, claim: WorkerCommandClaim, deliveryNonce: string,
  d: Pick<JoinDeps, 'tailnet' | 'resolve' | 'fetch' | 'now'> & { signal?: AbortSignal; pause?: (ms: number) => Promise<void> },
): Promise<void> {
  const again = async () => {
    await retry(AUTHORIZE_RETRY_MS, d.signal, d.pause)
    d.signal?.throwIfAborted()
  }
  // Only 'ok' goes on; 'mismatch' (Tailscale names another machine) stops at once; 'unknown' is asked again a few times.
  const confirmPrimary = async () => {
    for (let attempt = 1; ; attempt++) {
      const id = await primaryIdentity(primary, d)
      if (id === 'ok') return
      if (id === 'mismatch') throw new Error('the primary no longer matches the enrolled Tailscale node')
      if (attempt >= AUTHORIZE_TRIES) throw new Error(`Tailscale could not confirm the primary (${AUTHORIZE_TRIES} tries)`)
      await again()
    }
  }
  const checkLocal = async () => {
    const current = await loadPrimary(home)
    if (!current || current.token !== primary.token || current.url !== primary.url || current.primaryNodeId !== primary.primaryNodeId || current.pin !== primary.pin) {
      throw new Error('worker enrollment changed')
    }
    // A paused worker still hears `resume` (its way out), and `info` and `inspect` (read-only, so the owner sees why).
    // A worker paused by a failed self-check also hears `update`: a newer release is its way out (the official-source and no-downgrade checks still apply).
    if (claim.kind !== 'resume' && claim.kind !== 'info' && claim.kind !== 'inspect' && await isWorkerPaused(home)) {
      const failedCheck = claim.kind === 'update' && (await readSelfCheck(home).catch(() => null))?.status === 'failed'
      if (!failedCheck) throw new WorkerPausedError()
    }
    d.signal?.throwIfAborted()
  }
  await checkLocal()
  await confirmPrimary()
  // A 401 'refused' ("could not be verified just now", e.g. the primary's Tailscale lookup of this worker failed) comes from
  // the primary's gate before its handler runs, so it changed nothing there. Each new ask is signed afresh with a new nonce
  // and must pass the whole gate and the same check again: asking again grants nothing a first ask would not.
  let allowed: Response
  let nonce: string
  for (let attempt = 1; ; attempt++) {
    nonce = randomBytes(16).toString('hex')
    const timeout = AbortSignal.timeout(10_000)
    allowed = await primaryFetch(primary, d.fetch)(`${primary.url}/api/worker/commands/${claim.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nonce, command: claim, deliveryNonce }),
      signal: d.signal ? AbortSignal.any([d.signal, timeout]) : timeout,
    })
    if (allowed.status !== 401 || await refusalOf(allowed) !== 'refused' || attempt >= AUTHORIZE_TRIES) break
    await again()
  }
  const proof = commandProof(await digest(primary.token), nonce, claim, deliveryNonce)
  const response = (allowed.ok ? await allowed.json().catch(() => null) : null) as { proof?: unknown } | null
  if (typeof response?.proof !== 'string' || !timingSafeEqual(proof, response.proof)) {
    throw new Error(`the primary no longer authorizes this command (HTTP ${allowed.status})`)
  }
  await confirmPrimary()
  await checkLocal()
}

export interface JoinDeps {
  home: string
  tailnet: Tailnet
  fetch?: Fetch
  /** A host name to an address; default the system resolver. */
  resolve?: (host: string) => Promise<string>
  /** Fetch the primary's certificate and check it against the pin (default: a TLS connection). */
  probe?: typeof probeCert
  now?: () => number
  /**
   * The primary is signed in to another person's Tailscale account: ask the person at this computer (docs/WORKERS.md).
   * true joins, false refuses, null: there is nobody to ask (no terminal). Absent = refused, as on the setup page.
   */
  confirmOtherAccount?: (p: { primary: string; login: string; localUser: string }) => Promise<boolean | null>
  /** Said while the join waits for the owner's approval on the primary. */
  say?: (line: string) => void
  /** Wait between asking the primary again while its owner has not approved yet (tests: no wait). */
  pause?: (ms: number) => Promise<void>
  /** How long a join waits for the owner's approval before it gives up (default 15 minutes). */
  approvalWaitMs?: number
  /** This computer's user, named in the question (default: the user running this). */
  localUser?: string
}

/** How often a join waiting for the owner's approval asks again, and for how long by default. */
export const APPROVAL_POLL_MS = 5_000
export const APPROVAL_WAIT_MS = 15 * 60_000

const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, '')

/**
 * Which tailnet machine the address is: it must be the owner's own (same as this one), untagged, and not this one.
 * `otherAccount`: a machine on ANOTHER person's Tailscale account in this same tailnet (host-credential.ts otherAccountPeer:
 * untagged, not shared in) is accepted too: 'join' any such machine (the caller then asks the person here), `{ nodeId }`
 * exactly that one machine (every check after a join that said yes to it), and no other machine of that account.
 */
export async function pinPrimary(u: URL, d: Pick<JoinDeps, 'tailnet' | 'resolve'>, o: { otherAccount?: 'join' | { nodeId: string } } = {}): Promise<{ ip: string; nodeId: string; otherAccount?: { login: string; name: string } } | { error: string; answered?: true }> {
  const host = bareHost(u)
  const ip = isIP(host) ? host : await (d.resolve ?? (async (h: string) => (await lookup(h)).address))(host).catch(() => '')
  if (!ip) return { error: `cannot find the address of ${host}` }
  const want = o.otherAccount
  const who = await createNodeIdentifier(d.tailnet, want ? { otherAccounts: n => want === 'join' || n.nodeId === want.nodeId } : {})(ip)
  if (!who) {
    // `answered`: Tailscale did name a machine at this address, and it fails the owner checks (someone else's, or tagged), as against a
    // lookup that failed. Two lookups stand behind `who` (that machine, and this one): one that was slow says nothing about the other
    // machine, so without both answers it is only unknown, and the worker asks again instead of ending its jobs.
    const [named, me] = await Promise.all([d.tailnet.whois(ip).catch(() => null), d.tailnet.status().then(s => s?.self ?? null, () => null)])
    const another = !!named?.ips.includes(ip) && (named.tagged || (!!me && !sameOwner(named, me)))
    const theirs = another && !!me && !named!.tagged && !me.tagged && !named!.shared
    const why = theirs
      ? want === undefined
        ? `${host} (${ip}) is signed in to another person's Tailscale account${named!.login ? ` (${named!.login})` : ''}: join it from this computer's terminal (seeyourai worker join), which asks you first`
        : `${host} (${ip}) is signed in to another person's Tailscale account, and is not the machine this computer agreed to work for`
      : `${host} (${ip}) is not one of your own untagged computers on this tailnet (or Tailscale is not running here)`
    return { error: why, ...(another ? { answered: true as const } : {}) }
  }
  if (who.node.nodeId === who.me.nodeId) return { error: `${host} is this computer: a worker joins another one`, answered: true }
  return { ip, nodeId: who.node.nodeId, ...(who.otherAccount ? { otherAccount: { login: who.node.login ?? '', name: who.node.name || host } } : {}) }
}

/**
 * The primary is on another person's Tailscale account: the person at this computer must say yes, knowing what it means.
 * Null when that is a yes; the refusal otherwise.
 */
async function otherAccountConsent(at: { otherAccount?: { login: string; name: string } }, d: JoinDeps): Promise<string | null> {
  if (!at.otherAccount) return null
  if (!d.confirmOtherAccount) return `${at.otherAccount.name} is signed in to another person's Tailscale account${at.otherAccount.login ? ` (${at.otherAccount.login})` : ''}: join it at this computer's own terminal (seeyourai worker join), which asks you first`
  const yes = await d.confirmOtherAccount({ primary: at.otherAccount.name, login: at.otherAccount.login, localUser: d.localUser ?? localUserName() })
  if (yes === null) return `${at.otherAccount.name} is signed in to another person's Tailscale account, and there is no terminal here to ask you: run seeyourai worker join in a terminal on this computer. Nothing was sent`
  return yes ? null : 'you said no: nothing was sent'
}

const localUserName = (): string => { try { return userInfo().username } catch { return 'this user' } }

const urlWith = (u: URL, ip: string) => {
  const v = new URL(u.toString())
  v.hostname = isIP(ip) === 6 ? `[${ip}]` : ip
  return v.toString().replace(/\/$/, '')
}

/** `seeyourai worker join '<link>'`, or the link pasted on this computer's setup page. */
export function joinPrimary(link: string, d: JoinDeps): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  return withMachineLock(join(d.home, 'worker', 'primary.lock'), () => joinPrimaryLocked(link, d))
}

async function joinPrimaryLocked(link: string, d: JoinDeps): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  const now = d.now ?? Date.now
  const refuse = async (error: string) => {
    await appendManageLog(d.home, `join refused: ${oneLine(error, 200)}`, now()).catch(() => {})
    return { ok: false as const, error }
  }
  if (await loadPrimary(d.home)) return { ok: false, error: `this computer has already joined a primary. To join another: seeyourai worker leave` }
  const l = parseJoinLink(link)
  if ('error' in l) return refuse(l.error)
  const u = new URL(l.url)
  const pin = await pinPrimary(u, d, { otherAccount: 'join' })
  if ('error' in pin) return refuse(pin.error)
  const base = urlWith(u, pin.ip)
  // The pin first: nothing (not even the token) goes to a server whose key is not the one in the link.
  const probed = await (d.probe ?? probeCert)(base, l.pin)
  if ('error' in probed) return refuse(probed.error)
  const consent = await otherAccountConsent(pin, d)
  if (consent) return refuse(consent)
  return enrollAt(d, { base, pin: l.pin, cert: probed.cert, nodeId: pin.nodeId, ...(pin.otherAccount ? { otherAccount: { login: pin.otherAccount.login } } : {}), credential: { token: l.token }, refuse })
}

type Refuse = (error: string) => Promise<{ ok: false; error: string }>

/**
 * Send the credential (a join token or a short code) over the pinned connection and keep what the primary gives back.
 * A primary on another person's account answers `pending` until its owner approves this computer there: the join says so
 * and asks again (the invite is not spent meanwhile) until approved, refused, or `approvalWaitMs` passes.
 */
async function enrollAt(d: JoinDeps, o: { base: string; pin: string; cert: string; nodeId: string; otherAccount?: { login: string }; credential: { token: string } | { code: string }; refuse: Refuse }): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  const now = d.now ?? Date.now
  const keys = newWorkerKeys()
  const until = now() + (d.approvalWaitMs ?? APPROVAL_WAIT_MS)
  let said = false
  let res: Response
  let b: { token?: unknown; name?: unknown; error?: unknown; pending?: unknown } | null
  for (;;) {
    try {
      res = await (d.fetch ?? fetch)(`${o.base}/api/worker/enroll`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...o.credential, publicKey: keys.publicKey }),
        redirect: 'error', signal: AbortSignal.timeout(20_000), tls: pinnedTls(o.cert, o.pin),
      } as RequestInit)
    } catch (e) {
      return o.refuse(`could not reach ${o.base}: ${e instanceof Error ? e.message : String(e)}`)
    }
    b = (await res.json().catch(() => null)) as typeof b
    // Only a primary this computer said yes to as another person's can hold a join: from the owner's own, `pending` means nothing.
    if (res.status !== 403 || b?.pending !== true || !o.otherAccount) break
    if (!said) { d.say?.(`${String(b.error ?? 'waiting for the owner to approve this computer on the primary')}\nWaiting (up to ${Math.round((until - now()) / 60_000)} minutes; Ctrl-C stops, nothing is kept)...\n`); said = true }
    if (now() >= until) return o.refuse('the owner did not approve this computer in time: nothing was kept. Run the same join again once they have (the code works until it expires)')
    await (d.pause ?? (ms => new Promise<void>(r => setTimeout(r, ms))))(APPROVAL_POLL_MS)
  }
  if (!res.ok || typeof b?.token !== 'string' || typeof b.name !== 'string') return o.refuse(`the primary said no: ${String(b?.error ?? res.status)}`)
  const file: PrimaryFile = { url: o.base, pin: o.pin, cert: o.cert, token: b.token, privateKey: keys.privateKey, primaryNodeId: o.nodeId, name: b.name, joinedAt: now(), ...(o.otherAccount ? { otherAccount: o.otherAccount } : {}) }
  await mkdir(join(d.home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(primaryPath(d.home), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  await setWorkerPaused(d.home, false)
  await dropAllLate(d.home)   // kept for the primary it had before
  await appendManageLog(d.home, `joined ${o.base} as '${b.name}' (certificate ${o.pin})${o.otherAccount ? `, a primary on another person's Tailscale account${o.otherAccount.login ? ` (${o.otherAccount.login})` : ''}, agreed to here` : ''}`, now()).catch(() => {})
  return { ok: true, text: `Joined ${o.base} as worker '${b.name}' (certificate pinned, calls signed).\n`, name: b.name, url: o.base }
}

/**
 * `seeyourai worker join` with the SHORT code the primary's Add worker shows, typed at this computer's keyboard.
 * A code cannot carry the certificate pin, so the pin is checked by eye instead, BEFORE the code leaves:
 *   1. the address must be one of the owner's own tailnet computers (Tailscale says so), as with a link;
 *   2. the certificate it offers is read, and its fingerprint shown here;
 *   3. `confirm(fingerprint)` must say it is the one the primary's dialog shows (or `--fingerprint` gave it);
 *   4. only then is the code sent, over a connection that accepts that one certificate and nothing else.
 */
export function joinPrimaryWithCode(o: { primary: string; code: string; confirm: (fingerprint: string) => Promise<boolean | null>; port?: number }, d: JoinDeps & { peek?: typeof peekCert }): Promise<{ ok: true; text: string; name: string; url: string } | { ok: false; error: string }> {
  return withMachineLock(join(d.home, 'worker', 'primary.lock'), async () => {
    const now = d.now ?? Date.now
    const refuse: Refuse = async error => {
      await appendManageLog(d.home, `join refused: ${oneLine(error, 200)}`, now()).catch(() => {})
      return { ok: false, error }
    }
    if (await loadPrimary(d.home)) return { ok: false, error: `this computer has already joined a primary. To join another: seeyourai worker leave` }
    if (!normalizeShortCode(o.code)) return { ok: false, error: 'that is not a join code (7 letters and digits, like K7P-4QX)' }
    let u: URL
    try {
      const hp = /^([^:/\s]+):(\d{1,5})$/.exec(o.primary.trim())
      const host = hp ? hp[1]! : o.primary.trim()
      const port = hp ? Number(hp[2]) : (o.port ?? DEFAULT_WORKER_PORT)
      u = new URL(workerUrl(host, port))
    } catch { return { ok: false, error: `'${o.primary}' is not an address: use the name or address the Add worker dialog shows` } }
    const at = await pinPrimary(u, d, { otherAccount: 'join' })
    if ('error' in at) return refuse(at.error)
    const base = urlWith(u, at.ip)
    const seen = await (d.peek ?? peekCert)(base)
    if ('error' in seen) return refuse(seen.error)
    const fingerprint = pinFingerprint(seen.pin)
    const same = await o.confirm(fingerprint)
    // null: there was nobody to ask (the caller already said so); not an accusation.
    if (same === null) return { ok: false, error: 'nothing was sent' }
    if (!same) return refuse(`the fingerprint ${fingerprint} is not the one the primary shows: nothing was sent. If it is not a typo, something is answering for the primary: do not continue`)
    // Asked only after the fingerprint matched: the certificate pin is what makes the other account's machine the one meant.
    const consent = await otherAccountConsent(at, d)
    if (consent) return refuse(consent)
    return enrollAt(d, { base, pin: seen.pin, cert: seen.cert, nodeId: at.nodeId, ...(at.otherAccount ? { otherAccount: { login: at.otherAccount.login } } : {}), credential: { code: o.code }, refuse })
  })
}

/** `seeyourai worker leave`: forget the primary (its side is `worker revoke` there). Removes exactly the one file. */
export async function leavePrimary(home: string): Promise<boolean> {
  return withMachineLock(join(home, 'worker', 'primary.lock'), async () => {
    if (!(await loadPrimary(home))) return false
    await rm(primaryPath(home), { force: true })
    await setWorkerPaused(home, false)
    await dropAllLate(home)
    return true
  })
}

// ---------------------------------------------------------------- running jobs

export interface RunDeps {
  home: string
  tailnet: Tailnet
  resolve?: JoinDeps['resolve']
  fetch?: Fetch
  /** The `claude` to run (a test passes a fake script). */
  claudeBin?: string
  /** Override harness binaries (`null` = not installed, for tests). */
  bins?: Partial<Record<'claude' | 'antigravity' | 'grok' | 'codex' | 'ollama', string | null>>
  /** Override the worker's Ollama URL or model inventory probe. */
  ollama?: { url?: string; tags?: typeof runOllamaTags }
  /** Allow file:// / local repo paths (tests only; production refuses them). */
  allowLocalRepo?: boolean
  gitExec?: GitExec
  /** Git for looking through a finished instance's folder for work to keep (tests only; production runs it in the sandbox, lib/jobs/unsaved-work.ts). */
  scanGit?: BundleGit
  /** Own limit for each clone or fetch of a job's repo (default 15 min). */
  checkoutTimeoutMs?: number
  /** The environment the worker was started with; a job gets only the allowlist of it (lib/jobs/job-command). */
  env: Record<string, string | undefined>
  /** The user's home, for the places a job may not read. */
  userHome: string
  /** Tests substitute discovery and the sandbox probe without starting a browser or Claude Code. */
  findBrowser?: typeof findJobBrowser
  /** Tests: look up a program on PATH, and the platform it is on (the Linux sandbox tools check). */
  which?: (name: string, o?: { PATH?: string }) => string | null
  platform?: NodeJS.Platform
  /** Tests: which bwrap Claude Code gets on Linux (default: the real check, docs/WORKERS.md#linux-ubuntus-user-namespace-restriction). */
  jobSandbox?: () => Promise<JobSandboxChoice>
  browserPreflight?: typeof browserPreflight
  /** Bots' folders on this computer: a job may not read them, and cleanup never touches them. */
  botDirs: string[]
  /** Where this job's folder goes (default `<home>/jobs`); the runner for this computer's own jobs gives each slot its own root. */
  jobsRoot?: string
  /** How hosts a job is allowed to reach are resolved before it starts (tests give their own). */
  resolveHost?: HostResolver
  /** How the setup step's proxy connects to an address it checked (tests point it at a local stand-in). */
  setupDial?: Dial
  /** The shared places setup may not read beyond the job's own list (default: setupDenyExtras). A test whose folders live in the shared temp folder leaves those out, to see the rest of the list at work. */
  setupDenyExtras?: (userHome: string) => Promise<string[]>
  /** The setup step's time limit: call `fn` once after `ms`; returns how to cancel. Tests fire it by hand. */
  setupTimer?: (ms: number, fn: () => void) => () => void
  /** More places the job may not read (the local runner: the job store and the other slots' folders). */
  extraPrivate?: string[]
  /** Only these harnesses may run (the local runner: claude and ollama); any other fails the job. */
  onlyHarnesses?: readonly string[]
  now?: () => number
  /** Call `fn` every so often (default every 10 s); returns how to stop. A test calls it by hand. */
  beat?: (fn: () => void) => () => void
  /** The same, for the setup before the run starts (its own, so a test driving the run's beat is not caught by it). */
  setupBeat?: (fn: () => void) => () => void
  /** Wait before asking again after the primary could not be reached. */
  pause?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** Told as a job moves along (tests wait on it instead of a clock). */
  onState?: (s: { job: string; /** setup-started: the repo's setup step was spawned (its pid is its process group). */ state: 'setup-started' | 'started' | 'reported' | 'killed' | 'finished' | 'cleaned'; pid?: number; detail?: string; /** A live instance, not the machine's one job. */ instance?: boolean }) => void
  /** Told each time the primary answers a poll (it is reachable and accepts this worker). */
  onConnected?: () => void
  /**
   * Told how the job loop is doing: Tailscale asked who the primary is (before each poll), a poll sent, answered (any reply at all) or failed (no reply), and
   * a claimed job begun and ended. The worker service watches it to tell a live loop from a stuck one.
   */
  onJobLoop?: (e: 'identity' | 'sent' | 'answered' | 'failed' | 'job-start' | 'job-end' | 'instance-start' | 'instance-end' | 'held') => void
  /**
   * A signal that fires once a poll has gone unanswered for `ms` (default AbortSignal.timeout). A
   * connection can die without a word (this computer slept, the network moved, the primary
   * restarted for an update): the long poll would then wait forever. Tests fire it by hand.
   */
  pollDeadline?: (ms: number) => AbortSignal
  /** The same, for asking Tailscale who the primary is (IDENTITY_DEADLINE_MS): a lookup that hangs is taken as 'cannot say right now'. Tests fire it by hand. */
  identityDeadline?: (ms: number) => AbortSignal
  /** Stop after this many jobs (tests). */
  maxJobs?: number
  signal?: AbortSignal
  /** Long-poll seconds (default 25; tests 0). */
  waitS?: number
  /** How long an instance may hear nothing from the primary before it ends itself (tests shorten it). */
  instanceLostMs?: number
  /** Management command handlers (executed outside the job sandbox). */
  manage?: WorkerManageDeps
  /** Call `fn` every so often to serve the job's tool calls (default every 200 ms); returns how to stop. A test calls it by hand. */
  bridgeEvery?: (fn: () => void) => () => void
  /** The argv that starts `seeyourai internal job-tools` (default: this seeyourai); `null` = give jobs no tool server (tests). */
  toolServer?: readonly string[] | null
  /** The argv that starts an Agent SDK job (default: this seeyourai; its `internal job-sdk` follows). Tests give a stand-in. */
  jobSdk?: readonly string[]
  /** The API key for an Agent SDK job, found on this computer (default: lib/jobs/job-key.ts); null = none. Tests give a fake. */
  /** Tests: this computer's 10-minute equivalent-cost buckets (default: read from its own Claude Code transcripts). */
  costBuckets?: () => Promise<Record<string, number>>
  /** Tests: how this worker repeats its info report (cost buckets and meter samples) while it runs; default every 10 minutes. */
  reportEvery?: (fn: () => void) => () => void
  /** Tests: what a Claude Code job on this computer is paid with (default: read from the worker's own settings). */
  authKind?: () => Promise<'plan' | 'api-key' | undefined>
  apiKey?: (agent: string | undefined) => Promise<{ key: string; from: string; workspaceId?: string } | null>
  /**
   * Check a real job works on this release before claiming any (lib/jobs/worker-self-check.ts). Off unless
   * given (the worker service gives `{}`); a test gives `run`, so no real Claude Code is started.
   */
  selfCheck?: { run?: SelfCheckRun }
  /** The main computer this worker takes work from: an agent's own key is used only if the agent allows jobs from it (BOT_JOBS_FROM). */
  primaryNodeId?: string
  /** The jobs are this computer's own (local-jobs.ts): its agents' keys are theirs to use here. */
  localJobs?: boolean
  /** A job's end was kept to send later (lib/jobs/late-delivery.ts): the worker's delivery loop tries it now. */
  lateKept?: () => void
  /** lateEnrollment() of the primary this job came from: a kept end is for it alone. Without it nothing is kept. */
  lateEnrollment?: string
}

export interface WorkerManageDeps {
  version?: string
  botsDir?: string
  harnessDir?: string
  hasSession?: (session: string) => Promise<boolean>
  port?: number
  selfRun?: readonly string[]
  collectInfo?: () => Promise<WorkerInfo>
  readAiSetup?: () => Promise<AiSetup>
  runUpdate?: (version?: string) => Promise<{ ok: true; oldVersion: string; newVersion: string; updated: boolean; summary?: string } | { ok: false; error: string }>
  restartService?: () => Promise<{ ok: true; summary?: string } | { ok: false; error: string }>
  controlAgent?: (agent: string, action: 'start' | 'stop') => Promise<{ ok: true; did: string[] } | { ok: false; error: string }>
}

export type RunOutcome = { stopped: 'revoked' | 'signal' | 'done' } | { error: string }

const HEARTBEAT_MS = 10_000
const WORKER_RETRY_MS = 1000
/** How often a managed worker repeats its info report on its own. */
const REPORT_EVERY_MS = 600_000

/** How long past the long poll's own wait a poll may go unanswered before its connection is taken as dead. */
export const POLL_GRACE_MS = 30_000
/** The hosts a job may reach, as the primary sent them; anything not a plain host name is dropped (less network, never more). */
const allowHostsOf = (raw: unknown): string[] => { const v = validateAllowHosts(raw); return v.ok ? v.hosts : [] }

export const pollDeadlineMs = (waitS: number): number => waitS * 1000 + POLL_GRACE_MS

function oneLine(s: string, max = 140): string {
  const line = s.replace(/\r/g, '').split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/**
 * How a running job talks to the computer that owns it: events out (which is also the heartbeat),
 * and the end. A worker does it over its pinned HTTPS; this computer's own runner (local-jobs.ts)
 * calls the job service directly. The sandbox that runs the job is the same either way.
 */
export interface JobLink {
  /** `cancel`: told to stop; `revoked`: the worker is no longer accepted; `gone`: the job is not there (or not this runner's) any more. */
  report(batch: { seq: number; events: JobEvent[] }): Promise<{ cancel: boolean } | 'revoked' | 'gone'>
  finish(body: { status: string; result: string; billing?: 'plan' | 'api-key'; reason?: string; commitsLost?: string; diffStat?: DiffStat; filesLeft?: OutputLeftOut[]; exitCode: number | null; costUsd?: number; tokens?: JobTokens; modelUsed?: string; limitHit?: 'budget' | 'turns' }): Promise<void>
  /** The job's agent package, fetched with the job's key; null when the primary has none for it. Only asked when the job names one. */
  fetchPackage?(): Promise<Buffer | null>
  /** A repo job's commits (a git bundle file, lib/jobs/job-bundle.ts) sent before the end; the primary checks them and keeps them with the job. */
  sendBundle?(b: { file: string; commits: number }): Promise<{ ok: true } | { ok: false; error: string; /** Not refused: the primary could not take them now. */ retry?: true }>
  /** One file the job brings back (lib/jobs/job-outputs.ts), sent before the end; the primary checks it again and keeps it with the job. */
  sendFile?(f: { name: string; data: Buffer }): Promise<{ ok: true } | { ok: false; error: string }>
  /** One call of the job's tool server (lib/jobs/job-tools.ts), sent to the primary with the job's key. */
  tool?(call: unknown): Promise<ToolResult>
  /** A live instance's inbox: messages after number `after` (waiting up to `waitS`), or `ended` when the primary says the instance is over. Only an instance job has one. */
  inbox?(after: number, waitS: number, signal?: AbortSignal, turnDone?: boolean): Promise<{ messages: { n: number; text: string; files?: InboxFile[] }[]; ended: boolean } | 'revoked' | 'gone'>
}

export interface WorkerJobPayload {
  id: string
  prompt: string
  timeoutSec: number
  jobKey: string
  repo?: string
  ref?: string
  /** Hosts the job's sandbox may reach; none when absent. */
  allowHosts?: string[]
  /** The owner's `job run --web`: the job has web search (WEB_TOOLS), a Claude Code job only. */
  web?: boolean
  needs?: JobNeed[]
  /** A repo job: whether the computer that queued it trusts the repo to run a setup step, and with what (lib/jobs/setup-phase.ts). */
  setup?: SetupGrant
  /** The primary says the owner marked this computer trusted (lib/jobs/trusted-computers.ts): the agent gets normal network. Never decided here. */
  trustedComputer?: true
  harness?: JobHarness
  model?: string
  /** The runner the card or agent chose; absent = Claude Code (`claude -p`). */
  runner?: RunnerChoice
  /** An Agent SDK job's caps (spend and turns); the worker clamps them and falls back to the defaults. */
  maxBudgetUsd?: number
  maxTurns?: number
  /** The agent the job is for (its key is looked up by this name, on this computer only). */
  agent?: string
  /** The agent package the job comes with: its hash is checked on arrival. */
  package?: Pick<JobPackage, 'sha256' | 'files' | 'bytes'>
  /** A live instance of the agent (not a job): run apart from the one job at a time, with stdin kept open and no timeout. */
  instance?: string
  /** An ordinary Claude Code job whose inbox the primary will fill (`job say`): its input stays open, and its end closes it. */
  steerable?: boolean
  /** The primary keeps files the job brings back (lib/jobs/job-outputs.ts): make the folder, tell the job, send them at the end. Absent (an older primary) = none. */
  files?: true
  /** The primary takes this job's end late, after a lost connection (lib/jobs/late-delivery.ts). Absent (an older primary) = an end that cannot be sent is lost, as before. */
  late?: true
}

/** `seeyourai worker run`: ask for work, run it, report, until revoked or stopped. */
export async function runWorker(d: RunDeps): Promise<RunOutcome> {
  const primary = await loadPrimary(d.home)
  if (!primary) return { error: "this computer has not joined a primary: seeyourai worker join '<link>'" }
  const log = d.log ?? ((l: string) => process.stderr.write(`worker: ${l}\n`))
  const identityDeadline = () => (d.identityDeadline ?? AbortSignal.timeout)(IDENTITY_DEADLINE_MS)
  const first = await boundedIdentity(primary, d, d.signal ?? new AbortController().signal, identityDeadline())
  // Stopped while asking (or left behind by the service as stuck): start nothing.
  if (d.signal?.aborted) return { stopped: 'signal' }
  if (first === 'mismatch') return { error: 'the primary no longer matches the enrolled Tailscale node' }
  if (first === 'unknown') return { error: 'Tailscale cannot confirm the primary yet (is Tailscale running and signed in?)' }
  const f = primaryFetch(primary, d.fetch)
  if (jobSlotsHeld(d.home) === 0) await sweepLeftovers(d, log)

  const loopAc = new AbortController()
  const onParentAbort = () => loopAc.abort(d.signal?.reason)
  d.signal?.addEventListener('abort', onParentAbort)
  if (d.signal?.aborted) loopAc.abort(d.signal.reason)
  if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d)
  // Beside the start-up report and the one after each job: a modest timer, so the primary's numbers for this computer never go stale while it idles.
  // The same timer does the housekeeping: while no job holds a slot, every job-id folder here is a leftover, and a kept checkout past its time goes
  // (sweepLeftovers: one log line per folder). Before this, that happened only when the worker started.
  // A live instance holds no job slot but does stand in a job-id folder: nothing is swept while one runs.
  const instancesRunning = (): number => instances.size
  const stopReports = (d.reportEvery ?? ((fn: () => void) => { const t = setInterval(fn, REPORT_EVERY_MS); return () => clearInterval(t) }))(() => {
    if (loopAc.signal.aborted) return
    if (d.manage) void reportWorkerInfo(primary, d)
    if (instancesRunning() > 0) return
    // Every slot held while it sweeps (none free: a job runs, so nothing is touched), so no job can start in the middle of it.
    const release = tryAllJobSlots(d.home)
    if (!release) return
    void sweepLeftovers(d, log).catch(e => log(`housekeeping failed: ${e instanceof Error ? e.message : String(e)}`)).finally(release)
  })

  let outcome: RunOutcome = { stopped: 'signal' }
  const setOutcome = (o: RunOutcome) => { if (!loopAc.signal.aborted) { outcome = o; loopAc.abort() } }
  // Before each call: the primary is still the enrolled machine. When Tailscale cannot say right
  // now, wait and ask again (a running job is left alone); only another machine ends the run.
  const stillPrimary = async () => {
    let said = false
    for (;;) {
      if (loopAc.signal.aborted) return false
      const id = await boundedIdentity(primary, d, loopAc.signal, identityDeadline())
      if (loopAc.signal.aborted) return false
      if (id === 'ok') return true
      if (id === 'mismatch') {
        setOutcome({ error: 'the primary no longer matches the enrolled Tailscale node' })
        return false
      }
      if (!said) { log(`Tailscale cannot confirm the primary right now (it said it cannot, or did not answer in ${IDENTITY_DEADLINE_MS / 1000} s); trying again in 15 s`); said = true }
      await retry(15_000, loopAc.signal, d.pause)
    }
  }
  const now = d.now ?? Date.now
  const waitS = d.waitS ?? 25
  const pollDeadline = () => (d.pollDeadline ?? AbortSignal.timeout)(pollDeadlineMs(waitS))
  const jobRefusals = refusals(now)
  const commandRefusals = refusals(now)

  // Ends kept after a lost connection (lib/jobs/late-delivery.ts): tried at start (so also after a restart), when a job keeps
  // one, and at their own growing pace, beside the jobs (which go on meanwhile). Stops with the worker.
  let wakeLate: (() => void) | null = null
  let lateKicked = false
  const kickLate = () => { lateKicked = true; wakeLate?.() }
  const lateSender = latePrimarySender(primary, d, loopAc.signal)
  const enrollment = lateEnrollment(primary)
  const lateLoop = async () => {
    for (;;) {
      if (loopAc.signal.aborted) return
      lateKicked = false
      const next = await deliverLate({
        home: d.home, enrollment, send: lateSender, now, log,
        // Delivered with its commits: the checkout kept for them is not needed any more.
        delivered: async (id, withCommits) => { if (withCommits) await removeJobDir(d.home, id, d.botDirs, keptRoot(d.home, d.jobsRoot)) },
      }).catch(e => { log(`late delivery: ${e instanceof Error ? e.message : String(e)}`); return now() + LATE_FIRST_WAIT_MS })
      if (loopAc.signal.aborted) return
      if (lateKicked) continue
      await new Promise<void>(resolve => {
        const done = () => { if (t) clearTimeout(t); loopAc.signal.removeEventListener('abort', done); wakeLate = null; resolve() }
        const t = next === null ? null : setTimeout(done, Math.max(1000, next - now()))
        wakeLate = done
        loopAc.signal.addEventListener('abort', done, { once: true })
      })
    }
  }
  const late = lateLoop()

  /** Live instances running beside the loop; each ends when told to, when the worker stops, or when it loses the primary. */
  const instances = new Set<Promise<void>>()
  /** Jobs running here now (each holds one slot lock); `slots` is how many the owner allows, as the primary last said. */
  const running = new Set<Promise<void>>()
  /** Jobs running here that wait on a question now (trackAsking): idle, so left out of the CPU decision. */
  const asking = new Set<string>()
  let slots = 1
  /** How the owner has this worker take jobs, as the primary last said (null: a fixed `slots`). */
  let capacity: WorkerCapacity | null = null
  /** When each job just claimed started: counted at its estimated cost until the machine's numbers show it. */
  let starts: number[] = []
  const room = { diskSaid: false }
  /** May another job be asked for now? See `roomForAnotherJob`. */
  const roomForAnother = (): Promise<boolean> => roomForAnotherJob({
    running: running.size, blocked: asking.size, slots, capacity, starts, now: d.now ?? Date.now, log, state: room,
    freeDiskBytes: () => statfs(d.home).then(s => Number(s.bsize) * Number(s.bavail)).catch(() => null),
    machine: () => readMachine().catch(() => null),
  })
  let started = 0
  const takeSlot = () => tryJobSlot(d.home, MAX_JOB_SLOTS, running.size === 0)
  const slotFree = () => { const r = takeSlot(); r?.(); return r !== null }
  const jobLoop = async () => {
    // A release not yet checked on this machine proves itself with a tiny job before any claim.
    if (d.selfCheck && !loopAc.signal.aborted) {
      const run = d.selfCheck.run ?? realSelfCheckRun(primary, d, loopAc.signal, log)
      for (;;) {
        const before = await readSelfCheck(d.home).catch(() => null)
        const verdict = await ensureSelfCheck({ home: d.home, version: currentHarnessVersion(d), run, pause: () => setWorkerPaused(d.home, true), now: d.now, log })
        // Updated out of a failed check: the new release passed, so the pause that check set is lifted. An owner's pause is not touched.
        if (verdict.ok && before?.status === 'failed' && await isWorkerPaused(d.home)) {
          await setWorkerPaused(d.home, false)
          log(`self-check passed on v${currentHarnessVersion(d)} after an update; the pause from the failed check on v${before.version} is lifted`)
        }
        if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d)
        if (verdict.ok) break
        // Held: no job is claimed, but the command loop still answers (`resume`, `info`) until the owner clears the pause; then it checks again.
        while (!loopAc.signal.aborted && await isWorkerPaused(d.home)) {
          d.onJobLoop?.('held')
          await retry(2_000, loopAc.signal, d.pause)
        }
        if (loopAc.signal.aborted) return
      }
    }
    try {
    for (;;) {
      if (loopAc.signal.aborted) return
      if (d.maxJobs !== undefined && started >= d.maxJobs) {
        await Promise.allSettled([...running])
        setOutcome({ stopped: 'done' })
        return
      }
      // Every slot taken (by jobs here, or by maintenance holding them all): wait for one to free. A worker with one slot
      // never asks for a second job while it runs the first.
      if (!await roomForAnother() || !slotFree()) {
        // Waiting for room is not a stall: the loop is alive and choosing not to poll.
        d.onJobLoop?.('held')
        await Promise.race([retry(WORKER_RETRY_MS, loopAc.signal, d.pause), ...running])
        continue
      }
      d.onJobLoop?.('identity')
      if (!await stillPrimary()) return
      let res: Response
      const deadline = pollDeadline()
      d.onJobLoop?.('sent')
      try {
        res = await f(`${primary.url}/api/worker/next?wait=${waitS}`, { signal: AbortSignal.any([loopAc.signal, deadline]), headers: { 'x-worker-features': 'package,package-v2,job-tools,sdk-runner,instance,steer,web-tools,browser-preflight,late-delivery' } })
      } catch (e) {
        d.onJobLoop?.('failed')
        if (loopAc.signal.aborted) return
        if (deadline.aborted) {
          log(`no answer from the primary in ${pollDeadlineMs(waitS) / 1000} s: the connection died (this computer slept, or the primary restarted); asking again`)
          await retry(WORKER_RETRY_MS, loopAc.signal, d.pause)
          continue
        }
        log(`cannot reach the primary (${e instanceof Error ? e.message : String(e)}); trying again in 15 s`)
        await retry(15_000, loopAc.signal, d.pause)
        continue
      }
      d.onJobLoop?.('answered')
      // The primary says how many jobs the owner lets this worker run at once; with no word, one.
      const said = Number(res.headers.get('x-worker-slots'))
      slots = Number.isInteger(said) && said >= 1 ? Math.min(MAX_JOB_SLOTS, said) : 1
      capacity = parseCapacityHeader(res.headers.get('x-worker-capacity'))
      if (!await stillPrimary()) return
      if (res.status === 401) {
        if (await jobRefusals.revoked(res)) { log('the primary says this worker was revoked; stopping'); setOutcome({ stopped: 'revoked' }); return }
        const w = jobRefusals.nextWait()
        log(`the primary refused this call for now (it could not verify this computer); trying again in ${w / 1000} s`)
        await retry(w, loopAc.signal, d.pause)
        continue
      }
      jobRefusals.ok()
      d.onConnected?.()
      if (res.status === 204) continue
      const b = (await res.json().catch(() => null)) as {
        job?: { id?: unknown; prompt?: unknown; timeoutSec?: unknown; jobKey?: unknown; repo?: unknown; ref?: unknown; allowHosts?: unknown; web?: unknown; needs?: unknown; setup?: unknown; trustedComputer?: unknown; harness?: unknown; model?: unknown; runner?: unknown; maxBudgetUsd?: unknown; maxTurns?: unknown; agent?: unknown; package?: unknown; instance?: unknown; steerable?: unknown; files?: unknown; late?: unknown }
      } | null
      const j = b?.job
      if (!res.ok || !j || typeof j.id !== 'string' || !JOB_ID_RE.test(j.id) || typeof j.prompt !== 'string' || typeof j.jobKey !== 'string') {
        log(`the primary answered ${res.status} with no job I understand; trying again in 15 s`)
        await retry(15_000, loopAc.signal, d.pause)
        continue
      }
      const harness = typeof j.harness === 'string' ? normalizeJobHarness(j.harness) ?? undefined : undefined
      // A live instance runs beside the job loop, not in it, and does not hold the machine's job lock (a worker restart ends it, with the reason).
      if (typeof j.instance === 'string' && INSTANCE_ID_RE.test(j.instance)) {
        const ip: WorkerJobPayload = {
          id: j.id, prompt: j.prompt, timeoutSec: 0, jobKey: j.jobKey, instance: j.instance,
          ...(trustedComputerOf(j.trustedComputer) ? { trustedComputer: true as const } : {}),
          ...(harness ? { harness } : {}), ...(typeof j.model === 'string' ? { model: j.model } : {}),
          ...(typeof j.repo === 'string' ? { repo: j.repo } : {}), ...(typeof j.ref === 'string' ? { ref: j.ref } : {}),
          ...(typeof j.agent === 'string' ? { agent: j.agent } : {}), ...(packageOf(j.package) ? { package: packageOf(j.package)! } : {}),
        }
        d.onJobLoop?.('instance-start')
        const run = runJob(ip, primaryLink(primary, ip, d), { ...d, primaryNodeId: primary.primaryNodeId, signal: loopAc.signal, onState: s => d.onState?.({ ...s, instance: true }) }, log)
          .then(out => { if (out === 'revoked') setOutcome({ stopped: 'revoked' }) }, e => log(`instance ${j.instance}: ${e instanceof Error ? e.message : String(e)}`))
          .finally(() => { instances.delete(run); d.onJobLoop?.('instance-end') })
        instances.add(run)
        continue
      }
      // Maintenance can acquire the slots while the job poll is in flight.
      let release = takeSlot()
      while (!release) {
        await retry(WORKER_RETRY_MS, loopAc.signal, d.pause)
        if (!await stillPrimary()) return
        release = takeSlot()
      }
      started++
      starts.push((d.now ?? Date.now)())
      const slotRelease = release
      // Each job runs on its own (its folder, key, settings and bridge are named by its id); this loop goes on to ask for another while a slot is free.
      const payload: WorkerJobPayload = {
        id: j.id,
        prompt: j.prompt,
        timeoutSec: typeof j.timeoutSec === 'number' ? j.timeoutSec : 1800,
        jobKey: j.jobKey,
        ...(typeof j.repo === 'string' ? { repo: j.repo } : {}),
        ...(typeof j.ref === 'string' ? { ref: j.ref } : {}),
        ...(allowHostsOf(j.allowHosts).length ? { allowHosts: allowHostsOf(j.allowHosts) } : {}),
        ...(j.web === true ? { web: true } : {}),
        ...(typeof j.repo === 'string' && setupGrantOf(j.setup) ? { setup: setupGrantOf(j.setup)! } : {}),
        ...(trustedComputerOf(j.trustedComputer) ? { trustedComputer: true as const } : {}),
        ...(Array.isArray(j.needs) && j.needs.includes('browser') ? { needs: ['browser' as const] } : {}),
        ...(harness ? { harness } : {}),
        ...(typeof j.model === 'string' ? { model: j.model } : {}),
        ...(j.runner === 'agent-sdk' ? { runner: 'agent-sdk' as const, ...(typeof j.maxBudgetUsd === 'number' ? { maxBudgetUsd: j.maxBudgetUsd } : {}), ...(typeof j.maxTurns === 'number' ? { maxTurns: j.maxTurns } : {}) } : {}),
        ...(typeof j.agent === 'string' ? { agent: j.agent } : {}),
        ...(packageOf(j.package) ? { package: packageOf(j.package)! } : {}),
        ...(j.steerable === true ? { steerable: true } : {}),
        ...(j.files === true ? { files: true as const } : {}),
        ...(j.late === true ? { late: true as const } : {}),
      }
      const run: Promise<void> = (async () => {
        let out: Awaited<ReturnType<typeof runJob>>
        try {
          d.onJobLoop?.('job-start')
          const link = trackAsking(primaryLink(primary, payload, d), on => { if (on) asking.add(payload.id); else asking.delete(payload.id) })
          out = await runJob(payload, link, { ...d, primaryNodeId: primary.primaryNodeId, signal: loopAc.signal, lateKept: kickLate, lateEnrollment: enrollment }, log)
        } finally { asking.delete(payload.id); slotRelease(); d.onJobLoop?.('job-end') }
        if (out === 'revoked') setOutcome({ stopped: 'revoked' })
      })().catch(async err => {
        // An unexpected failure in one job fails only that job: its siblings keep running and the loop keeps asking for work.
        const msg = err instanceof Error ? err.message : String(err)
        log(`job ${payload.id} failed unexpectedly: ${msg}`)
        await primaryLink(primary, payload, d).finish({ status: 'failed', result: `the worker hit an unexpected error: ${msg}`, reason: 'worker error', exitCode: null }).catch(() => {})
      }).finally(() => { running.delete(run); if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d) })
      running.add(run)
    }
    } finally {
      // Stopping: each job was told by loopAc and ends itself; none is left behind.
      await Promise.allSettled([...running])
    }
  }

  const commandLoop = async () => {
    for (;;) {
      if (loopAc.signal.aborted) return
      if (!await stillPrimary()) return
      let res: Response
      const deadline = pollDeadline()
      try {
        res = await f(`${primary.url}/api/worker/commands/next?wait=${waitS}`, { signal: AbortSignal.any([loopAc.signal, deadline]) })
      } catch {
        if (loopAc.signal.aborted) return
        await retry(deadline.aborted ? WORKER_RETRY_MS : 15_000, loopAc.signal, d.pause)
        continue
      }
      if (!await stillPrimary()) return
      if (res.status === 401) {
        if (await commandRefusals.revoked(res)) { log('the primary says this worker was revoked; stopping'); setOutcome({ stopped: 'revoked' }); return }
        await retry(commandRefusals.nextWait(), loopAc.signal, d.pause)
        continue
      }
      commandRefusals.ok()
      d.onConnected?.()
      if (res.status === 204) {
        if (waitS === 0) await retry(50, loopAc.signal, d.pause)
        continue
      }
      const b = await res.json().catch(() => null) as { command?: unknown; deliveryNonce?: unknown } | null
      const claim = parseCommandClaim(b?.command)
      const nonce = b?.deliveryNonce
      if (!res.ok || !claim || typeof nonce !== 'string' || !COMMAND_NONCE_RE.test(nonce)) {
        await retry(5_000, loopAc.signal, d.pause)
        continue
      }
      if (loopAc.signal.aborted) return
      const finish = await runManagementCommand(claim, nonce, primary, { ...d, signal: loopAc.signal }, log)
      if (finish === 'revoked') { setOutcome({ stopped: 'revoked' }); return }
    }
  }

  try {
    await Promise.all([jobLoop(), ...(d.manage ? [commandLoop()] : [])].map(async loop => {
      try { await loop } catch (err) { loopAc.abort(); throw err }
    }))
    // The worker is stopping: an instance is ended (loopAc is aborted) and says why before this returns.
    if (instances.size) { loopAc.abort(); await Promise.allSettled([...instances]) }
  } finally {
    d.signal?.removeEventListener('abort', onParentAbort)
    stopReports()
    loopAc.abort()
    await late
    // Revoked: nothing kept for this primary is sent any more.
    if ('stopped' in outcome && outcome.stopped === 'revoked') await dropAllLate(d.home)
  }
  return outcome
}

/** The late delivery's calls (lib/jobs/late-delivery.ts): the same routes and key as a job's own end, over the pinned link. */
function latePrimarySender(primary: PrimaryFile, d: Pick<RunDeps, 'fetch'>, stop: AbortSignal): LateSender {
  const f = primaryFetch(primary, d.fetch)
  const call = async (step: 'bundle' | 'finish', id: string, init: RequestInit): Promise<LateAnswer> => {
    const res = await f(`${primary.url}/api/worker/jobs/${id}/${step}`, init)
    if (res.status === 401) return await refusalOf(res) === 'revoked' ? 'revoked' : 'retry'
    return lateAnswerOf(res.status, step)
  }
  return {
    // Stopping the worker stops an upload in progress.
    bundle: async (e, data) => {
      if (!e.bundle) return 'over'
      return call('bundle', e.id, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': e.jobKey, 'x-commits': String(e.bundle.commits) }, body: data, signal: AbortSignal.any([stop, AbortSignal.timeout(5 * 60_000)]) })
    },
    finish: e => call('finish', e.id, { method: 'POST', headers: { 'content-type': 'application/json', 'x-job-key': e.jobKey }, body: JSON.stringify(e.body), signal: AbortSignal.any([stop, AbortSignal.timeout(20_000)]) }),
  }
}

/** The self-check's job: the normal runJob (init guard, sandbox, launch), with the result kept here instead of sent to the primary. */
function realSelfCheckRun(primary: PrimaryFile, d: RunDeps, signal: AbortSignal, log: (l: string) => void): SelfCheckRun {
  return async ({ prompt, timeoutSec }) => {
    let finished: Parameters<JobLink['finish']>[0] | null = null
    const link: JobLink = {
      report: async () => ({ cancel: false }),
      finish: async body => { finished = body },
    }
    const payload: WorkerJobPayload = { id: `j-sc${randomBytes(6).toString('hex')}`, prompt, timeoutSec, jobKey: randomBytes(16).toString('hex') }
    await runJob(payload, link, { ...d, primaryNodeId: primary.primaryNodeId, signal }, log)
    const f = finished as Parameters<JobLink['finish']>[0] | null
    if (!f) return { ok: false, result: '', reason: 'the job did not finish' }
    return { ok: f.status === 'done', result: f.result, ...(f.reason ? { reason: f.reason } : {}) }
  }
}

async function resolveJobHarness(harness: JobHarness, d: RunDeps, model?: string): Promise<{ ok: true; bin: string; ollama?: { url: string; model: string } } | { ok: false; error: string }> {
  const claudeBin = d.bins && 'claude' in d.bins ? d.bins.claude : (d.claudeBin ?? findHarnessBin('claude', d.env.PATH, d.userHome))
  switch (harness) {
    case 'claude':
      return claudeBin ? { ok: true, bin: claudeBin } : { ok: false, error: 'Claude Code (claude) is not installed on this worker' }
    case 'antigravity': {
      const bin = d.bins && 'antigravity' in d.bins ? d.bins.antigravity : findHarnessBin('agy', d.env.PATH, d.userHome)
      return bin ? { ok: true, bin } : { ok: false, error: 'Antigravity (agy) is not installed on this worker' }
    }
    case 'grok': {
      const bin = d.bins && 'grok' in d.bins ? d.bins.grok : findHarnessBin('grok', d.env.PATH, d.userHome)
      return bin ? { ok: true, bin } : { ok: false, error: 'Grok Build (grok) is not installed on this worker' }
    }
    case 'codex': {
      const bin = d.bins && 'codex' in d.bins ? d.bins.codex : findHarnessBin('codex', d.env.PATH, d.userHome)
      return bin ? { ok: true, bin } : { ok: false, error: 'Codex (codex) is not installed on this worker' }
    }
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
  }
}

/** The package fields of a job as the primary sent them, or undefined. */
function packageOf(raw: unknown): WorkerJobPayload['package'] | undefined {
  const p = raw as Record<string, unknown> | null
  if (!p || typeof p.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(p.sha256)) return undefined
  return { sha256: p.sha256, files: Number(p.files) || 0, bytes: Number(p.bytes) || 0 }
}

/** The link of a worker: its calls to the primary it joined. */
export function primaryLink(primary: PrimaryFile, job: WorkerJobPayload, d: Pick<RunDeps, 'fetch'>): JobLink {
  const f = primaryFetch(primary, d.fetch)
  const headers = { 'content-type': 'application/json', 'x-job-key': job.jobKey }
  const base = `${primary.url}/api/worker/jobs/${job.id}`
  return {
    report: async batch => {
      const res = await f(`${base}/events`, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(20_000) })
      if (res.status === 401) return await refusalOf(res) === 'refused' ? { cancel: false } : 'revoked'
      if (res.status === 404 || res.status === 403) return 'gone'
      const b = (await res.json().catch(() => null)) as { cancel?: unknown } | null
      return { cancel: b?.cancel === true }
    },
    finish: async body => {
      const res = await f(`${base}/finish`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
      // No real answer (the primary is starved or restarting): thrown, so a job whose primary takes ends late keeps it for later.
      if (res.status >= 500 || res.status === 408 || res.status === 429 || (res.status === 401 && await refusalOf(res) !== 'revoked')) throw new Error(`the primary answered ${res.status}`)
    },
    tool: async call => {
      const res = await f(`${base}/tool`, { method: 'POST', headers, body: JSON.stringify(call), signal: AbortSignal.timeout(50_000) })
      const b = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (res.ok && b && b.ok === true) return b as ToolResult
      return { ok: false, error: typeof b?.error === 'string' ? b.error : `the primary answered ${res.status}`, status: res.status }
    },
    inbox: async (after, waitS, signal, turnDone) => {
      const res = await f(`${base}/inbox?after=${after}&wait=${waitS}${turnDone ? '&done=1' : ''}`, { method: 'GET', headers: { 'x-job-key': job.jobKey }, signal: AbortSignal.any([AbortSignal.timeout(waitS * 1000 + POLL_GRACE_MS), ...(signal ? [signal] : [])]) })
      if (res.status === 401) return await refusalOf(res) === 'refused' ? { messages: [], ended: false } : 'revoked'
      if (res.status === 404 || res.status === 403) return 'gone'
      if (!res.ok) throw new Error(`the primary answered ${res.status}`)
      const b = (await res.json().catch(() => null)) as { messages?: unknown; ended?: unknown } | null
      const messages = Array.isArray(b?.messages) ? (b!.messages as unknown[]).flatMap(m => { const r = m as { n?: unknown; text?: unknown; files?: unknown }; const files = Array.isArray(r?.files) ? (r.files as InboxFile[]).filter(x => x && typeof x.name === 'string' && typeof x.type === 'string' && typeof x.data === 'string') : []; return typeof r?.n === 'number' && typeof r.text === 'string' ? [{ n: r.n, text: r.text, ...(files.length ? { files } : {}) }] : [] }) : []
      return { messages, ended: b?.ended === true }
    },
    sendBundle: async b => {
      const data = await readFile(b.file)
      const res = await f(`${base}/bundle`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': job.jobKey, 'x-commits': String(b.commits) }, body: data, signal: AbortSignal.timeout(5 * 60_000) })
      if (res.ok) return { ok: true }
      // Not a refusal of the commits: the primary could not take them just now (it is starved, restarting, or did not vouch for this computer this time).
      // Read before the body below: refusalOf reads a copy, which a used body cannot give.
      const retry = res.status >= 500 || res.status === 408 || res.status === 429 || (res.status === 401 && await refusalOf(res) !== 'revoked')
      const j = (await res.json().catch(() => null)) as { error?: unknown } | null
      return { ok: false, error: typeof j?.error === 'string' ? j.error : `the primary answered ${res.status}`, ...(retry ? { retry: true as const } : {}) }
    },
    sendFile: async file => {
      const res = await f(`${base}/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-job-key': job.jobKey }, body: file.data, signal: AbortSignal.timeout(5 * 60_000) })
      if (res.ok) return { ok: true }
      const j = (await res.json().catch(() => null)) as { error?: unknown } | null
      return { ok: false, error: typeof j?.error === 'string' ? j.error : `the primary answered ${res.status}` }
    },
    fetchPackage: async () => {
      const res = await f(`${base}/package`, { method: 'GET', headers: { 'x-job-key': job.jobKey }, signal: AbortSignal.timeout(30_000) })
      if (!res.ok) return null
      const len = Number(res.headers.get('content-length'))
      if (len > PACKAGE_LIMITS.totalBytes + 64 * 1024) return null
      const buf = Buffer.from(await res.arrayBuffer())
      return buf.length > PACKAGE_LIMITS.totalBytes + 64 * 1024 ? null : buf
    },
  }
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

/**
 * Folders (and packages, and settings files) a worker that was stopped hard left behind: nothing
 * runs yet, so every job-id folder in the jobs root is old. Skipped while another run holds the
 * machine's job lock.
 */
export async function sweepLeftovers(d: RunDeps, log: (l: string) => void): Promise<void> {
  const root = d.jobsRoot ?? workerJobsRoot(d.home)
  for (const id of await pruneKept(d.home, d.botDirs, { rootDir: root }).catch(() => [] as string[])) log(`removed a kept checkout that was past its time: ${id}`)
  for (const [base, isPkg] of [[root, false], [join(root, '.package'), true]] as const) {
    for (const name of await readdir(base).catch(() => [] as string[])) {
      const g = !isPkg && /^(j-[a-z0-9]+)\.grok$/.exec(name)
      if (g) {
        const r = await removeGrokHome(base, g[1]!)
        if (r.removed) log(`removed a Grok home left by an earlier run: ${join(base, name)}`)
        else log(`could not remove ${join(base, name)}: ${r.why}`)
        continue
      }
      if (!JOB_ID_RE.test(name)) continue
      if (isPkg) await unlockForRemoval(join(base, name)).catch(() => {})
      // A folder a stopped worker left may hold an instance's git work that exists nowhere else: keep it (3 days, at most 5), never delete it.
      if (!isPkg && !await refuseRemoval(d.home, name, d.botDirs, base)) {
        const w = await findUnsavedWork(join(base, name), d.scanGit ? { git: d.scanGit } : {})
        if (w.keep) {
          const k = await keepJobDir(d.home, name, d.botDirs, base)
          log(k.kept ? `kept a folder left by an earlier run, it holds git work (${w.why}): ${k.dir}, for ${KEEP_DAYS} days` : `left a folder from an earlier run in place, it holds git work (${w.why}) and could not be moved aside: ${k.why}`)
          continue
        }
      }
      const r = await removeJobDir(d.home, name, d.botDirs, base)
      if (r.removed) log(`removed a folder left by an earlier run: ${join(base, name)}`)
      else if (r.why !== 'not there') log(`could not remove ${join(base, name)}: ${r.why}`)
    }
  }
  for (const name of await readdir(runDir(d.home)).catch(() => [] as string[])) {
    if (/^j-[a-z0-9]+\.(settings\.json|key|claude|bridge|bundle)$/.test(name)) await rm(join(runDir(d.home), name), { recursive: true, force: true }).catch(() => {})
  }
}

/** Run one job in its own folder, sandboxed, and report through `link`. Returns 'revoked' when the link says the worker is no longer accepted. */
/** The caps an Agent SDK job runs under here: what the primary sent, never above the caps, else the defaults. */
const clampBudget = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(CAP_MAX_BUDGET_USD, v) : DEFAULT_MAX_BUDGET_USD)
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
  step(text: string): void
  stopped: null | 'gone' | 'revoked' | 'cancel'
  signal: AbortSignal
  stop(): Promise<void>
}

function startSetup(job: WorkerJobPayload, link: JobLink, d: RunDeps, log: (l: string) => void): Setup {
  let seq = 0
  let chain: Promise<void> = Promise.resolve()
  const ac = new AbortController()
  const st: Setup = { nextSeq: () => ++seq, step: () => {}, stopped: null, signal: ac.signal, stop: async () => {} }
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
  st.step = text => { log(`job ${job.id}: ${oneLine(text, 200)}`); send([{ type: 'progress', text: text.slice(0, 500) }]) }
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
  // Checkouts kept after their commits could not be sent are other jobs' folders too (named even before the first one is there).
  const otherJobPaths = [...otherJobs.map(n => join(jobsRootReal, n)), keptRoot(d.home, jobsRootReal), ...otherPackages.map(n => join(pkgRootReal, n))]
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
  const realConfig = claudeConfigDir ? await realpath(claudeConfigDir).catch(async () => join(await real(dirname(claudeConfigDir)), basename(claudeConfigDir))) : null
  let own = realConfig ? claudeProjectDir(realConfig, dir) : null
  // Fail closed: a folder that already holds files is not the job's alone (another working folder whose name Claude Code writes the
  // same way would share it), and the sandbox's allowRead wins over denyRead, so those files could not be kept closed. Leave it
  // closed with the rest of ~/.claude: that job just cannot read back large output.
  if (own) { try { if (readdirSync(own).length) own = null } catch { /* absent: nothing in it */ } }
  const opened = openOwnDirs({ privateDirs: listed, own: own ? [own] : [], list: p => { try { return readdirSync(p) } catch { return [] } } })
  const privateDirs = opened.privateDirs
  const closedRoots = [...new Set([await real(d.home), jobsRootReal, pkgRootReal, await real(join(d.userHome, '.seeyourai')), ...opened.closed])].filter(r => !inside(userReal, r))
  return { privateDirs, otherJobSet: new Set(otherJobPaths), closedRoots, denyGlobs: claudeTmp.globs, ownReadDirs: own ? [own] : [] }
}

export async function runJob(job: WorkerJobPayload, link: JobLink, d: RunDeps, log: (l: string) => void): Promise<'ok' | 'revoked'> {
  const setup = startSetup(job, link, d, log)
  try { return await runJobInner(job, link, d, log, setup) } finally { await setup.stop() }
}

async function runJobInner(job: WorkerJobPayload, link: JobLink, d: RunDeps, log: (l: string) => void, setup: Setup): Promise<'ok' | 'revoked'> {
  const now = d.now ?? Date.now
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

  const failEarly = async (msg: string, reason?: string) => {
    log(`job ${job.id}: failed — ${oneLine(msg, 160)}`)
    if (setup.stopped === 'gone' || setup.stopped === 'revoked') { d.onState?.({ job: job.id, state: 'finished', detail: setup.stopped }); return }
    await link.finish({ status: 'failed', result: msg, ...(reason ? { reason: oneLine(reason, 200) } : {}), exitCode: null }).catch(() => {})
    d.onState?.({ job: job.id, state: 'finished', detail: 'failed' })
  }
  const failBrowser = async (why: string) => {
    const reason = `Browser preflight failed: ${why}`
    await failEarly(`${reason}. The agent did not start.`, reason)
  }

  if (d.onlyHarnesses && !d.onlyHarnesses.includes(harness)) {
    await failEarly(`${harness} jobs require a worker computer (only ${d.onlyHarnesses.join(' or ')} run here)`)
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
  const browserNote = browserJobNote({ browser, trusted: job.trustedComputer === true, platform: platform() })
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
  } catch (e) {
    await failEarly(`the worker could not make the job's folder: ${e instanceof Error ? e.message : String(e)}`)
    return 'ok'
  }

  let cloneDir: string | null = null
  /** When a setup step began (wall clock): the agent's own sweep counts the job's processes from there. */
  let setupStartedAt: number | undefined
  /** The commit a repo job was given: what its own commits are counted from. */
  let baseSha: string | null = null
  /** What the job could not read (set once known): the sandbox the folder's git work is looked at in hides the same places. */
  let scanDeny: string[] = []
  /** A live instance's folder has been looked through for git work, and kept when it held some (never twice). */
  let unsavedChecked: { kept: KeptCheckout | null; why: string } | null = null
  let revoked = false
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
  /** A trusted computer's agent network: the worker's own any-host proxy, for the job's life. */
  let openProxy: EgressProxy | null = null
  try {
    if (job.repo) {
      try {
        const wt = await prepareJobWorktree({ home: d.home, jobDir: dir, repo: job.repo, ref: job.ref, allowLocal: d.allowLocalRepo, exec: d.gitExec, onStep: setup.step, signal: setup.signal, now, ...(d.checkoutTimeoutMs ? { checkoutTimeoutMs: d.checkoutTimeoutMs } : {}) })
        cloneDir = wt.cloneDir
        baseSha = await headOf(dir)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (setup.stopped) return await stoppedInSetup()
        await failEarly(msg, msg)
        return 'ok'
      }
      if (setup.stopped) return await stoppedInSetup()
      // The repo's setup step (lib/jobs/setup-phase.ts): only for a repo the computer that queued the job trusts, before
      // anything else is given to the job. A failed setup ends the job here: the agent never starts on a half-installed tree.
      const plan = planSetup({ grant: job.setup, jobJson: await readJobJson(dir), allowHosts: allowHostsOf(job.allowHosts) })
      if (plan.kind === 'skip') setup.step(plan.note)
      else if (plan.kind === 'fail') {
        await failEarly(plan.reason, plan.reason)
        return 'ok'
      } else if (plan.kind === 'run') {
        for (const n of plan.notes) setup.step(n)
        // The owner's own command is not repeated where agents read the log; the repo's is the repo's.
        setup.step(`Setup: ${plan.from === 'owner' ? 'the owner\'s command (--setup)' : `${plan.run.slice(0, 300)} (${JOB_JSON_PATH})`}; network: ${plan.open ? 'any public host over HTTPS (trusted computer)' : plan.hosts.length ? plan.hosts.join(', ') : 'none'}; limit ${Math.round(plan.timeoutSec / 60) || 1} min`)
        // Its read limits: the job's, the whole home but toolchains, shared temp folders and volumes, and every agent package
        // (this job's is unpacked only after setup and its leftovers are gone).
        const { privateDirs: jobDeny } = await jobOffLimits(d, dir, job.id, pkgRoot, true)
        // The job list drops any place that holds the checkout (Claude Code's deny would win over the job's own folder). The setup
        // sandbox re-opens the checkout itself after its deny list, so it gets those whole: the seeyourai home and the jobs root,
        // which also covers every other job's checkout, including one made after this list is.
        const holders = await Promise.all([d.home, d.jobsRoot ?? workerJobsRoot(d.home), join(d.userHome, '.seeyourai')].map(p => realpath(p).catch(() => p)))
        const setupDeny = [...new Set([...jobDeny, ...holders, ...await (d.setupDenyExtras ?? setupDenyExtras)(await realpath(d.userHome).catch(() => d.userHome)), await mkdir(pkgRoot, { recursive: true, mode: 0o700 }).then(() => realpath(pkgRoot)).catch(() => pkgRoot)])]
        let shown = 0
        const out = await runSetupStep({
          jobId: job.id, jobDir: dir, run: plan.run, hosts: plan.hosts, ...(plan.open ? { open: true } : {}), timeoutSec: plan.timeoutSec, readDeny: setupDeny,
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
    }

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
    if ((harness === 'claude' || harness === 'ollama') && link.tool && d.toolServer !== null) {
      const argv = d.toolServer ?? [...defaultSelfRun(d), 'internal', 'job-tools']
      await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
      // The bridge is in the run folder too: the job's sandbox cannot write there, so it cannot forge a request or an answer.
      const bdir = join(runDir(d.home), `${job.id}.bridge`)
      await rm(bdir, { recursive: true, force: true }).catch(() => {})
      await mkdir(bdir, { recursive: true, mode: 0o700 })
      toolServer = toolServerCommand({ runDir: runDir(d.home), argv, bridgeDir: bdir, ...(d.toolServer ? {} : { emptyConfig: '/dev/null' }) })
      bridge = bridgeRunner(bdir, call => link.tool!(call))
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
    const claudeConfigDir = harness === 'ollama' ? ollamaConfigDir : harness === 'claude' ? (d.env.CLAUDE_CONFIG_DIR || join(d.env.HOME || d.userHome, '.claude')) : undefined
    const { privateDirs, otherJobSet, closedRoots, denyGlobs, ownReadDirs } = await jobOffLimits(d, dir, job.id, pkgRoot, allowHosts.length > 0 || openProxy !== null || web, claudeConfigDir)
    scanDeny = privateDirs
    if (allowHosts.length && !openProxy) setup.step(`Network allowed for this job: ${allowHosts.join(', ')}`)
    if (web) setup.step('Web search allowed for this job (it runs on Anthropic\'s side: no network is opened on this computer)')
    const settings = jobSettings({ jobDir: dir, privateDirs, closedRoots, denyGlobs, ...(openProxy ? { openProxyPort: openProxy.port } : allowHosts.length ? { allowHosts } : {}), ...(pkgDir ? { packageDir: pkgDir } : {}), withTools: !!toolServer, ...(pluginDir && !sdk ? { skills: true } : {}), ...(web ? { web: true } : {}), trustedComputer: job.trustedComputer, browser: browser ?? undefined, ownReadDirs })
    // The job's own temp folder lives in the checkout. The probe uses the job sandbox settings,
    // before adding the SDK's API-key helper.
    const tmpDir = await makeJobTmpDir(dir)
    // The folder for files the job brings back, when the primary keeps them (an older one does not say so, and the job is not told).
    const outputs = job.files === true && !persistent && !!link.sendFile
    if (outputs) await makeOutputDir(dir)
    // Only a trusted computer's browser job got anything widened, so only it is checked; elsewhere the job runs as before.
    if (browser && job.trustedComputer === true) {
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
          claudeBin: resolved.bin, settingsFile, cwd: dir, tmpDir, executable: browser.executable, ambient: d.env,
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
    if (!browser || sdk) await writeFileAtomic(settingsFile, JSON.stringify(sdk ? withKeyHelper(settings, keyFile, workspaceId) : settings, null, 2), { mode: 0o600 })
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
    const prompt = [web && (!pkgDir || job.web !== true) ? WEB_UNTRUSTED_LINE : undefined, !pkgDir ? browserNote : undefined, outputs ? outputsTaskLine() : undefined, job.prompt]
      .filter((part): part is string => part !== undefined).join('\n\n')
    const taskText = toolServer && !persistent ? withToolReminder(prompt) : prompt
    if (sdk && pluginDir) setup.step('The API-key runner reads skills as text (the Agent SDK is not given the skills plugin): they stay listed in the prompt')
    const cmd = sdk
      ? {
          args: sdkJobArgs({ selfRun: d.jobSdk ?? defaultSelfRun(d), claudeBin: resolved.bin, settingsFile, cwd: dir, maxBudgetUsd: clampBudget(job.maxBudgetUsd), maxTurns: clampTurns(job.maxTurns), model: job.model, promptFile, toolServer }),
          env: withJobTmp(sdkJobEnv(d.env), tmpDir),
          stdin: taskText,
        }
      : buildJobCommand({
          harness,
          bin: resolved.bin,
          prompt: taskText,
          settingsFile,
          model: resolved.ollama?.model ?? job.model,
          ambient: d.env,
          promptFile,
          ...(pluginDir ? { pluginDir } : {}),
          ...(persistent || steer ? { streamInput: true } : {}),
          ...(web ? { web: true } : {}),
          ...(toolServer ? { toolServer } : {}),
          ...(grok ? { grok } : {}),
          tmpDir,
          ollama: resolved.ollama ? { url: resolved.ollama.url, configDir: ollamaConfigDir } : undefined,
        })
    // Only the Claude Code a job starts gets seeyourai's own bwrap copy first on PATH; everything else keeps /usr/bin/bwrap.
    if (sandboxFirst) cmd.env.PATH = pathWithSandbox(cmd.env.PATH, sandboxFirst)
    // The Agent SDK child starts in the run folder, which the job cannot write: a repo's own bunfig.toml or .env never meets it. Claude Code itself gets the job's folder as its working folder (--cwd).
    // Scanned before the child starts and again when its report arrives; a file made in between counts, and either scan failing stops the job.
    const scanPlaces = localScanPlaces({ jobDir: dir, userHome: d.userHome, ...(cmd.env.HOME ? { ambientHome: cmd.env.HOME } : {}), ...(cmd.env.CLAUDE_CONFIG_DIR ? { configDir: cmd.env.CLAUDE_CONFIG_DIR } : {}) })
    const syncedNames = new Set<string>()
    const syncRoots = new Set([join(d.userHome, '.claude', 'skills'), ...(cmd.env.HOME ? [join(cmd.env.HOME, '.claude', 'skills')] : []), ...(cmd.env.CLAUDE_CONFIG_DIR ? [join(cmd.env.CLAUDE_CONFIG_DIR, 'skills')] : [])])
    const namesBefore = localExtensionNames(scanPlaces.roots, scanPlaces.direct, syncedNames, syncRoots)
    // Looked up before the child starts: nothing may be awaited between the spawn and the readers below, or a fast child's output can be gone before they attach.
    // What paid for it, when this computer knows: the key it injected, or a plan sign-in. Nothing when unknown.
    const jobBilling: 'plan' | 'api-key' | undefined = sdk ? 'api-key'
      : harness !== 'claude' || resolved.ollama ? undefined
        : await (d.authKind ?? (async () => (await readAuth({ botDir: join(d.home, 'worker'), env: cmd.env, home: d.home, claudeHome: cmd.env.CLAUDE_CONFIG_DIR || join(d.userHome, '.claude') }).catch(() => null))?.kind))().catch(() => undefined)
    const child = processLauncher.start({ argv: cmd.args, cwd: sdk ? runDir(d.home) : dir, env: { ...cmd.env, [JOB_TAG_ENV]: job.id } })
    // Everything that stands in the job's folder or came from the harness is found again at the end: a process that left the group (setsid) is killed too.
    const sweeper = child.pid ? trackJob({ rootPid: child.pid, dir, id: job.id, log, ...(setupStartedAt !== undefined ? { since: setupStartedAt } : {}) }) : null
    // When the child exits, anything it left running in its group goes too; then the pipes close.
    const closed = new Promise<void>(r => { child.on('close', () => r()); child.on('error', () => r()) })
    const exited = new Promise<number | null>(r => { child.on('exit', code => r(code)); child.on('error', () => r(null)) })
      .then(async code => {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* none left */ }
        const left = await sweeper?.sweep().catch(() => 0) ?? 0
        if (left) log(`job ${job.id}: ${left} process${left === 1 ? '' : 'es'} had left the job's process group and ${left === 1 ? 'was' : 'were'} killed`)
        await closed
        return code
      })
    child.stdin.on('error', () => {})
    // An instance keeps its stdin open for the rest of its life: its first turn is the prompt, the rest come from its inbox.
    const userTurn = (text: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`
    if (persistent || steer) child.stdin.write(userTurn(taskText))
    else if (cmd.stdin !== undefined) child.stdin.end(cmd.stdin)
    else child.stdin.end()
    d.onState?.({ job: job.id, state: 'started', pid: child.pid })
    let workerStopped = false
    let killedFor: 'cancel' | 'revoked' | 'timeout' | 'guard' | 'lost' | null = null
    const kill = (why: 'cancel' | 'revoked' | 'timeout' | 'guard' | 'lost') => {
      if (killedFor) return
      killedFor = why
      // The whole process group: the harness and anything it started.
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
      d.onState?.({ job: job.id, state: 'killed', detail: why })
    }

    // Events go back in numbered batches; a batch that did not get through is sent again as it was.
    const queue: JobEvent[] = []
    // An instance that has not heard from the primary for this long ends itself: never a copy left running with no one to answer to.
    let lastHeard = now()
    let batch: { seq: number; events: JobEvent[] } | null = null
    let inFlight: Promise<void> | null = null
    const send = async (): Promise<void> => {
      // The child can print before setup's last steps are sent: those go first, or a step would be lost.
      if (!batch) { await setup.stop(); batch = { seq: setup.nextSeq(), events: queue.splice(0, 200) } }
      try {
        const res = await link.report(batch)
        lastHeard = now()
        if (res === 'revoked') { revoked = true; kill('revoked'); return }
        if (res === 'gone') { kill('cancel'); batch = null; return }
        batch = null
        d.onState?.({ job: job.id, state: 'reported' })
        if (res.cancel) kill('cancel')
      } catch (e) {
        log(`job ${job.id}: could not report (${e instanceof Error ? e.message : String(e)}); will send again`)
      }
    }
    const flush = (): Promise<void> => {
      if (!inFlight) inFlight = send().finally(() => { inFlight = null; if (queue.length && !killedFor) void flush() })
      return inFlight
    }

    let resultText = ''
    let resultOk: boolean | null = null
    let costUsd: number | undefined
    let tokens: JobTokens | undefined
    let limitHit: 'budget' | 'turns' | undefined
    let modelUsed = resolved.ollama?.model
    const plainOut: string[] = []
    let initSeen = false
    let guardWhy = ''
    let initNotice: Promise<void> = Promise.resolve()
    const guardStop = (why: string, plain = false) => {
      // The first reason stands: lines the dying child still wrote (already in the same read, or written before the kill landed) must not replace it.
      if (guardWhy) return
      guardWhy = plain ? `stopped: ${why}` : `stopped: Claude Code loaded more than it was asked to (${why})`
      log(`job ${job.id}: ${guardWhy}`)
      kill('guard')
    }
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
            const namesNow = localExtensionNames(scanPlaces.roots, scanPlaces.direct, syncedNames, syncRoots)
            const localNames = namesBefore && namesNow ? [...new Set([...namesBefore, ...namesNow])] : undefined
            if (!localNames) { guardStop('a skill, agent or command folder could not be read, so user files could not be ruled out'); return false }
            const c = checkInit(o, { withTools: !!toolServer, localNames, syncedNames: [...syncedNames], ...(sdk ? { keyHelper: true } : {}), ...(pluginDir && !sdk ? { skillsPlugin: { dir: pluginDir, skills: pkgSkills } } : {}), ...(web ? { web: true } : {}) })
            if (typeof o.model === 'string') modelUsed = o.model.slice(0, 120)
            if (!persistent && typeof o.claude_code_version === 'string') queue.push({ type: 'text', text: `Claude Code ${redactSecrets(o.claude_code_version.slice(0, 40), [secret])}` })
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
              `Claude Code did not start: ${oneLine(redactSecrets(text, [secret]), 200) || 'it reported an error'}`, true)
            return false
          } else if (o.type !== 'system') {
            guardStop(missingSandboxTool(n => (d.which ?? Bun.which)(n, { PATH: d.env.PATH ?? '' }), d.platform ?? platform()) ?? describeFirstEvent(o), true)
            return false
          }
        }
      }
      const p = parseStreamLine(line)
      if (p.kind !== 'none') {
        // A steerable job is done when its turn is: closing its input lets Claude Code exit (a message after this is too late, and says so by the job ending).
        if (steer && p.kind === 'result') {
          try { child.stdin.end() } catch { /* gone */ }
          // Tell the primary the turn is over, so `job say` says so instead of queueing a message nobody will read.
          void Promise.resolve(link.inbox!(0, 0, undefined, true)).catch(() => {})
        }
        if (p.kind === 'result') { resultText = p.text.slice(0, MAX_RESULT_BYTES); resultOk = p.ok; costUsd = p.costUsd; tokens = p.tokens; limitHit = p.limit }
        for (const ev of p.events) {
          if (ev.type === 'progress') log(`job ${job.id}: ${oneLine(redactSecrets(ev.text, [secret]), 200)}`)
          else if (ev.type === 'error') log(`job ${job.id}: error: ${oneLine(redactSecrets(ev.text, [secret]), 200)}`)
        }
        // Whatever the job printed goes through the key's redaction before it is queued, logged or sent anywhere.
        const redacted = secret ? p.events.map(ev => ('text' in ev && typeof ev.text === 'string' ? { ...ev, text: redactSecrets(ev.text, [secret]) } : ev)) : p.events
        // A live instance's own words are its answer to the owner: sent as `text` events, which the primary posts to the
        // instance's thread as the clone's messages. As `progress` they became compact note rows the owner did not see.
        const safe = persistent ? redacted.map((ev): JobEvent => (ev.type === 'progress' ? { type: 'text', text: ev.text } : ev)) : redacted
        queue.push(...safe)
        return safe.length > 0
      }
      if (harness !== 'claude' && harness !== 'ollama' && line.trim() && !line.trimStart().startsWith('{')) {
        plainOut.push(line)
        log(`job ${job.id}: ${oneLine(line, 200)}`)
        queue.push({ type: 'progress', text: line.slice(0, 6000) })
        return true
      }
      return false
    }
    let partial = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      partial += chunk
      if (partial.length > 4 * 1024 * 1024) partial = partial.slice(-1024 * 1024)
      let nl: number
      let got = false
      while ((nl = partial.indexOf('\n')) >= 0) {
        const line = partial.slice(0, nl)
        partial = partial.slice(nl + 1)
        if (handleLine(line)) got = true
      }
      if (got) void flush()
    })
    let stderrTail = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => { stderrTail = (stderrTail + c).slice(-2000) })

    // Told to stop (Ctrl-C, the service stopping): the job goes first, never left running.
    const onAbort = () => { if (!killedFor) workerStopped = true; kill('cancel') }
    d.signal?.addEventListener('abort', onAbort)
    if (d.signal?.aborted) onAbort()
    const started = now()
    await setup.stop() // the run's own beat takes over
    const stopBeat = (d.beat ?? ((fn: () => void) => { const t = setInterval(fn, HEARTBEAT_MS); return () => clearInterval(t) }))(() => {
      if (!persistent && now() - started > job.timeoutSec * 1000) kill('timeout')
      if (persistent && now() - lastHeard > (d.instanceLostMs ?? INSTANCE_LOST_MS)) kill('lost')
      if (!initSeen && (harness === 'claude' || harness === 'ollama') && now() - started > INIT_WAIT_MS) guardStop('no start-up report within 45 seconds')
      void flush()
    })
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
            try { child.stdin.write(userTurn([m.text, ...saved].filter(Boolean).join('\n'))) } catch { /* it is going away */ }
          }
          if (r.ended) { kill('cancel'); return }
          if (!r.messages.length && (d.waitS ?? 25) === 0) await retry(200, inboxAc.signal, d.pause)
        } catch (e) {
          if (inboxAc.signal.aborted || killedFor) return
          log(`instance ${job.instance}: the inbox did not answer (${e instanceof Error ? e.message : String(e)}); trying again`)
          await retry(2_000, inboxAc.signal, d.pause)
        }
      }
    })() : Promise.resolve()
    const stopBridge = bridge ? (d.bridgeEvery ?? ((fn: () => void) => { const t = setInterval(fn, 200); return () => clearInterval(t) }))(() => { void bridge!.tick() }) : () => {}
    const code = await exited
    inboxAc.abort()
    await inboxLoop.catch(() => {})
    stopBridge()
    await bridge?.idle(10_000)
    stopBeat()
    d.signal?.removeEventListener('abort', onAbort)
    if (partial) {
      handleLine(partial)
      partial = ''
    }
    await initNotice
    if (inFlight) await inFlight
    if (!revoked && (queue.length || batch)) await flush()
    if (!revoked) {
      const text = resultText || (plainOut.length ? plainOut.join('\n').slice(0, MAX_RESULT_BYTES) : '')
      const hasOutput = text.trim().length > 0
      const ok = !killedFor && (resultOk !== null ? resultOk && code === 0 : code === 0) && hasOutput
      // An instance is not judged by output: ended on purpose = cancelled, lost or crashed = failed, a clean exit = done.
      const status = persistent
        ? (killedFor ? (killedFor === 'lost' || killedFor === 'guard' ? 'failed' : 'cancelled') : code === 0 ? 'done' : 'failed')
        // The worker itself stopped: nobody cancelled this job, so it failed, and whoever asked is told.
        : killedFor ? (killedFor === 'timeout' || killedFor === 'guard' || workerStopped ? 'failed' : 'cancelled') : ok ? 'done' : 'failed'
      const tail = redactSecrets(stderrTail.trim().slice(-500), [secret])
      const failMsg = code !== 0
        ? `${harness} exited ${code ?? 'abnormally'}${tail ? `: ${tail}` : ''}`
        : tail
          ? `${harness} printed nothing: ${tail}`
          : `${harness} printed nothing; is it signed in / installed?`
      const limitWhy = limitHit === 'budget' ? `stopped at its spending cap of $${clampBudget(job.maxBudgetUsd)}` : limitHit === 'turns' ? `stopped at its cap of ${clampTurns(job.maxTurns)} turns` : ''
      // A repo job's commits die with its checkout: pack them here (outside the sandbox, the job is over) and send them first, so the result can say where they are.
      let commitsNote = ''
      let commitsLost: string | undefined
      // The commits did not get away: keep the checkout (3 days, at most 5, oldest first) instead of deleting it, and say where.
      const keepCheckout = async (): Promise<KeptCheckout | null> => {
        const k = await keepJobDir(d.home, job.id, d.botDirs, d.jobsRoot)
        if (!k.kept) { log(`job ${job.id}: could not keep its checkout: ${k.why}`); return null }
        log(`job ${job.id}: its checkout is kept at ${k.dir} for ${KEEP_DAYS} days`)
        return { computer: hostname(), dir: k.dir, days: KEEP_DAYS }
      }
      let diffStat: DiffStat | undefined
      /** Commits that could not reach the primary now, moved to the outbox to go with the end, late (lib/jobs/late-delivery.ts). */
      let lateBundle: { commits: number } | null = null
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
          made = await makeJobBundle({ jobDir: dir, jobId: job.id, baseSha, outFile: file, readDeny: privateDirs })
          if (made.kind === 'ok') {
            sent = link.sendBundle ? await link.sendBundle({ file, commits: made.commits }).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), retry: true as const })) : { ok: false, error: 'this link cannot carry them' }
            log(`job ${job.id}: ${made.commits} commit(s), bundle ${made.bytes} bytes: ${sent.ok ? 'sent' : `not sent (${sent.error})`}`)
            // The primary did not answer (or answered that it could not take them now), and it takes ends late: the bundle waits in the outbox.
            if (!sent.ok && sent.retry && job.late && d.lateEnrollment) {
              await mkdir(outboxDir(d.home), { recursive: true, mode: 0o700 })
              await rename(file, outboxBundle(d.home, job.id))
              lateBundle = { commits: made.commits }
            }
          } else if (made.kind !== 'none') log(`job ${job.id}: commits not sent: ${made.kind === 'failed' ? made.why : `bundle ${made.bytes} bytes is over the limit`}`)
        } catch (e) { made = { kind: 'failed', why: e instanceof Error ? e.message : String(e) } } finally { await rm(file, { force: true }).catch(() => {}) }
        const lost = made.kind === 'failed' || made.kind === 'toobig' || (made.kind === 'ok' && !!sent && !sent.ok)
        // Commits that wait to be delivered late are kept here too, until the primary has them: the report says they came back.
        const kept = lost ? await keepCheckout() : null
        if (lateBundle) sent = { ok: true }
        commitsNote = bundleNote(made, sent, job.id, kept)
        commitsLost = bundleLostWhy(made, sent, [secret], kept) ?? undefined
        // What the commits changed, only for commits that came back (lib/jobs/diff-stat.ts).
        if (made.kind === 'ok' && sent?.ok && made.stat) diffStat = made.stat
      }
      if (commitsLost) { log(`job ${job.id}: ${commitsLost}`); queue.push({ type: 'progress', text: commitsLost.slice(0, 500) }); await flush() }
      // The files it left in its files folder: read here (outside the sandbox, the job is over), each sent before the end.
      let filesLeft: OutputLeftOut[] | undefined
      if (outputs) {
        const got = await collectOutputs(dir).catch(e => ({ files: [], left: [{ name: OUTPUT_DIR_NAME, why: `it could not be read (${e instanceof Error ? e.message : String(e)})` }] }))
        const left = [...got.left]
        let sent = 0
        for (const f of got.files) {
          const r = await link.sendFile!({ name: f.name, data: f.data }).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
          if (r.ok) sent++
          else left.push({ name: f.name, why: `the primary did not take it: ${r.error}` })
        }
        if (sent || left.length) log(`job ${job.id}: ${sent} file(s) sent${left.length ? `, ${left.length} left out` : ''}`)
        if (left.length) filesLeft = left.slice(0, MAX_LEFT_OUT).map(l => ({ name: l.name, why: redactSecrets(l.why, [secret]).slice(0, 200) }))
      }
      const result = redactSecrets((persistent ? resultText : killedFor === 'guard' ? guardWhy : limitWhy && !hasOutput ? limitWhy : hasOutput ? text : (status === 'failed' && !killedFor ? failMsg : '')) + commitsNote, [secret])
      // The reason shown on the run row: only our own words (never what the model wrote), one short line.
      const stderrLine = oneLine(redactSecrets(tail.split('\n').filter(l => l.trim()).at(-1) ?? '', [secret]), 100)
      const reason = status === 'done' ? undefined
        : persistent && killedFor === 'lost' ? 'the instance lost its connection to the primary'
        : persistent && workerStopped ? 'the worker stopped, so the instance ended'
        : workerStopped ? 'the worker stopped while the job ran (nobody cancelled it)'
        : killedFor === 'guard' ? guardWhy
        : killedFor === 'timeout' ? `timed out after ${job.timeoutSec}s`
        : killedFor ? undefined
        : limitWhy && !hasOutput ? limitWhy
        : code !== 0 ? `${harness} exited ${code ?? 'abnormally'}${stderrLine ? `: ${stderrLine}` : ''}`
        : hasOutput ? `${harness} reported that the job failed`
        : `${harness} printed nothing${stderrLine ? `: ${stderrLine}` : ''}`
      log(`job ${job.id}: ${status}${result ? ` — ${oneLine(result, 160)}` : ''}`)
      const endBody = { status, result, ...(jobBilling ? { billing: jobBilling } : {}), ...(commitsLost ? { commitsLost } : {}), ...(diffStat ? { diffStat } : {}), ...(filesLeft ? { filesLeft } : {}), ...(reason ? { reason: oneLine(reason, 200) } : {}), exitCode: code, ...(costUsd !== undefined ? { costUsd } : {}), ...(tokens ? { tokens } : {}), ...(modelUsed ? { modelUsed } : {}), ...(limitHit ? { limitHit } : {}) }
      // A primary that takes ends late: an end that does not get through (or whose commits wait) is kept and sent again, never lost.
      const keepLate = async (why: string) => {
        try {
          if (!d.lateEnrollment) throw new Error('no primary to keep it for')
          await keepForLater(d.home, { id: job.id, jobKey: job.jobKey, enrollment: d.lateEnrollment, at: now(), body: endBody, ...(lateBundle ? { bundle: lateBundle } : {}) })
          log(`job ${job.id}: its end is kept to be delivered when the primary answers (${why})`)
          d.lateKept?.()
        } catch (e) { log(`job ${job.id}: could not keep its end to send later (${e instanceof Error ? e.message : String(e)})`) }
      }
      if (lateBundle) await keepLate('its commits did not get through')
      else await link.finish(endBody).catch(async e => {
        const why = e instanceof Error ? e.message : String(e)
        if (job.late && !persistent && d.lateEnrollment) await keepLate(why)
        else log(`job ${job.id}: could not report the end (${why})`)
      })
      d.onState?.({ job: job.id, state: 'finished', detail: status })
    }
  } finally {
    await openProxy?.close().catch(() => {})
    await rm(settingsFile, { force: true }).catch(() => {})
    if (sdk) await rm(keyFile, { force: true }).catch(() => {})
    await rm(join(runDir(d.home), `${job.id}.bridge`), { recursive: true, force: true }).catch(() => {})
    if (harness === 'ollama') await rm(ollamaConfigDir, { recursive: true, force: true }).catch(() => {})
    if (harness === 'grok' || grokMade) {
      const g = await removeGrokHome(grokRoot, job.id).catch(e => ({ removed: false, why: e instanceof Error ? e.message : String(e) }))
      if (!g.removed) log(`job ${job.id}: left its Grok home in place: ${g.why}`)
    }
    if (pkgDir) await removePackageDir(d, job.id, log)
    // However the instance ended (revoked, a failure, the worker stopping), a folder with git work in it is kept, not deleted.
    await keepUnsavedWork().catch(e => log(`job ${job.id}: could not check its folder for git work: ${e instanceof Error ? e.message : String(e)}`))
    // Git work that could not be kept is not deleted either: it stays where it is, and the log says so.
    const uc = unsavedChecked as { kept: KeptCheckout | null; why: string } | null // set inside keepUnsavedWork, which TypeScript cannot see
    const r = uc && uc.why && !uc.kept
      ? { removed: false as const, why: `it holds git work that could not be moved aside (${uc.why.slice(0, 120)})` }
      : await removeJobDir(d.home, job.id, d.botDirs, d.jobsRoot)
    if (!r.removed && r.why !== 'not there') log(`job ${job.id}: left its folder in place: ${r.why}`)
    if (cloneDir) await pruneJobWorktree(cloneDir, d.gitExec)
    d.onState?.({ job: job.id, state: 'cleaned', detail: r.removed ? 'removed' : r.why })
  }
  return revoked ? 'revoked' : 'ok'
}

// ---------------------------------------------------------------- management commands (outside the job sandbox)

async function retry(ms: number, signal?: AbortSignal, pause?: RunDeps['pause']): Promise<void> {
  if (signal?.aborted) return
  if (pause) return pause(ms)
  await new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

function currentHarnessVersion(d: RunDeps): string {
  if (d.manage?.version) return d.manage.version
  return assets().build()?.version ?? repoVersion(d.manage?.harnessDir ?? assets().root()).version
}

function defaultSelfRun(d: RunDeps): readonly string[] {
  if (d.manage?.selfRun) return d.manage.selfRun
  const bin = compiledBinary()
  if (bin) return [bin]
  return devCliRun(process.execPath, d.manage?.harnessDir ?? assets().root())
}

async function appendManageLog(home: string, line: string, ts: number): Promise<void> {
  await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
  await appendFile(workerManageLogPath(home), `${new Date(ts).toISOString()} ${line}\n`, { mode: 0o600 })
}

const workerAiSetupReaders = new WeakMap<WorkerManageDeps | RunDeps, () => Promise<AiSetup>>()

function workerToolBin(d: RunDeps, id: AiToolId): string | null {
  const key = id === 'claude-code' ? 'claude' : id
  if (d.bins && key in d.bins) return d.bins[key] ?? null
  if (key === 'claude' && d.claudeBin) return d.claudeBin
  return findHarnessBin(AI_TOOL_BINS[id], d.env.PATH, d.userHome)
}

export async function collectWorkerInfo(d: RunDeps): Promise<WorkerInfo> {
  // The commands this release knows beyond the first set, so the primary sends only what it can answer (a test may say otherwise).
  if (d.manage?.collectInfo) { const info = await d.manage.collectInfo(); return { ...info, commands: info.commands ?? [...WORKER_EXTRA_COMMANDS] } }
  const now = d.now ?? Date.now
  const readerKey = d.manage ?? d
  let readAiSetup = d.manage?.readAiSetup ?? workerAiSetupReaders.get(readerKey)
  if (!readAiSetup) {
    const env = d.ollama?.url === undefined ? d.env : { ...d.env, BOT_PROVIDER_URL: d.ollama.url }
    readAiSetup = localAiSetupReader({ home: d.home, env, userHome: d.userHome, now, binary: id => workerToolBin(d, id) })
    workerAiSetupReaders.set(readerKey, readAiSetup)
  }
  const [aiSetup, disk] = await Promise.all([
    readAiSetup().then(withoutAccounts),
    statfs(d.home).then(s => ({
      totalBytes: Number(s.bsize) * Number(s.blocks),
      freeBytes: Number(s.bsize) * Number(s.bavail),
    })).catch(() => null),
  ])
  let os: WorkerInfo['os'] = { platform: platform(), release: release(), arch: arch() }
  if (os.platform === 'darwin') {
    const product = await execCapture(['/usr/bin/sw_vers', '-productVersion'], { timeoutMs: 3000 })
    os = { ...os, platform: 'macOS', release: product.code === 0 ? product.stdout : os.release }
  } else if (os.platform === 'linux') {
    const data = await readFile('/etc/os-release', 'utf8').catch(() => '')
    const field = (key: string) => data.split('\n').find(line => line.startsWith(key + '='))?.slice(key.length + 1).replace(/^"|"$/g, '')
    os = { ...os, platform: field('NAME') || 'Linux', release: field('VERSION_ID') || os.release }
  }
  const bots = await listBots(d.manage?.botsDir ?? join(d.home, 'bots'), d.home, d.manage?.hasSession ?? hasSession).catch(() => [])
  return {
    version: currentHarnessVersion(d),
    os,
    cpuCores: cpus().length,
    memory: { totalBytes: totalmem(), freeBytes: freemem() },
    ...await readMachine().then(m => m ? { memoryAvailableBytes: m.availableMemBytes, load1: m.load1, ...(m.cpuBusy !== undefined ? { cpuBusy: m.cpuBusy } : {}) } : {}).catch(() => ({})),
    disk,
    harnesses: {
      claude: Boolean(workerToolBin(d, 'claude-code')),
      antigravity: Boolean(workerToolBin(d, 'antigravity')),
      grok: Boolean(workerToolBin(d, 'grok')),
      codex: Boolean(workerToolBin(d, 'codex')),
      ollama: Boolean(aiSetup.tools.find(t => t.id === 'ollama')?.installed || workerToolBin(d, 'ollama')),
    },
    aiSetup,
    agents: bots.map(b => ({ name: b.name, status: b.status })),
    uptimeSec: Math.floor(uptime()),
    collectedAt: now(),
    ...await readSelfCheck(d.home).then(r => r ? { selfCheck: { status: r.status, version: r.version, ...(r.reason ? { reason: r.reason } : {}) } } : {}),
    commands: [...WORKER_EXTRA_COMMANDS],
    browser: await hasUsableBrowser({ env: d.env, userHome: d.userHome, platform: platform() }),
    ...await findJobApiKey({ home: d.home }).then(key => key ? { jobsApiKey: true } : {}, () => ({})),
  }
}

/** The last lines of one known log file, reading at most INSPECT_LOG_READ_BYTES from its end. None when it is missing. */
async function tailOfLog(path: string, lines: number): Promise<string[]> {
  const fh = await open(path, 'r').catch(() => null)
  if (!fh) return []
  try {
    const { size } = await fh.stat()
    const length = Math.min(size, INSPECT_LOG_READ_BYTES)
    const buf = Buffer.alloc(length)
    await fh.read(buf, 0, length, size - length)
    return lastLines(buf.toString('utf8'), lines, length < size)
  } finally { await fh.close() }
}

/**
 * The read-only `inspect` answer (lib/jobs/worker-inspect.ts): a fixed set of facts about this worker, its
 * own manage log's tail redacted, capped at INSPECT_MAX_BYTES. It reads named files and the home volume's
 * free space only: no path comes from the request and no folder is walked.
 */
export async function collectWorkerInspect(d: RunDeps): Promise<WorkerInspect> {
  const now = d.now ?? Date.now
  const [disk, log, paused, check, bots] = await Promise.all([
    statfs(d.home).then(s => ({ totalBytes: Number(s.bsize) * Number(s.blocks), freeBytes: Number(s.bsize) * Number(s.bavail) })).catch(() => null),
    tailOfLog(workerManageLogPath(d.home), INSPECT_LOG_LINES).catch(() => []),
    isWorkerPaused(d.home),
    readSelfCheck(d.home).catch(() => null),
    d.manage?.collectInfo
      ? d.manage.collectInfo().then(i => i.agents).catch(() => [])
      : listBots(d.manage?.botsDir ?? join(d.home, 'bots'), d.home, d.manage?.hasSession ?? hasSession).then(b => b.map(x => ({ name: x.name, status: x.status }))).catch(() => []),
  ])
  return boundInspect({
    version: currentHarnessVersion(d),
    ...(check ? { selfCheck: { status: check.status, version: check.version, ...(check.reason ? { reason: check.reason } : {}) } } : {}),
    disk,
    jobRunning: jobSlotsHeld(d.home) > 0,
    jobsRunning: jobSlotsHeld(d.home),
    paused,
    uptimeSec: Math.floor(uptime()),
    agents: bots,
    log,
    collectedAt: now(),
  })
}

export async function finishManagement(
  home: string, primary: PrimaryFile, claim: WorkerCommandClaim, nonce: string, result: ManagementResult,
  d: Pick<RunDeps, 'fetch' | 'tailnet' | 'resolve' | 'signal' | 'pause' | 'now'>,
  log: (line: string) => void, startAuditFailed = false,
): Promise<'revoked' | void> {
  const audited = await auditManagement(home, claim, result.ok ? 'done' : 'failed', (d.now ?? Date.now)(), log, result.error)
  const f = primaryFetch(primary, d.fetch)
  const payload = JSON.stringify({ ...result, nonce, auditWriteFailed: startAuditFailed || !audited })
  for (let attempt = 0; attempt < 3 && !d.signal?.aborted; attempt++) {
    try {
      const current = await loadPrimary(home)
      if (!current || current.token !== primary.token || current.url !== primary.url ||
          current.primaryNodeId !== primary.primaryNodeId || current.pin !== primary.pin) return
      await checkPrimaryIdentity(primary, d)
    } catch {
      log(`id=${claim.id} error=primary_identity_changed`)
      return
    }
    const res = await f(`${primary.url}/api/worker/commands/${claim.id}/finish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null)
    if (res?.ok) return
    if (res?.status === 401 && await refusalOf(res) !== 'refused') return 'revoked'
    if (res && res.status !== 401 && res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) {
      log(`id=${claim.id} error=finish_refused status=${res.status}`)
      return
    }
    if (attempt < 2) await retry(1000, d.signal, d.pause)
  }
  log(`id=${claim.id} error=finish_unavailable`)
}

/** The plan meter samples the primary has not been sent yet (once each: a watermark beside the history moves after the primary accepts them). */
const meterSentFile = (home: string): string => join(home, 'usage', 'plan-meter-sent.json')
const bucketsSentFile = (home: string): string => join(home, 'usage', 'cost-buckets-sent.json')

async function reportWorkerInfo(primary: PrimaryFile, d: RunDeps): Promise<unknown> {
  try {
    const info = await collectWorkerInfo(d)
    let after = 0
    try { after = Number(JSON.parse(readFileSync(meterSentFile(d.home), 'utf8')).at) || 0 } catch { /* none sent yet */ }
    const planMeter = samplesToSend(d.home, after, await shortHostName())
    // This computer's own cost per 10 minutes (numbers only), newer than what was sent last; never a name or a line of text.
    let costBuckets: Record<string, number> = {}
    try {
      let bucketsAfter = 0
      try { bucketsAfter = Number(JSON.parse(readFileSync(bucketsSentFile(d.home), 'utf8')).at) || 0 } catch { /* none sent yet */ }
      costBuckets = bucketsToSend(await (d.costBuckets ?? (async () => (await (await import('./usage.ts')).gatherUsage({ bots: [] })).buckets))(), bucketsAfter)
    } catch { /* usage unreadable: the report goes without it */ }
    const sentKeys = Object.keys(costBuckets)
    const res = await primaryFetch(primary, d.fetch)(`${primary.url}/api/worker/info`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...info, ...(planMeter.length ? { planMeter } : {}), ...(sentKeys.length ? { costBuckets } : {}) }),
      signal: AbortSignal.timeout(10_000),
    })
    if (res?.ok && planMeter.length) {
      try { mkdirSync(join(d.home, 'usage'), { recursive: true }); writeFileSync(meterSentFile(d.home), JSON.stringify({ at: Date.parse(planMeter[planMeter.length - 1]!.at) })) } catch { /* sent again, and the primary drops the repeat */ }
    }
    // Moved on only when the primary says it took them: an older primary answers ok and drops what it does not know.
    let tookBuckets = false
    if (res?.ok && sentKeys.length) tookBuckets = typeof (await res.clone().json().catch(() => null) as { costBuckets?: unknown } | null)?.costBuckets === 'number'
    if (tookBuckets) {
      try { mkdirSync(join(d.home, 'usage'), { recursive: true }); writeFileSync(bucketsSentFile(d.home), JSON.stringify({ at: Math.max(...sentKeys.map(Number)) })) } catch { /* sent again; the primary keeps the larger value */ }
    }
    return res
  } catch { /* the next report tries again */ }
}

async function auditManagement(
  home: string, claim: WorkerCommandClaim, status: 'started' | 'done' | 'failed', now: number,
  log: (line: string) => void, error?: ManagementResult['error'],
): Promise<boolean> {
  const fields = `id=${claim.id} action=${describeCommand(claim)} status=${status}${error ? ` error=${error}` : ''}`
  log(fields)
  try { await appendManageLog(home, fields, now); return true }
  catch { log(`id=${claim.id} error=audit_write_failed`); return false }
}

/**
 * May this worker take an update pinned to a version (worker auto-update)? Only from its own release
 * source (the official releases), never to an older release than it runs; the same release is
 * already done. An unpinned update (the owner's Update button) is checked by the update itself.
 */
export function updateTargetCheck(
  cmd: { version?: string; source?: string }, own: string,
): { refuse?: 'downgrade_refused' | 'foreign_release_source'; current?: string } {
  if (!cmd.version) return {}
  if (cmd.source !== undefined && cmd.source !== OFFICIAL_RELEASE_SOURCE) return { refuse: 'foreign_release_source' }
  const order = semverOrder(cmd.version, own)
  if (order < 0) return { refuse: 'downgrade_refused' }
  // The same release, or this worker's own test build of it: nothing to do.
  return order === 0 ? { current: own } : {}
}

async function runManagementCommand(
  cmd: WorkerCommandClaim,
  nonce: string,
  primary: PrimaryFile,
  d: RunDeps,
  log: (l: string) => void,
): Promise<'revoked' | void> {
  const audited = await auditManagement(d.home, cmd, 'started', (d.now ?? Date.now)(), log)
  const finish = (result: ManagementResult) => finishManagement(d.home, primary, cmd, nonce, result, d, log, !audited)
  try { await authorizeWorkerCommand(d.home, primary, cmd, nonce, d) }
  catch (e) {
    // Why, in this worker's own log: "could not confirm" on the card is several different things.
    if (!(e instanceof WorkerPausedError)) log(`id=${cmd.id} authorization failed: ${oneLine(e instanceof Error ? e.message : String(e), 200)}`)
    const outcome = await finish({ ok: false, error: e instanceof WorkerPausedError ? 'worker_paused' : 'authorization_failed' })
    // After leaving, or when talking to an older primary, the refusal may not be recorded.
    if (outcome !== 'revoked') await retry(WORKER_RETRY_MS, d.signal, d.pause)
    return outcome
  }

  try {
    switch (cmd.kind) {
      case 'info':
        return finish({ ok: true, result: await collectWorkerInfo(d) })
      case 'inspect':
        // Read-only: answered under a running job and while paused.
        return finish({ ok: true, result: await collectWorkerInspect(d) })
      case 'update':
      case 'restart': {
        if (cmd.kind === 'update') {
          const target = updateTargetCheck(cmd, currentHarnessVersion(d))
          if (target.refuse) return finish({ ok: false, error: target.refuse })
          if (target.current) return finish({ ok: true, result: { oldVersion: target.current, newVersion: target.current, updated: false } })
        }
        // Never under a running job: the primary asks again once it is done (worker-auto-update.ts).
        if (jobSlotsHeld(d.home) > 0) return finish({ ok: false, error: WORKER_BUSY })
        if (cmd.kind === 'update' && d.manage?.runUpdate) {
          const r = await d.manage.runUpdate(cmd.version)
          return r.ok
            ? finish({ ok: true, result: { oldVersion: r.oldVersion, newVersion: r.newVersion, updated: r.updated } })
            : finish({ ok: false, error: 'command_failed' })
        }
        if (cmd.kind === 'restart' && d.manage?.restartService) {
          const r = await d.manage.restartService()
          return r.ok ? finish({ ok: true, result: { restarted: true } }) : finish({ ok: false, error: 'command_failed' })
        }
        const task: Maintenance = {
          claim: cmd, nonce, enrollment: await digest(primary.token),
          oldVersion: currentHarnessVersion(d), auditWriteFailed: !audited,
        }
        const env = jobEnv({ ...d.env, SEEYOURAI_HOME: d.home, SEEYOURAI_PORT: String(d.manage?.port ?? 4300) })
        await startUpdateJob([...defaultSelfRun(d), 'internal', 'worker-maintenance', JSON.stringify(task)], env, {
          home: d.home, id: cmd.id, logFile: join(d.home, 'worker', 'maintenance.log'), purpose: 'worker-maintenance',
        })
        return
      }
      case 'resume': {
        // Exactly `worker start`: the pause and the failed check are cleared, and the held job loop checks again.
        await setWorkerPaused(d.home, false)
        await reportWorkerInfo(primary, d)
        return finish({ ok: true, result: { resumed: true } })
      }
      case 'agent': {
        const { agent, action } = cmd
        const life = {
          seeyouraiHome: d.home,
          botsDir: d.manage?.botsDir,
          harnessDir: d.manage?.harnessDir ?? assets().root(),
          hasSession: d.manage?.hasSession ?? hasSession,
          currentSession: async () => null,
        }
        const r = d.manage?.controlAgent ? await d.manage.controlAgent(agent, action)
          : await (action === 'start' ? startBot : stopBot)(agent, life)
        if (!r.ok) return finish({ ok: false, error: 'command_failed' })
        await reportWorkerInfo(primary, d)
        return finish({ ok: true, result: { agent, action, ...(d.manage?.controlAgent ? { did: r.did } : {}) } })
      }
    }
  } catch {
    return finish({ ok: false, error: 'command_failed' })
  }
}
