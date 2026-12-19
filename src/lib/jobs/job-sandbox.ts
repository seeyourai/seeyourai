// Run one command inside a sandbox that reads only what a job could read and writes only where it is told (docs/WORKERS.md).
//
// The worker uses it for the one thing it must do on a folder the job could write: pack the job's commits with git
// (lib/jobs/job-bundle.ts). That folder is untrusted, and git run on it outside the job's sandbox could be sent to places the job
// was kept out of (a link in its .git, a config that names a program). So git runs in a sandbox with the SAME deny-read list the job
// had, no network, and write access to the job's folder and one output folder only. If no sandbox is available the command is
// NOT run: never a fallback to running unsandboxed.
//
//   macOS : sandbox-exec with a generated profile (deny file-write*, deny network*, deny process-exec* but git, deny-read of the list)
//           A job's setup step (setup-phase.ts) uses the same profile with any program allowed to run and one loopback port open: its proxy.
//           A job's preview server (preview-sidecar.ts) uses it with any program allowed to run, NO outbound connection at all, and
//           a listener allowed in one place only: one Unix socket path. Never a TCP port: Seatbelt's `(local ip "localhost:P")`
//           does not pin the bind address (0.0.0.0:P, ::P and a LAN address on P were all allowed in a live check), so no TCP
//           listener is ever granted. A future TCP filter must be proved live on every address before it is used.
//   Linux : bwrap --unshare-all --die-with-parent (new pid, net, ipc, uts namespaces), the whole disk read-only, the deny-read list
//           hidden behind empty folders, writes only into the folders named.

import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, parse } from 'node:path'
import { CONTAINER_DIRS } from '../bot/app-guard.ts'
import { execCapture, type ExecResult } from '../system/proc.ts'

export interface SandboxSpec {
  cwd: string
  /** Places the command must not read (the job's own deny-read list). */
  readDeny: string[]
  /** The only places it may write (and read back): the job's folder and the output folder. */
  writeDirs: string[]
  /** The whole environment of the command (nothing is inherited). */
  env: Record<string, string>
  timeoutMs?: number
  /** Any program it can read may run (a job's setup step: a package manager and what it starts). Default: git only. */
  execAny?: boolean
  /** The one network connection it may open: to this port on loopback (the job's setup proxy, egress-proxy.ts). macOS only for now. */
  loopbackPort?: number
  /** Places inside `writeDirs` it may read but never write (a setup step and the checkout's `.git`). */
  writeDeny?: string[]
  /** The one place it may listen (a job's preview server, preview-sidecar.ts): one Unix socket path, never a TCP port. It may
   *  create, use and remove that one path, and nothing else in its folder (so it cannot put a link there in its place). Never
   *  given with `loopbackPort`: a listener connects nowhere. macOS only. */
  listen?: { socket: string }
  /** A made-up service name only this sandbox may look up (with `execAny`, which closes all others but a short list): how the
   *  worker later tells this sandbox's processes from every other one's (sandbox-survivors.ts, killSandboxedByMark). */
  machMark?: string
}

/** A made-up service name a sandbox may be marked with: lowercase letters, digits, dots and dashes. */
export const MACH_MARK_RE = /^[a-z0-9][a-z0-9.-]{7,120}$/

/** Is this a port a sandbox may be told to use (1 to 65535)? */
const goodPort = (p: unknown): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536

/**
 * The network rules that let the command listen on one Unix socket and nowhere else, or null when the place is not acceptable
 * (anything but an absolute socket path, a TCP port included: there is no TCP form).
 */
export function listenRules(listen: unknown): string[] | null {
  const sock = typeof listen === 'object' && listen !== null && !('port' in listen) ? (listen as { socket?: unknown }).socket : undefined
  if (typeof sock !== 'string' || !sock.startsWith('/') || sock.endsWith('/') || /[\0\n"\\]/.test(sock)) return null
  return [`(allow network-bind network-inbound (local unix-socket (path-literal ${JSON.stringify(sock)})))`]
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
 * The real path, resolving only the links on the way: each folder above is resolved first, and the place itself only when it
 * is a link. Never realpath() a place that is not a link: on macOS that opens it, and opening a protected folder of the home
 * (Desktop, Documents, Downloads...), which the deny-read list names, asks the owner for permission and waits.
 */
const real = (p: string): string => {
  if (!p.startsWith('/')) { try { return realpathSync(p) } catch { return p } }
  const up = dirname(p)
  if (up === p) return p
  const here = join(real(up), basename(p))
  let link = false
  try { link = lstatSync(here).isSymbolicLink() } catch { return here }
  if (!link) return here
  try { return realpathSync(here) } catch { return here }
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

/** The macOS profile. Later rules win: the deny-read list first, then the places that must stay readable and writable. */
export function seatbeltProfile(spec: SandboxSpec, exec: ExecAllow): string {
  return [
    '(version 1)', '(allow default)',
    '(deny file-write*)', '(deny network*)',
    ...(goodPort(spec.loopbackPort) ? [`(allow network-outbound (remote ip "localhost:${spec.loopbackPort}"))`] : []),
    // A preview server: one listener on one Unix socket, and (no outbound rule at all) no connection anywhere, not even to it.
    ...(spec.listen ? listenRules(spec.listen) ?? [] : []),
    // A step that may run anything (setup) gets no keychain: the login keychain's folder is closed by the deny-read list, and the
    // services that hand out keychain items are closed here.
    // A step that may run anything (setup) gets no way to have something else act for it: no system services but the few above,
    // no preferences (read or write), no opening apps or documents, no Apple events, no launchd jobs, and no looking at or
    // signalling the user's other processes (whose environment holds their tokens).
    ...(spec.execAny ? [
      '(deny mach-lookup)', `(allow mach-lookup ${[...SETUP_MACH_ALLOW, ...(spec.machMark && MACH_MARK_RE.test(spec.machMark) ? [spec.machMark] : [])].map(n => `(global-name ${JSON.stringify(n)})`).join(' ')})`,
      '(deny user-preference-read user-preference-write)', '(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)',
      '(deny process-info* (target others))', '(deny signal (target others))',
      '(deny iokit-open)', '(deny mach-register)', '(deny ipc-posix-shm*)', '(deny ipc-sysv*)',
    ] : []),
    ...(spec.execAny ? [] : ['(deny process-exec*)', `(allow process-exec ${[...exec.literals.map(d => `(literal ${q(d)})`), ...exec.subpaths.map(d => `(subpath ${q(d)})`)].join(' ')})`]),
    ...spec.readDeny.map(p => `(deny file-read* (subpath ${q(p)}))`),
    // A folder the list hides can hold the job's own folder (the worker's home holds its jobs): git must still be able to see
    // that the folders above its own exist (mkdir, realpath), or it fails. Only the folder itself, never its contents or names.
    ...ancestorsOf(spec.writeDirs).map(p => `(allow file-read-metadata (literal ${q(p)}))`),
    `(allow file-read* file-write* ${spec.writeDirs.map(p => `(subpath ${q(p)})`).join(' ')})`,
    ...(spec.writeDeny ?? []).map(p => `(deny file-write* (subpath ${q(p)}))`),
    // A listener's socket: that one path (bind creates it, a restart removes it), and the folders above it seen to exist. Not its
    // folder: so nothing else can be made beside it, and the socket cannot be swapped for a link to another program's socket.
    ...(spec.listen && listenRules(spec.listen) ? [
      ...ancestorsOf([spec.listen.socket]).map(p => `(allow file-read-metadata (literal ${q(p)}))`),
      `(allow file-read* file-write* (literal ${q(spec.listen.socket)}))`,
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

/** The command line and environment that run `cmd` in this computer's sandbox, or why it cannot be (then it must NOT be run). */
export async function sandboxedCommand(cmd: string[], spec: SandboxSpec): Promise<{ ok: true; argv: string[]; env: Record<string, string | undefined> } | { ok: false; error: string }> {
  const kind = sandboxKind()
  if (!kind) return { ok: false, error: 'this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)' }
  if (spec.listen && (spec.loopbackPort !== undefined || !listenRules(spec.listen))) return { ok: false, error: 'a listener is given one Unix socket path (never a TCP port) and no outbound connection' }
  if (spec.machMark !== undefined && (!spec.execAny || !MACH_MARK_RE.test(spec.machMark))) return { ok: false, error: 'a sandbox mark is a made-up service name, for a step that may run anything' }
  if (kind === 'seatbelt') return { ok: true, argv: [SANDBOX_EXEC, '-p', seatbeltProfile(spec, spec.execAny ? { literals: [], subpaths: [] } : await gitExecAllow()), ...cmd], env: spec.env }
  // bwrap cuts the whole network (--unshare-all): a loopback port on the host is out of its reach, so a step that needs one is refused, never run looser.
  // A step that may run anything is not run in bwrap yet: the user's D-Bus and other Unix sockets (systemd-run, docker) stay
  // reachable through the shared /run and /tmp, which would be a way out. Refused, never run looser.
  if (spec.execAny || spec.loopbackPort || spec.listen) return { ok: false, error: 'a setup step runs only on macOS workers for now (the Linux sandbox does not yet close the Unix sockets a setup command could use to run things outside it)' }
  return { ok: true, argv: ['bwrap', ...bwrapArgs(spec), ...cmd], env: { PATH: process.env.PATH } }
}

/** Run `cmd` in the sandbox. `ran: false` when there is no sandbox (the command was NOT run). */
export async function runSandboxed(cmd: string[], spec: SandboxSpec): Promise<SandboxResult> {
  const c = await sandboxedCommand(cmd, spec)
  if (!c.ok) return { ran: false, error: c.error }
  const r = await execCapture(c.argv, { cwd: spec.cwd, env: c.env, ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}) })
  return { ran: true, ...r }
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
