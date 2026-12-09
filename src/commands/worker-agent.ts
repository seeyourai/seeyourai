// The WORKER's side (docs/WORKERS.md): join a primary, then ask it for work and run one job at a
// time as a sandboxed one-off `claude -p` in <home>/jobs/<id>, streaming its events back.
//
// The worker dials out; nothing on it has to be reachable. It answers one primary only: the one
// it joined, pinned by that machine's Tailscale node id. Cancel and revoke come back on the
// replies to its own calls. Everything it touches is injected, so a test runs it in-process with a
// fake `claude` that prints stream-json.

import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { createNodeIdentifier, type Tailnet } from '../lib/access/host-credential.ts'
import { DEFAULT_OLLAMA_URL, providerUrl } from '../lib/bot/provider.ts'
import { buildJobCommand, findHarnessBin, normalizeJobHarness, privatePlaces, jobSettings } from '../lib/jobs/job-command.ts'
import { JOB_ID_RE, MAX_RESULT_BYTES, type JobEvent, type JobHarness } from '../lib/jobs/job-store.ts'
import { prepareJobWorktree, pruneJobWorktree, type GitExec } from '../lib/jobs/repo.ts'
import { parseStreamLine } from '../lib/jobs/stream-events.ts'
import { makeJobDir, removeJobDir } from '../lib/jobs/workspace.ts'
import { realProbe } from './bot-harness.ts'

/** What a worker keeps about the primary it joined: <home>/worker/primary.json, 0600. */
export interface PrimaryFile {
  /** The primary's dashboard, by tailnet address (never a name a resolver could move). */
  url: string
  token: string
  /** The primary machine's stable Tailscale node id: this worker takes work from it alone. */
  primaryNodeId: string
  /** This worker's name there. */
  name: string
  joinedAt: number
}

export const primaryPath = (home: string): string => join(home, 'worker', 'primary.json')
export const workerPausedPath = (home: string): string => join(home, 'worker', 'paused')
const runDir = (home: string) => join(home, 'worker', 'run')

export async function isWorkerPaused(home: string): Promise<boolean> {
  return (await readFile(workerPausedPath(home), 'utf8').catch(() => null)) !== null
}

export async function setWorkerPaused(home: string, paused: boolean): Promise<void> {
  if (!paused) {
    await rm(workerPausedPath(home), { force: true })
    return
  }
  await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(workerPausedPath(home), 'paused\n', { mode: 0o600 })
}

export async function loadPrimary(home: string): Promise<PrimaryFile | null> {
  const text = await readFile(primaryPath(home), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const p = JSON.parse(text) as Partial<PrimaryFile>
    return typeof p.url === 'string' && typeof p.token === 'string' && typeof p.primaryNodeId === 'string' && typeof p.name === 'string'
      ? { url: p.url, token: p.token, primaryNodeId: p.primaryNodeId, name: p.name, joinedAt: typeof p.joinedAt === 'number' ? p.joinedAt : 0 } : null
  } catch {
    return null
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface JoinDeps {
  home: string
  tailnet: Tailnet
  fetch?: Fetch
  /** A host name to an address; default the system resolver. */
  resolve?: (host: string) => Promise<string>
  now?: () => number
}

/** `host`, `host:port`, or a URL, as the primary's dashboard address (default port 4300, http). */
export function parseAddress(address: string): URL {
  const a = address.trim()
  const u = new URL(/^https?:\/\//i.test(a) ? a : `http://${a}`)
  if (!u.port && !/^https?:\/\/[^/]+:\d+/i.test(a)) u.port = u.protocol === 'https:' ? '4301' : '4300'
  u.pathname = '/'
  u.search = ''
  u.hash = ''
  return u
}

const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, '')

/** Which tailnet machine the address is: it must be the owner's own (same as this one), untagged, and not this one. */
async function pinPrimary(u: URL, d: Pick<JoinDeps, 'tailnet' | 'resolve'>): Promise<{ ip: string; nodeId: string } | { error: string }> {
  const host = bareHost(u)
  const ip = isIP(host) ? host : await (d.resolve ?? (async (h: string) => (await lookup(h)).address))(host).catch(() => '')
  if (!ip) return { error: `cannot find the address of ${host}` }
  const who = await createNodeIdentifier(d.tailnet)(ip)
  if (!who) return { error: `${host} (${ip}) is not one of your own untagged computers on this tailnet (or Tailscale is not running here)` }
  if (who.node.nodeId === who.me.nodeId) return { error: `${host} is this computer: a worker joins another one` }
  return { ip, nodeId: who.node.nodeId }
}

const urlWith = (u: URL, ip: string) => {
  const v = new URL(u.toString())
  v.hostname = isIP(ip) === 6 ? `[${ip}]` : ip
  return v.toString().replace(/\/$/, '')
}

/** `seeyourai worker join <address> --code <code>`. */
export async function joinPrimary(address: string, code: string, d: JoinDeps): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (await loadPrimary(d.home)) return { ok: false, error: `this computer has already joined a primary. To join another: seeyourai worker leave` }
  let u: URL
  try { u = parseAddress(address) } catch { return { ok: false, error: `not an address: ${address}` } }
  const pin = await pinPrimary(u, d)
  if ('error' in pin) return { ok: false, error: pin.error }
  const base = urlWith(u, pin.ip)
  let res: Response
  try {
    res = await (d.fetch ?? fetch)(`${base}/api/worker/enroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    return { ok: false, error: `could not reach ${base}: ${e instanceof Error ? e.message : String(e)}` }
  }
  const b = (await res.json().catch(() => null)) as { token?: unknown; name?: unknown; error?: unknown } | null
  if (!res.ok || typeof b?.token !== 'string' || typeof b.name !== 'string') return { ok: false, error: `the primary said no: ${String(b?.error ?? res.status)}` }
  const file: PrimaryFile = { url: base, token: b.token, primaryNodeId: pin.nodeId, name: b.name, joinedAt: (d.now ?? Date.now)() }
  await mkdir(join(d.home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(primaryPath(d.home), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  await setWorkerPaused(d.home, false)
  return { ok: true, text: `Joined ${base} as worker '${b.name}'.\n` }
}

/** `seeyourai worker leave`: forget the primary (its side is `worker revoke` there). Removes exactly the one file. */
export async function leavePrimary(home: string): Promise<boolean> {
  if (!(await loadPrimary(home))) return false
  await rm(primaryPath(home), { force: true })
  await setWorkerPaused(home, false)
  return true
}

// ---------------------------------------------------------------- running jobs

export interface RunDeps {
  home: string
  tailnet: Tailnet
  fetch?: Fetch
  /** The `claude` to run (a test passes a fake script). */
  claudeBin?: string
  /** Override harness binaries (`null` = not installed, for tests). */
  bins?: Partial<Record<'claude' | 'antigravity' | 'grok' | 'codex', string | null>>
  /** Override Ollama URL / availability probe (for tests). */
  ollama?: { url?: string; available?: (url: string) => Promise<boolean> }
  /** Allow file:// / local repo paths (tests only; production refuses them). */
  allowLocalRepo?: boolean
  gitExec?: GitExec
  /** The environment the worker was started with; a job gets only the allowlist of it (lib/jobs/job-command). */
  env: Record<string, string | undefined>
  /** The user's home, for the places a job may not read. */
  userHome: string
  /** Bots' folders on this computer: a job may not read them, and cleanup never touches them. */
  botDirs: string[]
  now?: () => number
  /** Call `fn` every so often (default every 10 s); returns how to stop. A test calls it by hand. */
  beat?: (fn: () => void) => () => void
  /** Wait before asking again after the primary could not be reached. */
  pause?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** Told as a job moves along (tests wait on it instead of a clock). */
  onState?: (s: { job: string; state: 'started' | 'reported' | 'killed' | 'finished' | 'cleaned'; pid?: number; detail?: string }) => void
  /** Stop after this many jobs (tests). */
  maxJobs?: number
  signal?: AbortSignal
  /** Long-poll seconds (default 25; tests 0). */
  waitS?: number
}

export type RunOutcome = { stopped: 'revoked' | 'signal' | 'done' } | { error: string }

const HEARTBEAT_MS = 10_000

function oneLine(s: string, max = 140): string {
  const line = s.replace(/\r/g, '').split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

interface WorkerJobPayload {
  id: string
  prompt: string
  timeoutSec: number
  jobKey: string
  repo?: string
  ref?: string
  harness?: JobHarness
  model?: string
}

/** `seeyourai worker run`: ask for work, run it, report, until revoked or stopped. */
export async function runWorker(d: RunDeps): Promise<RunOutcome> {
  const primary = await loadPrimary(d.home)
  if (!primary) return { error: 'this computer has not joined a primary: seeyourai worker join <address> --code <code>' }
  const log = d.log ?? ((l: string) => process.stderr.write(`worker: ${l}\n`))
  // The primary must still be the machine joined.
  const pin = await pinPrimary(new URL(primary.url), d)
  if ('error' in pin) return { error: `the primary cannot be checked: ${pin.error}` }
  if (pin.nodeId !== primary.primaryNodeId) return { error: `${primary.url} is no longer the computer this worker joined (its Tailscale node changed). Refusing work from it` }
  const f = d.fetch ?? fetch
  const auth = { authorization: `Bearer ${primary.token}` }
  let done = 0
  for (;;) {
    if (d.signal?.aborted) return { stopped: 'signal' }
    if (d.maxJobs !== undefined && done >= d.maxJobs) return { stopped: 'done' }
    let res: Response
    try {
      res = await f(`${primary.url}/api/worker/next?wait=${d.waitS ?? 25}`, { headers: auth, signal: d.signal })
    } catch (e) {
      if (d.signal?.aborted) return { stopped: 'signal' }
      log(`cannot reach the primary (${e instanceof Error ? e.message : String(e)}); trying again in 15 s`)
      await (d.pause ?? (ms => new Promise(r => setTimeout(r, ms))))(15_000)
      continue
    }
    if (res.status === 401) { log('the primary says this worker was revoked; stopping'); return { stopped: 'revoked' } }
    if (res.status === 204) continue
    const b = (await res.json().catch(() => null)) as {
      job?: { id?: unknown; prompt?: unknown; timeoutSec?: unknown; jobKey?: unknown; repo?: unknown; ref?: unknown; harness?: unknown; model?: unknown }
    } | null
    const j = b?.job
    if (!res.ok || !j || typeof j.id !== 'string' || !JOB_ID_RE.test(j.id) || typeof j.prompt !== 'string' || typeof j.jobKey !== 'string') {
      log(`the primary answered ${res.status} with no job I understand; trying again in 15 s`)
      await (d.pause ?? (ms => new Promise(r => setTimeout(r, ms))))(15_000)
      continue
    }
    const harness = typeof j.harness === 'string' ? normalizeJobHarness(j.harness) ?? undefined : undefined
    const out = await runJob({
      id: j.id,
      prompt: j.prompt,
      timeoutSec: typeof j.timeoutSec === 'number' ? j.timeoutSec : 1800,
      jobKey: j.jobKey,
      ...(typeof j.repo === 'string' ? { repo: j.repo } : {}),
      ...(typeof j.ref === 'string' ? { ref: j.ref } : {}),
      ...(harness ? { harness } : {}),
      ...(typeof j.model === 'string' ? { model: j.model } : {}),
    }, primary, d, log)
    done++
    if (out === 'revoked') return { stopped: 'revoked' }
  }
}

async function resolveJobHarness(harness: JobHarness, d: RunDeps): Promise<{ ok: true; bin: string; ollamaUrl?: string } | { ok: false; error: string }> {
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
      if (!claudeBin) return { ok: false, error: 'Claude Code (claude) is not installed on this worker (needed for ollama)' }
      const url = d.ollama?.url ?? (d.env.BOT_PROVIDER_URL ? providerUrl({ BOT_PROVIDER_URL: d.env.BOT_PROVIDER_URL }).url : DEFAULT_OLLAMA_URL)
      const up = d.ollama?.available ? await d.ollama.available(url) : await realProbe.ollama(url)
      if (!up) return { ok: false, error: `Ollama is not running on this worker (${url})` }
      return { ok: true, bin: claudeBin, ollamaUrl: url }
    }
  }
}

async function runJob(job: WorkerJobPayload, primary: PrimaryFile, d: RunDeps, log: (l: string) => void): Promise<'ok' | 'revoked'> {
  const now = d.now ?? Date.now
  const f = d.fetch ?? fetch
  const headers = { authorization: `Bearer ${primary.token}`, 'content-type': 'application/json', 'x-job-key': job.jobKey }
  const base = `${primary.url}/api/worker/jobs/${job.id}`
  const settingsFile = join(runDir(d.home), `${job.id}.settings.json`)
  const ollamaConfigDir = join(runDir(d.home), `${job.id}.claude`)
  const harness: JobHarness = job.harness ?? 'claude'

  log(`job ${job.id}: started — ${oneLine(job.prompt, 120)}`)

  const failEarly = async (msg: string) => {
    log(`job ${job.id}: failed — ${oneLine(msg, 160)}`)
    await f(`${base}/finish`, { method: 'POST', headers, body: JSON.stringify({ status: 'failed', result: msg, exitCode: null }), signal: AbortSignal.timeout(20_000) }).catch(() => {})
    d.onState?.({ job: job.id, state: 'finished', detail: 'failed' })
  }

  const resolved = await resolveJobHarness(harness, d)
  if (!resolved.ok) {
    await failEarly(resolved.error)
    return 'ok'
  }

  let dir: string
  try {
    dir = await makeJobDir(d.home, job.id)
  } catch (e) {
    await failEarly(`the worker could not make the job's folder: ${e instanceof Error ? e.message : String(e)}`)
    return 'ok'
  }

  let cloneDir: string | null = null
  let revoked = false
  try {
    if (job.repo) {
      try {
        const wt = await prepareJobWorktree({ home: d.home, jobDir: dir, repo: job.repo, ref: job.ref, allowLocal: d.allowLocalRepo, exec: d.gitExec })
        cloneDir = wt.cloneDir
      } catch (e) {
        await failEarly(e instanceof Error ? e.message : String(e))
        return 'ok'
      }
    }

    const real = async (p: string) => realpath(p).catch(() => p)
    const privateDirs = privatePlaces({ jobDir: dir, userHome: await real(d.userHome), seeyouraiHome: await real(d.home), homeEntries: await readdir(d.home).catch(() => []), botDirs: d.botDirs })
    await mkdir(runDir(d.home), { recursive: true, mode: 0o700 })
    await writeFileAtomic(settingsFile, JSON.stringify(jobSettings({ jobDir: dir, privateDirs }), null, 2), { mode: 0o600 })
    if (harness === 'ollama') await mkdir(ollamaConfigDir, { recursive: true, mode: 0o700 })

    const cmd = buildJobCommand({
      harness,
      bin: resolved.bin,
      prompt: job.prompt,
      settingsFile,
      model: job.model,
      ambient: d.env,
      ollama: harness === 'ollama' ? { url: resolved.ollamaUrl!, configDir: ollamaConfigDir } : undefined,
    })
    const child = spawn(cmd.args[0]!, cmd.args.slice(1), { cwd: dir, env: cmd.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    // When the child exits, anything it left running in its group goes too; then the pipes close.
    const closed = new Promise<void>(r => { child.on('close', () => r()); child.on('error', () => r()) })
    const exited = new Promise<number | null>(r => { child.on('exit', code => r(code)); child.on('error', () => r(null)) })
      .then(async code => { try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* none left */ } await closed; return code })
    child.stdin.on('error', () => {})
    if (cmd.stdin !== undefined) child.stdin.end(cmd.stdin)
    else child.stdin.end()
    d.onState?.({ job: job.id, state: 'started', pid: child.pid })
    let killedFor: 'cancel' | 'revoked' | 'timeout' | null = null
    const kill = (why: 'cancel' | 'revoked' | 'timeout') => {
      if (killedFor) return
      killedFor = why
      // The whole process group: the harness and anything it started.
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
      d.onState?.({ job: job.id, state: 'killed', detail: why })
    }

    // Events go back in numbered batches; a batch that did not get through is sent again as it was.
    const queue: JobEvent[] = []
    let batch: { seq: number; events: JobEvent[] } | null = null
    let seq = 0
    let inFlight: Promise<void> | null = null
    const send = async (): Promise<void> => {
      if (!batch) batch = { seq: ++seq, events: queue.splice(0, 200) }
      try {
        const res = await f(`${base}/events`, { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(20_000) })
        if (res.status === 401) { revoked = true; kill('revoked'); return }
        if (res.status === 404 || res.status === 403) { kill('cancel'); batch = null; return }
        const b = (await res.json().catch(() => null)) as { cancel?: unknown } | null
        batch = null
        d.onState?.({ job: job.id, state: 'reported' })
        if (b?.cancel === true) kill('cancel')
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
    const plainOut: string[] = []
    const handleLine = (line: string): boolean => {
      const p = parseStreamLine(line)
      if (p.kind !== 'none') {
        if (p.kind === 'result') { resultText = p.text.slice(0, MAX_RESULT_BYTES); resultOk = p.ok }
        for (const ev of p.events) {
          if (ev.type === 'progress') log(`job ${job.id}: ${oneLine(ev.text, 200)}`)
          else if (ev.type === 'error') log(`job ${job.id}: error: ${oneLine(ev.text, 200)}`)
        }
        queue.push(...p.events)
        return p.events.length > 0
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
    const onAbort = () => kill('cancel')
    d.signal?.addEventListener('abort', onAbort)
    if (d.signal?.aborted) kill('cancel')
    const started = now()
    const stopBeat = (d.beat ?? ((fn: () => void) => { const t = setInterval(fn, HEARTBEAT_MS); return () => clearInterval(t) }))(() => {
      if (now() - started > job.timeoutSec * 1000) kill('timeout')
      void flush()
    })
    const code = await exited
    stopBeat()
    d.signal?.removeEventListener('abort', onAbort)
    if (partial) {
      handleLine(partial)
      partial = ''
    }
    if (inFlight) await inFlight
    if (!revoked && (queue.length || batch)) await flush()
    if (!revoked) {
      const text = resultText || (plainOut.length ? plainOut.join('\n').slice(0, MAX_RESULT_BYTES) : '')
      const hasOutput = text.trim().length > 0
      const ok = !killedFor && (resultOk !== null ? resultOk && code === 0 : code === 0) && hasOutput
      const status = killedFor ? (killedFor === 'timeout' ? 'failed' : 'cancelled') : ok ? 'done' : 'failed'
      const tail = stderrTail.trim().slice(-500)
      const failMsg = code !== 0
        ? `${harness} exited ${code ?? 'abnormally'}${tail ? `: ${tail}` : ''}`
        : tail
          ? `${harness} printed nothing: ${tail}`
          : `${harness} printed nothing; is it signed in / installed?`
      const result = hasOutput ? text : (status === 'failed' ? failMsg : '')
      log(`job ${job.id}: ${status}${result ? ` — ${oneLine(result, 160)}` : ''}`)
      await f(`${base}/finish`, { method: 'POST', headers, body: JSON.stringify({ status, result, exitCode: code }), signal: AbortSignal.timeout(20_000) })
        .catch(e => log(`job ${job.id}: could not report the end (${e instanceof Error ? e.message : String(e)})`))
      d.onState?.({ job: job.id, state: 'finished', detail: status })
    }
  } finally {
    await rm(settingsFile, { force: true }).catch(() => {})
    if (harness === 'ollama') await rm(ollamaConfigDir, { recursive: true, force: true }).catch(() => {})
    const r = await removeJobDir(d.home, job.id, d.botDirs)
    if (!r.removed) log(`job ${job.id}: left its folder in place: ${r.why}`)
    if (cloneDir) await pruneJobWorktree(cloneDir, d.gitExec)
    d.onState?.({ job: job.id, state: 'cleaned', detail: r.removed ? 'removed' : r.why })
  }
  return revoked ? 'revoked' : 'ok'
}
