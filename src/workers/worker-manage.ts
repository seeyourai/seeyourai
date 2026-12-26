// The commands the primary sends a worker to manage it (update, pause, inspect, self check): authorise, run, answer.

import { digest, timingSafeEqual } from '../lib/core/secrets.ts'
import { agentControl } from '../session/control.ts'
import { costsToSend, planMeterAt, planUsage } from '../plan/index.ts'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { shortHostName } from '../lib/system/system-info.ts'
import { open, readFile, statfs } from 'node:fs/promises'
import { arch, cpus, freemem, platform, release, totalmem, uptime, userInfo } from 'node:os'
import { join } from 'node:path'
import { assets } from '../lib/core/assets.ts'
import { findHarnessBin } from '../harness/index.ts'
import { findJobApiKey } from './job-key.ts'
import { hasUsableBrowser } from './browser-check.ts'
import { hasGpu } from './gpu-check.ts'
import { readSelfCheck } from './worker-self-check.ts'
import { chooseKeep, keepSetting, tailscaleHere } from '../keep-tailscale/index.ts'
import { commandProof, describeCommand, OFFICIAL_RELEASE_SOURCE, WORKER_BUSY, WORKER_EXTRA_COMMANDS, type WorkerCommandClaim, type WorkerInfo } from './worker-commands.ts'
import { failureReason } from './worker-update-failure.ts'
import { terminalSwitch } from './terminal-switch.ts'
import { logName } from './terminal-rules.ts'
import { boundInspect, INSPECT_LOG_LINES, INSPECT_LOG_READ_BYTES, lastLines, type WorkerInspect } from './worker-inspect.ts'
import { semverOrder } from '../lib/core/semver-order.ts'
import { execCapture } from '../lib/core/proc.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { type AccountSignIns, accountSignIns, type AccountStatusOpts, AI_TOOL_BINS, changeClaudeAccounts, claudeAccountViews, localAiSetupReader, usesNextAccount, withAccountNames, withoutAccounts } from '../ai-setup/index.ts'
import type { AiSetup, AiToolId } from '../ai-setup/view.ts'
import { listBots } from '../agents/index.ts'
import { jobEnv, startUpdateJob } from '../update/index.ts'
import { readMachine } from './local-jobs.ts'
import { jobSlotsHeld, type Maintenance, type ManagementResult } from './worker-maintenance.ts'
import { JoinDeps, PrimaryFile, RunDeps, WorkerManageDeps } from './worker-types.ts'
import {
  WORKER_RETRY_MS, WorkerPausedError, appendManageLog, currentHarnessVersion, defaultSelfRun, isWorkerPaused, oneLine, retry, setWorkerPaused, workerManageLogPath,
} from './worker-kit.ts'
import { checkPrimaryIdentity, loadPrimary, primaryFetch, primaryIdentity, refusalOf } from './worker-primary.ts'
import { jobNameOf } from '../harness/which.ts'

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

const workerAiSetupReaders = new WeakMap<WorkerManageDeps | RunDeps, () => Promise<AiSetup>>()

function workerToolBin(d: RunDeps, id: AiToolId): string | null {
  const key = jobNameOf(id)
  if (d.bins && key in d.bins) return d.bins[key] ?? null
  if (key === 'claude' && d.claudeBin) return d.claudeBin
  return findHarnessBin(AI_TOOL_BINS[id], d.env.PATH, d.userHome)
}

const workerAccountViews = new WeakMap<WorkerManageDeps | RunDeps, ReturnType<typeof claudeAccountViews>>()
const accountStatusOf = (d: RunDeps): AccountStatusOpts => ({ home: d.home, env: d.env, userHome: d.userHome, claude: () => workerToolBin(d, 'claude-code'), now: d.now ?? Date.now })

/** The Claude sign-ins the primary's owner does on this worker, while its loop runs (worker-agent.ts). An account added or signed in is reported at once. */
export const workerSignIns = (primary: PrimaryFile, d: RunDeps): AccountSignIns => accountSignIns({
  ...accountStatusOf(d), ...(d.signInParts ? { login: d.signInParts } : {}),
  changed: () => {
    // What was read before is out of date.
    workerAccountViews.delete(d.manage ?? d)
    workerAiSetupReaders.delete(d.manage ?? d)
    void reportWorkerInfo(primary, d)
  },
})

/** Which user a terminal here would be, and this computer's own switch, so the primary's page can say so before it asks. */
function workerTerminalInfo(home: string): Pick<WorkerInfo, 'terminal'> {
  try { return { terminal: { user: logName(userInfo().username), setting: terminalSwitch(home) } } } catch { return {} }
}

export async function collectWorkerInfo(d: RunDeps): Promise<WorkerInfo> {
  const info = await computerInfo(d)
  if (!d.inUseSince) return info
  const since = d.inUseSince()
  return { ...info, inUse: since === null ? null : { since } }
}

async function computerInfo(d: RunDeps): Promise<WorkerInfo> {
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
  let readAccounts = workerAccountViews.get(readerKey)
  if (!readAccounts) workerAccountViews.set(readerKey, readAccounts = claudeAccountViews(accountStatusOf(d)))
  const [aiSetup, claudeAccounts, disk] = await Promise.all([
    readAiSetup().then(withoutAccounts),
    // A list that cannot be read is left out: jobs there say why when they start.
    readAccounts().catch(() => null),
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
    ...(claudeAccounts ? { claudeAccounts: withAccountNames(d.home, claudeAccounts, now()), claudeNext: usesNextAccount(d.home) } : {}),
    agents: bots.map(b => ({ name: b.name, status: b.status })),
    uptimeSec: Math.floor(uptime()),
    collectedAt: now(),
    ...await readSelfCheck(d.home).then(r => r ? { selfCheck: { status: r.status, version: r.version, ...(r.reason ? { reason: r.reason } : {}) } } : {}),
    commands: [...WORKER_EXTRA_COMMANDS],
    ...workerTerminalInfo(d.home),
    ...(tailscaleHere(d.manage?.tailscale) ? { keepTailscale: { setting: keepSetting(d.home) } } : {}),
    browser: await hasUsableBrowser({ env: d.env, userHome: d.userHome, platform: platform() }),
    gpu: await hasGpu({ platform: platform(), arch: arch() }),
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
 * The read-only `inspect` answer (workers/worker-inspect.ts): a fixed set of facts about this worker, its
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
  const audited = claim.kind === 'terminal' || await auditManagement(home, claim, result.ok ? 'done' : 'failed', (d.now ?? Date.now)(), log, result.error)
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

export async function reportWorkerInfo(primary: PrimaryFile, d: RunDeps): Promise<unknown> {
  try {
    const info = await collectWorkerInfo(d)
    let after = 0
    try { after = Number(JSON.parse(readFileSync(meterSentFile(d.home), 'utf8')).at) || 0 } catch { /* none sent yet */ }
    const planMeter = planMeterAt(d.home).samplesToSend(after, await shortHostName())
    // This computer's own cost per 10 minutes (numbers only), newer than what was sent last; never a name or a line of text.
    let costBuckets: Record<string, number> = {}
    try {
      let bucketsAfter = 0
      try { bucketsAfter = Number(JSON.parse(readFileSync(bucketsSentFile(d.home), 'utf8')).at) || 0 } catch { /* none sent yet */ }
      costBuckets = costsToSend(await (d.costBuckets ?? (async () => (await planUsage.sessions({ bots: [] })).buckets))(), bucketsAfter)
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

export async function runManagementCommand(
  cmd: WorkerCommandClaim,
  nonce: string,
  primary: PrimaryFile,
  d: RunDeps,
  say: (l: string) => void,
): Promise<'revoked' | void> {
  // The code of a sign-in is in no line of this worker's log, whatever went wrong and whoever words it.
  const code = cmd.kind === 'claude-login' && cmd.signIn.do === 'code' ? cmd.signIn.code : null
  const codeless = (l: string) => code === null ? l : l.replaceAll(code, '[code]')
  const log = (l: string) => say(codeless(l))
  // A terminal writes its own two lines, at its start and its end (worker-terminal.ts).
  const audited = cmd.kind === 'terminal' || await auditManagement(d.home, cmd, 'started', (d.now ?? Date.now)(), log)
  const finish = (result: ManagementResult) => finishManagement(d.home, primary, cmd, nonce, result, d, log, !audited)
  try { await authorizeWorkerCommand(d.home, primary, cmd, nonce, d) }
  catch (e) {
    // Why, in this worker's own log: "could not confirm" on the card is several different things. Without the code before it is cut short, or half a code would stay.
    if (!(e instanceof WorkerPausedError)) log(`id=${cmd.id} authorization failed: ${oneLine(codeless(e instanceof Error ? e.message : String(e)), 200)}`)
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
            : finish({ ok: false, error: 'command_failed', reason: failureReason(r.error) })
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
      case 'terminal': {
        // Answered once the shell is there (or refused); the session then runs beside this loop, over its own connection.
        if (!d.terminal) return finish({ ok: false, error: 'terminal_failed' })
        const { kind: _k, id: _i, ...order } = cmd
        const r = await d.terminal.open(order)
        return finish(r.ok ? { ok: true, result: { opened: true } } : { ok: false, error: r.error })
      }
      case 'claude-account':
      case 'claude-accounts': {
        // The primary's owner asked, over the signed command path; a running job stays on the account it started with.
        const r = await changeClaudeAccounts(accountStatusOf(d), cmd.kind === 'claude-account' ? { do: 'use', id: cmd.account } : cmd.change)
        if (!r.ok) return finish({ ok: false, error: ({ 'signed-out': 'claude_account_signed_out', unknown: 'claude_account_unknown', changed: 'claude_account_changed', name: 'claude_account_name' } as const)[r.why] })
        await reportWorkerInfo(primary, d)
        return finish({ ok: true, result: cmd.kind === 'claude-account' ? { account: cmd.account } : { changed: true } })
      }
      case 'claude-login': {
        // The primary's owner asked, over the signed command path. Only the link goes back, and how it stands: the sign-in stays here.
        if (!d.signIn) return finish({ ok: false, error: 'command_failed' })
        const r = await d.signIn.run(cmd.signIn)
        return finish(r.ok ? { ok: true, result: r.report } : { ok: false, error: ({ unknown: 'claude_account_unknown', name: 'claude_account_name', full: 'claude_account_full', ended: 'claude_login_ended', failed: 'command_failed' } as const)[r.why] })
      }
      case 'keep-tailscale': {
        // The primary's owner asked, over the signed command path. Off acts at once and disconnects nothing.
        if (!tailscaleHere(d.manage?.tailscale)) return finish({ ok: false, error: 'tailscale_missing' })
        chooseKeep(d.home, cmd.keep)
        await reportWorkerInfo(primary, d)
        return finish({ ok: true, result: { keep: cmd.keep } })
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
          : await agentControl(life)[action === 'start' ? 'start' : 'stop'](agent)
        if (!r.ok) return finish({ ok: false, error: 'command_failed' })
        await reportWorkerInfo(primary, d)
        return finish({ ok: true, result: { agent, action, ...(d.manage?.controlAgent ? { did: r.did } : {}) } })
      }
    }
  } catch (e) {
    return finish({ ok: false, error: 'command_failed', ...(cmd.kind === 'update' ? { reason: failureReason(e instanceof Error ? e.message : String(e)) } : {}) })
  }
}
