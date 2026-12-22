// `seeyourai update`: pre-checks, the checks in a temporary worktree, fast-forward,
// rollback, the lock. Real git against a temp checkout with a bare remote; the install, the
// code check, the dashboard restart and its health check are injected, so no service
// manager, daemon or real home is touched.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { daemonProof, ensureDaemonKey } from '../src/access/daemon-proof.ts'
import { EXIT, lockedOut, runUpdate, type RunDeps, type RunOpts } from '../src/update/update.ts'
import { healthWindowMs, pollHealthy, type DaemonControl, type HealthWant } from '../src/update/apply.ts'
import {
  checkoutLockFile,
  HANDOFF_MS,
  lockBackoff,
  LOCK_MAX_MS,
  lockHolderMe,
  lockLive,
  releaseUpdateLocks,
  START_SLACK_LINUX_S,
  START_SLACK_S,
  startSlack,
  takeUpdateLocks,
  updateHolder,
  updateLockHolder,
  type UpdateLock,
} from '../src/update/lock.ts'
import { planUpdate, type Exec } from '../src/update/plan.ts'
import { readUpdateState, updateFiles, writeUpdateState, type UpdateState } from '../src/update/state.ts'
import { parseLstartUtc, processStart } from '../src/service/process-start.ts'
import { commandRuns, daemonControl } from '../src/update/daemon.ts'
import { daemonPidFile, type BackgroundDeps } from '../src/service/daemon-background.ts'
import { mkdtemp } from './tmp'

/** This home's lock alone, through the public path: `home` is not a git checkout, so it has no checkout lock. */
const acquireUpdateLock = (home: string, me: UpdateLock) => {
  const r = takeUpdateLocks(home, home, me)
  return r.ok ? { ok: true as const } : { ok: false as const, holder: r.holder, ...(r.why ? { why: r.why } : {}) }
}
const releaseUpdateLock = (home: string, id: string) => releaseUpdateLocks(home, home, id)

let base: string
let remote: string
let upstream: string // another clone, where "new releases" are made
let dir: string // the checkout being updated
let home: string
let tmpRoot: string // where the temporary worktrees go, to see they are cleaned up

const git = async (cwd: string, ...a: string[]) => {
  const r = await execCapture(['git', '-C', cwd, ...a])
  if (r.code !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const head = (cwd = dir) => git(cwd, 'rev-parse', 'HEAD')
const ident = async (cwd: string) => {
  await git(cwd, 'config', 'user.email', 'test@example.invalid')
  await git(cwd, 'config', 'user.name', 'test')
}

/** A new commit on the remote's main, made from the upstream clone. */
async function release(file: string, body: string, msg = `change ${file}`): Promise<string> {
  await writeFile(join(upstream, file), body)
  await git(upstream, 'add', '-A')
  await git(upstream, 'commit', '-qm', msg)
  await git(upstream, 'push', '-q', 'origin', 'main')
  return head(upstream)
}

// The three repos every test starts from, made once and copied: a test may change them all.
let template: string
beforeAll(async () => {
  template = await mkdtemp(join(tmpdir(), 'syai-upd-template-'))
  const [remote, upstream, dir] = ['remote.git', 'upstream', 'harness'].map(d => join(template, d)) as [string, string, string]
  await execCapture(['git', 'init', '-q', '--bare', '--initial-branch=main', remote])
  await execCapture(['git', 'init', '-q', '--initial-branch=main', upstream])
  await ident(upstream)
  await writeFile(join(upstream, 'package.json'), JSON.stringify({ name: 'x', private: true }))
  await writeFile(join(upstream, 'src.ts'), 'export const v = 1\n')
  await git(upstream, 'add', '-A')
  await git(upstream, 'commit', '-qm', 'init')
  await git(upstream, 'remote', 'add', 'origin', remote)
  await git(upstream, 'push', '-q', '-u', 'origin', 'main')
  await execCapture(['git', 'clone', '-q', remote, dir])
  await ident(dir)
})
afterAll(() => rmSync(template, { recursive: true, force: true }))

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-upd-'))
  remote = join(base, 'remote.git')
  upstream = join(base, 'upstream')
  dir = join(base, 'harness')
  home = join(base, 'home')
  tmpRoot = join(base, 'tmp')
  await mkdir(tmpRoot)
  cpSync(template, base, { recursive: true, preserveTimestamps: true })
  // The copies' origin is this test's remote, not the template's.
  for (const clone of [upstream, dir]) await git(clone, 'remote', 'set-url', 'origin', remote)
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

interface Calls { install: string[]; check: { dir: string; liveHead: string }[]; restart: number; healthy: HealthWant[]; vendored: number }

/** Fakes for everything outside git. `health` answers each health check in turn. */
function fakes(o: {
  service?: boolean
  health?: (boolean | string)[]
  install?: boolean | ((dir: string) => boolean)
  check?: string | null
  onCheck?: (dir: string) => Promise<void>
  onRestart?: () => Promise<void>
  /** Before each health check answers; n counts from 1. */
  onHealthy?: (n: number) => Promise<void>
  onInstall?: (dir: string) => Promise<void>
  bots?: string[]
  restartThrows?: boolean
} = {}) {
  const calls: Calls = { install: [], check: [], restart: 0, healthy: [], vendored: 0 }
  const out: string[] = []
  const health = [...(o.health ?? [true])]
  const control: DaemonControl = o.service === false
    ? { service: false, why: 'not a service here' }
    : {
        service: true,
        describe: 'fake service',
        status: async () => ({ pid: 111, sha: null }),
        restart: async () => { calls.restart++; await o.onRestart?.(); if (o.restartThrows) throw new Error('kickstart refused') },
        healthy: async want => {
          calls.healthy.push(want)
          await o.onHealthy?.(calls.healthy.length)
          const h = health.length ? health.shift()! : true
          return h === true ? { ok: true, pid: 222 } : { ok: false, why: typeof h === 'string' ? h : 'nothing answered on /healthz' }
        },
      }
  const deps: RunDeps = {
    install: async d => {
      calls.install.push(d)
      await o.onInstall?.(d)
      const ok = typeof o.install === 'function' ? o.install(d) : o.install !== false
      return ok ? { ok: true, detail: '' } : { ok: false, detail: 'lockfile broken' }
    },
    check: async d => { calls.check.push({ dir: d, liveHead: await head() }); await o.onCheck?.(d); return o.check ?? null },
    daemon: async () => control,
    runningBots: async () => o.bots ?? [],
    vendored: async () => { calls.vendored++; return ['vendored'] },
    out: l => out.push(l),
    log: l => out.push(l),
    tmpRoot,
  }
  return { calls, out, deps }
}

const run = (deps: RunDeps, o: Partial<RunOpts> = {}) => runUpdate({ dir, home, ...o }, deps)
const branchOf = async () => (await execCapture(['git', '-C', dir, 'symbolic-ref', '-q', '--short', 'HEAD'])).stdout || null
/** A pid that is not running any more. */
async function deadPid(): Promise<number> {
  const p = Bun.spawn(['true'])
  await p.exited
  return p.pid
}

describe('already up to date', () => {
  test('says so, exits 0, changes nothing, and logs the run', async () => {
    const before = await head()
    const f = fakes()
    const told: unknown[] = []
    expect(await run({ ...f.deps, recorded: o => { told.push(o) } })).toBe(EXIT.ok)
    expect(told).toEqual(['up-to-date']) // so `update` asks Claude Code nothing
    expect(f.out.join('\n')).toContain('Already up to date')
    expect(await head()).toBe(before)
    expect(f.calls).toEqual({ install: [], check: [], restart: 0, healthy: [], vendored: 0 })
    expect(await readFile(updateFiles(home).history, 'utf8')).toContain('result=up-to-date')
    expect(readUpdateState(home)?.outcome).toBe('up-to-date')
    expect(updateLockHolder(home)).toBeNull() // released
  })

  test('--check exits 0 too', async () => {
    const f = fakes()
    expect(await run(f.deps, { check: true })).toBe(EXIT.ok)
    expect(f.out.join('\n')).toContain('No update available.')
  })
})

describe('pre-checks refuse and change nothing', () => {
  test('not a git checkout', async () => {
    const plain = join(base, 'plain')
    await mkdir(plain)
    const f = fakes()
    expect(await runUpdate({ dir: plain, home }, f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('no git history')
    // A plain message: the page shows it as is, so no path.
    expect(f.out.find(l => l.includes('Not updating'))).not.toContain(plain)
  })

  test('uncommitted changes to a tracked file', async () => {
    await release('src.ts', 'export const v = 2\n')
    await writeFile(join(dir, 'src.ts'), 'local edit\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toMatch(/uncommitted changes to 1 tracked file \(src\.ts\)/)
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('local edit\n')
    expect(f.calls.restart).toBe(0)
    expect(readUpdateState(home)?.outcome).toBe('blocked')
  })

  test('an untracked file elsewhere is not in the way', async () => {
    await release('src.ts', 'export const v = 2\n')
    await writeFile(join(dir, 'notes.txt'), 'mine\n')
    expect(await run(fakes().deps)).toBe(EXIT.ok)
    expect(await readFile(join(dir, 'notes.txt'), 'utf8')).toBe('mine\n')
  })

  test('an untracked file where the update adds one', async () => {
    await release('new.ts', 'theirs\n')
    await writeFile(join(dir, 'new.ts'), 'mine\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('already exists here, untracked or ignored')
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'new.ts'), 'utf8')).toBe('mine\n')
  })

  test('an IGNORED file where the update adds one (git would overwrite it silently)', async () => {
    await writeFile(join(dir, '.git', 'info', 'exclude'), 'secret.env\n')
    await writeFile(join(dir, 'secret.env'), 'TOKEN=mine\n')
    await release('secret.env', 'TOKEN=example\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('secret.env')
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'secret.env'), 'utf8')).toBe('TOKEN=mine\n')
  })

  test('names git would quote (non-ASCII, quotes) are still seen', async () => {
    await writeFile(join(dir, '.git', 'info', 'exclude'), '*.env\n')
    await writeFile(join(dir, 'clé "prod".env'), 'TOKEN=mine\n')
    await release('clé "prod".env', 'TOKEN=example\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('clé "prod".env')
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'clé "prod".env'), 'utf8')).toBe('TOKEN=mine\n')
  })

  test('a skip-worktree file with a name git would quote', async () => {
    await writeFile(join(upstream, 'réglages.ts'), '1\n')
    await git(upstream, 'add', '-A')
    await git(upstream, 'commit', '-qm', 'r')
    await git(upstream, 'push', '-q', 'origin', 'main')
    await git(dir, 'pull', '-q', '--ff-only')
    await git(dir, 'update-index', '--skip-worktree', 'réglages.ts')
    await writeFile(join(dir, 'réglages.ts'), 'hidden local edit\n')
    await release('réglages.ts', '2\n')
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('skip-worktree')
    expect(await readFile(join(dir, 'réglages.ts'), 'utf8')).toBe('hidden local edit\n')
  })

  test('a git error comparing the dependency files counts as changed (the install runs)', async () => {
    await release('src.ts', 'export const v = 2\n')
    const exec: Exec = (cmd, o) => cmd.includes('diff') && cmd.includes('--quiet') ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: oops' }) : execCapture(cmd, o)
    const r = await planUpdate(dir, { exec })
    expect(r.kind).toBe('plan')
    if (r.kind === 'plan') expect(r.plan.depsChanged).toBe(true)
  })

  test('a skip-worktree file the update changes', async () => {
    await git(dir, 'update-index', '--skip-worktree', 'src.ts')
    await writeFile(join(dir, 'src.ts'), 'hidden local edit\n')
    await release('src.ts', 'export const v = 2\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('skip-worktree')
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('hidden local edit\n')
  })

  test('local commits the remote does not have', async () => {
    await release('src.ts', 'export const v = 2\n')
    await writeFile(join(dir, 'local.ts'), 'x\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-qm', 'local work')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('1 commit on main is not on origin')
    expect(await head()).toBe(before)
  })

  test('a failed unpushed-commit count refuses (it does not count as none)', async () => {
    await release('src.ts', 'export const v = 2\n')
    const exec: Exec = (cmd, o) => cmd.includes('rev-list') && cmd.includes('--not') ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: bad object' }) : execCapture(cmd, o)
    const r = await planUpdate(dir, { exec })
    expect(r.kind).toBe('blocked')
    if (r.kind === 'blocked') expect(r.reason).toContain('git rev-list failed')
  })

  test('a detached HEAD that is not on the remote', async () => {
    await git(dir, 'checkout', '-q', '--detach')
    await writeFile(join(dir, 'local.ts'), 'x\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-qm', 'orphan work')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('not on origin')
    expect(await head()).toBe(before)
  })

  test('plain update never reads stdin', async () => {
    const tip = await release('src.ts', 'export const v = 2\n')
    const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!
    Object.defineProperty(process, 'stdin', {
      configurable: true,
      get() { throw new Error('update accessed stdin') },
    })
    try {
      const f = fakes()
      expect(await run(f.deps)).toBe(EXIT.ok)
      expect(f.out.join('\n')).not.toContain('[y/N]')
      expect(await head()).toBe(tip)
    } finally {
      Object.defineProperty(process, 'stdin', stdin)
    }
  })

  test('the commit the dashboard showed is no longer what would be installed', async () => {
    const shown = await release('src.ts', 'export const v = 2\n')
    await release('src.ts', 'export const v = 3\n')
    const before = await head()
    const f = fakes()
    expect(await run(f.deps, { expect: shown.slice(0, 7) })).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain(`the update offered was ${shown.slice(0, 7)}`)
    expect(await head()).toBe(before)
    expect(f.calls.check).toEqual([])
  })

  test('the commit the dashboard showed: updates', async () => {
    const shown = await release('src.ts', 'export const v = 2\n')
    expect(await run(fakes().deps, { expect: shown })).toBe(EXIT.ok)
    expect(await head()).toBe(shown)
  })

  test('git reads take no optional locks', async () => {
    await release('src.ts', 'export const v = 2\n')
    const calls: string[][] = []
    await planUpdate(dir, { exec: (cmd, o) => { calls.push(cmd); return execCapture(cmd, o) } })
    const reads = calls.filter(c => !c.includes('fetch'))
    expect(reads.length).toBeGreaterThan(5)
    for (const c of reads) expect(c.slice(0, 2)).toEqual(['git', '--no-optional-locks'])
  })
})

/** Runs `fn` with the lock's backoff on a fake clock; the waits it asked for, in ms. */
async function backoffs(fn: () => unknown): Promise<number[]> {
  const real = lockBackoff.sleep
  const waits: number[] = []
  lockBackoff.sleep = ms => void waits.push(ms)
  try {
    await fn()
  } finally {
    lockBackoff.sleep = real
  }
  return waits
}
const BACKOFF = [50, 100, 200, 400, 800] // between six tries, about 1.5s in all

describe('one at a time', () => {
  test('a running update holds the lock: another is refused', async () => {
    await release('src.ts', 'export const v = 2\n')
    expect(acquireUpdateLock(home, { id: 'other', pid: process.pid, at: new Date().toISOString() })).toEqual({ ok: true })
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('another update is running')
    expect(await head()).toBe(before)
    expect(updateLockHolder(home)?.id).toBe('other') // not taken from it
  })

  test('the refusal names the pid, says how to end a hung run, and prints the restore its record holds', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const lockFile = updateFiles(home).lock
    expect(acquireUpdateLock(home, lockHolderMe('hung')).ok).toBe(true)
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    let said = f.out.join('\n')
    expect(said).toContain(`another update is running: pid ${process.pid}`)
    expect(said).toContain(`Its lock is ${lockFile}.`)
    expect(said).toContain(`a SIGTERM only stops it between steps, so end it with \`kill -9 ${process.pid}\``)
    expect(said).toContain('then run `seeyourai update` again')
    expect(said).not.toContain('if nothing is running, delete it')
    // The holder's record says how to put the checkout back: printed.
    const restore = `git -C "${dir}" reset --keep ${before}`
    await writeUpdateState(home, { id: 'hung', pid: process.pid, state: 'running', startedAt: new Date().toISOString(), dir, restore })
    const g = fakes()
    expect(await run(g.deps)).toBe(EXIT.error)
    said = g.out.join('\n')
    expect(said).toContain(`end it with \`kill -9 ${process.pid}\`, then put the checkout back with: ${restore}`)
    expect(readUpdateState(home)?.restore).toBe(restore) // the holder's record is not overwritten
  })

  test("a dashboard hand-off is not offered up for kill -9 (its pid is the dashboard's)", () => {
    const h = { ...lockHolderMe('handed'), handoff: true }
    const msg = lockedOut(h, '/x/update.lock', null)
    expect(msg).toContain('the dashboard is starting an update')
    expect(msg).not.toContain('kill -9')
  })

  test('two concurrent runs: exactly one applies the update', async () => {
    const tip = await release('src.ts', 'export const v = 2\n')
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const a = fakes({ onCheck: async () => { started.resolve(); await finish.promise } })
    const b = fakes()
    const ra = run(a.deps)
    await Promise.race([started.promise, ra])
    const rb = run(b.deps)
    await rb.finally(finish.resolve)
    const codes = await Promise.all([ra, rb])
    expect([...codes].sort()).toEqual([EXIT.ok, EXIT.error])
    const said = [...a.out, ...b.out].join('\n')
    expect(said).toContain('another update is running')
    expect(said).toContain(`Its lock is ${updateFiles(home).lock}`)
    expect(a.calls.restart + b.calls.restart).toBe(1)
    expect(await head()).toBe(tip)
    expect(readUpdateState(home)?.outcome).toBe('updated') // the loser did not overwrite the winner's record
  })

  test('the checkout moved during planning: refused before applying', async () => {
    const first = await release('src.ts', 'export const v = 2\n')
    const f = fakes()
    const exec: Exec = async (cmd, opts) => {
      const result = await execCapture(cmd, opts)
      if (cmd.includes('package.json')) await git(dir, 'merge', '-q', '--ff-only', first)
      return result
    }
    expect(await run({ ...f.deps, exec })).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain(`moved to ${first.slice(0, 7)} since it was checked`)
    expect(f.calls.restart).toBe(0)
    expect(await head()).toBe(first)
  })

  test("a dashboard hand-off is let go at once when its run stops before updating", async () => {
    const shown = await release('src.ts', 'export const v = 2\n')
    await release('src.ts', 'export const v = 3\n')
    expect(acquireUpdateLock(home, { id: 'handed', pid: process.pid, at: new Date().toISOString(), handoff: true }).ok).toBe(true)
    expect(await run(fakes().deps, { runId: 'handed', expect: shown })).toBe(EXIT.error)
    expect(existsSync(updateFiles(home).lock)).toBe(false)
    expect(readUpdateState(home)).toMatchObject({ id: 'handed', outcome: 'blocked', dir })
  })

  test('two homes, one checkout: the checkout has its own lock', async () => {
    await release('src.ts', 'export const v = 2\n')
    const otherHome = join(base, 'home2')
    const held = takeUpdateLocks(otherHome, dir, lockHolderMe('other-home'))
    expect(held.ok).toBe(true)
    const lockFile = join(realpathSync(dir), '.git', 'seeyourai-update.lock')
    expect(existsSync(lockFile)).toBe(true)
    const before = await head()
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain(`Its lock is ${lockFile}`)
    expect(await head()).toBe(before)
    expect(updateLockHolder(home)).toBeNull() // the home's lock was not kept either
    if (held.ok) held.release()
    expect(existsSync(lockFile)).toBe(false)
    expect(await run(fakes().deps)).toBe(EXIT.ok)
  })

  test('the lock file is created exclusively', () => {
    expect(acquireUpdateLock(home, { id: 'a', pid: process.pid, at: new Date().toISOString() }).ok).toBe(true)
    const second = acquireUpdateLock(home, { id: 'b', pid: process.pid, at: new Date().toISOString() })
    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.holder?.id).toBe('a')
    releaseUpdateLock(home, 'b') // not b's: stays
    expect(updateLockHolder(home)?.id).toBe('a')
    releaseUpdateLock(home, 'a')
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  })

  needs('ps').test('a lock whose pid now belongs to another process (a reboot) is stale', () => {
    expect(acquireUpdateLock(home, { id: 'before-reboot', pid: process.pid, at: new Date().toISOString(), started: 946684800 }).ok).toBe(true) // 2000-01-01
    expect(updateLockHolder(home)).toBeNull()
    expect(acquireUpdateLock(home, lockHolderMe('after')).ok).toBe(true)
    expect(updateLockHolder(home)?.id).toBe('after') // its own start time matches
  })

  test('a lock not refreshed for LOCK_MAX_MS is stale when its holder cannot be told from another process', () => {
    const at = new Date(Date.now() - LOCK_MAX_MS - 1000).toISOString()
    expect(acquireUpdateLock(home, { ...lockHolderMe('ancient'), at, started: null }).ok).toBe(true)
    expect(updateLockHolder(home)).toBeNull()
    expect(acquireUpdateLock(home, lockHolderMe('next')).ok).toBe(true)
  })

  needs('ps').test('a holder proven to be the same process counts however long ago it last refreshed the lock', () => {
    const at = new Date(Date.now() - LOCK_MAX_MS - 60 * 60_000).toISOString()
    expect(acquireUpdateLock(home, { ...lockHolderMe('slow'), at }).ok).toBe(true)
    expect(updateLockHolder(home)?.id).toBe('slow')
    expect(acquireUpdateLock(home, lockHolderMe('next')).ok).toBe(false)
  })

  test('a running update refreshes both its locks between its steps', async () => {
    await release('src.ts', 'export const v = 2\n')
    const files = [updateFiles(home).lock, checkoutLockFile(dir)!]
    const at = () => files.map(f => Date.parse((JSON.parse(readFileSync(f, 'utf8')) as UpdateLock).at))
    const seen: number[][] = []
    const f = fakes({ onCheck: async () => { seen.push(at()); setSystemTime(Date.now() + 1000) }, onRestart: async () => { seen.push(at()) } })
    try {
      expect(await run(f.deps)).toBe(EXIT.ok)
    } finally {
      setSystemTime()
    }
    expect(seen).toHaveLength(2)
    expect(seen[1]![0]!).toBeGreaterThan(seen[0]![0]!)
    expect(seen[1]![1]!).toBeGreaterThan(seen[0]![1]!)
  })

  test('a stale lock another run is already clearing is left to it, and the refusal says so', async () => {
    expect(acquireUpdateLock(home, { id: 'gone', pid: await deadPid(), at: new Date().toISOString() }).ok).toBe(true)
    const brk = `${updateFiles(home).lock}.break`
    await writeFile(brk, '1\n')
    let r = { ok: true } as ReturnType<typeof acquireUpdateLock>
    expect(await backoffs(() => { r = acquireUpdateLock(home, lockHolderMe('me')) })).toEqual(BACKOFF)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.holder).toBeNull() // not the dead run, as if it were running
      expect(r.why).toContain(`${updateFiles(home).lock}.break`)
    }
    expect(readFileSync(updateFiles(home).lock, 'utf8')).toContain('"gone"') // not cleared under it
    await release('src.ts', 'export const v = 2\n')
    const f = fakes()
    expect(await backoffs(async () => expect(await run(f.deps)).toBe(EXIT.error))).toEqual(BACKOFF)
    expect(f.out.join('\n')).toContain('another run was changing')
    expect(f.out.join('\n')).not.toContain('another update is running')
    const old = new Date(Date.now() - 60_000)
    utimesSync(brk, old, old) // its clearer died
    expect(acquireUpdateLock(home, lockHolderMe('me')).ok).toBe(true) // the leftover is cleared and the lock taken, in one go
    expect(existsSync(brk)).toBe(false)
  })

  test('a lock another run is changing this moment: waits a little and gets it', async () => {
    expect(acquireUpdateLock(home, { id: 'gone', pid: await deadPid(), at: new Date().toISOString() }).ok).toBe(true)
    const brk = `${updateFiles(home).lock}.break`
    await writeFile(brk, '1\n')
    const sleep = lockBackoff.sleep
    lockBackoff.sleep = () => rmSync(brk, { force: true }) // the other run finishes
    try {
      expect(acquireUpdateLock(home, lockHolderMe('me')).ok).toBe(true)
    } finally {
      lockBackoff.sleep = sleep
    }
    expect(updateLockHolder(home)?.id).toBe('me')
  })

  test('a failure taking the checkout lock lets the home lock go', () => {
    const gitDir = join(dir, '.git')
    chmodSync(gitDir, 0o500) // the checkout's lock cannot be written
    try {
      expect(() => takeUpdateLocks(home, dir, lockHolderMe('x'))).toThrow()
    } finally {
      chmodSync(gitDir, 0o755)
    }
    expect(existsSync(updateFiles(home).lock)).toBe(false)
    expect(takeUpdateLocks(home, dir, lockHolderMe('y')).ok).toBe(true)
  })

  test("the dashboard's job takes its hand-off over before it fetches (a slow fetch must not outlast the hand-off)", async () => {
    await release('src.ts', 'export const v = 2\n')
    expect(takeUpdateLocks(home, dir, lockHolderMe('handed', { handoff: true })).ok).toBe(true)
    let during: UpdateLock | null | undefined
    const f = fakes()
    f.deps.exec = async (cmd, o) => {
      if (cmd.includes('fetch')) during = updateHolder(home, dir, Date.now() + HANDOFF_MS + 60_000)
      return execCapture(cmd, o)
    }
    expect(await run(f.deps, { runId: 'handed' })).toBe(EXIT.ok)
    expect(during).toMatchObject({ id: 'handed', pid: process.pid })
    expect(during?.handoff).toBeUndefined()
  })

  test("a dead holder's lock is cleared", async () => {
    await release('src.ts', 'export const v = 2\n')
    expect(acquireUpdateLock(home, { id: 'gone', pid: await deadPid(), at: new Date().toISOString() }).ok).toBe(true)
    expect(updateLockHolder(home)).toBeNull()
    expect(await run(fakes().deps)).toBe(EXIT.ok)
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  })

  test("the dashboard's hand-off: the run with that id takes it over, any other is refused", async () => {
    await release('src.ts', 'export const v = 2\n')
    expect(acquireUpdateLock(home, { id: 'handed', pid: process.pid, at: new Date().toISOString(), handoff: true }).ok).toBe(true)
    expect(await run(fakes().deps, { runId: 'someone-else' })).toBe(EXIT.error)
    expect(await run(fakes().deps, { runId: 'handed' })).toBe(EXIT.ok)
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  })

  test('a hand-off nobody picked up stops counting after a while', () => {
    const at = new Date(Date.now() - HANDOFF_MS - 1000).toISOString()
    expect(acquireUpdateLock(home, { id: 'never-started', pid: process.pid, at, handoff: true }).ok).toBe(true)
    expect(updateLockHolder(home)).toBeNull()
    expect(acquireUpdateLock(home, { id: 'next', pid: process.pid, at: new Date().toISOString() }).ok).toBe(true)
  })

  test('an unreadable lock is cleared only once it is not fresh', async () => {
    await mkdir(updateFiles(home).dir, { recursive: true })
    await writeFile(updateFiles(home).lock, '')
    expect(await backoffs(() => expect(acquireUpdateLock(home, { id: 'x', pid: process.pid, at: new Date().toISOString() }).ok).toBe(false))).toEqual(BACKOFF)
    const old = new Date(Date.now() - 60_000)
    utimesSync(updateFiles(home).lock, old, old)
    expect(acquireUpdateLock(home, { id: 'x', pid: process.pid, at: new Date().toISOString() }).ok).toBe(true)
  })
})

describe("the holder's start time", () => {
  const SRC = join(import.meta.dir, '..', 'src', 'update', 'lock.ts')
  const START = join(import.meta.dir, '..', 'src', 'service', 'process-start.ts')

  test('a lock written in one time zone and language is live when read in another (the job vs the dashboard)', async () => {
    // As in production: the dashboard (one environment) writes or reads the lock, the launchd job
    // (no TZ at all) the other way round. Both name the same live holder: this test's process.
    const script = join(base, 'lock.ts')
    await writeFile(script, [
      `import { takeUpdateLocks, updateLockHolder } from ${JSON.stringify(SRC)}`,
      `import { processStart } from ${JSON.stringify(START)}`,
      'const [mode, home, pid] = process.argv.slice(2)',
      "if (mode === 'write') console.log(JSON.stringify({ ok: takeUpdateLocks(home, home, { id: 'job', pid: Number(pid), at: new Date().toISOString(), started: processStart(Number(pid)) }).ok }))",
      "else console.log(JSON.stringify({ holder: updateLockHolder(home)?.id ?? null, started: processStart(Number(pid)) }))",
    ].join('\n'))
    const inEnv = async (env: Record<string, string>, mode: string) => {
      const p = Bun.spawn([process.execPath, script, mode, home, String(process.pid)], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/', ...env }, stdout: 'pipe', stderr: 'pipe' })
      const out = await new Response(p.stdout).text()
      expect(await p.exited).toBe(0)
      return JSON.parse(out) as Record<string, unknown>
    }
    expect(await inEnv({ TZ: 'Pacific/Kiritimati' }, 'write')).toEqual({ ok: true })
    const lock = JSON.parse(readFileSync(updateFiles(home).lock, 'utf8')) as UpdateLock
    expect(lock.started).toBe(processStart(process.pid)) // read, and the same as here
    for (const env of [{ TZ: 'America/Adak' }, {}, { TZ: 'Asia/Kolkata', LC_ALL: 'fr_FR.UTF-8', LANG: 'fr_FR.UTF-8' }] as Record<string, string>[]) {
      expect(await inEnv(env, 'read')).toEqual({ holder: 'job', started: lock.started })
    }
  })

  test('two readings a second or two apart are the same process; further apart are not', () => {
    const l: UpdateLock = { id: 'x', pid: 1234, at: new Date().toISOString(), started: 1_764_650_000 }
    const at = (s: number) => lockLive(l, Date.now(), () => true, () => s, startSlack('darwin'))
    expect(at(1_764_650_000)).toBe(true)
    expect(at(1_764_650_000 + START_SLACK_S)).toBe(true)
    expect(at(1_764_650_000 - 1.5)).toBe(true)
    expect(at(1_764_650_000 + START_SLACK_S + 1)).toBe(false)
    // Linux: btime moves with a clock step or a VM resume, so a wider slack, and still a limit.
    expect(startSlack('linux')).toBe(START_SLACK_LINUX_S)
    expect(startSlack('darwin')).toBe(START_SLACK_S)
    const onLinux = (s: number) => lockLive(l, Date.now(), () => true, () => s, startSlack('linux'))
    expect(onLinux(1_764_650_000 + 30)).toBe(true) // an NTP step of half a minute
    expect(onLinux(1_764_650_000 - 59)).toBe(true)
    expect(onLinux(1_764_650_000 + START_SLACK_LINUX_S + 1)).toBe(false)
    // Cannot be read now: the lock's age decides.
    expect(lockLive(l, Date.now(), () => true, () => null)).toBe(true)
    expect(lockLive(l, Date.now() + LOCK_MAX_MS + 1000, () => true, () => null)).toBe(false)
  })

  needs('ps').test('ps lstart in UTC and the C locale, to seconds since the epoch', () => {
    expect(parseLstartUtc('Tue Dec  2 04:15:03 2026')).toBe(Date.UTC(2026, 11, 2, 4, 15, 3) / 1000)
    expect(parseLstartUtc('Sun Mar 1 9:05:00 2026')).toBe(Date.UTC(2026, 2, 1, 9, 5, 0) / 1000)
    expect(parseLstartUtc('mar.  2 déc. 04:15:03 2026')).toBeNull()
    expect(parseLstartUtc('')).toBeNull()
    expect(processStart(4242, { platform: 'darwin', ps: () => 'Tue Dec  2 04:15:03 2026' })).toBe(Date.UTC(2026, 11, 2, 4, 15, 3) / 1000)
    expect(processStart(4242, { platform: 'darwin', ps: () => null })).toBeNull()
    const me = processStart(process.pid)
    expect(me).not.toBeNull()
    expect(Math.abs(me! - Date.now() / 1000)).toBeLessThan(24 * 3600 * 365) // a real time, this side of the epoch
  })

  test('Linux: /proc/<pid>/stat field 22 (ticks after boot) plus btime, whatever the name holds', () => {
    // Field 2 has spaces and parentheses; fields 3-21 are filler; 22 is the start in ticks.
    const stat = `4242 (a ) b (c) S ${Array.from({ length: 18 }, (_, i) => i + 4).join(' ')} 123456 99 98 97\n`
    const files: Record<string, string> = { '/proc/4242/stat': stat, '/proc/stat': 'cpu  1 2 3\nbtime 1764650000\nprocesses 9\n' }
    const read = (p: string) => { const f = files[p]; if (f === undefined) throw new Error(`ENOENT ${p}`); return f }
    expect(processStart(4242, { platform: 'linux', readFile: read, hz: () => 100, ps: () => { throw new Error('ps is not used on Linux') } })).toBeCloseTo(1764650000 + 1234.56, 5)
    expect(processStart(4243, { platform: 'linux', readFile: read, hz: () => 100 })).toBeNull() // no such process
  })
})

/** Signals as the run sees them: `send` is what SIGINT/SIGTERM would do. */
function signals() {
  const s = { hooked: 0, unhooked: 0, stop: null as ((sig: string) => void) | null, send: (sig: string) => { s.stop?.(sig) } }
  const onSignal = (fn: (sig: string) => void) => { s.hooked++; s.stop = fn; return () => { s.unhooked++; s.stop = null } }
  return { s, onSignal }
}

describe('stopped part way (Ctrl-C, launchctl bootout, systemctl stop)', () => {
  test('while the new code is checked: stops, nothing changed', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const { s, onSignal } = signals()
    const f = fakes({ onCheck: async () => s.send('SIGINT') })
    expect(await run({ ...f.deps, onSignal })).toBe(EXIT.error)
    expect(await head()).toBe(before)
    expect(f.calls.restart).toBe(0)
    expect(f.out.join('\n')).toContain('stopped (SIGINT) before anything was changed')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'failed', state: 'done' })
    expect([s.hooked, s.unhooked]).toEqual([1, 1])
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  })

  test('after the move, during the install here: the old code is put back before it exits', async () => {
    const before = await head()
    await writeFile(join(upstream, 'bun.lock'), 'new deps\n')
    await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    const { s, onSignal } = signals()
    const f = fakes({ onInstall: async d => { if (d === dir) s.send('SIGTERM') } })
    expect(await run({ ...f.deps, onSignal })).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(await branchOf()).toBe('main')
    expect(f.calls.restart).toBe(0) // never restarted on the new code, so not again
    expect(f.calls.install.filter(d => d === dir)).toHaveLength(2) // the new dependencies, then the old ones back
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rolled-back', restored: true, reason: 'stopped (SIGTERM)' })
    expect(f.out.join('\n')).toContain('SIGTERM: stopping')
  })

  test('while waiting for the restarted dashboard: does not wait it out, rolls back and restarts the old code', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const { s, onSignal } = signals()
    const f = fakes({
      onHealthy: async n => {
        if (n !== 1) return
        s.send('SIGTERM')
        s.send('SIGTERM') // a second one changes nothing
        await new Promise(() => {}) // the first health check never answers
      },
    })
    expect(await run({ ...f.deps, onSignal })).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(f.calls.restart).toBe(2)
    expect(f.calls.healthy.map(h => ('sha' in h ? h.sha : null))).toEqual([await git(upstream, 'rev-parse', 'HEAD'), before])
    expect(f.out.join('\n')).toContain('still putting the old code back')
  })

  test('a real SIGTERM to a running update: it rolls back and exits 2, it is not just killed', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const SRC = join(import.meta.dir, '..', 'src', 'update', 'update.ts')
    const script = join(base, 'run.ts')
    await writeFile(script, [
      `import { runUpdate } from ${JSON.stringify(SRC)}`,
      'const [dir, home, tmpRoot] = process.argv.slice(2)',
      'process.stdin.resume()',
      'let n = 0',
      'const code = await runUpdate({ dir, home }, {',
      "  install: async () => ({ ok: true, detail: '' }),",
      '  check: async () => null,',
      "  daemon: async () => ({ service: true, describe: 'fake', status: async () => ({ pid: 1, sha: null }), restart: async () => {},",
      "    healthy: async () => { if (++n === 1) { console.log('waiting-for-health'); return new Promise(() => {}) } return { ok: true, pid: 2 } } }),",
      '  runningBots: async () => [], vendored: async () => [], out: l => console.log(l), log: l => console.log(l), tmpRoot,',
      '})',
      'process.exit(code)',
    ].join('\n'))
    const p = Bun.spawn([process.execPath, script, dir, home, tmpRoot], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', timeout: 15_000, killSignal: 'SIGKILL' })
    const reader = p.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let out = ''
    try {
      while (!out.includes('waiting-for-health')) {
        const chunk = await reader.read()
        if (chunk.done) throw new Error('update exited before its health check')
        out += chunk.value
      }
      p.kill('SIGTERM')
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) out += chunk.value
      expect(await p.exited).toBe(EXIT.rolledBack)
    } finally {
      p.kill('SIGKILL')
      await p.exited
    }
    expect(out).toContain('SIGTERM: stopping')
    expect(await head()).toBe(before)
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rolled-back', restored: true, reason: 'stopped (SIGTERM)' })
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  }, 30_000)

  test('killed outright: the record it leaves says how to put the checkout back, and the next run says it', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    let during: UpdateState | null = null
    const f = fakes({ onRestart: async () => { during = readUpdateState(home) } })
    expect(await run(f.deps)).toBe(EXIT.ok)
    const hint = `git -C "${dir}" reset --keep ${before}`
    expect(during!).toMatchObject({ state: 'running', restore: hint })
    expect(readUpdateState(home)?.restore).toBeUndefined() // finished: no longer said
    // As a SIGKILL would leave it: still "running", nothing holds the lock.
    await writeUpdateState(home, during!)
    const g = fakes()
    expect(await run(g.deps)).toBe(EXIT.ok) // up to date
    expect(g.out.join('\n')).toContain('was ended part way')
    expect(g.out.join('\n')).toContain(hint)
  })
})

describe('--check', () => {
  test('reports a new remote commit without updating refs, source files or state', async () => {
    const before = await head()
    const refs = await git(dir, 'show-ref')
    const fetchHead = join(dir, '.git', 'FETCH_HEAD')
    const tip = await release('src.ts', 'export const v = 2\n')
    const f = fakes()
    expect(await run(f.deps, { check: true })).toBe(EXIT.ok)
    expect(f.out).toEqual([`Current: ${before.slice(0, 7)}. Latest: ${tip.slice(0, 7)} (main). Update available.`])
    expect(await head()).toBe(before)
    expect(await git(dir, 'show-ref')).toBe(refs)
    expect(existsSync(fetchHead)).toBe(false)
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('export const v = 1\n')
    expect(f.calls.check).toEqual([])
    expect(f.calls.restart).toBe(0)
    expect(existsSync(home)).toBe(false)
  })

  test('--latest checks the latest stable tag, including an annotated tag', async () => {
    const before = await head()
    const stable = await release('src.ts', 'export const v = 2\n')
    await git(upstream, 'tag', '-am', 'stable', 'v2026.12.1')
    await release('src.ts', 'export const v = 3\n')
    await git(upstream, 'tag', 'v2026.12.2-beta.1')
    await git(upstream, 'push', '-q', '--tags')
    const f = fakes()
    expect(await run(f.deps, { check: true, ref: 'latest' })).toBe(EXIT.ok)
    expect(f.out).toEqual([`Current: ${before.slice(0, 7)}. Latest: ${stable.slice(0, 7)} (v2026.12.1). Update available.`])
    expect(await git(dir, 'tag', '--list')).toBe('')
  })
})

describe('updating', () => {
  test('checks the new code in a temporary worktree BEFORE this checkout moves', async () => {
    const before = await head()
    const tip = await release('src.ts', 'export const v = 2\n')
    let seen = ''
    const f = fakes({ bots: ['alpha'], onCheck: async d => { seen = await readFile(join(d, 'src.ts'), 'utf8') } })
    expect(await run(f.deps)).toBe(EXIT.ok)
    expect(f.calls.check).toHaveLength(1)
    const c = f.calls.check[0]!
    expect(c.dir).not.toBe(dir)
    expect(c.dir.startsWith(tmpRoot)).toBe(true)
    expect(c.liveHead).toBe(before) // the live checkout had not moved yet
    expect(seen).toBe('export const v = 2\n') // the worktree had the new code
    expect(readdirSync(tmpRoot)).toEqual([]) // and is gone
    expect((await git(dir, 'worktree', 'list', '--porcelain')).match(/^worktree /gm)).toHaveLength(1)
    expect(await head()).toBe(tip)
    expect(await branchOf()).toBe('main')
    expect(f.calls).toMatchObject({ install: [], restart: 1 })
    expect(f.calls.healthy).toEqual([{ sha: tip, notPid: 111, strict: true }])
    const said = f.out.join('\n')
    expect(said).toContain('Updated:')
    expect(said).toContain('alpha')
    expect(said).toContain('seeyourai agent restart <agent>')
    expect(await readFile(updateFiles(home).history, 'utf8')).toContain('result=updated')
    expect(await readFile(updateFiles(home).output, 'utf8')).toContain('Updated:')
  })

  test('same dependencies: the worktree borrows node_modules, and removing it leaves them', async () => {
    await mkdir(join(dir, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'live\n')
    await writeFile(join(dir, '.git', 'info', 'exclude'), 'node_modules\n')
    await release('src.ts', 'export const v = 2\n')
    let borrowed = ''
    const f = fakes({ onCheck: async d => { borrowed = await readFile(join(d, 'node_modules', 'pkg', 'index.js'), 'utf8') } })
    expect(await run(f.deps)).toBe(EXIT.ok)
    expect(borrowed).toBe('live\n')
    expect(await readFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('live\n')
    expect(readdirSync(tmpRoot)).toEqual([])
  })

  test('changed dependencies: installed in the worktree first, then here after the move', async () => {
    const tip = await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    const f = fakes()
    expect(await run(f.deps)).toBe(EXIT.ok)
    expect(await head()).toBe(tip)
    expect(f.calls.install).toHaveLength(2)
    expect(f.calls.install[0]!.startsWith(tmpRoot)).toBe(true)
    expect(f.calls.install[1]).toBe(dir)
  })

  test('not a service: updated, and told the dashboard was not restarted', async () => {
    const tip = await release('src.ts', 'export const v = 2\n')
    const f = fakes({ service: false })
    expect(await run(f.deps)).toBe(EXIT.ok)
    expect(await head()).toBe(tip)
    expect(f.out.join('\n')).toContain('The dashboard was not restarted, so it does not run the new code: not a service here')
  })

  test('a detached HEAD on the remote (an older update left one) gets back onto main', async () => {
    const old = await head()
    await git(dir, 'checkout', '-q', '--detach')
    const tip = await release('src.ts', 'export const v = 2\n')
    expect(await run(fakes().deps)).toBe(EXIT.ok)
    expect(await head()).toBe(tip)
    expect(await branchOf()).toBe('main')
    expect(old).not.toBe(tip)
  })

  test('--latest at a tag ahead, but not the upstream: checked out detached, main left where it was', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    await git(upstream, 'tag', 'v2031.1.1')
    const tagged = await release('src.ts', 'export const v = 3\n')
    await git(upstream, 'tag', 'v2031.1.2')
    await release('src.ts', 'export const v = 4\n')
    // Newer by git's -v:refname, but a beta and a tag that is not a release: both passed over.
    await git(upstream, 'tag', 'v2031.1.3-beta.1')
    await git(upstream, 'tag', 'v3000.1.1')
    await git(upstream, 'push', '-q', '--tags', 'origin')
    expect(await run(fakes().deps, { ref: 'latest' })).toBe(EXIT.ok)
    expect(await head()).toBe(tagged)
    expect(await branchOf()).toBeNull()
    expect(await git(dir, 'rev-parse', 'main')).toBe(before)
  })

  test('an explicit ref that IS the upstream fast-forwards the branch', async () => {
    const tip = await release('src.ts', 'export const v = 2\n')
    expect(await run(fakes().deps, { ref: 'main' })).toBe(EXIT.ok)
    expect(await head()).toBe(tip)
    expect(await branchOf()).toBe('main')
  })

  test('--latest older than HEAD is a downgrade: refused without --force', async () => {
    await git(upstream, 'tag', 'v2031.1.1')
    const tip = await release('src.ts', 'export const v = 2\n')
    await git(upstream, 'tag', 'v2031.1.2-beta.1') // at HEAD, but a beta: --latest is still v2031.1.1
    await git(upstream, 'push', '-q', '--tags', 'origin')
    await git(dir, 'pull', '-q', '--ff-only')
    expect(await head()).toBe(tip)
    const f = fakes()
    expect(await run(f.deps, { ref: 'latest' })).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('Pass --force to go back to it')
    expect(await head()).toBe(tip)
    const g = fakes()
    expect(await run(g.deps, { ref: 'latest', force: true })).toBe(EXIT.ok)
    expect(await head()).not.toBe(tip)
    expect(await branchOf()).toBeNull()
    expect(await git(dir, 'rev-parse', 'main')).toBe(tip)
  })
})

describe('the new code fails its checks: nothing changes', () => {
  test('worker revocation after the release check prevents the checkout move', async () => {
    const before = await head()
    const official = await release('src.ts', 'export const v = 2\n')
    let enrolled = true
    const f = fakes({ onCheck: async () => { enrolled = false } })
    const authorize = async () => {
      if (!enrolled) throw new Error('worker revoked')
    }
    expect(await run({ ...f.deps, authorize }, { ref: 'main', expect: official })).toBe(EXIT.error)
    expect(f.calls.check).toHaveLength(1)
    expect(f.calls.restart).toBe(0)
    expect(await head()).toBe(before)
    expect(f.out.join('\n')).toContain('worker update authorization failed')
  })

  test('an official commit pin refuses a checkout whose release tag points elsewhere', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    await git(upstream, 'tag', 'v2026.12.2')
    await git(upstream, 'push', '-q', '--tags', 'origin')
    const f = fakes()
    expect(await run(f.deps, { ref: 'v2026.12.2', expect: 'a'.repeat(40) })).toBe(EXIT.error)
    expect(f.calls.check).toHaveLength(0)
    expect(await head()).toBe(before)
  })

  test('a check failure: not updated, no restart, the checkout never moved', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const f = fakes({ check: 'the new CLI does not start' })
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(await head()).toBe(before)
    expect(f.calls.restart).toBe(0)
    expect(f.out.join('\n')).toContain('the new code failed its checks, so nothing was changed')
    expect(readUpdateState(home)?.outcome).toBe('failed')
    expect(readdirSync(tmpRoot)).toEqual([])
  })

  test('a failed install of the new dependencies: same', async () => {
    const before = await head()
    await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    const f = fakes({ install: false })
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(await head()).toBe(before)
    expect(f.calls.install).toHaveLength(1) // only in the worktree
    expect(f.calls.check).toEqual([])
  })

  test('an edit made to this checkout while the checks ran: refused, and the edit is kept', async () => {
    // The reviewer's case: with the checks run here, the rollback's reset --hard wiped this edit.
    await writeFile(join(upstream, 'local.ts'), 'orig\n')
    await git(upstream, 'add', '-A')
    await git(upstream, 'commit', '-qm', 'local.ts')
    await git(upstream, 'push', '-q', 'origin', 'main')
    await git(dir, 'pull', '-q', '--ff-only')
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const f = fakes({ onCheck: async () => { await writeFile(join(dir, 'local.ts'), 'SESSION EDIT\n') }, check: null })
    expect(await run(f.deps)).toBe(EXIT.error)
    expect(f.out.join('\n')).toContain('this checkout changed, so nothing was changed')
    expect(await readFile(join(dir, 'local.ts'), 'utf8')).toBe('SESSION EDIT\n')
    expect(await head()).toBe(before)
    expect(f.calls.restart).toBe(0)
  })
})

describe('rollback', () => {
  test('a failed health check puts the old code back and restarts it', async () => {
    const before = await head()
    const tip = await release('src.ts', 'export const v = 2\n')
    const f = fakes({ health: ['the dashboard answered from 1234567, not 89abcde', true] })
    expect(await run(f.deps)).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(await branchOf()).toBe('main')
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('export const v = 1\n')
    expect(f.calls.restart).toBe(2)
    expect(f.calls.healthy).toEqual([{ sha: tip, notPid: 111, strict: true }, { sha: before, notPid: null, strict: false }])
    const said = f.out.join('\n')
    expect(said).toContain('ROLLED BACK')
    expect(said).toContain('the checkout is back at')
    expect(said).toContain('not 89abcde')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rolled-back', restored: true })
    expect(await readFile(updateFiles(home).history, 'utf8')).toContain('result=rolled-back')
  })

  test('an edit made after the move, to a file the update does not touch, survives the rollback', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const f = fakes({ health: [false, true], onRestart: async () => { if (f.calls.restart === 1) await writeFile(join(dir, 'package.json'), '{"edited":true}\n') } })
    expect(await run(f.deps)).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{"edited":true}\n')
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('export const v = 1\n')
    expect(f.out.join('\n')).toContain('keeping local edits made meanwhile to package.json')
  })

  test('an edit made after the move, to a file the update changed: the rollback stops, keeps it, and says the checkout was NOT restored', async () => {
    const before = await head()
    const tip = await release('src.ts', 'export const v = 2\n')
    const f = fakes({ health: [false], onRestart: async () => { if (f.calls.restart === 1) await writeFile(join(dir, 'src.ts'), 'SESSION EDIT\n') } })
    expect(await run(f.deps)).toBe(EXIT.rollbackUnhealthy)
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toBe('SESSION EDIT\n')
    expect(await head()).toBe(tip)
    const said = f.out.join('\n')
    expect(said).toContain(`The checkout was NOT restored to ${before.slice(0, 7)}`)
    expect(said).toContain(`git -C "${dir}" reset --keep ${before}`)
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rollback-unhealthy', restored: false })
  })

  test('reinstalls the old dependencies when they had changed', async () => {
    const before = await head()
    await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    const f = fakes({ health: [false, true] })
    expect(await run(f.deps)).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(f.calls.install).toHaveLength(3) // worktree, here, here again for the old code
  })

  test('the old dependencies do not reinstall: rollback-unhealthy, checkout restored', async () => {
    const before = await head()
    await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    let n = 0
    const f = fakes({ install: () => ++n < 3, health: [false] })
    expect(await run(f.deps)).toBe(EXIT.rollbackUnhealthy)
    expect(await head()).toBe(before)
    const said = f.out.join('\n')
    expect(said).toContain(`The checkout WAS restored to ${before.slice(0, 7)}`)
    expect(said).toContain('bun install --frozen-lockfile')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rollback-unhealthy', restored: true })
  })

  test('the rollback is unhealthy too: says so plainly, with what to run', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const f = fakes({ health: [false, false] })
    expect(await run(f.deps)).toBe(EXIT.rollbackUnhealthy)
    expect(await head()).toBe(before)
    const said = f.out.join('\n')
    expect(said).toContain('DID NOT FULLY RECOVER')
    expect(said).toContain('The checkout WAS restored')
    expect(said).toContain('seeyourai daemon restart')
  })

  test('a failed restart rolls back', async () => {
    const before = await head()
    await release('src.ts', 'export const v = 2\n')
    const f = fakes({ restartThrows: true })
    expect(await run(f.deps)).toBe(EXIT.rollbackUnhealthy) // the restart on the old code is refused too
    expect(await head()).toBe(before)
    expect(f.out.join('\n')).toContain('kickstart refused')
  })

  test('a failed bun install here rolls back before any restart', async () => {
    const before = await head()
    await release('package.json', JSON.stringify({ name: 'x', private: true, version: '2' }))
    let n = 0
    const f = fakes({ install: () => ++n !== 2 }) // fine in the worktree, fails here, fine again for the old code
    expect(await run(f.deps)).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(f.calls.restart).toBe(0)
    expect(f.out.join('\n')).toContain('lockfile broken')
  })

  test('from a detached HEAD, a rollback leaves it detached where it was', async () => {
    const before = await head()
    await git(dir, 'checkout', '-q', '--detach')
    await release('src.ts', 'export const v = 2\n')
    expect(await run(fakes({ health: [false, true] }).deps)).toBe(EXIT.rolledBack)
    expect(await head()).toBe(before)
    expect(await branchOf()).toBeNull()
    expect(await git(dir, 'rev-parse', 'main')).toBe(before)
  })

  test("from a detached HEAD, when the rollback cannot finish, the hint puts the branch back too", async () => {
    const before = await head()
    await git(dir, 'checkout', '-q', '--detach')
    const tip = await release('src.ts', 'export const v = 2\n')
    const f = fakes({ health: [false], onRestart: async () => { if (f.calls.restart === 1) await writeFile(join(dir, 'src.ts'), 'SESSION EDIT\n') } })
    expect(await run(f.deps)).toBe(EXIT.rollbackUnhealthy)
    expect(await head()).toBe(tip)
    expect(f.out.join('\n')).toContain(`git -C "${dir}" checkout --detach ${before} && git -C "${dir}" branch --force main ${before}`)
  })
})

describe('planUpdate', () => {
  test('a vendored harness is handed to the old update', async () => {
    const sup = join(base, 'super')
    await execCapture(['git', 'init', '-q', '--initial-branch=main', sup])
    await ident(sup)
    await writeFile(join(sup, 'r'), 'r')
    await git(sup, 'add', '-A')
    await git(sup, 'commit', '-qm', 'init')
    expect((await execCapture(['git', '-C', sup, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', remote, 'harness'])).code).toBe(0)
    const r = await planUpdate(join(sup, 'harness'), { fetch: false })
    expect(r.kind).toBe('vendored')
    const f = fakes()
    expect(await runUpdate({ dir: join(sup, 'harness'), home }, f.deps)).toBe(EXIT.ok)
    expect(f.calls.vendored).toBe(1)
    const harness = join(sup, 'harness')
    const before = await git(harness, 'rev-parse', 'HEAD')
    const target = await release('src.ts', 'export const v = 2\n')
    const pinned = fakes()
    const pin = { dir: harness, home, ref: 'v2026.12.2' }
    await git(upstream, 'tag', '-f', pin.ref, target)
    await git(upstream, 'push', '-q', 'origin', `refs/tags/${pin.ref}`)
    expect(await runUpdate({ ...pin, expect: before }, pinned.deps)).not.toBe(EXIT.ok)
    expect(await git(harness, 'rev-parse', 'HEAD')).toBe(before)
    expect(await runUpdate({ ...pin, expect: target }, pinned.deps)).toBe(EXIT.ok)
    expect(await git(harness, 'rev-parse', 'HEAD')).toBe(target)
    expect(pinned.calls.vendored).toBe(0)
  })

  test('diverged from the remote is refused', async () => {
    const b = await release('src.ts', 'export const v = 2\n')
    await git(upstream, 'push', '-q', 'origin', 'main:keep') // B stays on the remote, on another branch
    await git(dir, 'pull', '-q', '--ff-only')
    expect(await head()).toBe(b)
    // The remote rewrote main: B is no longer under it.
    await git(upstream, 'reset', '-q', '--hard', 'HEAD~1')
    await writeFile(join(upstream, 'other.ts'), 'y\n')
    await git(upstream, 'add', '-A')
    await git(upstream, 'commit', '-qm', 'rewritten')
    await git(upstream, 'push', '-q', '-f', 'origin', 'main')
    const r = await planUpdate(dir)
    expect(r.kind).toBe('blocked')
    if (r.kind === 'blocked') expect(r.reason).toContain('diverged')
    expect(await head()).toBe(b)
  })
})

describe('the dashboard restart', () => {
  const uid = process.getuid!()
  const exec = (answers: Record<string, { code: number; stdout?: string }>, seen: string[][] = []) => async (cmd: string[]) => {
    seen.push(cmd)
    const key = cmd.slice(0, 3).join(' ')
    const a = answers[key] ?? answers[cmd.join(' ')] ?? { code: 1 }
    return { code: a.code, stdout: a.stdout ?? '', stderr: '' }
  }
  /** A harness checkout (as far as the service file is concerned) and a plist that runs it through a symlinked launcher. */
  async function service(o: { label?: string; via?: 'symlink' | 'direct' } = {}) {
    const checkout = join(base, 'served')
    await mkdir(join(checkout, 'bin'), { recursive: true })
    await mkdir(join(checkout, 'src'), { recursive: true })
    await writeFile(join(checkout, 'bin', 'seeyourai'), '#!/bin/sh\n')
    await writeFile(join(checkout, 'src', 'cli.ts'), '')
    await mkdir(join(base, 'userbin'), { recursive: true })
    const link = join(base, 'userbin', 'seeyourai')
    if (!existsSync(link)) await symlink(join(checkout, 'bin', 'seeyourai'), link)
    const runs = o.via === 'direct' ? join(checkout, 'bin', 'seeyourai') : link
    const plist = join(base, 'daemon.plist')
    await writeFile(plist, `<?xml version="1.0"?><plist version="1.0"><dict>
  <key>Label</key><string>${o.label ?? 'ai.seeyour.daemon'}</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-lc</string><string>exec "${runs}" internal daemon</string></array>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>\n`)
    return { checkout, plist }
  }

  test("another home's service is left alone", async () => {
    const c = await daemonControl({ port: 4300, home, dir, unit: { whose: 'other', file: '/x.plist', port: 4300, why: 'it is the other one' }, platform: 'darwin', exec: exec({}) })
    expect(c).toEqual({ service: false, why: 'it is the other one' })
  })

  /** A background dashboard's process table: `running` answers on the port as this home's. */
  function background(running?: { pid: number; cmd: string }) {
    const t = { killed: [] as number[], spawned: [] as string[][], alive: new Set(running ? [running.pid] : []) }
    const deps: BackgroundDeps = {
      spawn: cmd => {
        t.spawned.push(cmd)
        const pid = 5000 + t.spawned.length
        t.alive.add(pid)
        writeFileSync(daemonPidFile(home), `${pid}\n`) // what the started process does
        return pid
      },
      alive: pid => t.alive.has(pid),
      command: async pid => (running && pid === running.pid && t.alive.has(pid) ? running.cmd : ''),
      kill: pid => { t.killed.push(pid); t.alive.delete(pid) },
      running: async () => false,
      portPid: async () => (running && t.alive.has(running.pid) ? running.pid : null),
      pause: async () => {},
      tries: 3,
    }
    return { t, deps }
  }
  const noSystemd = { whose: 'ours', file: '/u/seeyourai-daemon.service', port: 4300, why: '' } as const

  test('no service file and no background dashboard running: nothing to restart', async () => {
    const c = await daemonControl({ port: 4300, home, dir, unit: { whose: 'ours', file: null, port: null, why: '' }, platform: 'darwin', exec: exec({}), background: background().deps })
    expect(c).toEqual({ service: false, why: "no background dashboard of this home's is running" })
  })

  test('no systemd --user: the background dashboard that runs this binary is stopped and started again from it', async () => {
    const binary = join(base, 'bin', 'seeyourai')
    const bg = background({ pid: 4242, cmd: `${binary} internal daemon --port 4300 --background` })
    const seen: string[][] = []
    const c = await daemonControl({ port: 4300, home, dir, binary, unit: noSystemd, platform: 'linux', exec: exec({}, seen), background: bg.deps })
    expect(c.service).toBe(true)
    if (c.service) {
      expect(c.describe).toBe('the background process, pid 4242')
      await c.restart()
      expect(bg.t.killed).toEqual([4242])
      expect(bg.t.spawned).toEqual([[binary, 'internal', 'daemon', '--port', '4300', '--background']])
    }
    expect(seen).toEqual([['systemctl', '--user', 'show-environment']]) // asked which kind, nothing else of systemd
  })

  test('no systemd --user, a checkout: started again from its cli.ts', async () => {
    const bg = background({ pid: 4242, cmd: `/usr/bin/bun ${dir}/src/cli.ts internal daemon --port 4300 --background` })
    const c = await daemonControl({ port: 4300, home, dir, unit: noSystemd, platform: 'linux', exec: exec({}), background: bg.deps })
    expect(c.service).toBe(true)
    if (c.service) await c.restart()
    expect(bg.t.spawned).toEqual([[process.execPath, '--no-env-file', '--config=/dev/null', join(dir, 'src', 'cli.ts'), 'internal', 'daemon', '--port', '4300', '--background']])
  })

  test('a background dashboard that runs another binary is not restarted, and it says so', async () => {
    const bg = background({ pid: 4242, cmd: '/other/seeyourai internal daemon --port 4300 --background' })
    const c = await daemonControl({ port: 4300, home, dir, binary: join(base, 'bin', 'seeyourai'), unit: noSystemd, platform: 'linux', exec: exec({}), background: bg.deps })
    expect(c.service).toBe(false)
    if (!c.service) expect(c.why).toContain('(pid 4242) runs /other/seeyourai internal daemon --port 4300 --background, not ')
    expect(bg.t.killed).toEqual([])
  })

  test('a background dashboard from a worktree or binary whose path starts with this one is not restarted', async () => {
    const wt = background({ pid: 4242, cmd: `/usr/bin/bun ${dir}-wt/src/cli.ts internal daemon --port 4300 --background` })
    const c = await daemonControl({ port: 4300, home, dir, unit: noSystemd, platform: 'linux', exec: exec({}), background: wt.deps })
    expect(c.service).toBe(false)
    if (!c.service) expect(c.why).toContain(`runs /usr/bin/bun ${dir}-wt/src/cli.ts internal daemon`)
    const binary = join(base, 'bin', 'seeyourai')
    const dev = background({ pid: 4243, cmd: `${binary}-dev internal daemon --port 4300 --background` })
    expect((await daemonControl({ port: 4300, home, dir, binary, unit: noSystemd, platform: 'linux', exec: exec({}), background: dev.deps })).service).toBe(false)
    expect([wt.t.killed, dev.t.killed]).toEqual([[], []])
  })

  test('commandRuns: a whole word of the line is the file, through a symlink, or with a space in its path', async () => {
    const file = join(base, 'command-runs', 'seeyourai')
    await mkdir(join(base, 'command-runs'), { recursive: true })
    await writeFile(file, '')
    const link = join(base, 'command-runs', 'linked')
    if (!existsSync(link)) await symlink(file, link)
    expect(commandRuns(`${file} internal daemon`, file)).toBe(true)
    expect(commandRuns(`${link} internal daemon`, file)).toBe(true)
    expect(commandRuns(`${file}-dev internal daemon`, file)).toBe(false)
    expect(commandRuns(`/usr/bin/bun /a b/src/cli.ts internal daemon`, '/a b/src/cli.ts')).toBe(true)
    expect(commandRuns(`/usr/bin/bun /a b-wt/src/cli.ts internal daemon`, '/a b/src/cli.ts')).toBe(false)
    expect(commandRuns('', file)).toBe(false)
  })

  test('the service runs ANOTHER checkout: not restarted, and it says so', async () => {
    const s = await service()
    const seen: string[][] = []
    const c = await daemonControl({ port: 4300, home, dir, unit: { whose: 'ours', file: s.plist, port: 4300, why: '' }, platform: 'darwin', uid, exec: exec({ [`launchctl print gui/${uid}/ai.seeyour.daemon`]: { code: 0 } }, seen) })
    expect(c.service).toBe(false)
    if (!c.service) {
      expect(c.why).toMatch(new RegExp(`runs \\S*${s.checkout.split('/').slice(-2).join('/')}, not this checkout \\(${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`))
      expect(c.why).toContain('still runs that code')
    }
    expect(seen).toEqual([]) // nothing asked of launchd
  })

  test('a service whose checkout cannot be told is not restarted', async () => {
    const plist = join(base, 'path.plist')
    await writeFile(plist, '<plist><dict><key>Label</key><string>ai.seeyour.daemon</string><key>ProgramArguments</key><array><string>seeyourai</string><string>internal</string><string>daemon</string></array></dict></plist>\n')
    const c = await daemonControl({ port: 4300, home, dir, unit: { whose: 'ours', file: plist, port: 4300, why: '' }, platform: 'darwin', uid, exec: exec({}) })
    expect(c.service).toBe(false)
    if (!c.service) expect(c.why).toContain('which harness checkout it runs')
  })

  test('installed but not loaded: not restarted', async () => {
    const s = await service()
    const c = await daemonControl({ port: 4300, home, dir: s.checkout, unit: { whose: 'ours', file: s.plist, port: 4300, why: '' }, platform: 'darwin', uid, exec: exec({ [`launchctl print gui/${uid}/ai.seeyour.daemon`]: { code: 113 } }) })
    expect(c.service).toBe(false)
  })

  test('runs THIS checkout through a symlinked launcher, loaded: a service, kickstarted by the label it declares', async () => {
    const s = await service({ label: 'ai.seeyour.bot.test-label' })
    const seen: string[][] = []
    const c = await daemonControl({ port: 4300, home, dir: s.checkout, unit: { whose: 'ours', file: s.plist, port: 4311, why: '' }, platform: 'darwin', uid, exec: exec({ [`launchctl print gui/${uid}/ai.seeyour.bot.test-label`]: { code: 0 }, 'launchctl kickstart -k': { code: 0 } }, seen) })
    expect(c.service).toBe(true)
    if (c.service) {
      expect(c.describe).toBe('launchd ai.seeyour.bot.test-label')
      await c.restart()
      expect(seen.at(-1)).toEqual(['launchctl', 'kickstart', '-k', `gui/${uid}/ai.seeyour.bot.test-label`])
    }
  })

  test("a systemd unit that would end the bots' tmux is not restarted", async () => {
    const s = await service()
    const unit = join(base, 'd.service')
    await writeFile(unit, `[Service]\nExecStart=${s.checkout}/bin/seeyourai internal daemon\n`)
    const c = await daemonControl({
      port: 4300, home, dir: s.checkout,
      unit: { whose: 'ours', file: unit, port: 4300, why: '' },
      platform: 'linux',
      exec: exec({
        'systemctl --user show-environment': { code: 0 },
        'systemctl --user is-active': { code: 0, stdout: 'active' },
        'systemctl --user show': { code: 0, stdout: 'ActiveState=active\nKillMode=control-group' },
      }),
    })
    expect(c.service).toBe(false)
    if (!c.service) expect(c.why).toContain('KillMode=control-group')
  })
})

describe('the health check: the NEW process, on the NEW commit, proven this home\'s', () => {
  const NEW = 'b'.repeat(40)
  const OLD = 'a'.repeat(40)
  /** A /healthz that answers each poll in turn, with a real proof for this home's key unless told not to. */
  function healthz(answers: ({ pid?: number; sha?: string | null; proof?: false } | 'down')[]) {
    const key = ensureDaemonKey(home)!
    let i = 0
    return (async (url: string) => {
      const a = answers[Math.min(i++, answers.length - 1)]!
      if (a === 'down') throw new Error('refused')
      const nonce = new URL(url).searchParams.get('nonce')!
      return Response.json({ ok: true, service: 'seeyourai', ...(a.proof === false ? {} : { proof: daemonProof(key, nonce), pid: a.pid, sha: a.sha }) })
    }) as unknown as typeof fetch
  }
  const poll = (fetcher: typeof fetch, want: HealthWant, withinMs = 400) => pollHealthy(1, home, want, { fetcher, graceMs: 0, everyMs: 20, withinMs })

  test('waits through a restart for the new pid on the new sha', async () => {
    const f = healthz(['down', { pid: 100, sha: OLD }, 'down', { pid: 200, sha: NEW }])
    expect(await poll(f, { sha: NEW, notPid: 100, strict: true }, 3000)).toEqual({ ok: true, pid: 200 })
  })

  test('the old process still answering fails', async () => {
    const r = await poll(healthz([{ pid: 100, sha: NEW }]), { sha: NEW, notPid: 100, strict: true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.why).toContain('the old process (pid 100) is still the one answering')
  })

  test('a new process on the wrong commit fails', async () => {
    const r = await poll(healthz([{ pid: 200, sha: OLD }]), { sha: NEW, notPid: 100, strict: true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.why).toContain(`answered from aaaaaaa, not bbbbbbb`)
  })

  test('a dashboard that does not say its commit fails the strict check', async () => {
    const r = await poll(healthz([{ pid: 200 }]), { sha: NEW, notPid: 100, strict: true })
    expect(r.ok).toBe(false)
  })

  test('an answer without this home\'s proof fails', async () => {
    const r = await poll(healthz([{ proof: false }]), { sha: NEW, notPid: null, strict: false })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.why).toContain("could not prove it is this home's dashboard")
  })

  test('after a rollback: old code that does not say its commit is accepted, the new commit is not', async () => {
    expect((await poll(healthz([{ pid: 300 }]), { sha: OLD, notPid: null, strict: false })).ok).toBe(true)
    expect((await poll(healthz([{ pid: 300, sha: OLD }]), { sha: OLD, notPid: null, strict: false })).ok).toBe(true)
    expect((await poll(healthz([{ pid: 300, sha: NEW }]), { sha: OLD, notPid: null, strict: false })).ok).toBe(false)
  })

  test('the window: SEEYOURAI_UPDATE_HEALTH_SECONDS, default 30', () => {
    expect(healthWindowMs({})).toBe(30_000)
    expect(healthWindowMs({ SEEYOURAI_UPDATE_HEALTH_SECONDS: '90' })).toBe(90_000)
    expect(healthWindowMs({ SEEYOURAI_UPDATE_HEALTH_SECONDS: 'soon' })).toBe(30_000)
    expect(healthWindowMs({ SEEYOURAI_UPDATE_HEALTH_SECONDS: '1' })).toBe(30_000)
  })

  test('nothing answering fails', async () => {
    const r = await poll(healthz(['down']), { sha: NEW, notPid: null, strict: true })
    expect(r).toEqual({ ok: false, why: 'nothing answered on /healthz (after 0s)' })
  })
})
