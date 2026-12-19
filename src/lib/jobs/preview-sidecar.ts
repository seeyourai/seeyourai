// A repo job's PREVIEW SERVER on a Mac: the repo's dev or preview command, run by the worker OUTSIDE the job's sandbox, in a
// sandbox of its own, so a UI job can open its own work in a browser (docs/design/job-local-ports.md, option b with c's socket
// form; docs/WORKERS.md, "A preview of the job's own work").
//
//   - who:     a repo job on a computer the owner marked trusted, started by the owner or the owner's agents (never on outside
//              input), run by Claude Code or Ollama (whose sandbox is pointed at the worker's proxy), on macOS. Nothing else.
//   - what:    `preview.run` from the repo's `.seeyourai/job.json`, read at the job's ref before setup runs.
//   - where:   one Unix socket (PREVIEW_SOCKET) in a per-job folder of the worker's run folder (`<run>/<job>.preview/s`), which
//              no job can read. NEVER a TCP port: Seatbelt's `(local ip "localhost:P")` does not pin the bind address (a live
//              check bound 0.0.0.0:P, ::P and the LAN address on P, and a LAN client got an answer), so no TCP listener is
//              granted at all. A dev server that can only listen on TCP is not supported (it fails to bind, and says so in its log).
//   - its sandbox: setup's (every write denied but the checkout, never its .git; the private places unreadable; no system
//              services but a short list; no Apple events, no opening apps, no looking at or signalling other processes), with
//              NO outbound connection at all (not even a proxy), bind and accept on that one socket path only, and file access
//              to that one path only (not its folder: it cannot make a link there in the socket's place). Marked with a made-up
//              service name only its sandbox may look up, so the worker can find every process it started, however it hid.
//   - the job's way in: its own proxy (egress-proxy.ts) sends the made-up name `preview.invalid` to that socket and nowhere
//              else, checking before and after connecting that it is the same socket file (preview-route.ts).
//   - its end: killed with the job: its process group, what left the group (job-sweep.ts), and then every process still in its
//              sandbox (sandbox-survivors.ts, killSandboxedByMark), the same hunt setup ends with. Its record (`sidecar.json`
//              beside the socket: pids, process group, start time and mark, written by the worker only) lets a worker that
//              restarts after a crash do the same hunt for a sidecar it left running (sweepPreviewLeftovers).
//
// No TCP listener means no cookie trap (SECURITY.md): nothing on the host's loopback that a browser of the owner's could open.

import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { MACH_MARK_RE, sandboxedCommand } from './job-sandbox.ts'
import { absolutePath } from './job-command.ts'
import { JOB_TAG_ENV, trackJob, type JobSweeper } from './job-sweep.ts'
import { perUserProcCap, SETUP_LIMITS, SETUP_MAX_PROCS, type JobJsonRead } from './setup-phase.ts'
import { killSandboxedByMark, userProcessCount } from './sandbox-survivors.ts'
import { parseJobSetup } from './job-setup.ts'
import { PREVIEW_HOST, freshChecks, type PreviewRoute } from './preview-route.ts'

/** The sidecar's own folder in the checkout (ignored by git): its HOME, temp folder and log. */
export const PREVIEW_DIR_NAME = '.seeyourai-preview'
export const PREVIEW_LOG_NAME = 'preview.log'
/** The most of its output each run keeps in the log; the rest is dropped (the server is then restarted, with a fresh log). */
export const MAX_PREVIEW_LOG_BYTES = 2 * 1024 * 1024
/** The longest Unix socket path macOS takes (sun_path is 104 bytes, the last a NUL). */
const MAX_SOCKET_PATH = 103
/** The worker's per-job folder for a preview, in its run folder: `<job>.preview`, holding the socket and the record. */
export const PREVIEW_RUN_SUFFIX = '.preview'
export const PREVIEW_SOCKET_NAME = 's'
export const PREVIEW_RECORD_NAME = 'sidecar.json'
const JOB_ID_RE = /^j-[a-z0-9]+$/

export type PreviewPlan =
  | { kind: 'none' }
  | { kind: 'skip'; note: string }
  | { kind: 'run'; run: string }

/**
 * Whether this job gets a preview sidecar, and with what. Pure. The trust is the primary's word twice over (the job's
 * `trustedComputer` and its setup grant's `open`): a job on outside input or on an untrusted computer gets neither, so it never
 * gets a preview. A repo without a preview gets nothing and hears nothing.
 */
export function planPreview(o: { repo: boolean; trustedComputer: boolean; setupOpen: boolean; jobJson: JobJsonRead; platform: string; harness: string }): PreviewPlan {
  if (!o.repo || o.jobJson.kind !== 'text') return { kind: 'none' }
  const parsed = parseJobSetup(o.jobJson.text)
  // A bad file is the setup step's to report (planSetup fails the job on it when setup may run); here it is no preview.
  if (!parsed.ok || !parsed.preview) return { kind: 'none' }
  const p = parsed.preview
  if (!o.trustedComputer || !o.setupOpen) return { kind: 'skip', note: 'Preview not started: a preview server runs only for a job on a computer the owner marked trusted, started by the owner or the owner\'s agents (never on outside input)' }
  if (o.platform !== 'darwin') return { kind: 'skip', note: o.platform === 'linux' ? 'Preview not started: on Linux the job binds 127.0.0.1 itself (a browser job on a trusted computer), with the server and the browser in one script' : 'Preview not started: preview servers run on macOS workers only' }
  if (o.harness !== 'claude' && o.harness !== 'ollama') return { kind: 'skip', note: `Preview not started: ${o.harness} jobs do not use Claude Code's sandbox, which is how the job reaches it` }
  return { kind: 'run', run: p.run }
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The sidecar's environment: nothing of the worker's but PATH; its own HOME and temp; its socket; no proxy (it has no network). No PORT: there is no TCP form. */
export function previewEnv(o: { path: string; home: string; tmp: string; socket: string }): Record<string, string> {
  return {
    PATH: absolutePath(o.path), HOME: o.home, TMPDIR: o.tmp, TMP: o.tmp, TEMP: o.tmp,
    LANG: 'en_US.UTF-8', TERM: 'dumb', NO_COLOR: '1', BROWSER: 'none',
    HUSKY: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
    PREVIEW_HOST, PREVIEW_URL: `http://${PREVIEW_HOST}/`,
    // Vite refuses a Host it does not know; the job's browser sends this one.
    __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: PREVIEW_HOST,
    PREVIEW_SOCKET: o.socket,
  }
}

/** The job's instructions: where its preview is and how to open it (its sandbox still cannot bind or reach a port itself). */
export function previewTaskLine(proxyPort: number): string {
  return `A preview of this repo is running for this job: the repo's own preview command (preview.run in .seeyourai/job.json), started outside your sandbox and restarted on its own when it exits. Open it as http://${PREVIEW_HOST}/ through your proxy, never by a localhost address: in a headless browser, launch it with --proxy-server=http://127.0.0.1:${proxyPort} (Playwright: proxy: { server: 'http://127.0.0.1:${proxyPort}' }); curl and other tools use the HTTP_PROXY already set. It serves plain http:// only, and hot reload works through the same proxy. Its output is in ${PREVIEW_DIR_NAME}/${PREVIEW_LOG_NAME}. Do not start a server of your own: binding a port fails here with EPERM (Bun reports it as EADDRINUSE). If the preview is not answering, its log says why; a page can also be checked without a server by loading the built files with page.route() on a made-up origin.`
}

/** What the worker writes beside the socket (never the sidecar: its sandbox may write the socket's path only). */
export interface PreviewRecord {
  jobId: string
  /** The made-up service name only its sandbox may look up (job-sandbox.ts, `machMark`). */
  mark: string
  /** When its first run started (ms): the hunt touches nothing started before. */
  startedAt: number
  /** Each run's first process, which leads its own process group (pgid = pid). For the log: the hunt goes by the mark. */
  runs: { pid: number; pgid: number; at: number }[]
}

/** A record read back, or null when it is not one (never acted on). Pure. */
export function parseRecord(text: string): PreviewRecord | null {
  let r: unknown
  try { r = JSON.parse(text) } catch { return null }
  if (typeof r !== 'object' || r === null) return null
  const o = r as Record<string, unknown>
  if (typeof o.jobId !== 'string' || !JOB_ID_RE.test(o.jobId)) return null
  if (typeof o.mark !== 'string' || !MACH_MARK_RE.test(o.mark)) return null
  if (typeof o.startedAt !== 'number' || !Number.isFinite(o.startedAt) || o.startedAt <= 0) return null
  const runs = Array.isArray(o.runs) ? o.runs.filter((x): x is PreviewRecord['runs'][number] => typeof x === 'object' && x !== null && Number.isInteger((x as { pid?: unknown }).pid) && Number.isInteger((x as { pgid?: unknown }).pgid)) : []
  return { jobId: o.jobId, mark: o.mark, startedAt: o.startedAt, runs }
}

/** A fresh mark for one sidecar: a service name nothing else uses. */
export const newMark = (): string => `ai.seeyour.preview.${randomBytes(12).toString('hex')}`

/** Kill every process still in a marked sandbox (killSandboxedByMark). Tests give their own. */
export type Hunt = (mark: string, sinceMs: number) => Promise<number | null>

export interface PreviewSidecar {
  route: PreviewRoute
  /** For the job's instructions and log. */
  where: { socket: string }
  /** Kill it and everything it started; false when that could not be made sure of (its record is then kept for the next start). */
  stop(): Promise<boolean>
}

/**
 * Start the preview sidecar in the job's checkout. Returns it, or why it could not start (the job then runs without a preview,
 * and is told). It restarts on its own when the server exits (after 1s, then longer, up to 30s), until `stop()`.
 */
export async function startPreviewSidecar(o: {
  jobId: string
  jobDir: string
  run: string
  /** The worker's run folder (no job can read it): the preview's own folder goes in it. */
  runDir: string
  /** The places it may not read: the setup step's list. */
  readDeny: string[]
  path: string
  /** CPU seconds per process (the job's time limit). */
  cpuSec: number
  log?: (line: string) => void
  /** Tests: stand-ins for the process count, the sandbox and the hunt. */
  deps?: { procs?: () => Promise<number | null>; command?: typeof sandboxedCommand; hunt?: Hunt }
}): Promise<PreviewSidecar | { error: string }> {
  if (!JOB_ID_RE.test(o.jobId)) return { error: 'not a job id' }
  const hunt = o.deps?.hunt ?? killSandboxedByMark
  const sdir = join(o.jobDir, PREVIEW_DIR_NAME)
  // A name the repo or setup left there is removed first (a link is removed, never what it points to); then made fresh.
  await rm(sdir, { recursive: true, force: true })
  await mkdir(sdir, { mode: 0o700 })
  await writeFile(join(sdir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  const home = join(sdir, 'home')
  const tmp = join(sdir, 'tmp')
  await mkdir(home, { mode: 0o700 })
  await mkdir(tmp, { mode: 0o700 })

  await mkdir(o.runDir, { recursive: true, mode: 0o700 })
  const sockDir = join(await realpath(o.runDir), `${o.jobId}${PREVIEW_RUN_SUFFIX}`)
  const socket = join(sockDir, PREVIEW_SOCKET_NAME)
  if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) return { error: `the socket path would be longer than ${MAX_SOCKET_PATH} bytes` }
  // A folder left by an earlier run of this job id: only a worker that could not hunt its sidecar keeps one, and then it is hunted first.
  const left = await readRecord(sockDir)
  if (left) {
    const n = await hunt(left.mark, left.startedAt)
    if (n === null) return { error: 'a preview left by an earlier run of this job could not be made sure to be stopped' }
  }
  await rm(sockDir, { recursive: true, force: true })
  await mkdir(sockDir, { mode: 0o700 })
  const record: PreviewRecord = { jobId: o.jobId, mark: newMark(), startedAt: Date.now(), runs: [] }
  const writeRecord = () => writeFile(join(sockDir, PREVIEW_RECORD_NAME), JSON.stringify(record), { mode: 0o600 })
  // Written before anything runs: a worker that dies at any moment after this leaves a record to hunt by.
  await writeRecord()
  const dropFolder = () => rm(sockDir, { recursive: true, force: true }).catch(() => {})

  const procs = await (o.deps?.procs ?? userProcessCount)()
  if (procs === null) { await dropFolder(); return { error: 'could not count this user\'s processes to set its process limit' } }
  const cap = await perUserProcCap()
  const procLimit = Math.min(procs + SETUP_MAX_PROCS, cap === null ? Infinity : Math.floor(cap * 0.75))
  if (procLimit <= procs) { await dropFolder(); return { error: `this user already has ${procs} processes, too close to the system's limit of ${cap}` } }
  const env = previewEnv({ path: o.path, home, tmp, socket })
  // Its output goes to a log in the checkout, written by the sandboxed command itself (never by the worker into a folder the job can change), capped.
  const inner = `/bin/sh -c ${shq(o.run)} </dev/null 2>&1 | /usr/bin/head -c ${MAX_PREVIEW_LOG_BYTES} > ${PREVIEW_DIR_NAME}/${PREVIEW_LOG_NAME}`
  const limited = ['/bin/sh', '-c', SETUP_LIMITS, 'sh', String(procLimit), String(Math.max(60, Math.floor(o.cpuSec))), inner]
  const gitDir = join(o.jobDir, '.git')
  const cmd = await (o.deps?.command ?? sandboxedCommand)(limited, {
    cwd: o.jobDir, readDeny: o.readDeny, writeDirs: [o.jobDir], writeDeny: [gitDir], env, execAny: true, listen: { socket }, machMark: record.mark,
  })
  // No sandbox, no preview: never a looser run.
  if (!cmd.ok) { await dropFolder(); return { error: cmd.error } }

  let stopped = false
  let child: ReturnType<typeof spawn> | null = null
  let sweeper: JobSweeper | null = null
  let alive = false
  let restarts = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Its process group, what left the group, then everything still in its sandbox. False when the last could not be made sure of. */
  const killRun = async (): Promise<boolean> => {
    const c = child
    if (c?.pid) { try { process.kill(-c.pid, 'SIGKILL') } catch { /* gone */ } }
    await sweeper?.sweep().catch(() => 0)
    sweeper = null
    const n = await hunt(record.mark, record.startedAt).catch(() => null)
    if (n === null) { o.log?.(`job ${o.jobId}: could not make sure every process of its preview server is gone`); return false }
    if (n) o.log?.(`job ${o.jobId}: ${n} process${n === 1 ? '' : 'es'} still in the preview's sandbox ${n === 1 ? 'was' : 'were'} killed`)
    return true
  }
  const launch = async () => {
    if (stopped) return
    // A socket the last run left would make the next one fail to bind: the worker removes it (that one path).
    await rm(socket, { force: true }).catch(() => {})
    if (stopped) return
    const c = spawn(cmd.argv[0]!, cmd.argv.slice(1), { cwd: o.jobDir, env: { ...cmd.env, [JOB_TAG_ENV]: o.jobId }, detached: true, stdio: 'ignore' })
    child = c
    alive = !!c.pid
    if (c.pid) {
      // Detached: it leads its own process group.
      record.runs = [...record.runs.slice(-19), { pid: c.pid, pgid: c.pid, at: Date.now() }]
      await writeRecord().catch(() => {})
      sweeper = trackJob({ rootPid: c.pid, dir: o.jobDir, id: o.jobId, ...(o.log ? { log: o.log } : {}) })
    }
    let over = false
    const ended = async (why: string) => {
      if (child !== c || over) return
      over = true
      alive = false
      await killRun()
      if (stopped) return
      restarts++
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(5, restarts - 1))
      o.log?.(`job ${o.jobId}: preview server ${why}; restarting in ${Math.round(wait / 1000)}s`)
      timer = setTimeout(() => { timer = null; void launch() }, wait)
      timer.unref?.()
    }
    c.once('exit', code => { void ended(`exited ${code ?? 'abnormally'}`) })
    c.once('error', e => { void ended(`could not start (${e.message})`) })
  }
  await launch()

  const check = freshChecks(async (): Promise<{ ok: true; id: string } | { ok: false; why: string }> => {
    if (stopped) return { ok: false, why: 'the job is ending' }
    if (!alive || !child?.pid) return { ok: false, why: 'the preview server is not running (it is restarted on its own; see .seeyourai-preview/preview.log)' }
    // The socket's folder is the worker's own (no job reads it), and the sidecar's sandbox may touch only this one path in it:
    // a socket it bound, never a link (lstat), and the proxy checks again after connecting that it is the same file.
    const st = await lstat(socket).catch(() => null)
    return st?.isSocket() ? { ok: true, id: `${st.dev}:${st.ino}` } : { ok: false, why: 'the preview server is not listening on its socket yet (see .seeyourai-preview/preview.log)' }
  })
  return {
    where: { socket },
    route: { target: () => ({ socket }), check },
    stop: async () => {
      stopped = true
      if (timer) clearTimeout(timer)
      alive = false
      const sure = await killRun()
      // Not sure: the record stays, so the worker's next start hunts again (sweepPreviewLeftovers).
      if (sure) await dropFolder()
      return sure
    },
  }
}

/** The record in a preview folder, or null (no file, a link, too big, or not a record). */
async function readRecord(dir: string): Promise<PreviewRecord | null> {
  const f = join(dir, PREVIEW_RECORD_NAME)
  const st = await lstat(f).catch(() => null)
  if (!st?.isFile() || st.size > 64 * 1024) return null
  return parseRecord(await readFile(f, 'utf8').catch(() => ''))
}

/**
 * At worker start (nothing runs yet): for every preview folder an earlier worker left in its run folder, kill every process
 * still in that sidecar's sandbox (by its mark, read from the kernel at the moment of each kill: never a pid on its own word,
 * which may now be another program's). Returns the folders it could not settle, to be kept for the next start; the rest may go.
 */
export async function sweepPreviewLeftovers(runDir: string, log: (l: string) => void, hunt: Hunt = killSandboxedByMark): Promise<Set<string>> {
  const keep = new Set<string>()
  for (const name of await readdir(runDir).catch(() => [] as string[])) {
    if (!name.endsWith(PREVIEW_RUN_SUFFIX) || !JOB_ID_RE.test(name.slice(0, -PREVIEW_RUN_SUFFIX.length))) continue
    const dir = join(runDir, name)
    if (!(await lstat(dir).catch(() => null))?.isDirectory()) continue
    const r = await readRecord(dir)
    if (!r) continue // nothing ever ran from it (the record is written before the first run)
    const n = await hunt(r.mark, r.startedAt).catch(() => null)
    if (n === null) { keep.add(name); log(`could not make sure the preview server of ${r.jobId}, left by an earlier run, is stopped; kept its record to try again`) }
    else if (n) log(`killed ${n} process${n === 1 ? '' : 'es'} of the preview server of ${r.jobId}, left by an earlier run`)
  }
  return keep
}
