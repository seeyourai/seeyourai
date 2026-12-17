// A repo job's preview server on a Mac (lib/jobs/preview-sidecar.ts, docs/design/job-local-ports.md): who gets one, its
// sandbox (one Unix socket, never a TCP port), its record and the hunt that ends it, the sweep at worker start, and the job's
// instructions. Then, where this computer can run sandbox-exec and listen, the rules checked for real: no TCP bind on any
// address, the socket works and nothing else beside it, no outbound connection, the hunt finds what left the group, and the
// job's proxy sends preview.invalid to the socket and nothing else. Invented names only.

import { describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newMark, parseRecord, planPreview, PREVIEW_RECORD_NAME, previewEnv, previewTaskLine, startPreviewSidecar, sweepPreviewLeftovers, type Hunt } from '../src/lib/jobs/preview-sidecar.ts'
import { listenRules, MACH_MARK_RE, sandboxedCommand, seatbeltProfile } from '../src/lib/jobs/job-sandbox.ts'
import { killSandboxedByMark } from '../src/lib/jobs/sandbox-survivors.ts'
import { startEgressProxy } from '../src/lib/jobs/egress-proxy.ts'
import { sweepLeftovers } from '../src/commands/worker-agent.ts'

const withPreview = { kind: 'text' as const, text: JSON.stringify({ preview: { run: 'node serve.js' } }) }
const trusted = { repo: true, trustedComputer: true, setupOpen: true, jobJson: withPreview, platform: 'darwin', harness: 'claude' }

describe('who gets a preview: a repo job on a trusted Mac, never on outside input', () => {
  test('a trusted computer, the owner\'s job, a repo with a preview: it runs, on a socket', () => {
    expect(planPreview(trusted)).toEqual({ kind: 'run', run: 'node serve.js' })
    expect(planPreview({ ...trusted, harness: 'ollama' })).toMatchObject({ kind: 'run' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'text', text: '{"preview":{"run":"bun serve.ts","listen":"socket"}}' } })).toEqual({ kind: 'run', run: 'bun serve.ts' })
  })

  test('an untrusted computer, or a job on outside input (the primary then sends neither mark), gets none and is told', () => {
    for (const o of [{ trustedComputer: false, setupOpen: false }, { trustedComputer: true, setupOpen: false }, { trustedComputer: false, setupOpen: true }]) {
      const p = planPreview({ ...trusted, ...o })
      expect(p.kind).toBe('skip')
      expect(p.kind === 'skip' && p.note).toContain('never on outside input')
    }
  })

  test('not a repo job, no job.json, no preview in it, a TCP form, or a bad file: nothing', () => {
    expect(planPreview({ ...trusted, repo: false })).toEqual({ kind: 'none' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'none' } })).toEqual({ kind: 'none' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'text', text: '{"setup":{"run":"bun install"}}' } })).toEqual({ kind: 'none' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'text', text: '{"preview":{"run":"x","listen":"port"}}' } })).toEqual({ kind: 'none' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'text', text: '{"preview":{"run":"x","host":"0.0.0.0"}}' } })).toEqual({ kind: 'none' })
    expect(planPreview({ ...trusted, jobJson: { kind: 'bad', error: 'a link' } })).toEqual({ kind: 'none' })
  })

  test('Linux (its own per-command loopback instead) and tools without Claude Code\'s sandbox: none, said why', () => {
    expect(planPreview({ ...trusted, platform: 'linux' })).toMatchObject({ kind: 'skip', note: expect.stringContaining('binds 127.0.0.1 itself') })
    expect(planPreview({ ...trusted, harness: 'codex' })).toMatchObject({ kind: 'skip' })
  })
})

describe('the sidecar\'s sandbox: one Unix socket, never a TCP port, no outbound at all', () => {
  const spec = { cwd: '/w/j', readDeny: ['/w/private'], writeDirs: ['/w/j'], writeDeny: ['/w/j/.git'], env: {}, execAny: true }
  const none = { literals: [], subpaths: [] }
  const sock = '/w/run/j-demo.preview/s'
  const mark = 'ai.seeyour.preview.0123456789abcdef01234567'

  test('the socket: bind and accept on that one path, file access to that one path and not its folder, no TCP rule, no outbound', () => {
    const p = seatbeltProfile({ ...spec, listen: { socket: sock }, machMark: mark }, none)
    expect(p).toContain('(deny network*)')
    expect(p).toContain(`(allow network-bind network-inbound (local unix-socket (path-literal "${sock}")))`)
    expect(p).toContain(`(allow file-read* file-write* (literal "${sock}"))`)
    expect(p).not.toContain('(subpath "/w/run')
    expect(p).not.toMatch(/local ip|remote ip|network-outbound|localhost/)
    // Later rules win: the allows come after the denies.
    expect(p.indexOf('(allow network-bind')).toBeGreaterThan(p.indexOf('(deny network*)'))
    expect(p.indexOf(`(literal "${sock}"))`)).toBeGreaterThan(p.indexOf('(deny file-read* (subpath "/w/private"))'))
    // Setup's closures stay, and the mark is the one extra name it may look up.
    for (const rule of ['(deny mach-lookup)', '(deny lsopen)', '(deny appleevent-send)', '(deny process-info* (target others))', '(deny signal (target others))', '(deny mach-register)']) expect(p).toContain(rule)
    expect(p).toContain(`(global-name "${mark}")`)
    expect(p).not.toContain('launchservicesd')
    expect(p).toContain('(deny file-write* (subpath "/w/j/.git"))')
  })

  test('a TCP port, on any address, is no listener at all, and the command is not run', async () => {
    for (const l of [{ port: 41742 }, { port: 41742, host: '127.0.0.1' }, { socket: 'rel/s' }, { socket: '/a"b' }, { socket: '/w/run/' }, { port: 0 }]) expect(listenRules(l)).toBeNull()
    const p = seatbeltProfile({ ...spec, listen: { port: 41742 } as never }, none)
    expect(p).not.toContain('network-bind')
    expect(p).not.toContain('network-inbound')
    expect((await sandboxedCommand(['true'], { ...spec, listen: { port: 41742 } as never })).ok).toBe(false)
    // A listener never also gets the outbound port setup has.
    expect((await sandboxedCommand(['true'], { ...spec, listen: { socket: sock }, loopbackPort: 4100 })).ok).toBe(false)
    // A mark is a made-up name, for a step that may run anything only.
    expect((await sandboxedCommand(['true'], { ...spec, machMark: 'com.apple.coreservices.launchservicesd x' })).ok).toBe(false)
    expect((await sandboxedCommand(['true'], { ...spec, execAny: false, machMark: mark })).ok).toBe(false)
  })

  test('its environment: its socket, no PORT or HOST, no proxy, nothing of the worker\'s but PATH', () => {
    const e = previewEnv({ path: '/usr/bin:/bin', home: '/w/j/.seeyourai-preview/home', tmp: '/w/j/.seeyourai-preview/tmp', socket: sock })
    expect(e.PREVIEW_SOCKET).toBe(sock)
    expect(e.PORT).toBeUndefined()
    expect(e.HOST).toBeUndefined()
    for (const k of Object.keys(e)) expect(k.toLowerCase()).not.toContain('proxy')
  })

  test('a mark is a fresh made-up name each time', () => {
    const a = newMark()
    expect(a).toMatch(MACH_MARK_RE)
    expect(a.startsWith('ai.seeyour.preview.')).toBe(true)
    expect(newMark()).not.toBe(a)
  })
})

test('the job\'s instructions: preview.invalid through its own proxy, never a localhost address; page.route() as the fallback', () => {
  const l = previewTaskLine(41001)
  expect(l).toContain('http://preview.invalid/')
  expect(l).toContain('--proxy-server=http://127.0.0.1:41001')
  expect(l).toContain('EADDRINUSE')
  expect(l).toContain('page.route()')
  expect(l).not.toMatch(/https?:\/\/(localhost|127\.0\.0\.1):(?!41001)\d+/)
})

describe('its record: written by the worker, read back strictly', () => {
  test('a good record, and everything else refused', () => {
    const mark = newMark()
    expect(parseRecord(JSON.stringify({ jobId: 'j-demo01', mark, startedAt: 1700000000000, runs: [{ pid: 500, pgid: 500, at: 1 }, { pid: 'x' }] })))
      .toEqual({ jobId: 'j-demo01', mark, startedAt: 1700000000000, runs: [{ pid: 500, pgid: 500, at: 1 }] })
    for (const bad of ['', 'null', '[]', JSON.stringify({ jobId: '../x', mark, startedAt: 1 }), JSON.stringify({ jobId: 'j-demo01', mark: 'Bad Mark', startedAt: 1 }), JSON.stringify({ jobId: 'j-demo01', mark, startedAt: -1 })]) expect(parseRecord(bad)).toBeNull()
  })
})

/** A stand-in sandbox: runs the inner command (no sandbox-exec, no process limit: this user's count is not known here), so the sidecar's life can be checked anywhere. */
const plainCommand = (async (argv: string[], s: { env: Record<string, string> }) => ({ ok: true as const, argv: ['/bin/sh', '-c', argv.at(-1)!], env: { ...s.env } })) as unknown as typeof sandboxedCommand
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (f: () => boolean | Promise<boolean>, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await Bun.sleep(25) } return false }

describe('its life: the record before it runs, the hunt when it ends (the escapee hunt setup ends with)', () => {
  const setup = async () => {
    const root = await mkdtemp(join(tmpdir(), 'preview-life-'))
    const jobDir = join(root, 'j-demo01')
    const runDir = join(root, 'run')
    await mkdir(jobDir)
    return { root, jobDir, runDir }
  }

  test('it runs with its socket path, records its mark and its run, and at the end is killed and hunted by that mark', async () => {
    const { root, jobDir, runDir } = await setup()
    const hunts: { mark: string; since: number }[] = []
    const hunt: Hunt = async (mark, since) => { hunts.push({ mark, since }); return 0 }
    const t0 = Date.now()
    try {
      const sc = await startPreviewSidecar({ jobId: 'j-demo01', jobDir, run: 'echo "$PREVIEW_SOCKET" > seen.txt; exec sleep 30', runDir, readDeny: [], path: '/usr/bin:/bin', cpuSec: 600, deps: { procs: async () => 1, command: plainCommand, hunt } })
      if ('error' in sc) throw new Error(sc.error)
      const sockDir = join(realpathSync(runDir), 'j-demo01.preview')
      expect(sc.where.socket).toBe(join(sockDir, 's'))
      expect(sc.route.target()).toEqual({ socket: join(sockDir, 's') })
      expect((await lstat(sockDir)).mode & 0o777).toBe(0o700)
      expect(await until(async () => (await readFile(join(jobDir, 'seen.txt'), 'utf8').catch(() => '')).trim() === sc.where.socket)).toBe(true)
      const rec = parseRecord(await readFile(join(sockDir, PREVIEW_RECORD_NAME), 'utf8'))!
      expect(rec.jobId).toBe('j-demo01')
      expect(rec.mark).toMatch(MACH_MARK_RE)
      expect(rec.startedAt).toBeGreaterThanOrEqual(t0)
      expect(rec.runs.length).toBe(1)
      const pid = rec.runs[0]!.pid
      expect(rec.runs[0]!.pgid).toBe(pid)
      expect(alive(pid)).toBe(true)
      // Nothing listens: the proxy is refused, never sent to a missing or swapped socket.
      expect(await sc.route.check()).toMatchObject({ ok: false, why: expect.stringContaining('not listening on its socket') })
      // A link in the socket's place is not a socket.
      await symlink('/var/run/demo-other.sock', sc.where.socket)
      expect(await sc.route.check()).toMatchObject({ ok: false })
      await rm(sc.where.socket)

      expect(await sc.stop()).toBe(true)
      expect(await until(() => !alive(pid))).toBe(true)
      // The hunt ran with its own mark, from when it began; then its folder went.
      expect(hunts.at(-1)).toEqual({ mark: rec.mark, since: rec.startedAt })
      expect(existsSync(sockDir)).toBe(false)
      expect(await sc.route.check()).toMatchObject({ ok: false, why: 'the job is ending' })
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('when the hunt cannot be made sure of, stop says so and the record is kept for the next start', async () => {
    const { root, jobDir, runDir } = await setup()
    try {
      const sc = await startPreviewSidecar({ jobId: 'j-demo01', jobDir, run: 'exec sleep 30', runDir, readDeny: [], path: '/usr/bin:/bin', cpuSec: 600, deps: { procs: async () => 1, command: plainCommand, hunt: async () => null } })
      if ('error' in sc) throw new Error(sc.error)
      const sockDir = join(realpathSync(runDir), 'j-demo01.preview')
      expect(await sc.stop()).toBe(false)
      expect(parseRecord(await readFile(join(sockDir, PREVIEW_RECORD_NAME), 'utf8'))).not.toBeNull()
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('a run that exits is hunted before it is restarted', async () => {
    const { root, jobDir, runDir } = await setup()
    let hunted = 0
    try {
      const sc = await startPreviewSidecar({ jobId: 'j-demo01', jobDir, run: 'exit 3', runDir, readDeny: [], path: '/usr/bin:/bin', cpuSec: 600, deps: { procs: async () => 1, command: plainCommand, hunt: async () => { hunted++; return 0 } } })
      if ('error' in sc) throw new Error(sc.error)
      expect(await until(() => hunted >= 1)).toBe(true)
      await sc.stop()
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('a folder an earlier run of this job left is hunted first; not sure, no preview', async () => {
    const { root, jobDir, runDir } = await setup()
    try {
      const old = { jobId: 'j-demo01', mark: newMark(), startedAt: 1700000000000, runs: [{ pid: 4242, pgid: 4242, at: 1 }] }
      await mkdir(join(runDir, 'j-demo01.preview'), { recursive: true })
      await writeFile(join(runDir, 'j-demo01.preview', PREVIEW_RECORD_NAME), JSON.stringify(old))
      const seen: string[] = []
      const r = await startPreviewSidecar({ jobId: 'j-demo01', jobDir, run: 'exec sleep 30', runDir, readDeny: [], path: '/usr/bin:/bin', cpuSec: 600, deps: { procs: async () => 1, command: plainCommand, hunt: async m => { seen.push(m); return null } } })
      expect(r).toMatchObject({ error: expect.stringContaining('earlier run') })
      expect(seen).toEqual([old.mark])
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('worker start: a sidecar a stopped worker left running is hunted by its record, never by a pid alone', () => {
  test('each recorded preview is hunted by its mark; one that could not be settled keeps its folder, the rest go', async () => {
    const home = await mkdtemp(join(tmpdir(), 'preview-sweep-'))
    try {
      const run = join(home, 'worker', 'run')
      const a = { jobId: 'j-left01', mark: newMark(), startedAt: 1700000000000, runs: [{ pid: 4242, pgid: 4242, at: 1 }] }
      const b = { jobId: 'j-left02', mark: newMark(), startedAt: 1700000005000, runs: [] }
      for (const r of [a, b]) { await mkdir(join(run, `${r.jobId}.preview`), { recursive: true }); await writeFile(join(run, `${r.jobId}.preview`, PREVIEW_RECORD_NAME), JSON.stringify(r)) }
      // Not records: a folder with a bad record, a link for a record, and a name that is not a job's.
      await mkdir(join(run, 'j-left03.preview'))
      await writeFile(join(run, 'j-left03.preview', PREVIEW_RECORD_NAME), '{"jobId":"j-left03","mark":"x","startedAt":1}')
      await mkdir(join(run, 'j-left04.preview'))
      await symlink(join(run, 'j-left01.preview', PREVIEW_RECORD_NAME), join(run, 'j-left04.preview', PREVIEW_RECORD_NAME))
      await mkdir(join(run, 'other.preview'))
      await writeFile(join(run, 'other.preview', PREVIEW_RECORD_NAME), JSON.stringify({ ...a, jobId: 'j-left05' }))

      const hunts: { mark: string; since: number }[] = []
      const hunt: Hunt = async (mark, since) => { hunts.push({ mark, since }); return mark === a.mark ? 2 : null }
      const lines: string[] = []
      expect([...await sweepPreviewLeftovers(run, l => lines.push(l), hunt)]).toEqual(['j-left02.preview'])
      expect(hunts.sort((x, y) => x.since - y.since)).toEqual([{ mark: a.mark, since: a.startedAt }, { mark: b.mark, since: b.startedAt }])
      expect(lines.some(l => l.includes('killed 2 processes') && l.includes('j-left01'))).toBe(true)
      expect(lines.some(l => l.includes('could not make sure') && l.includes('j-left02'))).toBe(true)

      // The whole sweep: the settled folder and the non-records go, the unsettled one stays.
      hunts.length = 0
      await sweepLeftovers({ home, botDirs: [], previewHunt: hunt } as never, () => {})
      expect(existsSync(join(run, 'j-left01.preview'))).toBe(false)
      expect(existsSync(join(run, 'j-left03.preview'))).toBe(false)
      expect(existsSync(join(run, 'j-left04.preview'))).toBe(false)
      expect(existsSync(join(run, 'j-left02.preview'))).toBe(true)
      expect(hunts.length).toBe(2)
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})

// ------------------------------------------------------------------ the hunt itself, on this Mac

const ffi = process.platform === 'darwin' && (() => { try { return !!require('bun:ffi').cc } catch { return false } })()

describe.skipIf(!ffi)('the hunt by mark on this Mac (killSandboxedByMark)', () => {
  test('a bad mark is refused; a sandboxed process of this user\'s that is not marked is never touched', async () => {
    expect(await killSandboxedByMark('Bad Mark', Date.now())).toBeNull()
    const since = Date.now() - 2000
    const c = spawn('/bin/sleep', ['30'], { stdio: 'ignore' })
    try {
      await Bun.sleep(200)
      // Whether or not this process runs in a sandbox of its own (a job's, say), that sandbox does not carry a fresh mark.
      expect(await killSandboxedByMark(newMark(), since)).toBe(0)
      expect(alive(c.pid!)).toBe(true)
    } finally { c.kill('SIGKILL') }
  })
})

// ------------------------------------------------------------------ live, where this computer allows it

/** Can this process run sandbox-exec and listen? Not inside a job's own sandbox (a sandbox cannot start another, or listen). */
const live = (() => {
  if (process.platform !== 'darwin') return false
  if (spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status !== 0) return false
  return spawnSync('/usr/bin/perl', ['-MIO::Socket::INET', '-e', 'exit(IO::Socket::INET->new(LocalAddr => "127.0.0.1", LocalPort => 0, Listen => 1) ? 0 : 1)']).status === 0
})()

const listenTcp = (srv: Server) => new Promise<number>((res, rej) => { srv.once('error', rej); srv.listen(0, '127.0.0.1', () => { const a = srv.address(); res(typeof a === 'object' && a ? a.port : 0) }) })
const listenSock = (srv: Server, path: string) => new Promise<void>((res, rej) => { srv.once('error', rej); srv.listen(path, () => res()) })

/** The sidecar's profile for a socket in `dir` (and its checkout `dir/j`), with a mark. */
function sidecarProfile(dir: string, mark = newMark()): { profile: string; sock: string; mark: string } {
  const sock = join(dir, 'run', 's')
  const profile = seatbeltProfile({ cwd: join(dir, 'j'), readDeny: [], writeDirs: [join(dir, 'j')], env: {}, execAny: true, listen: { socket: sock }, machMark: mark }, { literals: [], subpaths: [] })
  return { profile, sock, mark }
}
async function liveDir(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'preview-live-')))
  await mkdir(join(dir, 'j'))
  await mkdir(join(dir, 'run'), { mode: 0o700 })
  return dir
}
/** Run perl in the sidecar's profile and return what it printed. */
function perlIn(profile: string, script: string, cwd: string): string {
  const r = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/perl', '-MIO::Socket::IP', '-MIO::Socket::UNIX', '-MSocket', '-e', script], { cwd, encoding: 'utf8', timeout: 20_000 })
  return `${r.stdout}${r.stderr}`
}
const tcpBind = (addr: string, p: number) => `{ my $s = IO::Socket::IP->new(LocalHost => "${addr}", LocalPort => ${p}, Listen => 1, ReuseAddr => 1); print "${addr}=", ($s ? "ok" : "no"), "\\n"; close $s if $s; }`

describe('the sidecar profile and a link at its socket path', () => {
  test('Seatbelt cannot refuse a symlink there alone, so the grant is the one literal path and the proxy\'s lstat + inode check is the guard', () => {
    const { profile, sock } = sidecarProfile('/tmp/demo-host-dir')
    // A symlink and a socket are both a create at that path (no vnode exists yet for a (vnode-type SYMLINK) filter to see), so
    // no rule can allow the one and deny the other. What the profile does promise: the path itself, never its folder.
    const real = (profile.match(/\(allow file-read\* file-write\* \(literal ("[^"]*\/run\/s")\)\)/) ?? [])[1]
    expect(real).toBeDefined()
    expect(real!.endsWith('/demo-host-dir/run/s"')).toBe(true)
    expect(sock.endsWith('/demo-host-dir/run/s')).toBe(true)
    expect(profile).not.toMatch(/\(subpath "[^"]*\/run"\)/)
    expect(profile).not.toMatch(/deny file-write-create[^\n]*SYMLINK/)
  })
})

describe.skipIf(!live)('live: the sidecar\'s sandbox on this Mac', () => {
  test('no TCP bind at all, on 127.0.0.1, 0.0.0.0, :: or ::1 (and the same binds work outside it)', async () => {
    const dir = await liveDir()
    try {
      const { profile } = sidecarProfile(dir)
      const port = 41890
      const script = ['127.0.0.1', '0.0.0.0', '::', '::1'].map(a => tcpBind(a, port)).join(' ')
      // Control: outside the sandbox the port is free and the binds work (so a "no" below is the sandbox's).
      const ctl = spawnSync('/usr/bin/perl', ['-MIO::Socket::IP', '-e', tcpBind('127.0.0.1', port) + tcpBind('0.0.0.0', port)], { encoding: 'utf8' }).stdout
      expect(ctl).toContain('127.0.0.1=ok')
      expect(ctl).toContain('0.0.0.0=ok')
      const out = perlIn(profile, script, join(dir, 'j'))
      for (const a of ['127.0.0.1', '0.0.0.0', '::', '::1']) expect(out).toContain(`${a}=no`)
      expect(out).not.toContain('=ok')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('the socket works: it binds its one path and answers; never another path, and no link in its folder', async () => {
    const dir = await liveDir()
    try {
      const { profile, sock } = sidecarProfile(dir)
      const other = join(dir, 'run', 'other')
      // A Bun server (Perl answers before it reads, which Seatbelt resets): tries another path and a link, then listens on its one path.
      const script = `const net = require('node:net'), fs = require('node:fs');
        const tryListen = (p) => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, () => { s.close(); r(true) }) });
        (async () => {
          console.log('other=' + ((await tryListen(${JSON.stringify(other)})) ? 'ok' : 'no'));
          let link = 'ok'; try { fs.symlinkSync('/var/run/demo.sock', ${JSON.stringify(join(dir, 'run', 'l'))}) } catch { link = 'no' }
          console.log('link=' + link);
          const srv = net.createServer(c => { c.once('data', () => c.end('HELLO')) });
          srv.once('error', e => { console.log('sock=no ' + e.code); process.exit(1) });
          srv.listen(${JSON.stringify(sock)}, () => console.log('sock=ok'));
        })()`
      const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, process.execPath, '-e', script], { cwd: join(dir, 'j'), stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', d => { out += d })
      child.stderr.on('data', d => { out += d })
      expect(await until(() => out.includes('sock='), 15_000)).toBe(true)
      expect(out).toContain('other=no')
      expect(out).toContain('link=no')
      expect(out).toContain('sock=ok')
      const got = await new Promise<string>(res => { let g = ''; const c = connect({ path: sock }); c.on('connect', () => c.write('GET')); c.on('data', d => { g += d }); c.on('close', () => res(g)); c.on('error', () => res(g)) })
      expect(got).toBe('HELLO')
      child.kill('SIGKILL')
    } finally { await rm(dir, { recursive: true, force: true }) }
  }, 30_000)

  test('it connects nowhere: not a loopback service (a stand-in dashboard), not another Unix socket', async () => {
    const dir = await liveDir()
    const dash = createServer(s => s.end('DASHBOARD'))
    const other = createServer(s => s.end('OTHER'))
    const otherPath = join(dir, 'other.sock')
    try {
      const dp = await listenTcp(dash)
      await listenSock(other, otherPath)
      const { profile } = sidecarProfile(dir)
      const out = perlIn(profile, `my $c = IO::Socket::IP->new(PeerHost => "127.0.0.1", PeerPort => ${dp}, Timeout => 3); print "dash=", ($c ? "ok" : "no"), "\\n"; my $u = IO::Socket::UNIX->new(Type => SOCK_STREAM(), Peer => "${otherPath}"); print "unix=", ($u ? "ok" : "no"), "\\n";`, join(dir, 'j'))
      expect(out).toContain('dash=no')
      expect(out).toContain('unix=no')
    } finally { dash.close(); other.close(); await rm(dir, { recursive: true, force: true }) }
  })

  test('the hunt: a process that left the group and its session is found by the mark and killed; an unmarked sibling is not', async () => {
    const dir = await liveDir()
    try {
      const { profile, mark } = sidecarProfile(dir)
      const since = Date.now() - 1000
      // It forks a child into a new session (out of the group), writes the child's pid, and exits.
      const script = `my $p = fork(); if ($p == 0) { POSIX::setsid(); sleep 60; exit 0 } open(my $f, ">", "pid") or die; print $f $p; close $f; exit 0;`
      spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/perl', '-MPOSIX', '-e', script], { cwd: join(dir, 'j'), timeout: 10_000 })
      const escaped = Number(await readFile(join(dir, 'j', 'pid'), 'utf8'))
      expect(alive(escaped)).toBe(true)
      const sibling = spawn('/usr/bin/sandbox-exec', ['-p', sidecarProfile(dir).profile, '/bin/sleep', '60'], { stdio: 'ignore' })
      await Bun.sleep(200)
      expect(await killSandboxedByMark(mark, since)).toBeGreaterThanOrEqual(1)
      expect(await until(() => !alive(escaped))).toBe(true)
      expect(alive(sibling.pid!)).toBe(true)
      sibling.kill('SIGKILL')
    } finally { await rm(dir, { recursive: true, force: true }) }
  }, 60_000)
})

describe.skipIf(!live)('live: the job\'s proxy and its preview socket', () => {
  /** Send raw bytes to the proxy and collect the answer. */
  const ask = (port: number, text: string) => new Promise<string>(res => {
    const s: Socket = connect({ host: '127.0.0.1', port })
    let got = ''
    s.on('data', d => { got += d.toString('latin1') })
    s.on('close', () => res(got))
    s.on('error', () => res(got))
    s.write(text)
    setTimeout(() => s.destroy(), 3000)
  })

  test('preview.invalid reaches the socket only while it is the same socket; loopback and other ports stay refused', async () => {
    const dir = realpathSync(await mkdtemp(join(tmpdir(), 'preview-proxy-')))
    const sock = join(dir, 's')
    const seen: string[] = []
    const preview = createServer(s => { s.once('data', d => { seen.push(d.toString('latin1').split('\r\n')[0]!); s.end('HTTP/1.1 200 OK\r\ncontent-length: 7\r\nconnection: close\r\n\r\nPREVIEW') }) })
    const dash = createServer(s => s.end('HTTP/1.1 200 OK\r\n\r\nDASHBOARD'))
    await listenSock(preview, sock)
    const dp = await listenTcp(dash)
    let ids = ['1:1', '1:1']
    let calls = 0
    const proxy = await startEgressProxy({ hosts: [], anyHost: true, preview: { target: () => ({ socket: sock }), check: async () => ({ ok: true, id: ids[calls++ % 2]! }) } })
    try {
      const ok = await ask(proxy.port, 'GET http://preview.invalid/hello HTTP/1.1\r\nHost: preview.invalid\r\n\r\n')
      expect(ok).toContain('PREVIEW')
      expect(seen).toEqual(['GET /hello HTTP/1.1'])
      for (const req of [`GET http://127.0.0.1:${dp}/ HTTP/1.1\r\n\r\n`, `CONNECT 127.0.0.1:${dp} HTTP/1.1\r\n\r\n`, `CONNECT localhost:${dp} HTTP/1.1\r\n\r\n`, `CONNECT preview.invalid:${dp} HTTP/1.1\r\n\r\n`, `GET http://preview.invalid:${dp}/ HTTP/1.1\r\n\r\n`]) {
        const r = await ask(proxy.port, req)
        expect(r).not.toContain('DASHBOARD')
        expect(r).toMatch(/^HTTP\/1\.1 (403|405|404|400|502)/)
      }
      // The socket was swapped between the check and the connection: refused, and not a byte went to what was connected to.
      ids = ['1:1', '9:9']
      calls = 0
      const before = seen.length
      expect(await ask(proxy.port, 'GET http://preview.invalid/ HTTP/1.1\r\n\r\n')).toContain('socket changed')
      expect(seen.length).toBe(before)
    } finally { await proxy.close(); preview.close(); dash.close(); await rm(dir, { recursive: true, force: true }) }
  })
})
