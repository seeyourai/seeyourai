// Claude Code's Bash sandbox under Ubuntu's AppArmor user-namespace restriction (docs/WORKERS.md#linux-ubuntus-user-namespace-restriction).
// No root, no AppArmor, no bwrap: every check of the machine is a fake. Invented names (demo-linux, demo).

import type { JobLink } from '../src/workers/worker-types.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sandboxExceptionRefusal } from '../src/workers/init-guard.ts'
import { jobEnv } from '../src/workers/job-command.ts'
import {
  cachedProbe, chooseJobSandbox, detectJobSandbox, type JobSandboxChoice, installScript, pathWithSandbox, probeArgv, sandboxStateLine, uninstallScript, SANDBOX_BWRAP,
  SANDBOX_DIR, SANDBOX_PATHS, SYSTEM_BWRAP, type SandboxDeps,
} from '../src/workers/job-sandbox-apparmor.ts'
import { runSandboxCli } from '../src/workers/worker-sandbox-cli.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { machineChecks } from '../src/commands/machine-check.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

/** A demo-linux computer: restricted, with AppArmor, stock bwrap failing the probe. Override pieces per test. */
function demoLinux(o: { sysctl?: string | null; apparmor?: string; parser?: boolean; copy?: { uid: number; mode: number } | null; same?: boolean; stockWorks?: boolean; copyWorks?: boolean; bwrap?: boolean; dir?: { uid: number; mode: number } | null } = {}): SandboxDeps {
  const sysctl = o.sysctl === undefined ? '1\n' : o.sysctl
  return {
    platform: 'linux',
    read: p => p === '/proc/sys/kernel/apparmor_restrict_unprivileged_userns' ? sysctl : p === '/sys/module/apparmor/parameters/enabled' ? (o.apparmor ?? 'Y\n') : null,
    exists: p => p === SYSTEM_BWRAP ? o.bwrap !== false : false,
    hasParser: () => o.parser !== false,
    stat: p => p === SANDBOX_BWRAP ? (o.copy === undefined ? { uid: 0, mode: 0o100750 } : o.copy) : p === SANDBOX_DIR ? (o.dir === undefined ? { uid: 0, mode: 0o040755 } : o.dir) : null,
    same: () => o.same !== false,
    probe: async b => b === SYSTEM_BWRAP ? o.stockWorks === true : o.copyWorks !== false,
  }
}

describe('detection (no root)', () => {
  test('not needed: other platforms, no restriction, no bwrap, or the stock bwrap works', async () => {
    expect((await detectJobSandbox({ ...demoLinux(), platform: 'darwin' })).state).toBe('not-needed')
    expect((await detectJobSandbox(demoLinux({ sysctl: null }))).state).toBe('not-needed')
    expect((await detectJobSandbox(demoLinux({ sysctl: '0\n' }))).state).toBe('not-needed')
    expect((await detectJobSandbox(demoLinux({ bwrap: false }))).state).toBe('not-needed')
    // Ubuntu or AppArmor changed: the stock bwrap passes the probe, so a copy that is there is not used either.
    expect((await detectJobSandbox(demoLinux({ stockWorks: true }))).state).toBe('not-needed')
    expect(await chooseJobSandbox(demoLinux({ stockWorks: true, copy: { uid: 0, mode: 0o100750 } }))).toEqual({ ok: true })
  })
  test('needed, no AppArmor or no apparmor_parser: unsupported', async () => {
    expect((await detectJobSandbox(demoLinux({ apparmor: 'N\n' }))).state).toBe('unsupported')
    expect((await detectJobSandbox(demoLinux({ parser: false }))).state).toBe('unsupported')
  })
  test('needed and the copy is missing', async () => {
    expect((await detectJobSandbox(demoLinux({ copy: null }))).state).toBe('missing')
  })
  test('stale: the copy differs from /usr/bin/bwrap', async () => {
    expect((await detectJobSandbox(demoLinux({ same: false }))).state).toBe('stale')
  })
  test('unsafe: not root-owned, or writable by group or others', async () => {
    expect((await detectJobSandbox(demoLinux({ copy: { uid: 1000, mode: 0o100750 } }))).state).toBe('unsafe')
    expect((await detectJobSandbox(demoLinux({ copy: { uid: 0, mode: 0o100770 } }))).state).toBe('unsafe')
    expect((await detectJobSandbox(demoLinux({ copy: { uid: 0, mode: 0o100757 } }))).state).toBe('unsafe')
  })
  test('unsafe: a link, not a regular file, a setuid or setgid bit, or an unsafe folder', async () => {
    for (const copy of [{ uid: 0, mode: 0o120750 }, { uid: 0, mode: 0o060750 }, { uid: 0, mode: 0o104750 }, { uid: 0, mode: 0o102750 }]) expect((await detectJobSandbox(demoLinux({ copy }))).state).toBe('unsafe')
    for (const dir of [{ uid: 1000, mode: 0o040755 }, { uid: 0, mode: 0o040775 }, { uid: 0, mode: 0o040757 }, { uid: 0, mode: 0o120755 }, { uid: 0, mode: 0o100755 }, null]) expect((await detectJobSandbox(demoLinux({ dir }))).state).toBe('unsafe')
  })
  test('the stock probe result is remembered while boot, bwrap mtime and sysctl stay the same', async () => {
    let runs = 0
    let key: string | null = 'boot1|100|1'
    const p = cachedProbe(() => key, async () => { runs++; return false })
    await p('/usr/bin/bwrap'); await p('/usr/bin/bwrap')
    expect(runs).toBe(1)
    key = 'boot1|200|1'            // bubblewrap was updated
    await p('/usr/bin/bwrap')
    expect(runs).toBe(2)
    key = null                     // cannot tell: always probe
    await p('/usr/bin/bwrap'); await p('/usr/bin/bwrap')
    expect(runs).toBe(4)
  })
  test('broken: the copy is good but the probe still fails with it', async () => {
    expect((await detectJobSandbox(demoLinux({ copyWorks: false }))).state).toBe('broken')
  })
  test('ok', async () => {
    expect((await detectJobSandbox(demoLinux())).state).toBe('ok')
  })
  test('the probe is a second user namespace inside bwrap', () => {
    const a = probeArgv('/x/bwrap')
    expect(a[0]).toBe('/x/bwrap')
    expect(a.join(' ')).toContain('--unshare-user')
    expect(a.slice(-5)).toEqual(['--', '/usr/bin/unshare', '--user', '--map-root-user', 'true'])
  })
  test('each state needing attention has a line with the fix; not-needed has none', () => {
    expect(sandboxStateLine('not-needed')).toBeNull()
    for (const s of ['missing', 'stale', 'unsafe', 'broken'] as const) expect(sandboxStateLine(s)?.fix).toBe('seeyourai worker sandbox install')
    expect(sandboxStateLine('unsupported')?.fix).toBeUndefined()
    expect(sandboxStateLine('ok')?.level).toBe('ok')
  })
})

describe('what a job does about it', () => {
  test('the copy goes first on PATH only when it is ok; nothing changes when not needed', async () => {
    expect(await chooseJobSandbox(demoLinux())).toEqual({ ok: true, pathFirst: SANDBOX_DIR })
    expect(await chooseJobSandbox(demoLinux({ sysctl: null }))).toEqual({ ok: true })
    expect(await chooseJobSandbox({ platform: 'darwin' })).toEqual({ ok: true })
  })
  test('anything else is a refusal, never a fallback', async () => {
    expect(await chooseJobSandbox(demoLinux({ copy: null }))).toEqual({ ok: false, state: 'missing' })
    expect(await chooseJobSandbox(demoLinux({ same: false }))).toEqual({ ok: false, state: 'stale' })
  })
  test('the plain refusal messages', () => {
    expect(sandboxExceptionRefusal('missing')).toBe("Claude Code's sandbox can't start here: Ubuntu's AppArmor blocks its nested user namespace. Run once on this computer: `seeyourai worker sandbox install` (asks for your password).")
    expect(sandboxExceptionRefusal('stale')).toBe("seeyourai's copy of bwrap differs from /usr/bin/bwrap (bubblewrap was updated without apt). Run: `seeyourai worker sandbox install`.")
    for (const s of ['unsafe', 'broken'] as const) expect(sandboxExceptionRefusal(s)).toContain('seeyourai worker sandbox install')
  })
  test('PATH: the folder goes first, once; the job environment itself is untouched', () => {
    expect(pathWithSandbox('/usr/bin:/bin', SANDBOX_DIR)).toBe(`${SANDBOX_DIR}:/usr/bin:/bin`)
    expect(pathWithSandbox(`/usr/bin:${SANDBOX_DIR}`, SANDBOX_DIR)).toBe(`${SANDBOX_DIR}:/usr/bin`)
    expect(pathWithSandbox(undefined, SANDBOX_DIR)).toBe(SANDBOX_DIR)
    // jobEnv (shared by every harness and by git packing) never adds it.
    expect(jobEnv({ PATH: '/usr/bin:/bin' }).PATH).toBe('/usr/bin:/bin')
  })

  async function run(choice: JobSandboxChoice, harness?: string) {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-apparmor-')))
    temps.push(home)
    const finished: Parameters<JobLink['finish']>[0][] = []
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { finished.push(r) } }
    let asked = 0
    await runJob({ id: 'j-sandbox01', jobKey: 'fake', prompt: 'x', timeoutSec: 30, ...(harness ? { harness } : {}) } as never, link, {
      home, userHome: home, env: {}, botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never, platform: 'linux',
      jobSandbox: async () => { asked++; return choice },
    }, () => {})
    return { finished, asked }
  }
  test('a Claude Code job on a Linux worker without the exception is refused at the start, with the plain message', async () => {
    const { finished } = await run({ ok: false, state: 'missing' })
    expect(finished).toHaveLength(1)
    expect(finished[0]!.status).toBe('failed')
    expect(finished[0]!.result).toBe(sandboxExceptionRefusal('missing'))
  })
  test('the injected default check (not NODE_ENV) decides when a job gives none', async () => {
    const { setJobSandboxCheckForTests, runJob } = await import('../src/workers/worker-run-job.ts')
    const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-apparmor-')))
    temps.push(home)
    const finished: Parameters<JobLink['finish']>[0][] = []
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { finished.push(r) } }
    setJobSandboxCheckForTests(async () => ({ ok: false, state: 'missing' }))
    try {
      await runJob({ id: 'j-sandbox02', jobKey: 'fake', prompt: 'x', timeoutSec: 30 } as never, link, { home, userHome: home, env: {}, botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never, platform: 'linux' }, () => {})
    } finally { setJobSandboxCheckForTests(async () => ({ ok: true })) }
    expect(finished[0]!.result).toBe(sandboxExceptionRefusal('missing'))
  })
  test('a stale copy is refused with the out-of-date message', async () => {
    const { finished } = await run({ ok: false, state: 'stale' })
    expect(finished[0]!.result).toBe(sandboxExceptionRefusal('stale'))
  })
})

describe('the root scripts', () => {
  const absolute = (s: string) => [...new Set((s.replace(/^#!\/bin\/sh$/gm, '').match(/(?<![\w$.])\/(?:usr|etc|home|var|opt|tmp|bin|sbin)\b[\w./-]*/g) ?? []).map(p => p.replace(/[.,;:]+$/, '')))]
  test('install: only the documented paths, atomic writes, idempotent steps', () => {
    const s = installScript('demo')
    expect(s).toContain('WORKER_USER=demo')
    for (const p of absolute(s)) expect(SANDBOX_PATHS.some(ok => p === ok || p.startsWith(`${ok}/`))).toBe(true)
    expect(s).toContain('install -d -m 0755 -o root -g root "$DIR"')
    expect(s).toContain('-m 0750 -o root -g $GROUP /usr/bin/bwrap')          // root and the account's group only
    expect(s).toContain('if ! cmp -s /usr/bin/bwrap $DIR/bwrap')              // copies only when different
    expect(s).toContain('mv -f "$T/hook" "$HOOK"')                             // temp folder and rename
    expect(s).toContain('apparmor_parser -r -W "$PROFILE"')                    // replaces, writes the cache
    expect(s).toContain('profile seeyourai-bwrap /usr/local/libexec/seeyourai/bwrap flags=(unconfined) {')
    expect(s).toContain('DPkg::Post-Invoke')
    expect(s).toContain('$DIR/refresh-bwrap || true; fi')                      // a failing refresh never fails an apt run
    expect(s).not.toMatch(/sysctl|\/etc\/sysctl/)
    expect(s).not.toContain('bwrap-userns-restrict /')                         // Ubuntu's own profile is only named in a comment
    expect(installScript('demo')).toBe(s)                                      // the same text every time
  })
  test('refresh-bwrap fixes owner, group and mode even when the bytes already match', () => {
    const s = installScript('demo')
    const body = s.slice(s.indexOf('if ! cmp -s'), s.indexOf('EOF', s.indexOf('if ! cmp -s')))
    expect(body).toContain('fi\n')
    // The chown and chmod come after the copy branch closes, so they always run.
    expect(body.indexOf('chown root:$GROUP $DIR/bwrap')).toBeGreaterThan(body.indexOf('\nfi\n'))
    expect(body.indexOf('chmod 0750 $DIR/bwrap')).toBeGreaterThan(body.indexOf('\nfi\n'))
    expect(body).not.toContain('&& exit 0')
  })
  test('no temp file is left where AppArmor or apt would read it: mktemp folders, removed by a trap', () => {
    const s = installScript('demo')
    expect(s).not.toMatch(/\.new\b/)
    expect(s).toContain('trap cleanup EXIT')
    expect(s).toContain('mktmp "$(dirname "$PROFILE")"')
    expect(s).toContain('mktmp "$(dirname "$HOOK")"')
    expect(s).toContain('mktemp -d "$1/.seeyourai-tmp.XXXXXX"')
    // The refresh script (run by apt) cleans up after itself too.
    expect(s).toContain('trap \'rm -f "\\$T/bwrap"; rmdir "\\$T"\' EXIT')
  })
  test('install refuses an account name that is not plain', () => {
    expect(() => installScript('demo; rm -rf /')).toThrow()
    expect(() => installScript('')).toThrow()
    expect(() => installScript('$(id)')).toThrow()
  })
  test('uninstall: only the documented paths', () => {
    const s = uninstallScript()
    for (const p of absolute(s)) expect(SANDBOX_PATHS.some(ok => p === ok || p.startsWith(`${ok}/`))).toBe(true)
    expect(s).toContain('rm -f /etc/apparmor.d/seeyourai-bwrap /etc/apt/apt.conf.d/80seeyourai-bwrap')
    expect(s).not.toContain('/usr/bin/bwrap')
    // The profile is unloaded before its file goes, and AppArmor's cache entry for it is removed too.
    expect(s.indexOf('apparmor_parser -R /etc/apparmor.d/seeyourai-bwrap')).toBeGreaterThanOrEqual(0)
    expect(s.indexOf('apparmor_parser -R')).toBeLessThan(s.indexOf('rm -f /etc/apparmor.d/seeyourai-bwrap'))
    expect(s).toContain('/var/cache/apparmor/*/seeyourai-bwrap')
    expect(s).toContain('/etc/apparmor.d/cache.d/seeyourai-bwrap')
  })
})

describe('who can run the copy (T5)', () => {
  test('mode 0750 root:<primary group> means the whole account and its group, not other users', () => {
    const s = installScript('demo')
    const m = s.match(/-m (0[0-7]{3}) -o root -g \$GROUP \/usr\/bin\/bwrap/)
    expect(m).not.toBeNull()
    const mode = parseInt(m![1]!, 8)
    expect(s).toContain('GROUP=$(id -gn "$WORKER_USER")')
    expect(mode & 0o050).toBe(0o050)   // the group can read and run: every process of the account, by full path
    expect(mode & 0o007).toBe(0)       // other accounts cannot
    expect(mode & 0o022).toBe(0)       // nobody but root can write
  })
  test('the texts say who it covers, plainly', async () => {
    const out: string[] = []
    await runSandboxCli(['install'], { write: s => out.push(s), isTTY: false, platform: 'linux', user: () => 'demo', detect: async () => 'missing' })
    expect(out.join('')).toContain('programs run by the demo account create user namespaces')
    expect(out.join('')).toContain('other accounts keep Ubuntu')
    expect(out.join('')).toContain("Running the worker as its own account narrows this further")
    const [c] = await machineChecks({ seeyouraiHome: '/nonexistent-demo', port: 0, platform: 'linux', only: ['job-sandbox'], jobSandbox: async () => 'missing' })
    expect(c!.fix?.text).toContain('create user namespaces')
    expect(c!.fix?.text).toContain('other accounts keep Ubuntu')
  })
})

describe('seeyourai worker sandbox', () => {
  const base = () => { const out: string[] = []; return { out, write: (s: string) => out.push(s) } }
  test('install without a terminal prints the script and runs nothing (no sudo)', async () => {
    const { out, write } = base(); let ran = 0
    const code = await runSandboxCli(['install'], { write, isTTY: false, platform: 'linux', user: () => 'demo', detect: async () => 'missing', runScript: async () => { ran++; return 0 } })
    expect(code).toBe(1)
    expect(ran).toBe(0)
    expect(out.join('')).toContain('WORKER_USER=demo')
    expect(out.join('')).toContain('seeyourai worker sandbox install')
  })
  test('install at a terminal prints the script, then runs exactly that script', async () => {
    const { out, write } = base(); const ran: [string, boolean][] = []
    const code = await runSandboxCli(['install'], { write, isTTY: true, platform: 'linux', user: () => 'demo', isRoot: () => false, detect: async () => 'stale', runScript: async (s, r) => { ran.push([s, r]); return 0 } })
    expect(code).toBe(0)
    expect(ran).toEqual([[installScript('demo'), false]])
    expect(out.join('')).toContain(installScript('demo'))
  })
  test('a shared primary group: refused by name count unless --allow-shared-group', async () => {
    const sharedGroup = async () => ({ group: 'users', others: ['alex', 'kim'] })
    const a = base(); let ran = 0
    const run = async (args: string[], w = a.write) => runSandboxCli(args, { write: w, isTTY: true, platform: 'linux', user: () => 'demo', isRoot: () => false, detect: async () => 'missing', sharedGroup, runScript: async () => { ran++; return 0 } })
    expect(await run(['install'])).toBe(1)
    expect(ran).toBe(0)
    expect(a.out.join('')).toContain('has 2 other accounts')
    expect(a.out.join('')).not.toContain('alex')
    expect(a.out.join('')).toContain('--allow-shared-group')
    const b = base()
    expect(await run(['install', '--allow-shared-group'], b.write)).toBe(0)
    expect(ran).toBe(1)
    // Its own group: no warning.
    const c = base()
    expect(await runSandboxCli(['install'], { write: c.write, isTTY: true, platform: 'linux', user: () => 'demo', isRoot: () => false, detect: async () => 'missing', sharedGroup: async () => ({ group: 'demo', others: [] }), runScript: async () => 0 })).toBe(0)
  })
  test('install run as root (sudo) is refused, and runs nothing', async () => {
    const { out, write } = base(); let ran = 0
    const code = await runSandboxCli(['install'], { write, isTTY: true, platform: 'linux', user: () => 'root', isRoot: () => true, detect: async () => 'not-needed', runScript: async () => { ran++; return 0 } })
    expect(code).toBe(1)
    expect(ran).toBe(0)
    expect(out.join('')).toContain('as the worker account, without sudo')
    expect(out.join('')).not.toContain('WORKER_USER')
  })
  test('nothing to do when not needed or already ok; unsupported says so', async () => {
    for (const [state, code] of [['not-needed', 0], ['ok', 0], ['unsupported', 1]] as const) {
      const { write } = base(); let ran = 0
      expect(await runSandboxCli(['install'], { write, isTTY: true, platform: 'linux', isRoot: () => false, sharedGroup: async () => ({ group: 'demo', others: [] }), user: () => 'demo', detect: async () => state, runScript: async () => { ran++; return 0 } })).toBe(code)
      expect(ran).toBe(0)
    }
  })
  test('uninstall: the same pattern; a failing script is reported', async () => {
    const { out, write } = base()
    expect(await runSandboxCli(['uninstall'], { write, isTTY: false, platform: 'linux' })).toBe(1)
    expect(out.join('')).toContain(uninstallScript())
    const b = base()
    expect(await runSandboxCli(['uninstall'], { write: b.write, isTTY: true, platform: 'linux', runScript: async () => 3 })).toBe(1)
    expect(b.out.join('')).toContain('exited with 3')
  })
  test('not on macOS, and bad usage', async () => {
    const { write } = base(); let ran = 0
    expect(await runSandboxCli(['install'], { write, isTTY: true, platform: 'darwin', runScript: async () => { ran++; return 0 } })).toBe(0)
    expect(ran).toBe(0)
    expect(await runSandboxCli(['bogus'], { write, isTTY: true })).toBe(1)
  })
  test('an agent session may not run install or uninstall (owner only)', async () => {
    for (const verb of ['install', 'uninstall']) {
      const { out, write } = base(); let ran = 0
      const code = await runWorkerCli(['sandbox', verb], { home: '/nonexistent-demo-home', tailnet: {} as never, write, env: { CLAUDECODE: '1' }, terminal: { isTTY: true, ask: async () => '' }, sandbox: { platform: 'linux', detect: async () => 'missing', runScript: async () => { ran++; return 0 } } })
      expect(code).toBe(1)
      expect(ran).toBe(0)
      expect(out.join('')).toContain('only you can')
    }
  })
})

describe('doctor and worker start', () => {
  test('doctor: a "Job sandbox" row only when there is something to say, with the fix', async () => {
    const mk = (state: Parameters<typeof sandboxStateLine>[0], platform: NodeJS.Platform = 'linux') => machineChecks({ seeyouraiHome: '/nonexistent-demo', port: 0, platform, only: ['job-sandbox'], jobSandbox: async () => state })
    expect(await mk('not-needed')).toEqual([])
    expect(await mk('missing', 'darwin')).toEqual([])
    const [c] = await mk('missing')
    expect(c).toMatchObject({ id: 'job-sandbox', label: 'Job sandbox', state: 'fail', required: false })
    expect(c!.fix?.command).toBe('seeyourai worker sandbox install')
    expect((await mk('ok'))[0]!.state).toBe('ok')
    // Not asked unless given.
    expect(await machineChecks({ seeyouraiHome: '/nonexistent-demo', port: 0, platform: 'linux', only: ['job-sandbox'] })).toEqual([])
  })
})
