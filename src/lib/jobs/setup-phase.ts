// A repo job's setup step: install what the repo needs, in a sandbox with network to named hosts only, BEFORE the agent
// starts (docs/WORKERS.md, "Setup before the agent"). The repo says what to run (`.seeyourai/job.json`, job-setup.ts) or the
// owner does (`job run --setup`); the owner decides whether anything runs for that repo at all (trusted-repos.ts).
//
//   - who:     a repo job, on the trusted list of the computer that queued it (it sends the answer with the job: SetupGrant)
//   - what:    the owner's --setup, else setup.run from the repo's job.json at the job's ref
//   - network: the job.json hosts plus the job's --allow-host, each on the owner's allowed-hosts list, through a filtering
//              proxy on loopback (egress-proxy.ts); the sandbox may connect to that one port and nothing else.
//              On a computer the owner marked trusted (trusted-computers.ts), for a job the owner or the owner's agents started:
//              any repo, no lists, and any public host over HTTPS through an any-host proxy (never this computer, its network,
//              or its own addresses). The sandbox still closes every other connection (loopback, Unix sockets, the LAN).
//              A job on outside input (an outside label) keeps the strict rules on any computer.
//   - secrets: none: a fresh HOME and temp folder in the job folder, a scrubbed environment, the home closed but toolchains
//   - writes:  the job folder (the checkout) only
//   - time:    job.json's timeout (15 min by default, 30 at most)
// A failure (exit, timeout, a refused host) ends the job before the agent starts.

import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { loadAllowedHosts, refusedHosts, validateAllowHosts, type HostResolver } from './allow-hosts.ts'
import { DEFAULT_SETUP_TIMEOUT_S, MAX_JOB_JSON_BYTES, MAX_SETUP_TIMEOUT_S, parseJobSetup, setupRunProblem } from './job-setup.ts'
import { isTrustedRepo, loadTrustedRepos } from './trusted-repos.ts'
import { jobTrustedComputer } from './trusted-computers.ts'
import { sandboxedCommand } from './job-sandbox.ts'
import { niceArgv } from './job-priority.ts'
import { absolutePath } from './job-command.ts'
import { startEgressProxy, type Dial } from './egress-proxy.ts'
import { JOB_TAG_ENV, trackJob } from './job-sweep.ts'
import { killMarked, killSandboxedWriters, userProcessCount, type SandboxMark } from './sandbox-survivors.ts'
import { sandboxedGit, untrustedConfig, untrustedGitDir } from './job-bundle.ts'

/** What the computer that queued a repo job says about its setup. `hosts` is its allowed-hosts list (what setup may ask for). */
export interface SetupGrant {
  trusted: boolean
  /** The owner's `job run --setup` command, instead of the repo's. */
  run?: string
  hosts: string[]
  /** The job's computer is one the owner marked trusted (and the job is not on outside input): no host lists, any public host through an any-host proxy. */
  open?: true
}

/**
 * The grant for a repo job, decided on the computer that queued it, when the job is handed out (so the lists are current).
 * `enrollment` is the token hash of the worker taking it (a mark is bound to the enrollment it was made for).
 */
export async function setupGrantFor(home: string, job: { repo?: string; setupRun?: string; worker?: string; outside?: string }, enrollment?: string): Promise<SetupGrant | undefined> {
  if (!job.repo) return undefined
  // A trusted computer and a job the owner or the owner's agents started: the computer's trust is enough, whatever the repo.
  // A job on outside input never gets it: the repo list decides, as on any computer.
  if (await jobTrustedComputer(home, job, enrollment)) return { trusted: true, open: true, hosts: [], ...(job.setupRun ? { run: job.setupRun } : {}) }
  if (!trustedForSetup(await loadTrustedRepos(home), job.repo)) return { trusted: false, hosts: [] }
  return { trusted: true, hosts: await loadAllowedHosts(home), ...(job.setupRun ? { run: job.setupRun } : {}) }
}

/**
 * Is this repo URL on the list AND fetched over https or ssh? A plain-http URL spells the same entry (the list keeps the https
 * form), but what it fetches could have been changed on the way, so it never gets a setup step.
 */
export function trustedForSetup(list: readonly string[], url: string): boolean {
  const secure = /^(https|ssh|git\+ssh):\/\//i.test(url) || /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:(?!\/)/.test(url)
  return secure && isTrustedRepo(list, url)
}

/** The grant as the worker received it; anything malformed is less (untrusted, no command, no hosts), never more. */
export function setupGrantOf(raw: unknown): SetupGrant | undefined {
  if (!isObj(raw) || typeof raw.trusted !== 'boolean') return undefined
  if (!raw.trusted) return { trusted: false, hosts: [] }
  const run = raw.run !== undefined && setupRunProblem(raw.run) === null ? { run: raw.run as string } : {}
  if (raw.open === true) return { trusted: true, open: true, hosts: [], ...run }
  const hv = validateAllowHosts(raw.hosts ?? [])
  return { trusted: true, hosts: hv.ok ? hv.hosts : [], ...run }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const JOB_JSON_PATH = '.seeyourai/job.json'
export type JobJsonRead = { kind: 'none' } | { kind: 'text'; text: string } | { kind: 'bad'; error: string }

/**
 * Read `.seeyourai/job.json` from the checkout as data, outside any sandbox: a link (the folder or the file) is refused,
 * so is anything but a plain file, and no more than the cap (and one byte) is read.
 */
export async function readJobJson(jobDir: string): Promise<JobJsonRead> {
  const folder = await lstat(join(jobDir, '.seeyourai')).catch(() => null)
  if (!folder) return { kind: 'none' }
  if (folder.isSymbolicLink() || !folder.isDirectory()) return { kind: 'bad', error: `${JOB_JSON_PATH}: .seeyourai is a link or not a folder` }
  let fh
  try {
    fh = await open(join(jobDir, JOB_JSON_PATH), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { kind: 'none' }
    return { kind: 'bad', error: code === 'ELOOP' ? `${JOB_JSON_PATH} is a link` : `${JOB_JSON_PATH} could not be read (${code ?? 'error'})` }
  }
  try {
    if (!(await fh.stat()).isFile()) return { kind: 'bad', error: `${JOB_JSON_PATH} is not a plain file` }
    const buf = Buffer.alloc(MAX_JOB_JSON_BYTES + 1)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return { kind: 'text', text: buf.subarray(0, bytesRead).toString('utf8') }
  } finally { await fh.close() }
}

export type SetupPlan =
  | { kind: 'none' }
  | { kind: 'skip'; note: string }
  | { kind: 'fail'; reason: string }
  | { kind: 'run'; run: string; from: 'owner' | 'repo'; hosts: string[]; timeoutSec: number; notes: string[]; /** A trusted computer: any public host through an any-host proxy, `hosts` unused. */ open?: true }

/** What to do, from the grant, the repo's file and the job's own --allow-host. Pure. */
export function planSetup(o: { grant?: SetupGrant; jobJson: JobJsonRead; allowHosts: readonly string[] }): SetupPlan {
  const g = o.grant
  if (!g) return { kind: 'none' }
  if (!g.trusted) {
    return o.jobJson.kind === 'none' ? { kind: 'none' } : { kind: 'skip', note: `Setup skipped: repo not on the trusted list (its ${JOB_JSON_PATH} was not run). The owner can add it: seeyourai job repos allow <url>` }
  }
  if (o.jobJson.kind === 'bad') return { kind: 'fail', reason: `setup refused: ${o.jobJson.error}` }
  const parsed = o.jobJson.kind === 'text' ? parseJobSetup(o.jobJson.text) : null
  if (parsed && !parsed.ok) return { kind: 'fail', reason: `setup refused: ${parsed.error}` }
  const file = parsed?.ok ? parsed.setup : null
  const run = g.run ?? file?.run
  if (!run) return { kind: 'none' }
  const timeoutSec = Math.min(MAX_SETUP_TIMEOUT_S, file?.timeoutSec ?? DEFAULT_SETUP_TIMEOUT_S)
  // A trusted computer: any public host, so neither the job.json hosts nor --allow-host are checked against any list.
  if (g.open) return { kind: 'run', run, from: g.run ? 'owner' : 'repo', hosts: [], timeoutSec, notes: [], open: true }
  const notes: string[] = []
  const offList = (file?.hosts ?? []).filter(h => !g.hosts.includes(h))
  if (offList.length) return { kind: 'fail', reason: `setup refused: ${JOB_JSON_PATH} asks for ${offList.join(', ')}, not on the owner's allowed-hosts list (Computers, "Allowed hosts for jobs")` }
  const hosts = [...(file?.hosts ?? [])]
  for (const h of o.allowHosts) {
    if (hosts.includes(h)) continue
    if (g.hosts.includes(h)) hosts.push(h)
    else notes.push(`--allow-host ${h} is not on the allowed-hosts list, so setup does not get it (the agent still does)`)
  }
  return { kind: 'run', run, from: g.run ? 'owner' : 'repo', hosts, timeoutSec, notes }
}

/** The setup step's own folder in the checkout (ignored by git): its HOME, temp folder and log. */
export const SETUP_DIR_NAME = '.seeyourai-setup'
export const SETUP_LOG_NAME = 'setup.log'
export const MAX_SETUP_LOG_BYTES = 2 * 1024 * 1024
/** Lines of output also sent to the job's log (`job logs`); the rest are in the log file. */
export const MAX_SETUP_EVENT_LINES = 300
/** Lines kept for the result of a failed setup. */
export const SETUP_TAIL_LINES = 40

/** More processes setup may start beyond what the user already has. */
export const SETUP_MAX_PROCS = 512

/** The system's per-user process cap (kern.maxprocperuid on macOS), or null when it cannot be read. */
async function perUserProcCap(): Promise<number | null> {
  try {
    const p = Bun.spawn(['/usr/sbin/sysctl', '-n', 'kern.maxprocperuid'], { stdout: 'pipe', stderr: 'ignore' })
    const out = (await new Response(p.stdout).text()).trim()
    await p.exited
    return /^\d+$/.test(out) ? Number(out) : null
  } catch { return null }
}
/** Sets the process and CPU limits (never above the hard limits already in place), then runs the command: `$1` procs, `$2` CPU seconds, `$3` the command. */
const SETUP_LIMITS = 'n=$1; h=$(ulimit -H -u); if [ "$h" != unlimited ] && [ "$n" -gt "$h" ]; then n=$h; fi; ulimit -u "$n" || exit 125; t=$2; h=$(ulimit -H -t); if [ "$h" != unlimited ] && [ "$t" -gt "$h" ]; then t=$h; fi; ulimit -t "$t" || exit 125; exec /bin/sh -c "$3"'

export type SetupOutcome =
  | { ok: true; seconds: number; /** When it began (wall clock): the agent's own sweep counts from here. */ startedAt: number }
  | { ok: false; reason: string; tail: string[]; stopped?: true }

/**
 * More places setup may not read, beyond the job's own list: shared temp folders (other programs' files and sockets; this job's
 * own checkout is allowed again by the sandbox), mounted volumes, and toolchain places that can hold settings or other
 * projects' code (the user's cache folder, nvm's global npmrc, Go's module cache). Real paths, as they are now.
 */
export async function setupDenyExtras(userHome: string): Promise<string[]> {
  const out = ['/private/tmp', '/private/var/folders', '/Volumes', join(userHome, '.cache'), join(userHome, 'go', 'pkg', 'mod')]
  for (const v of await readdir(join(userHome, '.nvm', 'versions', 'node')).catch(() => [] as string[])) out.push(join(userHome, '.nvm', 'versions', 'node', v, 'etc'))
  return out
}

/** The environment setup runs with: nothing of the worker's but PATH; its own HOME and temp; the proxy, when it has one. */
export function setupEnv(o: { path: string; home: string; tmp: string; proxyUrl?: string }): Record<string, string> {
  const env: Record<string, string> = {
    PATH: absolutePath(o.path), HOME: o.home, TMPDIR: o.tmp, TMP: o.tmp, TEMP: o.tmp,
    LANG: 'en_US.UTF-8', TERM: 'dumb', NO_COLOR: '1', CI: 'true',
    // No git hooks installed by a setup (husky and the like write into .git, which setup may not write anyway).
    HUSKY: '0',
    // No git credentials or prompts: no system or user git config (the system one can name the keychain helper).
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
  }
  if (o.proxyUrl) for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'npm_config_proxy', 'npm_config_https_proxy']) env[k] = o.proxyUrl
  return env
}

/**
 * Run the setup command in the job's checkout, sandboxed. `onLine` gets each line of output (the caller shows the first ones in
 * the job's log); everything goes to `<checkout>/.seeyourai-setup/setup.log`, capped.
 */
export async function runSetupStep(o: {
  jobId: string
  jobDir: string
  run: string
  hosts: readonly string[]
  /** A trusted computer: any public host through an any-host proxy instead of a host list; `hosts` must be empty. */
  open?: boolean
  /** Told the setup step's process group id (its leader's pid) the moment it is spawned, synchronously. */
  onStarted?: (pid: number) => void
  timeoutSec: number
  /** The places setup may not read: the job's own list, with the whole home closed but toolchains (homeDenyEntries). */
  readDeny: string[]
  /** The job's mark (job-mark.ts): setup's sandbox carries it too, and what carries it is killed before the agent starts. */
  mark?: SandboxMark
  path: string
  resolve?: HostResolver
  dial?: Dial
  /** Call `fn` once after `ms` (default setTimeout); returns how to cancel. Tests fire it by hand. */
  timer?: (ms: number, fn: () => void) => () => void
  signal?: AbortSignal
  now?: () => number
  onLine?: (line: string) => void
  log?: (line: string) => void
}): Promise<SetupOutcome> {
  const now = o.now ?? Date.now
  const t0 = now()
  const tail: string[] = []
  const keep = (line: string) => { tail.push(line); if (tail.length > SETUP_TAIL_LINES) tail.shift() }

  // A name the repo itself holds is removed first (a link is removed, never what it points to); then made fresh.
  const sdir = join(o.jobDir, SETUP_DIR_NAME)
  await rm(sdir, { recursive: true, force: true })
  await mkdir(sdir, { mode: 0o700 })
  await writeFile(join(sdir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  const home = join(sdir, 'home')
  const tmp = join(sdir, 'tmp')
  await mkdir(home, { mode: 0o700 })
  await mkdir(tmp, { mode: 0o700 })
  const logFh = await open(join(sdir, SETUP_LOG_NAME), 'wx', 0o600)
  let logBytes = 0
  let logFull = false
  const writeLog = async (line: string) => {
    if (logFull) return
    const b = Buffer.from(`${line}\n`)
    if (logBytes + b.length > MAX_SETUP_LOG_BYTES) { logFull = true; await logFh.write(`[setup log cut at ${MAX_SETUP_LOG_BYTES} bytes]\n`).catch(() => {}); return }
    logBytes += b.length
    await logFh.write(b).catch(() => {})
  }
  let logChain: Promise<void> = Promise.resolve()
  const line = (text: string) => {
    const l = text.replace(/\r/g, '').slice(0, 4000)
    keep(l)
    logChain = logChain.then(() => writeLog(l))
    o.onLine?.(l)
  }
  const fail = async (reason: string, extra: Partial<Extract<SetupOutcome, { ok: false }>> = {}): Promise<SetupOutcome> => {
    line(`[setup] ${reason}`)
    await logChain
    await logFh.close().catch(() => {})
    return { ok: false, reason, tail: [...tail], ...extra }
  }

  let proxy: Awaited<ReturnType<typeof startEgressProxy>> | null = null
  try {
    if (o.open && o.hosts.length) return await fail('setup not run: open network and a host list were both given')
    if (o.open) {
      // A trusted computer: any public host over HTTPS, through the same kind of proxy the agent gets (never this computer, its
      // network or its own addresses), with this job's credentials so no other local program can use it or fail the setup.
      proxy = await startEgressProxy({ hosts: [], anyHost: true, auth: true, ...(o.resolve ? { resolve: o.resolve } : {}), ...(o.dial ? { dial: o.dial } : {}), onEvent: t => line(`[setup proxy] ${t}`) })
    } else if (o.hosts.length) {
      // Checked once now, as for --allow-host; the proxy checks every connection again.
      const bad = await refusedHosts(o.hosts, o.resolve)
      if (bad.length) return await fail(`setup refused: ${bad.map(b => `${b.host} ${b.why}`).join('; ')}`)
      proxy = await startEgressProxy({ hosts: o.hosts, ...(o.resolve ? { resolve: o.resolve } : {}), ...(o.dial ? { dial: o.dial } : {}), onEvent: t => line(`[setup proxy] ${t}`) })
    }
    const env = setupEnv({ path: o.path, home, tmp, ...(proxy ? { proxyUrl: proxy.url } : {}) })
    // Writes: the checkout, but never its .git (a filter or hook planted there would run outside any sandbox later).
    const gitDir = join(o.jobDir, '.git')
    // Limits the command cannot raise: how many processes this user may have (what it has now plus SETUP_MAX_PROCS: no fork
    // storm) and CPU seconds per process (the time limit).
    // Never more than three quarters of the system's per-user cap, so other agents can still start processes; and when
    // the count cannot be read, no setup (never a guessed limit).
    const procs = await userProcessCount()
    if (procs === null) return await fail('setup not run: could not count this user\'s processes to set its process limit')
    const cap = await perUserProcCap()
    const procLimit = Math.min(procs + SETUP_MAX_PROCS, cap === null ? Infinity : Math.floor(cap * 0.75))
    if (procLimit <= procs) return await fail(`setup not run: this user already has ${procs} processes, too close to the system's limit of ${cap}`)
    const limited = ['/bin/sh', '-c', SETUP_LIMITS, 'sh', String(procLimit), String(o.timeoutSec), o.run]
    const cmd = await sandboxedCommand(limited, { cwd: o.jobDir, readDeny: o.readDeny, writeDirs: [o.jobDir], writeDeny: [gitDir], env, execAny: true, ...(proxy ? { loopbackPort: proxy.port } : {}), ...(o.mark ? { mark: o.mark } : {}) })
    // No sandbox, no setup: never a looser run.
    if (!cmd.ok) return await fail(`setup not run: ${cmd.error}`)
    if (o.signal?.aborted) return await fail('setup stopped: the job is no longer wanted', { stopped: true })

    const wallStart = Date.now()
    // A setup step is part of the job: at nice 10 like it (job-priority.ts).
    const argv = niceArgv(cmd.argv)
    const child = spawn(argv[0]!, argv.slice(1), { cwd: o.jobDir, env: { ...cmd.env, [JOB_TAG_ENV]: o.jobId }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    // Its process group is recorded at once (the caller writes the local jobs' pid file), so a call it makes to this computer's
    // dashboard is known to come from a job (job-caller.ts), as the agent's is.
    if (child.pid) o.onStarted?.(child.pid)
    const sweeper = child.pid ? trackJob({ rootPid: child.pid, dir: o.jobDir, id: o.jobId, ...(o.log ? { log: o.log } : {}) }) : null
    let killedFor: 'timeout' | 'stopped' | null = null
    const kill = (why: 'timeout' | 'stopped') => {
      killedFor ??= why
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
    }
    const timer = o.timer ?? ((ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
    const cancelTimer = timer(o.timeoutSec * 1000, () => kill('timeout'))
    const onAbort = () => kill('stopped')
    o.signal?.addEventListener('abort', onAbort)

    const split = () => {
      let part = ''
      return {
        push: (chunk: string) => {
          part += chunk
          if (part.length > 64 * 1024) { line(part); part = '' }
          let nl: number
          while ((nl = part.indexOf('\n')) >= 0) { line(part.slice(0, nl)); part = part.slice(nl + 1) }
        },
        end: () => { if (part) line(part); part = '' },
      }
    }
    const out = split()
    const errs = split()
    child.stdout!.setEncoding('utf8').on('data', (c: string) => out.push(c))
    child.stderr!.setEncoding('utf8').on('data', (c: string) => errs.push(c))
    const closed = new Promise<void>(r => { child.on('close', () => r()); child.on('error', () => r()) })
    const code = await new Promise<number | null>(r => { child.on('exit', c => r(c)); child.on('error', () => r(null)) })
    cancelTimer()
    o.signal?.removeEventListener('abort', onAbort)
    // Whatever it left running goes too, in its group or out of it, before anything else touches the checkout.
    try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { /* none left */ }
    const left = await sweeper?.sweep().catch(() => 0) ?? 0
    if (left) line(`[setup] ${left} process${left === 1 ? '' : 'es'} had left setup's process group and ${left === 1 ? 'was' : 'were'} killed`)
    // Anything still in setup's sandbox, however it hid (a new session, another working folder, a cleared environment), goes
    // before the agent is given anything. Not knowing is not going on.
    const survivors = await killSandboxedWriters(await realpath(o.jobDir), wallStart)
    if (survivors === null) return await fail('setup could not make sure no process it started is still running, so the agent was not started')
    // And by the job's mark, the same way the agent's are found at the end: nothing else runs in that sandbox yet.
    const markedLeft = o.mark ? await killMarked(o.mark, wallStart) : 0
    if (markedLeft === null) return await fail('setup could not make sure no process it started is still running, so the agent was not started')
    const killedLeft = survivors + markedLeft
    if (killedLeft) line(`[setup] ${killedLeft} process${killedLeft === 1 ? '' : 'es'} still in setup's sandbox ${killedLeft === 1 ? 'was' : 'were'} killed`)
    await closed
    out.end()
    errs.end()

    const secs = Math.round((now() - t0) / 1000)
    if (killedFor === 'stopped' || o.signal?.aborted) return await fail('setup stopped: the job is no longer wanted', { stopped: true })
    if (killedFor === 'timeout') return await fail(`setup timed out after ${o.timeoutSec}s`)
    const refused = proxy?.refused ?? []
    const nRefused = proxy?.refusedCount ?? 0
    if (refused.length) return await fail(`setup tried to reach ${refused[0]!.host} (${refused[0]!.why})${nRefused > 1 ? ` and ${nRefused - 1} more refused` : ''}`)
    if (code !== 0) return await fail(`setup exited ${code ?? 'abnormally'}`)
    // Setup could not write .git; checked again all the same, as before the commits are packed, before anything runs git on it.
    const gitWhy = await untrustedGitDir(gitDir)
    if (gitWhy) return await fail(`setup left the checkout untrusted: ${gitWhy}`)
    const cfgWhy = await untrustedConfig(sandboxedGit({ jobDir: o.jobDir, outDir: o.jobDir, readDeny: o.readDeny }), o.jobDir)
    if (cfgWhy) return await fail(`setup left the checkout untrusted: ${cfgWhy}`)
    line(`[setup] done in ${secs}s`)
    await logChain
    await logFh.close().catch(() => {})
    return { ok: true, seconds: secs, startedAt: wallStart }
  } catch (e) {
    return await fail(`setup could not run: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await proxy?.close()
  }
}
