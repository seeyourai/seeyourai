// Run one command inside a sandbox that reads only what a job could read and writes only where it is told (docs/WORKERS.md).
//
// The worker uses it for the one thing it must do on a folder the job could write: pack the job's commits with git
// (workers/job-bundle.ts). That folder is untrusted, and git run on it outside the job's sandbox could be sent to places the job
// was kept out of (a link in its .git, a config that names a program). So git runs in a sandbox with the SAME deny-read list the job
// had, no network, and write access to the job's folder and one output folder only. If no sandbox is available the command is
// NOT run: never a fallback to running unsandboxed.
//
//   macOS : sandbox-exec with a generated profile (deny file-write*, deny network*, deny process-exec* but git, deny-read of the list)
//           A job's setup step (setup-phase.ts) uses the same profile with any program allowed to run and one loopback port open: its proxy.
//           A repo's check (check-phase.ts) uses setup's profile with no proxy, a few ports of its own (`ports`) and what a headless browser needs (`browser`).
//   Linux : bwrap --unshare-all --die-with-parent (new pid, net, ipc, uts namespaces), the whole disk read-only, the deny-read list
//           hidden behind empty folders, writes only into the folders named.
//           A job's setup step and a check get a stricter one, built from an empty disk (setup-bwrap.ts).

import type { LinuxCard } from './gpu-check.ts'
import type { JobUnit } from './job-unit.ts'
import { bwrapDisablesUserns, closedInTools, noSandboxError, runSetupBwrap, setupBwrapArgs, setupBwrapRefusal, trySetupBwrap, withForwarder, SETUP_INFO_FD } from './setup-bwrap.ts'
import { SETUP_REFUSAL } from './setup-platform.ts'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import { CONTAINER_DIRS } from '../lib/bot/app-guard.ts'
import { execCapture, type ExecResult } from '../lib/core/proc.ts'
import { realPathUnopened } from '../lib/system/guarded-places.ts'

export interface SandboxSpec {
  cwd: string
  /** Places the command must not read (the job's own deny-read list). */
  readDeny: string[]
  /** The only places it may write (and read back): the job's folder and the output folder. */
  writeDirs: string[]
  /** The whole environment of the command (nothing is inherited). */
  env: Record<string, string>
  timeoutMs?: number
  /** With `execAny` on Linux: the systemd unit it runs in (job-unit.ts). */
  unit?: JobUnit
  /** As in execCapture (lib/core/proc.ts). */
  stdin?: string
  bytes?: boolean
  maxBytes?: number
  /** Any program it can read may run (a job's setup step: a package manager and what it starts). Default: git only. */
  execAny?: boolean
  /** The one network connection it may open: to this port on loopback (the job's setup proxy, egress-proxy.ts). macOS only. */
  loopbackPort?: number
  /** Linux: the setup proxy's Unix socket, the only one the sandbox gets (setup-bwrap.ts). */
  proxySocket?: string
  /** Linux, a setup step: toolchain folders of the home it may read; nothing else of the home is there. */
  toolDirs?: string[]
  /** Places inside `writeDirs` it may read but never write (a setup step and the checkout's `.git`). */
  writeDeny?: string[]
  /** Places inside `readDeny` it may read all the same, never write (a check's browser, in the closed home). */
  readAllow?: string[]
  /**
   * Ports it may listen on and connect to, on this computer. macOS cannot hold a listener to loopback (it takes `localhost` for
   * every address of this computer), so whoever uses this must watch what listens (check-ports.ts). Linux
   * needs no rule: the loopback in there is the command's own.
   */
  ports?: number[]
  /**
   * Folders of `writeDirs` whose paths the caller uses again after the command (a check's): it may not move or remove them, and it may
   * mount nothing and hard-link no file from outside `writeDirs` (a link would be a way to write the file itself). On Linux each is a mount
   * of its own, which holds it in place; the other two cannot be done in there anyway.
   */
  pinned?: string[]
  /** With `execAny`: also what a headless Chromium needs to talk to its own processes (BROWSER_RULES). */
  browser?: boolean
  /** With `browser`: also this Mac's graphics chip (GPU_RULES). Only a check asks for it (check-phase.ts). */
  gpu?: boolean
  /** The same on Linux: the graphics card's own files (gpu-check.ts). */
  card?: LinuxCard
}

export type SandboxKind = 'seatbelt' | 'bwrap'
const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Which sandbox this computer has, or null. */
export function sandboxKind(): SandboxKind | null {
  if (process.platform === 'darwin') return existsSync(SANDBOX_EXEC) ? 'seatbelt' : null
  if (process.platform === 'linux') return Bun.which('bwrap') ? 'bwrap' : null
  return null
}

/**
 * The real path, worked out without opening a place macOS guards (a folder like Desktop, another drive), also when a link in
 * the home folder leads there: opening one asks the owner on the screen, and the whole dashboard waits for the answer.
 */
const real = (p: string): string => {
  if (!p.startsWith('/')) { try { return realpathSync(p) } catch { return p } }
  return realPathUnopened(p)
}
const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }
const q = (p: string): string => JSON.stringify(real(p))

/** What the sandbox may execute: the exact git binaries (never their whole folder) and git's own helper programs in its exec path. */
export interface ExecAllow { literals: string[]; subpaths: string[] }

async function gitExecAllow(): Promise<ExecAllow> {
  const literals = new Set<string>()
  const subpaths = new Set<string>()
  const bin = Bun.which('git')
  if (bin) { literals.add(bin); literals.add(real(bin)) }
  // macOS: /usr/bin/git is a shim that starts the real one; ask which it is, once.
  if (process.platform === 'darwin') {
    literals.add('/usr/bin/git')
    const x = await execCapture(['/usr/bin/xcrun', '--find', 'git'], { timeoutMs: 10_000 })
    if (x.code === 0 && x.stdout.trim()) { literals.add(x.stdout.trim()); literals.add(real(x.stdout.trim())) }
  }
  const ep = await execCapture(['git', '--exec-path'], { timeoutMs: 10_000 })
  if (ep.code === 0 && ep.stdout.trim()) subpaths.add(real(ep.stdout.trim()))
  return { literals: [...literals], subpaths: [...subpaths] }
}

/** Every folder above the given ones (`/a/b/c` gives `/a/b`, `/a`, `/`), each once. */
function ancestorsOf(paths: string[]): string[] {
  const out = new Set<string>()
  for (const p of paths) for (let d = dirname(real(p)); ; d = dirname(d)) { out.add(d); if (d === parse(d).root) break }
  return [...out]
}

/**
 * The only system services a step that may run anything (setup) may look up: user and group names, logging,
 * certificate checks and the system's network settings. Everything else is closed, so it cannot ask another program to act for
 * it outside the sandbox: Launch Services (`open`, a `.command` file), Apple events (`osascript`), the pasteboard, the Dock,
 * the window server, preferences (cfprefsd), the keychain, DNS (mDNSResponder) and the rest.
 */
export const SETUP_MACH_ALLOW = [
  'com.apple.system.opendirectoryd.libinfo', 'com.apple.system.opendirectoryd.membership',
  'com.apple.system.logger', 'com.apple.logd', 'com.apple.diagnosticd', 'com.apple.trustd', 'com.apple.trustd.agent',
  'com.apple.SystemConfiguration.configd',
]

/**
 * What a headless Chromium needs beyond that: the one name its own processes meet under (base/apple/mach_port_rendezvous: the bundle
 * id, which is this one for a Chromium without a bundle, and the browser's pid), the font service, the two device clients
 * every window-less process opens, and reading the system's notification page. Nothing that starts or drives another program.
 */
export const BROWSER_RULES = [
  '(allow mach-lookup (global-name "com.apple.fonts") (global-name-regex #"^org\\.chromium\\.Chromium\\.MachPortRendezvousServer\\.[0-9]+$"))',
  '(allow mach-register (global-name-regex #"^org\\.chromium\\.Chromium\\.MachPortRendezvousServer\\.[0-9]+$"))',
  '(allow iokit-open (iokit-user-client-class "IOSurfaceRootUserClient") (iokit-user-client-class "RootDomainUserClient"))',
  '(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center"))',
]

/**
 * What Chromium needs beyond BROWSER_RULES to draw with Metal on Apple silicon, both or neither (with the first alone its graphics
 * process dies): the graphics driver's device client, and the system's service that compiles shaders. The cost: whatever runs in the
 * check, not only the browser, can call the graphics driver in the kernel and hand that service shaders, so a flaw in either is
 * within its reach. That is why only a check gets them, never setup or the job's own session.
 */
export const GPU_RULES = [
  '(allow iokit-open (iokit-user-client-class "AGXDeviceUserClient"))',
  '(allow mach-lookup (xpc-service-name "com.apple.MTLCompilerService"))',
]

const isPort = (p: unknown): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536

/** The rules for `ports`: listen on them and connect to them, TCP, and nothing else. */
function portRules(ports: readonly number[]): string[] {
  const good = ports.filter(isPort)
  if (!good.length) return []
  const each = (side: 'local' | 'remote') => good.map(p => `(${side} tcp "localhost:${p}")`).join(' ')
  return [`(allow network-bind ${each('local')})`, `(allow network-inbound ${each('local')})`, `(allow network-outbound ${each('remote')})`]
}

/** The macOS profile. Later rules win: the deny-read list first, then the places that must stay readable and writable. */
export function seatbeltProfile(spec: SandboxSpec, exec: ExecAllow): string {
  return [
    '(version 1)', '(allow default)',
    '(deny file-write*)', '(deny network*)',
    ...(Number.isInteger(spec.loopbackPort) && spec.loopbackPort! > 0 && spec.loopbackPort! < 65536 ? [`(allow network-outbound (remote ip "localhost:${spec.loopbackPort}"))`] : []),
    ...portRules(spec.ports ?? []),
    // A step that may run anything (setup) gets no keychain: the login keychain's folder is closed by the deny-read list, and the
    // services that hand out keychain items are closed here.
    // A step that may run anything (setup) gets no way to have something else act for it: no system services but the few above,
    // no preferences (read or write), no opening apps or documents, no Apple events, no launchd jobs, and no looking at or
    // signalling the user's other processes (whose environment holds their tokens).
    ...(spec.execAny ? [
      '(deny mach-lookup)', `(allow mach-lookup ${SETUP_MACH_ALLOW.map(n => `(global-name ${JSON.stringify(n)})`).join(' ')})`,
      '(deny user-preference-read user-preference-write)', '(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)',
      '(deny process-info* (target others))', '(deny signal (target others))',
      '(deny iokit-open)', '(deny mach-register)', '(deny ipc-posix-shm*)', '(deny ipc-sysv*)',
      ...(spec.browser ? BROWSER_RULES : []),
      ...(spec.browser && spec.gpu ? GPU_RULES : []),
    ] : []),
    ...(spec.execAny ? [] : ['(deny process-exec*)', `(allow process-exec ${[...exec.literals.map(d => `(literal ${q(d)})`), ...exec.subpaths.map(d => `(subpath ${q(d)})`)].join(' ')})`]),
    ...spec.readDeny.map(p => `(deny file-read* (subpath ${q(p)}))`),
    ...(spec.readAllow ?? []).map(p => `(allow file-read* (subpath ${q(p)}))`),
    // A folder the list hides can hold the job's own folder (the worker's home holds its jobs): git must still be able to see
    // that the folders above its own exist (mkdir, realpath), or it fails. Only the folder itself, never its contents or names.
    ...ancestorsOf([...spec.writeDirs, ...(spec.readAllow ?? [])]).map(p => `(allow file-read-metadata (literal ${q(p)}))`),
    `(allow file-read* file-write* ${spec.writeDirs.map(p => `(subpath ${q(p)})`).join(' ')})`,
    ...(spec.writeDeny ?? []).map(p => `(deny file-write* (subpath ${q(p)}))`),
    ...(spec.pinned?.length ? [
      `(deny file-write-unlink ${spec.pinned.map(p => `(literal ${q(p)})`).join(' ')})`,
      '(deny file-mount file-mount-update file-unmount)',
      `(deny file-link (require-not (require-any ${spec.writeDirs.map(p => `(subpath ${q(p)})`).join(' ')})))`,
    ] : []),
    // Writes under /dev: the null and zero devices, its own standard streams and new pseudo-terminals only; never another
    // program's terminal (a bot's tmux pane, the owner's shell), which a step that may run anything may not even open.
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (literal "/dev/ptmx") (subpath "/dev/fd"))',
    ...(spec.execAny ? ['(deny file-read* file-write* (regex #"^/dev/ttys[0-9]+$") (regex #"^/dev/tty[p-w][0-9a-f]$"))'] : []),
  ].join('\n')
}

/** The Linux command line (without the command itself). Pure, so it can be checked anywhere. */
export function bwrapArgs(spec: SandboxSpec): string[] {
  const a = ['--unshare-all', '--die-with-parent', '--new-session', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc']
  for (const p of spec.readDeny) {
    if (!existsSync(p)) continue
    if (isDir(p)) a.push('--tmpfs', real(p))
    else a.push('--ro-bind', '/dev/null', real(p))
  }
  for (const p of spec.writeDirs) a.push('--bind', real(p), real(p))
  for (const p of spec.writeDeny ?? []) if (existsSync(p)) a.push('--ro-bind', real(p), real(p))
  a.push('--chdir', real(spec.cwd), '--clearenv')
  for (const [k, v] of Object.entries(spec.env)) a.push('--setenv', k, v)
  a.push('--')
  return a
}

export type SandboxResult = (ExecResult & { ran: true }) | { ran: false; error: string }

/**
 * The command line and environment that run `cmd` in this computer's sandbox, or why it cannot be (then it must NOT be run).
 * A setup step's (`execAny`) on Linux reads its system-call filter from descriptor SETUP_SECCOMP_FD: start it with withSetupFilter.
 */
export async function sandboxedCommand(cmd: string[], spec: SandboxSpec): Promise<{ ok: true; argv: string[]; env: Record<string, string | undefined> } | { ok: false; error: string }> {
  const kind = sandboxKind()
  if (!kind) return { ok: false, error: noSandboxError(!!spec.execAny) }
  if (kind === 'seatbelt') return { ok: true, argv: [SANDBOX_EXEC, '-p', seatbeltProfile(spec, spec.execAny ? { literals: [], subpaths: [] } : await gitExecAllow()), ...cmd], env: spec.env }
  const env = { PATH: process.env.PATH }
  // bwrap cuts the whole network: a port on the host is out of its reach. A repo's check (`ports`, `browser`) runs in setup's sandbox, never in the looser one.
  if (spec.loopbackPort || (!spec.execAny && (spec.ports?.length || spec.browser || spec.card))) return { ok: false, error: 'a loopback port cannot be opened to a command in bwrap' }
  if (spec.execAny) {
    // A step that may run anything: its own sandbox, tried once with nothing in it. Refused, never run looser.
    const help = await execCapture(['bwrap', '--help'], { env, timeoutMs: 15_000 })
    const readDeny = [...spec.readDeny, ...await closedInTools(spec.toolDirs ?? [], spec.readDeny)]
    const args = setupBwrapArgs({ ...spec, readDeny, disableUserns: bwrapDisablesUserns(`${help.stdout}\n${help.stderr}`) })
    const why = await setupBwrapRefusal({ tryIt: () => trySetupBwrap(args, env) })
    if (why) return { ok: false, error: why }
    return { ok: true, argv: ['bwrap', '--info-fd', String(SETUP_INFO_FD), ...args, '--', ...withForwarder(cmd, !!spec.proxySocket)], env }
  }
  return { ok: true, argv: ['bwrap', ...bwrapArgs(spec), ...cmd], env }
}

/** Run `cmd` in the sandbox. `ran: false` when there is no sandbox (the command was NOT run). */
export async function runSandboxed(cmd: string[], spec: SandboxSpec): Promise<SandboxResult> {
  const c = await sandboxedCommand(cmd, spec)
  if (!c.ok) return { ran: false, error: c.error }
  if (spec.execAny && sandboxKind() === 'bwrap') { const { code, stderr } = await runSetupBwrap(c.argv, c.env, spec.timeoutMs, spec.unit); return { ran: true, code: code ?? 1, stdout: '', stderr } }
  const r = await execCapture(c.argv, { cwd: spec.cwd, env: c.env, stdin: spec.stdin, bytes: spec.bytes, maxBytes: spec.maxBytes, ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}) })
  return { ran: true, ...r }
}

/** Why a check cannot run in this Linux computer's sandbox, or null. */
export async function checkSandboxRefusal(): Promise<string | null> {
  const c = await sandboxedCommand(['/usr/bin/true'], { cwd: '/', readDeny: [], writeDirs: [], env: {}, execAny: true, browser: true })
  return c.ok ? null : c.error.replace(`${SETUP_REFUSAL}: `, '')
}

/** Does a sandbox actually work here (a real run of `true`)? On some Linux hosts bwrap is installed but user namespaces are refused. */
export async function sandboxWorks(): Promise<boolean> {
  const dir = real(process.cwd())
  const r = await runSandboxed(['git', '--version'], { cwd: dir, readDeny: [], writeDirs: [], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' }, timeoutMs: 15_000 })
  return r.ran && r.code === 0
}

/**
 * A `when:` check runs straight from the tick, so it is wrapped, on macOS only, in a profile that denies reading
 * other apps' containers: the system then refuses the read instead of asking the owner. Elsewhere, or
 * with no sandbox-exec, the command is returned unchanged.
 */
export function guardedCheckArgv(command: string, home: string, o: { platform?: NodeJS.Platform; hasSandboxExec?: boolean } = {}): string[] {
  const plain = ['/bin/sh', '-c', command]
  if ((o.platform ?? process.platform) !== 'darwin' || !(o.hasSandboxExec ?? existsSync(SANDBOX_EXEC))) return plain
  const denies = [...new Set(CONTAINER_DIRS.flatMap(d => [join(home, d), join(real(home), d)]))]
  const profile = ['(version 1)', '(allow default)', ...denies.map(p => `(deny file-read* (subpath ${JSON.stringify(p)}))`)].join('\n')
  return [SANDBOX_EXEC, '-p', profile, ...plain]
}
