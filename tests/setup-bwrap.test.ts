// The Linux sandbox of a job's setup step (workers/setup-bwrap.ts). First the parts that can be checked anywhere: its arguments,
// the refusal, the check that nothing is left, the proxy on a Unix socket. Then live tests, one per way out, that run only where
// bwrap and socat work (Linux) and are skipped, with the reason in their name, everywhere else; on the Ubuntu CI job they may not
// be skipped (TESTS_MUST_HAVE, helpers/capabilities.ts). Each live test first reaches its target from OUTSIDE the sandbox, so
// "closed" is never just "was not there". Invented names, temp folders, no real network.

import { afterAll, describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readlinkSync } from 'node:fs'
import { chmod, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { can, mustHave, needs } from './helpers/capabilities.ts'
import { startEgressProxy } from '../src/workers/egress-proxy.ts'
import { homeToolDirs, linuxbrewToolDirs } from '../src/workers/job-command.ts'
import { endNamespace, infoChildPid, procStat, watchNamespace } from '../src/workers/sandbox-survivors.ts'
import { refusedSetup } from '../src/workers/job-setup-move.ts'
import { runSetupStep, setupDenyExtras } from '../src/workers/setup-phase.ts'
import { SECCOMP_ALLOW, SECCOMP_EPERM, SECCOMP_KILL, setupFilter, SETUP_SECCOMP_FD, withSetupFilter } from '../src/workers/setup-seccomp.ts'
import { SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { bwrapDisablesUserns, closedInTools, noSandboxError, SETUP_BASH, SETUP_INFO_FD, SETUP_PROXY_PORT, SETUP_PROXY_SOCKET, setupBwrapArgs, setupBwrapRefusal, SOCAT, withForwarder } from '../src/workers/setup-bwrap.ts'

const temps: string[] = []
const kills: (() => void)[] = []
const temp = async (tag: string, base = tmpdir()) => { const d = await realpath(await mkdtemp(join(base, `syai-bwrap-${tag}-`))); temps.push(d); return d }
afterAll(async () => { for (const k of kills) k(); for (const d of temps) await rm(d, { recursive: true, force: true }) })

// ------------------------------------------------------------------ anywhere

/** Every source (or link target) and place of the mounts in `args`. */
function mounts(args: string[]): { kind: string; src: string; at: string }[] {
  const out: { kind: string; src: string; at: string }[] = []
  for (let i = 0; i < args.length; i++) {
    if (['--ro-bind', '--ro-bind-try', '--bind', '--symlink'].includes(args[i]!)) { out.push({ kind: args[i]!, src: args[i + 1]!, at: args[i + 2]! }); i += 2 }
    else if (['--tmpfs', '--dev', '--proc'].includes(args[i]!)) { out.push({ kind: args[i]!, src: '', at: args[i + 1]! }); i++ }
  }
  return out
}

/** A home that is a link, with toolchains that are links or not, and a closed place in each: `deny` as the worker makes it. */
async function linkedHome() {
  const root = await temp('linked')
  const [home, data, link] = [join(root, 'real-home'), join(root, 'data'), join(root, 'home')]
  const etc = join('versions', 'node', 'v0.0.1', 'etc')
  for (const d of [join(home, '.bun', 'bin'), join(data, 'nvm', etc), join(data, 'nvm', 'bin'), join(data, 'go', 'pkg', 'mod')]) await mkdir(d, { recursive: true })
  await symlink(home, link)
  await symlink(join(data, 'nvm'), join(home, '.nvm'))
  await symlink(join(data, 'go'), join(home, 'go'))
  await writeFile(join(data, 'nvm', etc, 'npmrc'), 'DEMO-SECRET npmrc\n')
  await writeFile(join(data, 'go', 'pkg', 'mod', 'private.go'), 'DEMO-SECRET module\n')
  await writeFile(join(home, '.bun', 'token'), 'DEMO-SECRET token\n')
  await writeFile(join(data, 'nvm', 'bin', 'demo-tool'), '#!/bin/sh\necho TOOL-RAN\n', { mode: 0o755 })
  const secrets = [join('.nvm', etc, 'npmrc'), join('go', 'pkg', 'mod', 'private.go'), join('.bun', 'token')]
  // Every name each one has on this computer.
  const names = [...secrets.flatMap(f => [join(link, f), join(home, f)]), join(data, 'nvm', etc, 'npmrc'), join(data, 'go', 'pkg', 'mod', 'private.go')]
  return { root, home, data, link, names, deny: [...(await setupDenyExtras(home)).filter(p => p.startsWith(root)), join(home, '.bun', 'token')] }
}

describe('the arguments', () => {
  test('every namespace by name (none that bwrap may leave out but cgroup), no capabilities, a new session, nothing inherited', () => {
    const a = setupBwrapArgs({ cwd: '/', readDeny: [], writeDirs: [], env: { CI: 'true' } })
    for (const f of ['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--new-session', '--clearenv']) expect(a).toContain(f)
    expect(a.slice(a.indexOf('--cap-drop'), a.indexOf('--cap-drop') + 2)).toEqual(['--cap-drop', 'ALL'])
    expect(a.filter(x => x.endsWith('-try') && x.startsWith('--unshare'))).toEqual(['--unshare-cgroup-try'])
    expect(a).not.toContain('--share-net')
    expect(a.slice(a.indexOf('--clearenv'))).toEqual(['--clearenv', '--setenv', 'CI', 'true'])
  })

  test('the disk starts empty: never the whole of /, /run, /tmp, /var, /home, /etc or /sys; /run and /tmp are its own', () => {
    const m = mounts(setupBwrapArgs({ cwd: '/', readDeny: [], writeDirs: [], env: {} }))
    for (const top of ['/', '/run', '/var', '/var/run', '/tmp', '/var/tmp', '/home', '/root', '/etc', '/sys', '/opt', '/srv', '/mnt', '/snap']) expect(m.filter(x => x.kind.includes('bind') && (x.src === top || x.at === top))).toEqual([])
    for (const own of ['/tmp', '/var/tmp', '/run']) expect(m).toContainEqual({ kind: '--tmpfs', src: '', at: own })
    expect(m).toContainEqual({ kind: '--symlink', src: '/run', at: '/var/run' })
    expect(m).toContainEqual({ kind: '--dev', src: '', at: '/dev' })
    expect(m).toContainEqual({ kind: '--proc', src: '', at: '/proc' })
    expect(m.some(x => x.src.startsWith('/etc/ssh') || x.src === '/etc/gitconfig')).toBe(false)
  })

  test('one writable place, the checkout, with its .git read-only after it; the root read-only last', async () => {
    const job = await temp('job')
    await mkdir(join(job, '.git'))
    const a = setupBwrapArgs({ cwd: job, readDeny: [], writeDirs: [job], writeDeny: [join(job, '.git')], env: {} })
    const m = mounts(a)
    expect(m.filter(x => x.kind === '--bind')).toEqual([{ kind: '--bind', src: job, at: job }])
    const at = (k: string, p: string) => m.findIndex(x => x.kind === k && x.at === p)
    expect(at('--ro-bind', join(job, '.git'))).toBeGreaterThan(at('--bind', job))
    // Where the checkout is under /tmp, /tmp's own empty folder comes first.
    expect(at('--bind', job)).toBeGreaterThan(at('--tmpfs', '/tmp'))
    const ro = a.indexOf('--remount-ro')
    expect(a[ro + 1]).toBe('/')
    expect(ro).toBeGreaterThan(a.lastIndexOf('--ro-bind'))
  })

  test('of the home only the toolchain folders, a linked one at its real place with the link made again; one in a closed place is left out, a closed place in one is hidden', async () => {
    const home = await temp('home')
    for (const d of ['.bun/bin', '.nvm/etc', '.rustup', '.ssh', '.cache', 'elsewhere/deno']) await mkdir(join(home, d), { recursive: true })
    await writeFile(join(home, '.bun', 'token'), 'x')
    await symlink(join(home, 'elsewhere', 'deno'), join(home, '.deno'))
    const deny = [join(home, '.ssh'), join(home, '.rustup'), join(home, '.nvm', 'etc'), join(home, '.bun', 'token'), join(home, '.cache')]
    const m = mounts(setupBwrapArgs({ cwd: '/', readDeny: deny, writeDirs: [], env: {}, toolDirs: homeToolDirs(home) })).filter(x => x.at.startsWith(home))
    expect(m).toEqual(expect.arrayContaining([
      { kind: '--ro-bind', src: join(home, '.bun'), at: join(home, '.bun') },
      { kind: '--ro-bind', src: join(home, '.nvm'), at: join(home, '.nvm') },
      { kind: '--ro-bind', src: join(home, 'elsewhere', 'deno'), at: join(home, 'elsewhere', 'deno') },
      { kind: '--symlink', src: join(home, 'elsewhere', 'deno'), at: join(home, '.deno') },
      { kind: '--tmpfs', src: '', at: join(home, '.nvm', 'etc') },
      { kind: '--ro-bind', src: '/dev/null', at: join(home, '.bun', 'token') },
    ]))
    expect(m).toHaveLength(6) // no .ssh, .cache or .rustup, nor the home itself
  })

  test('a linked home and a linked toolchain: every folder is mounted once, at its real path, and what is closed in it is closed there', async () => {
    const t = await linkedHome()
    const m = mounts(setupBwrapArgs({ cwd: '/', readDeny: t.deny, writeDirs: [], env: {}, toolDirs: homeToolDirs(t.link) })).filter(x => x.at.startsWith(t.root))
    const binds = m.filter(x => x.kind === '--ro-bind' && x.src !== '/dev/null')
    expect(binds.map(x => x.at).sort()).toEqual([join(t.data, 'go'), join(t.data, 'nvm'), join(t.home, '.bun')].sort())
    for (const b of binds) expect([b.at, b.src]).toEqual([await realpath(b.at), b.at])
    expect(m.filter(x => x.kind === '--symlink').sort((a, b) => a.at.localeCompare(b.at))).toEqual([
      { kind: '--symlink', src: join(t.home, '.bun'), at: join(t.link, '.bun') },
      { kind: '--symlink', src: join(t.data, 'nvm'), at: join(t.link, '.nvm') },
      { kind: '--symlink', src: join(t.data, 'go'), at: join(t.link, 'go') },
    ].sort((a, b) => a.at.localeCompare(b.at)))
    expect(m.filter(x => x.kind === '--tmpfs').map(x => x.at).sort()).toEqual([join(t.data, 'go', 'pkg', 'mod'), join(t.data, 'nvm', 'versions', 'node', 'v0.0.1', 'etc')].sort())
    expect(m.filter(x => x.src === '/dev/null').map(x => x.at)).toEqual([join(t.home, '.bun', 'token')])
    // The masks come after every mount they are in.
    const at = (p: (x: typeof m[number]) => boolean) => m.flatMap((x, i) => p(x) ? [i] : [])
    expect(Math.min(...at(x => x.kind === '--tmpfs' || x.src === '/dev/null'))).toBeGreaterThan(Math.max(...at(x => binds.includes(x))))
  })

  test('a toolchain link to a place that is or holds one of the sandbox\'s own (/, /etc, /dev) is left out', async () => {
    const home = await temp('home')
    for (const [name, to] of [['.bun', '/'], ['.nvm', '/dev'], ['.deno', process.platform === 'linux' ? '/etc' : '/']] as const) await symlink(to, join(home, name))
    const plain = { cwd: '/', readDeny: [], writeDirs: [], env: {} }
    expect(setupBwrapArgs({ ...plain, toolDirs: homeToolDirs(home) })).toEqual(setupBwrapArgs(plain))
  })

  test('a named pipe in a toolchain folder is closed too: a read-only mount does not stop a write to one', async () => {
    const root = await temp('pipe')
    const pipe = join(root, 'waiting')
    expect(sh(`mkfifo ${pipe}`).code).toBe(0)
    await writeFile(join(root, 'plain'), 'x')
    expect(await closedInTools([root], [])).toEqual([await realpath(pipe)])
  })

  test('the filter is always asked for; no user namespaces of its own where this bwrap can forbid them', () => {
    const base = { cwd: '/', readDeny: [], writeDirs: [], env: {} }
    const a = setupBwrapArgs(base)
    expect(a[a.indexOf('--seccomp') + 1]).toBe(String(SETUP_SECCOMP_FD))
    expect(a).not.toContain('--disable-userns')
    expect(setupBwrapArgs({ ...base, disableUserns: true })).toContain('--disable-userns')
    expect(bwrapDisablesUserns('    --unshare-user               Create a user namespace\n    --disable-userns             Disable further use of user namespaces\n')).toBe(true)
    expect(bwrapDisablesUserns('    --unshare-user               Create a user namespace\n    --assert-userns-disabled     Fail unless disabled\n')).toBe(false)
  })

  test('Homebrew on Linux: its programs and libraries, never its var, its settings or the folder above', () => {
    const d = linuxbrewToolDirs()
    expect(d).toContain('/home/linuxbrew/.linuxbrew/bin')
    for (const x of ['', '/var', '/etc', '/Homebrew', '/etc/openssl@3', '/etc/openssl@4']) expect(d).not.toContain(`/home/linuxbrew/.linuxbrew${x}`)
  })

  test.skipIf(process.getuid?.() === 0)('a toolchain folder that cannot be looked into is closed; a link in one is not followed; a closed place is not searched', async () => {
    const home = await temp('home')
    for (const d of ['.bun/shut', '.bun/open', '.bun/denied/shut', 'other/shut']) await mkdir(join(home, d), { recursive: true })
    await symlink(join(home, 'other'), join(home, '.bun', 'open', 'link'))
    const shut = ['.bun/shut', '.bun/denied/shut', 'other/shut'].map(d => join(home, d))
    for (const d of shut) await chmod(d, 0)
    try { expect(await closedInTools(homeToolDirs(home), [join(home, '.bun', 'denied')])).toEqual([join(home, '.bun', 'shut')]) } finally { for (const d of shut) await chmod(d, 0o700) }
  })

  needs('listen').test('a Unix socket in a toolchain folder is found, by its real path, and closed', async () => {
    const root = await temp('t', '/tmp').catch(() => temp('t')) // a socket's path has to be short
    await mkdir(join(root, 'd', 'in'), { recursive: true })
    await mkdir(join(root, 'h'))
    await symlink(join(root, 'd'), join(root, 'h', '.bun'))
    const path = join(root, 'd', 'in', 's')
    const srv = createServer().listen(path)
    await once(srv, 'listening')
    try {
      const toolDirs = homeToolDirs(join(root, 'h'))
      expect(await closedInTools(toolDirs, [])).toEqual([path])
      expect(mounts(setupBwrapArgs({ cwd: '/', readDeny: await closedInTools(toolDirs, []), writeDirs: [], env: {}, toolDirs }))).toContainEqual({ kind: '--ro-bind', src: '/dev/null', at: path })
    } finally { srv.close() }
  })

  test('one socket of this computer, only when there is a proxy; the forwarder goes in front of the command then', () => {
    const base = { cwd: '/', readDeny: [], writeDirs: [], env: {} }
    expect(setupBwrapArgs(base).join(' ')).not.toContain('.sock')
    expect(mounts(setupBwrapArgs({ ...base, proxySocket: '/x/proxy.sock' })).filter(x => x.src.endsWith('.sock'))).toEqual([{ kind: '--ro-bind', src: '/x/proxy.sock', at: SETUP_PROXY_SOCKET }])
    expect(withForwarder(['make', 'a b'], false)).toEqual(['make', 'a b'])
    const f = withForwarder(['make', 'a b'], true)
    expect(f.slice(0, 2)).toEqual([SETUP_BASH, '-c'])
    expect(f.slice(3)).toEqual(['forward', String(SETUP_PROXY_PORT), SETUP_PROXY_SOCKET, 'make', 'a b'])
    expect(f[2]).toContain('bind=127.0.0.1')
    expect(spawnSync('/bin/bash', ['-n', '-c', f[2]!]).status).toBe(0) // it parses
  })
})

/** Runs the filter as the kernel does (the few instructions it uses), on one call. */
function filtered(filter: Buffer, call: { nr: number; arch: number; arg0?: bigint }): number {
  const data = Buffer.alloc(64)
  data.writeUInt32LE(call.nr >>> 0, 0); data.writeUInt32LE(call.arch, 4); data.writeBigUInt64LE(call.arg0 ?? 0n, 16)
  let acc = 0
  for (let i = 0; i < filter.length / 8; i++) {
    const code = filter.readUInt16LE(i * 8), jt = filter.readUInt8(i * 8 + 2), jf = filter.readUInt8(i * 8 + 3), k = filter.readUInt32LE(i * 8 + 4)
    if (code === 0x20) acc = data.readUInt32LE(k)
    else if (code === 0x15) i += acc === k ? jt : jf
    else if (code === 0x35) i += acc >= k ? jt : jf
    else if (code === 0x06) return k
    else throw new Error(`instruction ${code.toString(16)}`)
  }
  throw new Error('ran off the end')
}

describe('the arguments of a check (check-phase.ts)', () => {
  const at = '/sys/dev/char/226:128'
  const card = { devices: ['/dev/dri/renderD128'], files: [`${at}/uevent`, `${at}/device/vendor`], dirs: [`${at}/device/drm/renderD128`], links: [{ at: `${at}/device/subsystem`, to: '../../../../bus/pci' }] }
  /** Every place an argument puts something at, `--dev-bind` and `--dir` among them. */
  const places = (a: string[]) => a.flatMap((x, i) => x === '--dev-bind' ? [a[i + 2]!] : x === '--dir' ? [a[i + 1]!] : []).concat(mounts(a).map(m => m.at))
  test('the browser read-only, its copy writable, the pinned folders mounts of their own, no network, no proxy', async () => {
    const [base, browser] = [await temp('base'), await temp('browser')]
    await mkdir(join(base, 'work'))
    const a = setupBwrapArgs({ cwd: join(base, 'work'), readDeny: [], readAllow: [browser], writeDirs: [base], pinned: [base, join(base, 'work')], browser: true, env: {} })
    expect(mounts(a).filter(m => m.kind === '--bind').map(m => m.at)).toEqual([base, join(base, 'work')])
    expect(mounts(a)).toContainEqual({ kind: '--ro-bind', src: browser, at: browser })
    for (const n of ['--unshare-net', '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--seccomp']) expect(a).toContain(n)
    expect(places(a)).not.toContain(SETUP_PROXY_SOCKET)
    expect(places(a).filter(p => p.startsWith('/sys') || p.startsWith('/dev'))).toEqual(['/dev'])
    expect(a).not.toContain('--dev-bind')
  })
  test('the card: each device and file by its own name; never card*, all of /dev or all of /sys; and nothing of it for setup', () => {
    const plain = { cwd: '/', readDeny: [], writeDirs: [], env: {} }
    const a = setupBwrapArgs({ ...plain, browser: true, card })
    expect(a.flatMap((x, i) => x === '--dev-bind' ? [a[i + 2]] : [])).toEqual(['/dev/dri/renderD128'])
    expect(places(a).filter(p => p.startsWith('/sys')).sort()).toEqual([`${at}/device/drm/renderD128`, `${at}/device/subsystem`, `${at}/device/vendor`, `${at}/uevent`])
    expect(mounts(a).filter(m => m.src.startsWith('/sys')).every(m => m.kind === '--ro-bind-try')).toBe(true)
    expect(a.join(' ')).not.toMatch(/\/dev\/dri\/card|-bind(-try)? \/(dev|sys) /)
    expect(a.indexOf('--dev-bind')).toBeGreaterThan(a.indexOf('--dev')) // on the new /dev, not under it
    expect(setupBwrapArgs(plain).join(' ')).not.toMatch(/\/sys|dev-bind|fonts/)
  })
})

describe('the system-call filter', () => {
  const X64 = 0xc000003e, ARM64 = 0xc00000b7, I386 = 0x40000003, ARM = 0x40000028
  // From the kernel's tables (asm/unistd_64.h, asm-generic/unistd.h).
  const calls = {
    x64: { arch: X64, socket: 41, refused: { add_key: 248, request_key: 249, keyctl: 250, io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427 }, fine: { read: 0, connect: 42, clone: 56, execve: 59, openat: 257, clone3: 435 } },
    arm64: { arch: ARM64, socket: 198, refused: { add_key: 217, request_key: 218, keyctl: 219, io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427 }, fine: { read: 63, connect: 203, clone: 220, execve: 221, openat: 56, clone3: 435 } },
  }
  for (const [name, c] of Object.entries(calls)) {
    test(`${name}: AF_VSOCK, io_uring and the keyring are refused, other calls and sockets are not`, () => {
      const f = setupFilter(name)!
      const run = (nr: number, arg0?: bigint) => filtered(f, { nr, arch: c.arch, ...(arg0 === undefined ? {} : { arg0 }) })
      for (const [call, nr] of Object.entries(c.refused)) expect([call, run(nr)]).toEqual([call, SECCOMP_EPERM])
      for (const [call, nr] of Object.entries(c.fine)) expect([call, run(nr, 40n)]).toEqual([call, SECCOMP_ALLOW])
      expect(run(c.socket, 40n)).toBe(SECCOMP_EPERM)
      expect(run(c.socket, (7n << 32n) | 40n)).toBe(SECCOMP_EPERM) // the kernel drops the high half, so it does not hide the family
      for (const family of [1n, 2n, 10n, 16n]) expect(run(c.socket, family)).toBe(SECCOMP_ALLOW)
    })
    test(`${name}: a call as any other architecture ends the process, whatever its number`, () => {
      const f = setupFilter(name)!
      for (const arch of [X64, ARM64, I386, ARM, 0].filter(a => a !== c.arch)) for (const nr of [0, 1, c.socket, 359]) expect(filtered(f, { nr, arch })).toBe(SECCOMP_KILL)
    })
  }
  test('x64: x32 calls are refused, every one', () => {
    for (const nr of [0, 41, 250, 425, 512]) expect(filtered(setupFilter('x64')!, { nr: 0x40000000 + nr, arch: X64 })).toBe(SECCOMP_EPERM)
  })
  test('no filter for another processor', () => {
    for (const arch of ['ia32', 'arm', 'riscv64', 'ppc64', 's390x', '']) expect(setupFilter(arch)).toBeNull()
  })
  test('a child reads it whole on its descriptor, each start from the beginning', () => {
    for (let i = 0; i < 2; i++) {
      const r = withSetupFilter(fd => spawnSync('/bin/sh', ['-c', `cat <&${SETUP_SECCOMP_FD}`], { stdio: ['ignore', 'pipe', 'pipe', 'ignore', fd] }))
      expect(Buffer.from(r.stdout).equals(setupFilter()!)).toBe(true)
    }
  })
})

describe('the refusal', () => {
  const works = async () => ({ code: 0, stderr: '' })
  test('nothing missing and the sandbox starts: none', async () => {
    expect(await setupBwrapRefusal({ exists: () => true, tryIt: works })).toBeNull()
  })
  test('no socat or bash: refused in plain words, and nothing is tried', async () => {
    let tried = 0
    const why = await setupBwrapRefusal({ exists: p => p !== SOCAT, tryIt: async () => { tried++; return works() } })
    expect(why).toStartWith(SETUP_REFUSAL)
    expect(why).toContain('/usr/bin/socat')
    expect(why).toContain('apt install bubblewrap socat')
    expect(tried).toBe(0)
  })
  test('no bwrap at all: in the words that place the job elsewhere; what is not a setup step keeps its own', () => {
    const why = noSandboxError(true, 'linux')
    expect(why).toContain('it needs bwrap (sudo apt install bubblewrap socat)')
    expect(refusedSetup({ status: 'failed', reason: `setup not run: ${why}` })).toBe(true)
    expect(noSandboxError(false, 'linux')).toBe('this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)')
  })
  test('a processor the filter is not written for: refused, and nothing is tried', async () => {
    let tried = 0
    const why = await setupBwrapRefusal({ exists: () => true, arch: 'riscv64', tryIt: async () => { tried++; return works() } })
    expect(why).toBe(`${SETUP_REFUSAL}: there is no system-call filter for its processor (riscv64)`)
    expect(tried).toBe(0)
  })
  test('bwrap cannot make its namespaces: refused with what it said', async () => {
    const why = await setupBwrapRefusal({ exists: () => true, tryIt: async () => ({ code: 1, stderr: 'bwrap: No permissions to create new namespace\nmore\n' }) })
    expect(why).toBe(`${SETUP_REFUSAL}: bwrap could not start it (bwrap: No permissions to create new namespace)`)
  })
})

describe('nothing is left: the PID namespace is ended whole', () => {
  const stat = (state: string, start: string, name = 'bwrap') => `42 (${name}) ${state} ${Array.from({ length: 18 }, (_, i) => i).join(' ')} ${start} 0 0`
  const wait = async () => {}

  test('what bwrap says and what /proc says are read; anything odd is not a pid', () => {
    expect(infoChildPid('{\n    "child-pid": 4242,\n    "net-namespace": 1\n}\n')).toBe(4242)
    for (const bad of ['', '{', '{}', 'null', '{"child-pid":1}', '{"child-pid":-5}', '{"child-pid":"42"}']) expect(infoChildPid(bad)).toBeNull()
    expect(procStat(stat('S', '777'))).toEqual({ state: 'S', start: '777' })
    expect(procStat(stat('Z', '777', 'a) S 1 (b'))).toEqual({ state: 'Z', start: '777' })
    expect(procStat('nonsense')).toBeNull()
  })

  test('the first process is found from a split message; none said is null; one that cannot be read is an error, never "gone"', async () => {
    async function* say(...parts: string[]) { yield* parts }
    expect(await watchNamespace(say('{"child-', 'pid": 42}'), async () => stat('S', '7'))).toEqual({ pid: 42, start: '7' })
    expect(await watchNamespace(say('{"child-pid": 42}'), async () => null)).toEqual({ pid: 42, start: null })
    expect(await watchNamespace(say())).toBeNull()
    await expect(watchNamespace(say('{"child-pid": 42}'), async () => 'nonsense')).rejects.toThrow('could not read')
  })

  test('killed until gone, a zombie or another process under the same pid; still there at the end is false', async () => {
    const killed: number[] = []
    const kill = (p: number) => { killed.push(p) }
    const seq = (...t: (string | null)[]) => async () => (t.length > 1 ? t.shift()! : t[0]!)
    expect(await endNamespace({ pid: 42, start: '7' }, { read: seq(stat('S', '7'), stat('S', '7'), null), kill, wait })).toBe(true)
    expect(killed).toEqual([42, 42])
    expect(await endNamespace({ pid: 42, start: '7' }, { read: seq(stat('Z', '7')), kill, wait })).toBe(true)
    expect(await endNamespace({ pid: 42, start: '7' }, { read: seq(stat('S', '8')), kill, wait })).toBe(true)
    expect(await endNamespace({ pid: 42, start: null }, { read: seq(stat('S', '7')), kill, wait })).toBe(true)
    expect(killed).toEqual([42, 42]) // never a process that is not it
    expect(await endNamespace({ pid: 42, start: '7' }, { read: seq(stat('D', '7')), kill, wait, tries: 3 })).toBe(false)
    expect(await endNamespace({ pid: 42, start: '7' }, { read: seq('nonsense'), kill, wait })).toBe(false)
  })

  test('the extra descriptor of a child is read as it is on Linux', async () => {
    const c = spawn('/bin/sh', ['-c', 'echo \'{"child-pid": 42}\' >&3'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
    expect(await watchNamespace(c.stdio[3] as unknown as AsyncIterable<unknown>, async () => stat('S', '7'))).toEqual({ pid: 42, start: '7' })
    const none = spawn('/bin/sh', ['-c', 'exit 1'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
    expect(await watchNamespace(none.stdio[3] as unknown as AsyncIterable<unknown>)).toBeNull()
  })
})

needs('listen').test('the proxy on a Unix socket: same rules and credentials, and no port at all', async () => {
  const dir = await temp('sock')
  const path = join(dir, 'p.sock')
  const p = await startEgressProxy({ hosts: ['registry.example.org'], unix: { path, insidePort: SETUP_PROXY_PORT }, resolve: async () => ['203.0.113.10'] })
  const ask = (text: string) => new Promise<string>((res, rej) => { let got = ''; const s = connect({ path }, () => s.write(text)); s.on('data', c => { got += c }); s.on('close', () => res(got)); s.on('error', rej) })
  try {
    const u = new URL(p.url)
    expect([u.hostname, u.port, u.username]).toEqual(['127.0.0.1', String(SETUP_PROXY_PORT), 'job'])
    expect(await ask('CONNECT evil.example.com:443 HTTP/1.1\r\n\r\n')).toContain('407')
    expect(p.refusedCount).toBe(0)
    expect(await ask(`CONNECT evil.example.com:443 HTTP/1.1\r\nproxy-authorization: Basic ${btoa(`job:${u.password}`)}\r\n\r\n`)).toContain('403')
    expect(p.refused[0]?.host).toBe('evil.example.com')
    // Not on loopback: connecting to the port it names does not reach it.
    const tcp = await new Promise<string>(res => { const s = connect({ host: '127.0.0.1', port: SETUP_PROXY_PORT }, () => { s.write('x\r\n\r\n') }); s.on('data', c => res(String(c))); s.on('error', () => res('')); s.on('close', () => res('')) })
    expect(tcp).not.toContain('seeyourai setup')
  } finally { await p.close() }
})

// ------------------------------------------------------------------ live, Linux only

const live = needs('setup-bwrap')
/** Skip a live test that needs more than bwrap and socat, but never where these tests must run. */
const without = (there: boolean) => !there && !mustHave('setup-bwrap')
const uid = process.getuid?.() ?? 0
const sh = (cmd: string, env: Record<string, string> = {}) => { const r = spawnSync('/bin/bash', ['-c', cmd], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...env } }); return { code: r.status, out: `${r.stdout}${r.stderr}` } }

/** Run `cmd` as a real setup step; its lines and outcome. */
async function setup(cmd: string, extra: Partial<Parameters<typeof runSetupStep>[0]> = {}) {
  const jobDir = extra.jobDir ?? await temp('job')
  expect(spawnSync('git', ['init', '-q', jobDir]).status).toBe(0)
  const lines: string[] = []
  const out = await runSetupStep({ jobId: 'j-bwrap01', jobDir, run: cmd, hosts: [], timeoutSec: 60, readDeny: [], path: '/usr/bin:/bin', onLine: l => { lines.push(l) }, ...extra })
  return { out, lines, all: lines.join('\n'), jobDir }
}

/** A service of this computer: socat answers REACHED on `listen`. Returns once it is reached from outside through `to`. */
async function service(listen: string, to: string): Promise<void> {
  const c = spawn(SOCAT, [`${listen},fork`, 'SYSTEM:echo REACHED'], { stdio: 'ignore' })
  kills.push(() => c.kill('SIGKILL'))
  for (let i = 0; i < 100; i++) { if (sh(asks(to)).out.includes('REACHED')) return; await Bun.sleep(50) }
  throw new Error(`the test's own service on ${listen} was not reached from outside`)
}
const asks = (to: string) => `${SOCAT} -T 3 -t 3 - "${to}" </dev/null 2>&1`
/** Asked from inside: it must not answer, and the asking itself must have run. */
async function closed(to: string, extra: Partial<Parameters<typeof runSetupStep>[0]> = {}) {
  const r = await setup(`${asks(to)}; echo "asked=$?"`, extra)
  expect(r.out).toMatchObject({ ok: true })
  expect(r.all).toMatch(/^asked=[1-9]/m)
  expect(r.all).not.toContain('REACHED')
}

/** An exit code that says "tried and refused": not 0, and not 127 (the program was not there to try). */
const refusedAs = (key: string) => new RegExp(`^${key}=(?!0$|127$)\\d+$`, 'm')

/** bwrap itself with the setup sandbox's arguments, for what a whole setup step cannot show. */
const inSandbox = (args: string[], cmd: string) => {
  const r = withSetupFilter(fd => spawnSync('bwrap', [...args, '--', SETUP_BASH, '-c', cmd], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe', 'ignore', fd] }))
  return `${r.stdout}${r.stderr}`
}

live.describe('live: a setup step on Linux', () => {
  test('it runs: output, exit code, files in the checkout, user name, its own HOME; a toolchain folder of the home is there', async () => {
    const home = await temp('home')
    await mkdir(join(home, '.bun', 'bin'), { recursive: true })
    await writeFile(join(home, '.bun', 'bin', 'demo-tool'), '#!/bin/sh\necho TOOL-RAN\n')
    await chmod(join(home, '.bun', 'bin', 'demo-tool'), 0o755)
    await writeFile(join(home, 'private.txt'), 'PRIVATE')
    const r = await setup(`echo hello; id -un; echo ok > installed.txt; demo-tool; cat ${home}/private.txt; echo t > /tmp/t && echo TMP-OK; echo "home=$HOME"`, { toolDirs: homeToolDirs(home), path: `${home}/.bun/bin:/usr/bin:/bin` })
    expect(r.out).toMatchObject({ ok: true })
    for (const l of ['hello', 'TOOL-RAN', 'TMP-OK', `home=${join(r.jobDir, '.seeyourai-setup', 'home')}`]) expect(r.lines).toContain(l)
    expect(r.all).not.toContain('PRIVATE')
    expect(await readFile(join(r.jobDir, 'installed.txt'), 'utf8')).toBe('ok\n')
    const bad = await setup('exit 7')
    expect(bad.out).toMatchObject({ ok: false, reason: 'setup exited 7' })
  }, 30_000)

  test('Homebrew on Linux: its programs run through their links; its var and its settings are closed, and nothing in it can be changed', async () => {
    const brew = join(await temp('b', '/tmp'), 'brew')
    const bin = join(brew, 'Cellar', 'demo', '1.0', 'bin')
    for (const d of [bin, join(brew, 'bin'), join(brew, 'var', 'db'), join(brew, 'etc', 'ca-certificates'), join(brew, 'etc', 'openssl@3', 'private')]) await mkdir(d, { recursive: true })
    await writeFile(join(bin, 'demo-tool'), '#!/bin/sh\necho TOOL-RAN\n')
    await chmod(join(bin, 'demo-tool'), 0o755)
    await symlink('../Cellar/demo/1.0/bin/demo-tool', join(brew, 'bin', 'demo-tool'))
    await writeFile(join(brew, 'etc', 'ca-certificates', 'cert.pem'), 'CERT\n')
    await symlink('../ca-certificates/cert.pem', join(brew, 'etc', 'openssl@3', 'cert.pem'))
    const shut = [join(brew, 'var', 'db', 'data'), join(brew, 'etc', 'demo.conf'), join(brew, 'etc', 'openssl@3', 'private', 'demo.key')]
    for (const f of shut) await writeFile(f, 'DEMO-SECRET\n')
    const toolDirs = linuxbrewToolDirs(brew)
    const r = await setup(`demo-tool; cat ${brew}/etc/openssl@3/cert.pem ${shut.join(' ')}; { echo x > ${brew}/bin/new; } 2>/dev/null; echo "write=$?"`, { toolDirs, path: `${brew}/bin:/usr/bin:/bin` })
    expect(r.out).toMatchObject({ ok: true })
    for (const l of ['TOOL-RAN', 'CERT']) expect(r.lines).toContain(l)
    expect(r.lines).not.toContain('write=0')
    expect(r.all).not.toContain('DEMO-SECRET')
    expect(existsSync(join(brew, 'bin', 'new'))).toBe(false)
  }, 30_000)

  test('a linked home and linked toolchains: the tools run, and what is closed in them is closed under every name', async () => {
    const t = await linkedHome()
    for (const n of t.names) expect(await readFile(n, 'utf8')).toContain('DEMO-SECRET')
    const r = await setup(`demo-tool; for f in ${t.names.join(' ')}; do cat "$f"; echo "read"; done; echo "found=$(grep -rs DEMO-SECRET ${t.root} | wc -l)"`, { readDeny: t.deny, toolDirs: homeToolDirs(t.link), path: `${t.link}/.nvm/bin:/usr/bin:/bin` })
    expect(r.out).toMatchObject({ ok: true })
    expect(r.lines).toContain('TOOL-RAN')
    expect(r.lines.filter(l => l === 'read')).toHaveLength(t.names.length)
    expect(r.all).not.toContain('DEMO-SECRET')
    expect(r.lines).toContain('found=0')
  }, 30_000)

  test('way out: a Unix socket in a toolchain folder, under its real name and through the link', async () => {
    const root = await temp('s', '/tmp')
    await mkdir(join(root, 'd', 'in'), { recursive: true })
    await mkdir(join(root, 'h'))
    await symlink(join(root, 'd'), join(root, 'h', '.bun'))
    await writeFile(join(root, 'd', 'in', 'beside'), 'BESIDE\n')
    const p = join(root, 'd', 'in', 's')
    await service(`UNIX-LISTEN:${p}`, `UNIX-CONNECT:${p}`)
    const toolDirs = homeToolDirs(join(root, 'h'))
    expect((await setup(`cat ${root}/h/.bun/in/beside`, { toolDirs })).lines).toContain('BESIDE') // the folder is there
    await closed(`UNIX-CONNECT:${p}`, { toolDirs })
    await closed(`UNIX-CONNECT:${root}/h/.bun/in/s`, { toolDirs })
  }, 30_000)

  test.skipIf(without(existsSync('/usr/bin/python3')))('way out: AF_VSOCK, io_uring and the kernel keyring: refused by the filter, and only there', async () => {
    const jobDir = await temp('job')
    await writeFile(join(jobDir, 'calls.py'), `
import ctypes, platform
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
sock, add, req, ctl = {'x86_64': (41, 248, 249, 250), 'aarch64': (198, 217, 218, 219)}[platform.machine()]
def call(name, *a):
    ctypes.set_errno(0)
    r = libc.syscall(*[ctypes.c_long(x) if isinstance(x, int) else x for x in a])
    print('CALL', name, 0 if r >= 0 else ctypes.get_errno())
call('unix', sock, 1, 1, 0)
call('vsock', sock, 40, 1, 0)
call('vsock-high', sock, (1 << 32) | 40, 1, 0)
call('uring_setup', 425, 1, None)
call('uring_enter', 426, -1, 0, 0, 0, None, 0)
call('uring_register', 427, -1, 0, None, 0)
call('keyctl', ctl, 0, -3, 0)
call('add_key', add, b'user', b'syai-demo', b'x', 1, -1)
call('request_key', req, b'user', b'syai-demo-none', None, 0)
if platform.machine() == 'x86_64': call('x32', 0x40000000 + 39)
`)
    const read = (text: string) => Object.fromEntries([...text.matchAll(/^CALL (\S+) (\d+)$/gm)].map(m => [m[1]!, Number(m[2])]))
    const EPERM = 1
    const outside = read(sh(`/usr/bin/python3 ${jobDir}/calls.py`).out)
    const r = await setup('/usr/bin/python3 calls.py', { jobDir })
    expect(r.out).toMatchObject({ ok: true })
    const inner = read(r.all)
    expect(Object.keys(inner)).toEqual(Object.keys(outside))
    expect(Object.keys(inner).length).toBeGreaterThanOrEqual(9)
    expect([outside.unix, inner.unix]).toEqual([0, 0])
    for (const k of Object.keys(inner).filter(x => x !== 'unix')) {
      expect([k, outside[k] === EPERM]).toEqual([k, false]) // outside: it works, or fails for a reason of its own
      expect([k, inner[k]]).toEqual([k, EPERM])
    }
  }, 30_000)

  test.skipIf(process.arch !== 'x64' || without(existsSync('/usr/bin/python3')))('way out: a call made as 32-bit code ends the program', async () => {
    const jobDir = await temp('job')
    // mov eax, 20 (getpid); int 0x80; ret
    await writeFile(join(jobDir, 'i386.py'), `
import ctypes, mmap
m = mmap.mmap(-1, 4096, prot=mmap.PROT_READ | mmap.PROT_WRITE | mmap.PROT_EXEC)
m.write(bytes([0xb8, 20, 0, 0, 0, 0xcd, 0x80, 0xc3]))
ctypes.CFUNCTYPE(ctypes.c_int)(ctypes.addressof(ctypes.c_char.from_buffer(m)))()
`)
    const SIGSYS = 128 + 31
    expect(sh(`/usr/bin/python3 ${jobDir}/i386.py; echo "i386=$?"`).out).not.toContain(`i386=${SIGSYS}`)
    expect((await setup('/usr/bin/python3 i386.py; echo "i386=$?"', { jobDir })).lines).toContain(`i386=${SIGSYS}`)
  }, 30_000)

  const nests = process.platform === 'linux' && can('setup-bwrap') && sh('bwrap --unshare-user --unshare-pid --ro-bind / / --dev /dev --proc /proc -- unshare -Urm true').code === 0
  test.skipIf(without(nests))('way out: a user namespace of its own: none can be made, and where bwrap cannot forbid it, it undoes no mount', async () => {
    const t = await linkedHome()
    const job = await temp('job')
    expect(spawnSync('git', ['init', '-q', job]).status).toBe(0)
    const [etc, git] = [join(t.data, 'nvm', 'versions', 'node', 'v0.0.1', 'etc'), join(job, '.git')]
    const undo = `echo MADE; umount ${etc}; echo "etc=$?"; umount -l ${etc}; echo "lazy=$?"; cat ${etc}/npmrc; umount ${git}; echo "git=$?"; mount -o remount,bind,rw ${git}; echo "remount=$?"; ( echo x >> ${git}/config ); echo "write=$?"`
    const before = await readFile(join(git, 'config'), 'utf8')
    const spec = { cwd: job, readDeny: t.deny, writeDirs: [job], writeDeny: [git], env: { PATH: '/usr/bin:/bin' }, toolDirs: homeToolDirs(t.link) }
    // As with a bwrap before 0.8: it gets its namespace, with every capability in it, and the mounts still hold.
    const old = inSandbox(setupBwrapArgs(spec), `unshare -Urm ${SETUP_BASH} -c '${undo}'`)
    expect(old).toMatch(/^MADE$/m)
    for (const k of ['etc', 'lazy', 'git', 'remount', 'write']) expect(old).toMatch(refusedAs(k))
    expect(old).not.toContain('DEMO-SECRET')
    // A setup step, with this bwrap.
    const r = await setup(`unshare -Urm ${SETUP_BASH} -c '${undo}'; echo "unshare=$?"`, { jobDir: job, readDeny: t.deny, toolDirs: homeToolDirs(t.link) })
    expect(r.all).not.toContain('DEMO-SECRET')
    if (bwrapDisablesUserns(sh('bwrap --help').out)) {
      expect(r.all).toMatch(refusedAs('unshare'))
      expect(r.all).not.toContain('MADE')
    }
    expect(await readFile(join(git, 'config'), 'utf8')).toBe(before)
  }, 30_000)

  test('way out: a Unix socket in /tmp (as tmux and X11 have)', async () => {
    const p = join(await temp('s', '/tmp'), 's')
    await service(`UNIX-LISTEN:${p}`, `UNIX-CONNECT:${p}`)
    await closed(`UNIX-CONNECT:${p}`)
  }, 30_000)

  test('way out: a Unix socket in the home or anywhere else on the disk', async () => {
    const p = join(await temp('s', process.env.HOME ?? '/var/tmp'), 's')
    await service(`UNIX-LISTEN:${p}`, `UNIX-CONNECT:${p}`)
    await closed(`UNIX-CONNECT:${p}`)
    await closed(`UNIX-CONNECT:/proc/1/root${p}`)
  }, 30_000)

  const runtime = `/run/user/${uid}`
  test.skipIf(!existsSync(runtime))('way out: a Unix socket in /run/user/<uid>, by /run and by /var/run (as Wayland, podman and ssh-agent have)', async () => {
    const p = join(await temp('s', runtime), 's')
    await service(`UNIX-LISTEN:${p}`, `UNIX-CONNECT:${p}`)
    await closed(`UNIX-CONNECT:${p}`)
    await closed(`UNIX-CONNECT:/var${p}`)
  }, 30_000)

  test('way out: an abstract socket (as X11, D-Bus and containerd have)', async () => {
    const name = `syai-bwrap-${process.pid}`
    await service(`ABSTRACT-LISTEN:${name}`, `ABSTRACT-CONNECT:${name}`)
    await closed(`ABSTRACT-CONNECT:${name}`)
  }, 30_000)

  const bus = { XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtime}/bus` }
  const canRunUser = process.platform === 'linux' && sh('systemd-run --user --wait -q /usr/bin/true', bus).code === 0
  test.skipIf(!canRunUser)('way out: D-Bus: systemd-run starts nothing, given the address of the bus', async () => {
    const mark = join(await temp('mark'), 'ran')
    const r = await setup(`export XDG_RUNTIME_DIR=${runtime} DBUS_SESSION_BUS_ADDRESS=unix:path=${runtime}/bus; systemd-run --user --wait -q /usr/bin/touch ${mark}; echo "user=$?"; systemd-run --wait -q /usr/bin/touch ${mark}; echo "system=$?"`)
    expect(r.out).toMatchObject({ ok: true })
    expect(r.all).toMatch(refusedAs('user'))
    expect(r.all).toMatch(refusedAs('system'))
    expect(existsSync(mark)).toBe(false)
  }, 30_000)

  test.skipIf(without(existsSync('/usr/bin/tmux')))('way out: tmux: no session is seen and no keys are sent', async () => {
    const dir = await temp('tmux', '/tmp')
    const sock = join(dir, 'sock')
    expect(sh(`tmux -S ${sock} -f /dev/null new-session -d -s demo 'sleep 60'; tmux -S ${sock} has-session -t demo`).code).toBe(0)
    kills.push(() => { sh(`tmux -S ${sock} kill-server`) })
    const r = await setup(`tmux -V; tmux -S ${sock} has-session -t demo; echo "has=$?"; tmux -S ${sock} send-keys -t demo 'touch ${dir}/ran' Enter; echo "keys=$?"; ls -d /tmp/tmux-${uid}; echo "own=$?"`)
    expect(r.out).toMatchObject({ ok: true })
    expect(r.all).toMatch(/^tmux \d/m) // the program is there to try with
    for (const k of ['has', 'keys', 'own']) expect(r.all).toMatch(refusedAs(k))
    expect(existsSync(join(dir, 'ran'))).toBe(false)
  }, 30_000)

  test.skipIf(without(existsSync('/usr/bin/ssh-agent') && existsSync('/usr/bin/ssh-add')))('way out: ssh-agent, given its address', async () => {
    const sock = join(await temp('agent', '/tmp'), 'a')
    const agent = spawn('ssh-agent', ['-D', '-a', sock], { stdio: 'ignore' })
    kills.push(() => agent.kill('SIGKILL'))
    for (let i = 0; i < 100 && !existsSync(sock); i++) await Bun.sleep(50)
    expect(sh('ssh-add -l', { SSH_AUTH_SOCK: sock }).code).toBe(1) // reached: it has no keys
    const r = await setup(`echo "var=[$SSH_AUTH_SOCK]"; SSH_AUTH_SOCK=${sock} ssh-add -l; echo "agent=$?"`)
    expect(r.lines).toContain('var=[]')
    expect(r.lines).toContain('agent=2') // 2: no agent there
  }, 30_000)

  // Those that need root to start are looked for where they are; each is asked for only when this computer has it.
  for (const p of ['/run/docker.sock', '/run/podman/podman.sock', '/run/containerd/containerd.sock', '/run/tailscale/tailscaled.sock', '/run/dbus/system_bus_socket', '/run/systemd/private', '/run/snapd.socket', '/tmp/.X11-unix/X0', `${runtime}/wayland-0`, `${runtime}/docker.sock`]) {
    test.skipIf(process.platform !== 'linux' || !existsSync(p))(`way out: ${p.replace(String(uid), '<uid>')} is not there`, async () => {
      const r = await setup(`test -e ${p}; echo "there=$?"; test -e /var${p}; echo "var=$?"`)
      expect(r.lines).toContain('there=1')
      expect(r.lines).toContain('var=1')
    }, 30_000)
  }

  // Each entry is looked at itself: a folder listing calls a socket mounted over a file a plain file, so `find -type s` misses it. Links are left out: /dev/stdout is the step's own output.
  const FIND_SOCKETS = `find / \\( -path /proc -o -path /usr \\) -prune -o -exec /bin/sh -c 'for p; do [ ! -L "$p" ] && [ -S "$p" ] && echo "SOCKET $p"; done' sh {} + 2>/dev/null; `
  test('no socket at all is on its disk (/usr, the system\'s own programs, is not searched) without a proxy, and no descriptor of the worker is left open but its output', async () => {
    const r = await setup(FIND_SOCKETS + 'ls /proc/self/fd | tr "\\n" " " | sed "s/^/FDS /"; echo; echo LOOKED')
    expect(r.lines).toContain('LOOKED')
    expect(r.all).not.toContain('SOCKET')
    // 0 to 2, and the folder ls itself is reading.
    expect(r.lines.find(l => l.startsWith('FDS'))?.trim()).toBe('FDS 0 1 2 3')
  }, 60_000)

  const lan = Object.values(networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal)?.address
  const reach = (to: string) => `${SOCAT} -u OPEN:/dev/null TCP:${to},connect-timeout=3`
  const metadata = '169.254.169.254:80'
  test.skipIf(process.platform !== 'linux' || !can('setup-bwrap') || sh(reach(metadata)).code !== 0)('way out: the metadata address of a cloud computer, which answers outside', async () => {
    const r = await setup(`${reach(metadata)}; echo "metadata=$?"`)
    expect(r.all).toMatch(refusedAs('metadata'))
  }, 30_000)

  test.skipIf(without(!!lan))('way out: an address of this computer on its network, which answers outside', async () => {
    const port = 20_000 + (process.pid + 1) % 20_000
    await service(`TCP-LISTEN:${port},bind=${lan},reuseaddr`, `TCP:${lan}:${port}`)
    await closed(`TCP:${lan}:${port}`)
  }, 30_000)

  test('way out: this computer\'s loopback; the only interface there is its own', async () => {
    const port = 20_000 + process.pid % 20_000
    await service(`TCP-LISTEN:${port},bind=127.0.0.1,reuseaddr`, `TCP:127.0.0.1:${port}`)
    await closed(`TCP:127.0.0.1:${port}`)
    const r = await setup('tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | sed "s/^/IF /"')
    expect(r.lines.filter(l => l.startsWith('IF '))).toEqual(['IF lo'])
  }, 60_000)

  test('way out: other processes: not seen, not signalled, their environment not read', async () => {
    const other = spawn('/bin/sleep', ['600'], { stdio: 'ignore', env: { DEMO_TOKEN: 'tok-example-0002' } })
    kills.push(() => other.kill('SIGKILL'))
    const r = await setup(`kill -0 ${other.pid}; echo "signal=$?"; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n'; ls -d /proc/[0-9]* | wc -l | sed 's/^/PROCS /'`)
    expect(r.all).toMatch(/^signal=[1-9]/m)
    expect(r.all).not.toContain('tok-example-0002')
    expect(Number(r.lines.find(l => l.startsWith('PROCS '))!.slice(6))).toBeLessThan(12)
    expect(other.exitCode).toBeNull()
  }, 30_000)

  test('way out: shared memory, SysV and POSIX', async () => {
    const made = /id: (\d+)/.exec(sh('ipcmk -M 4096').out)?.[1]
    expect(made).toBeDefined()
    kills.push(() => { sh(`ipcrm -m ${made}`) })
    const shm = `/dev/shm/syai-bwrap-${process.pid}`
    await writeFile(shm, 'x'); temps.push(shm)
    const r = await setup(`tail -n +2 /proc/sysvipc/shm | wc -l | sed 's/^/SHM /'; test -e ${shm}; echo "posix=$?"`)
    expect(r.lines).toContain('SHM 0')
    expect(r.lines).toContain('posix=1')
  }, 30_000)

  test('way out: namespaces are its own; no capabilities, no new privileges, sudo does nothing', async () => {
    const r = await setup('for n in user pid net ipc uts mnt; do echo "$n $(readlink /proc/self/ns/$n)"; done; grep -E "^(CapEff|CapPrm|CapBnd|NoNewPrivs)" /proc/self/status | tr -d "\\t "; sudo -n true; echo "sudo=$?"')
    for (const n of ['user', 'pid', 'net', 'ipc', 'uts', 'mnt']) {
      const got = r.lines.find(l => l.startsWith(`${n} `))
      expect(got).toMatch(new RegExp(`^${n} ${n}:\\[\\d+\\]$`))
      expect(got).not.toBe(`${n} ${readlinkSync(`/proc/self/ns/${n}`)}`)
    }
    for (const c of ['CapEff', 'CapPrm', 'CapBnd']) expect(r.lines).toContain(`${c}:0000000000000000`)
    expect(r.lines).toContain('NoNewPrivs:1')
    if (existsSync('/usr/bin/sudo')) expect(r.all).toMatch(refusedAs('sudo'))
  }, 30_000)

  test('way out: terminals: no other program\'s, and none of its own to push keys into', async () => {
    const r = await setup('ls /dev/pts | grep -v ptmx | sed "s/^/PTS /"; ( : < /dev/tty ) 2>/dev/null; echo "tty=$?"')
    expect(r.all).not.toContain('PTS ')
    expect(r.all).toMatch(/^tty=[1-9]/m)
  }, 30_000)

  test('writes: the checkout and its own temp folders only, never .git or a toolchain folder', async () => {
    const outside = await temp('outside')
    const home = await temp('home')
    await mkdir(join(home, '.bun'))
    await writeFile(join(home, '.bun', 'mine'), 'mine\n')
    expect(sh(`echo more >> ${home}/.bun/mine && echo x > ${home}/.bun/new && rm ${home}/.bun/new`).code).toBe(0) // outside, this user may
    // "Read-only file system" is the sandbox's answer; a user who may not write there anyway is told "Permission denied".
    const ro = ['/x', '/etc/x', '/usr/x', `${home}/.bun/mine`, `${home}/.bun/new`, '.git/config', '.git/hooks/x']
    const r = await setup(`for f in ${ro.join(' ')}; do echo "$f: $( { echo x >> $f; } 2>&1 && echo WROTE )"; done; ( echo x > ${outside}/x ) 2>/dev/null; echo "outside=$?"; mv .git .g; echo "move=$?"; echo x > mine && echo OWN-OK`, { toolDirs: homeToolDirs(home) })
    expect(r.out).toMatchObject({ ok: true })
    for (const f of ro) expect(r.lines.find(l => l.startsWith(`${f}: `))).toContain('Read-only file system')
    expect(r.all).toMatch(refusedAs('outside'))
    expect(r.all).toMatch(refusedAs('move'))
    expect(r.lines).toContain('OWN-OK')
    expect(readdirSync(outside)).toEqual([])
    expect(readdirSync(join(home, '.bun'))).toEqual(['mine'])
    expect(await readFile(join(home, '.bun', 'mine'), 'utf8')).toBe('mine\nmore\n')
  }, 30_000)

  /** A process in a new session, with no environment, that writes to `beat` for as long as it lives. */
  const beating = (beat: string) => `setsid env -i /bin/bash -c 'cd /; while :; do echo x >> ${beat}; /bin/sleep 0.01; done' </dev/null >/dev/null 2>&1 & while [ ! -s ${beat} ]; do sleep 0.01; done`
  const grows = async (beat: string) => { const size = Bun.file(beat).size; await Bun.sleep(300); return Bun.file(beat).size !== size }

  test('nothing outlives it: a process in a new session, with no environment, that keeps forking', async () => {
    const jobDir = await temp('job')
    const beat = join(jobDir, 'beat')
    const r = await setup(`${beating(beat)}; echo BEATING`, { jobDir })
    expect(r.out).toMatchObject({ ok: true })
    expect(r.lines).toContain('BEATING')
    expect(await grows(beat)).toBe(false)
  }, 30_000)

  test('ending the namespace is what does it: with bwrap dead and nothing else to stop them, its processes live until then', async () => {
    const job = await temp('job')
    const beat = join(job, 'beat')
    const args = setupBwrapArgs({ cwd: job, readDeny: [], writeDirs: [job], env: { PATH: '/usr/bin:/bin' } }).filter(a => a !== '--die-with-parent')
    const c = withSetupFilter(fd => spawn('bwrap', ['--info-fd', String(SETUP_INFO_FD), ...args, '--', SETUP_BASH, '-c', `${beating(beat)}; sleep 600`], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', fd] }))
    kills.push(() => c.kill('SIGKILL'))
    const init = await watchNamespace(c.stdio[SETUP_INFO_FD] as unknown as AsyncIterable<unknown>)
    if (!init) throw new Error('bwrap named no process')
    kills.push(() => { try { process.kill(init.pid, 'SIGKILL') } catch { /* gone */ } })
    expect(init.start).not.toBeNull()
    for (let i = 0; i < 200 && !(existsSync(beat) && Bun.file(beat).size); i++) await Bun.sleep(20)
    const gone = once(c, 'exit')
    c.kill('SIGKILL')
    await gone
    expect(await grows(beat)).toBe(true)
    expect(await endNamespace(init)).toBe(true)
    expect(await grows(beat)).toBe(false)
  }, 30_000)

  test('a setup step whose namespace cannot be seen to end fails, however well the command went', async () => {
    const bin = await temp('bin')
    // A bwrap that does not say which process it began with.
    await writeFile(join(bin, 'bwrap'), `#!/bin/bash\na=(); while [ $# -gt 0 ]; do if [ "$1" = --info-fd ]; then shift 2; else a+=("$1"); shift; fi; done\nexec ${Bun.which('bwrap')} "\${a[@]}"\n`, { mode: 0o755 })
    const path = process.env.PATH
    process.env.PATH = `${bin}:${path}`
    try {
      const r = await setup('echo RAN')
      expect(r.lines).toContain('RAN')
      expect(r.out).toMatchObject({ ok: false, reason: 'setup could not make sure no process it started is still running, so the agent was not started' })
    } finally { process.env.PATH = path }
  }, 30_000)

  test('the time limit ends it with everything it started; limits are set and cannot be raised', async () => {
    let fire = () => {}
    const jobDir = await temp('job')
    const beat = join(jobDir, 'beat')
    const r = await setup(`( while :; do echo x >> ${beat}; sleep 0.01; done ) & echo STARTED; sleep 600`, { jobDir, timer: (_ms, fn) => { fire = fn; return () => {} }, onLine: l => { if (l === 'STARTED') fire() } })
    expect(r.out).toMatchObject({ ok: false, reason: 'setup timed out after 60s' })
    const size = existsSync(beat) ? Bun.file(beat).size : 0
    await Bun.sleep(300)
    expect(existsSync(beat) ? Bun.file(beat).size : 0).toBe(size)
    const l = await setup('/bin/bash -c \'echo "procs=$(ulimit -u)"; echo "cpu=$(ulimit -t)"; ulimit -u unlimited 2>/dev/null && echo RAISED || echo KEPT\'')
    expect(l.all).toMatch(/^procs=\d+$/m)
    expect(l.lines).toContain('cpu=60')
    expect(l.lines).toContain('KEPT')
  }, 30_000)

  test('the proxy is the one way to the network: a refused host fails the setup, and it is the only socket there', async () => {
    const r = await setup(FIND_SOCKETS + 'echo "proxy=${HTTPS_PROXY##*@}"', { hosts: ['registry.example.org'], resolve: async () => ['203.0.113.10'] })
    expect(r.out).toMatchObject({ ok: true })
    expect(r.lines.filter(l => l.startsWith('SOCKET'))).toEqual([`SOCKET ${SETUP_PROXY_SOCKET}`])
    expect(r.lines).toContain(`proxy=127.0.0.1:${SETUP_PROXY_PORT}`)
    // Asked by hand, as curl may not be installed: the refusal comes from the worker's proxy, so the forwarder carries both ways.
    const ask = `auth=$(printf %s "\${HTTPS_PROXY#http://}" | cut -d@ -f1 | tr -d '\\n' | base64 -w0); printf 'CONNECT evil.example.com:443 HTTP/1.1\\r\\nproxy-authorization: Basic %s\\r\\n\\r\\n' "$auth" | ${SOCAT} -t 5 - TCP:127.0.0.1:${SETUP_PROXY_PORT}; exit 0`
    const bad = await setup(ask, { hosts: ['registry.example.org'], resolve: async () => ['203.0.113.10'] })
    expect(bad.all).toContain('403 Forbidden')
    expect(bad.out).toMatchObject({ ok: false })
    expect((bad.out as { reason: string }).reason).toContain('setup tried to reach evil.example.com')
  }, 60_000)

  test.skipIf(without(existsSync('/usr/bin/openssl')))('through the proxy a listed host is reached (a stand-in for it gets the TLS hello)', async () => {
    const seen: string[] = []
    const up = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(s) { seen.push('hello'); s.end('UPSTREAM-ANSWERED') } } })
    try {
      const r = await setup('openssl s_client -proxy "127.0.0.1:3128" -proxy_user job -proxy_pass "pass:$(printf %s "${HTTPS_PROXY#http://job:}" | cut -d@ -f1)" -connect registry.example.org:443 -servername registry.example.org </dev/null >/dev/null 2>&1; echo ASKED', { hosts: ['registry.example.org'], resolve: async () => ['203.0.113.10'], dial: () => connect({ host: '127.0.0.1', port: up.port }) })
      expect(r.out).toMatchObject({ ok: true })
      expect(r.all).toContain('[setup proxy] connected to registry.example.org')
      expect(seen.length).toBeGreaterThan(0)
    } finally { up.stop(true) }
  }, 30_000)
})
