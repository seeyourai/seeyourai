// Runs beside the dashboard so a service restart cannot kill the operation that requested it.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { localTailnet, type Tailnet } from '../lib/access/host-credential.ts'
import { digest } from '../lib/access/auth-store.ts'
import { REPO, releaseTag } from '../lib/core/binary-install.ts'
import { execCapture } from '../lib/system/proc.ts'
import { machineLockHeld, tryMachineLock } from '../lib/system/machine-lock.ts'
import { latestRelease } from './update-binary.ts'
import { semverOrder } from '../lib/core/semver-order.ts'
import { gitIn, trackedFilesMatch } from './update-plan.ts'
import { daemonControl } from './update-daemon.ts'
import { COMMAND_NONCE_RE, parseCommandClaim, WORKER_BUSY, type WorkerCommandClaim, type WorkerCommandError } from '../lib/jobs/worker-commands.ts'

export const workerJobLockPath = (home: string): string => join(home, 'worker', 'job-or-maintenance.lock')

/** The most jobs one worker may run at once (the owner's per-worker slot setting is clamped to 1..this). */
export const MAX_JOB_SLOTS = 10
/** One lock per job slot. Slot 0 is the lock a one-job worker always had; maintenance takes every slot, a job takes one. */
export const workerSlotLockPath = (home: string, slot: number): string =>
  slot === 0 ? workerJobLockPath(home) : join(home, 'worker', `job-or-maintenance.${slot}.lock`)
const slotRange = (n = MAX_JOB_SLOTS): number[] => Array.from({ length: n }, (_, i) => i)

/**
 * Take the first free job slot, or null when all of the first `slots` are held (by jobs, or by maintenance).
 * `firstOnly`: take slot 0 or nothing. A worker holding no slot itself uses it, because an older release's update holds only
 * slot 0: while it does, a new daemon must not slip into slot 1 and claim a job in the middle of that update.
 */
export function tryJobSlot(home: string, slots = MAX_JOB_SLOTS, firstOnly = false): (() => void) | null {
  for (const i of slotRange(firstOnly ? 1 : Math.min(MAX_JOB_SLOTS, Math.max(1, slots)))) {
    const release = tryMachineLock(workerSlotLockPath(home, i))
    if (release) return release
  }
  return null
}

/** How many job slots are held right now (jobs running, or maintenance holding them all). */
export function jobSlotsHeld(home: string): number {
  return slotRange().filter(i => machineLockHeld(workerSlotLockPath(home, i))).length
}

/** Take every slot for an update or restart, or null (nothing kept) when any job still holds one. */
export function tryAllJobSlots(home: string): (() => void) | null {
  const got: Array<() => void> = []
  for (const i of slotRange()) {
    const release = tryMachineLock(workerSlotLockPath(home, i))
    if (!release) { for (const r of got) r(); return null }
    got.push(release)
  }
  return () => { for (const r of got) r() }
}

export interface ManagementResult {
  ok: boolean
  result?: unknown
  error?: WorkerCommandError
}

export interface Maintenance {
  claim: WorkerCommandClaim
  nonce: string
  enrollment: string
  oldVersion: string
  auditWriteFailed: boolean
}

export function parseMaintenance(value: string | undefined): Maintenance | null {
  if (!value) return null
  try {
    const task = JSON.parse(value) as Maintenance
    const claim = parseCommandClaim(task.claim)
    if (!claim || (claim.kind !== 'update' && claim.kind !== 'restart') ||
        typeof task.nonce !== 'string' || !COMMAND_NONCE_RE.test(task.nonce) ||
        typeof task.enrollment !== 'string' || typeof task.oldVersion !== 'string') return null
    return { claim, nonce: task.nonce, enrollment: task.enrollment, oldVersion: task.oldVersion, auditWriteFailed: task.auditWriteFailed === true }
  } catch { return null }
}

const officialUrl = `https://github.com/${REPO}.git`

function isolatedGitEnv(env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')))
  return { ...clean, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: dirname(cwd), GIT_NO_REPLACE_OBJECTS: '1' }
}

/** Fetch in a fresh bare repo, then import verified objects without invoking a transport in the checkout. */
export async function fetchOfficialCommit(
  dir: string, tag: string, expected: string, exec = execCapture, env = process.env,
): Promise<void> {
  if (releaseTag(tag) !== tag || !/^[a-f0-9]{40}$/.test(expected)) throw new Error('invalid official release pin')
  const cwd = await mkdtemp(join(tmpdir(), 'sya-release-'))
  try {
    const clean = isolatedGitEnv(env, cwd)
    const run = async (args: string[], where = cwd) => {
      const r = await exec(['git', '-c', 'http.sslVerify=true', ...args], { cwd: where, env: clean, timeoutMs: 120_000 })
      if (r.code !== 0) throw new Error(`could not import official release ${tag} (git ${args[0]})`)
      return r.stdout
    }
    const ref = `refs/tags/${tag}`
    const bundle = join(cwd, 'release.bundle')
    await run(['init', '--bare', '--template=', '.'])
    await run(['fetch', '--quiet', '--no-tags', officialUrl, `${ref}:${ref}`])
    if (await run(['rev-parse', `${ref}^{commit}`]) !== expected) throw new Error('official release changed during the fetch')
    const tagObject = await run(['rev-parse', ref])
    await run(['bundle', 'create', bundle, ref])
    await run(['bundle', 'unbundle', bundle], dir)
    // Keep release detection working without overwriting a conflicting local tag.
    const tagExists = async () => {
      const local = await exec(['git', 'show-ref', '--verify', '--quiet', ref], { cwd: dir, env: clean })
      if (local.code !== 0 && local.code !== 1) throw new Error(`could not check local release tag ${tag}`)
      return local.code === 0
    }
    if (!await tagExists()) {
      try { await run(['update-ref', ref, tagObject, '0'.repeat(40)], dir) }
      catch (e) { if (!await tagExists()) throw e }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

/** Resolve the published release on the worker. Pin the checkout to the official tag's commit. */
export async function officialUpdateArgs(
  binary: boolean, env: NodeJS.ProcessEnv,
  deps: { latest?: typeof latestRelease; exec?: typeof execCapture; version?: string } = {},
): Promise<string[]> {
  // A pinned version (worker auto-update) is checked against the official tags like the newest one.
  const version = deps.version ?? (await (deps.latest ?? latestRelease)({ env })).version
  const tag = version ? releaseTag(version) : null
  if (!tag || tag.includes('-')) throw new Error('could not resolve the newest official release')
  if (binary) return ['--version', tag]
  const exec = deps.exec ?? execCapture
  const ref = `refs/tags/${tag}`
  // Resolve outside any checkout and ignore system, global and injected Git config.
  const cwd = await mkdtemp(join(tmpdir(), 'sya-release-'))
  const result = await exec(['git', '-c', 'http.sslVerify=true', 'ls-remote', officialUrl, ref, `${ref}^{}`], {
    cwd, env: isolatedGitEnv(env, cwd),
    timeoutMs: 30_000,
  }).finally(() => rm(cwd, { recursive: true, force: true }))
  const refs = new Map(result.stdout.split('\n').map(line => {
    const [sha, ref] = line.split('\t')
    return [ref, sha] as const
  }))
  const sha = refs.get(`${ref}^{}`) ?? refs.get(ref)
  if (result.code !== 0 || !sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error(`could not verify official release ${tag}`)
  return ['--version', tag, '--expect', sha]
}

type AuthorizationDeps = { tailnet?: Tailnet; fetch?: (url: string, init?: RequestInit) => Promise<Response> }

async function authorizeMaintenance(home: string, task: Maintenance, d: AuthorizationDeps) {
  const { authorizeWorkerCommand, loadPrimary } = await import('./worker-agent.ts')
  const primary = await loadPrimary(home)
  if (!primary || await digest(primary.token) !== task.enrollment) throw new Error('worker enrollment changed')
  await authorizeWorkerCommand(home, primary, task.claim, task.nonce, { tailnet: d.tailnet ?? localTailnet, fetch: d.fetch })
}

/** Called inside the update process, after staging and immediately before the live change. */
export async function authorizeMaintenanceUpdate(home: string, id: string, task: Maintenance | null, d: AuthorizationDeps = {}): Promise<void> {
  if (!task || task.claim.id !== id || task.claim.kind !== 'update') throw new Error('no active worker update')
  await authorizeMaintenance(home, task, d)
}

export async function runWorkerMaintenance(o: {
  task: Maintenance; home: string; runner: readonly string[]; harnessDir: string; binary: boolean; port: number
}, d: AuthorizationDeps & { exec?: typeof execCapture; latest?: typeof latestRelease; daemon?: typeof daemonControl } = {}): Promise<void> {
  const task = o.task
  const { finishManagement, loadPrimary } = await import('./worker-agent.ts')
  const primary = await loadPrimary(o.home)
  if (!primary || await digest(primary.token) !== task.enrollment) return
  const log = (line: string) => process.stderr.write(`worker: ${line}\n`)
  const finish = (result: ManagementResult) =>
    finishManagement(o.home, primary, task.claim, task.nonce, result, { ...d, tailnet: d.tailnet ?? localTailnet }, log, task.auditWriteFailed)
  let result: ManagementResult
  let release: (() => void) | null = null
  const authorize = () => authorizeMaintenance(o.home, task, d)
  let failure: WorkerCommandError = 'authorization_failed'
  try {
    await authorize()
    failure = 'command_failed'
    // Hold the lock through the update or restart, including the new daemon's startup.
    release = tryAllJobSlots(o.home)
    if (!release) {
      await finish({ ok: false, error: WORKER_BUSY })
      return
    }
    const exec = d.exec ?? execCapture
    if (task.claim.kind === 'restart') {
      const service = await (d.daemon ?? daemonControl)({
        port: o.port, home: o.home, dir: o.harnessDir, binary: o.binary ? o.runner[0] : undefined,
      })
      if (!service.service) throw new Error(service.why)
      const before = await service.status()
      if (!before?.pid) throw new Error('could not identify this worker dashboard')
      failure = 'authorization_failed'
      await authorize()
      failure = 'command_failed'
      await service.restart()
      const code = before.sha ? { sha: before.sha } : { version: before.version ?? task.oldVersion }
      const health = await service.healthy({ ...code, notPid: before.pid, strict: false })
      result = health.ok ? { ok: true, result: { restarted: true } } : { ok: false, error: 'command_failed' }
    } else {
      const env = { ...process.env, SEEYOURAI_RELEASE_URL: undefined, GIT_NO_REPLACE_OBJECTS: '1' }
      const args = await officialUpdateArgs(o.binary, env, { ...d, ...(task.claim.kind === 'update' && task.claim.version ? { version: task.claim.version } : {}) })
      const tag = args[1]!
      const newVersion = tag.slice(1)
      // Never older than what runs here, whichever way the update was asked for.
      if (semverOrder(newVersion, task.oldVersion) < 0) {
        failure = 'downgrade_refused'
        throw new Error('older release')
      }
      const checkoutExec = (cmd: string[], opts?: { cwd?: string; timeoutMs?: number }) => exec(cmd, { ...opts, env })
      const atRelease = async () => {
        const head = await gitIn(o.harnessDir, checkoutExec).read('rev-parse', 'HEAD')
        return head.code === 0 && head.stdout === args[3]
      }
      const alreadyCurrent = !o.binary && await atRelease()
      if (alreadyCurrent && !await trackedFilesMatch(o.harnessDir, checkoutExec)) throw new Error('tracked files do not match the release')
      failure = 'authorization_failed'
      await authorize()
      failure = 'command_failed'
      const done = alreadyCurrent ? { code: 0 } : await exec([...o.runner, 'update', '--yes', ...args, '--run-id', task.claim.id], {
        env: { ...env, SEEYOURAI_WORKER_UPDATE: JSON.stringify(task) },
      })
      result = done.code === 0 && (o.binary || (await atRelease() && await trackedFilesMatch(o.harnessDir, checkoutExec)))
        ? { ok: true, result: { oldVersion: task.oldVersion, newVersion, updated: task.oldVersion !== newVersion } }
        : { ok: false, error: 'command_failed' }
    }
  } catch (e) {
    // Why, in maintenance.log: the card only says the worker could not confirm the command.
    if (failure === 'authorization_failed') log(`id=${task.claim.id} authorization failed: ${(e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 200)}`)
    result = { ok: false, error: failure }
  }
  try { await finish(result) } finally { release?.() }
}
