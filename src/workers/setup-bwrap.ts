// The Linux sandbox of a job's setup step (setup-phase.ts), which may run ANY program the repo names. A job's check (check-phase.ts)
// runs in it too, with no proxy, one browser more to read and, where there is one, the graphics card (`card`).
//
// It starts from an EMPTY disk and mounts back only what an install needs, instead of hiding places on the real one: a
// read-only mount does not stop a program from connecting to a Unix socket on it, so a socket nobody thought of would be a way
// to have something outside act for it. The ways out, and what closes each:
//
//   /run, /var/run   D-Bus and systemd (systemd-run), docker, podman, containerd, Tailscale, ssh-agent and gpg-agent, Wayland,
//                    snapd                                            -> an empty /run of its own; /var/run points to it
//   /tmp, /var/tmp   tmux, X11 (.X11-unix), ssh-agent, Claude Code    -> an empty folder each
//   the home, /var, /opt, /srv, /mnt, ...  docker desktop and others  -> not mounted (but the toolchain folders of the home, and Homebrew's programs)
//   abstract sockets X11, D-Bus, containerd                           -> own network namespace (they belong to one)
//   TCP and UDP      the dashboard, the LAN, the tailnet, metadata    -> own network namespace, with nothing in it but loopback
//   shared memory    SysV and POSIX, message queues                   -> own IPC namespace, own /dev/shm
//   other processes  signals, ptrace, /proc/<pid>/environ and root    -> own PID namespace and /proc
//   terminals        another program's, or keys pushed into its own   -> own /dev/pts, a new session
//   setuid programs  sudo, pkexec                                     -> no capabilities, and bwrap always sets no_new_privs
//   system calls     AF_VSOCK, io_uring, the kernel keyring           -> a system-call filter (setup-seccomp.ts)
//   its own mounts   a user namespace of its own, to undo these       -> none may be made (--disable-userns, bwrap 0.8 and later);
//                    before that the kernel's own lock on mounts that came from outside holds them
//   what it leaves   a process that outlives the step                 -> the PID namespace is killed whole (sandbox-survivors.ts)
//
// The one way to the network is the worker's proxy (egress-proxy.ts). It listens on a Unix socket in a private folder; that one
// socket is mounted in, and socat inside the sandbox carries 127.0.0.1:SETUP_PROXY_PORT to it (programs take a proxy by address).
//
// Toolchain folders are this computer's own, so a socket in one would be a way out too: those there when setup starts are closed
// (closedInTools). One made in such a folder WHILE setup runs is not. See docs/WORKERS.md, "Setup before the agent".

import { spawn } from 'node:child_process'
import { closeSync, existsSync, lstatSync, openSync, readlinkSync, realpathSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { LinuxCard } from './gpu-check.ts'
import { NO_UNIT, type JobUnit } from './job-unit.ts'
import { SETUP_REFUSAL } from './setup-platform.ts'
import { setupFilter, SETUP_SECCOMP_FD, withSetupFilter } from './setup-seccomp.ts'

export const SOCAT = '/usr/bin/socat'
export const SETUP_BASH = '/bin/bash'
/** Where the proxy is, inside the sandbox: the port programs are given and the socket behind it. */
export const SETUP_PROXY_PORT = 3128
export const SETUP_PROXY_SOCKET = '/run/seeyourai-setup-proxy.sock'
/** The descriptor bwrap reports the sandbox's first process on (`--info-fd`), for the check that nothing is left. */
export const SETUP_INFO_FD = 3

const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']
/** Names, certificates, the program loader and Debian's program choices (cc, awk): nothing else of /etc. */
const ETC = ['passwd', 'group', 'nsswitch.conf', 'hosts', 'localtime', 'ssl', 'ca-certificates', 'pki', 'alternatives', 'ld.so.cache', 'ld.so.conf', 'ld.so.conf.d']

export interface SetupBwrapSpec {
  cwd: string
  readDeny: string[]
  writeDirs: string[]
  writeDeny?: string[]
  env: Record<string, string>
  /** Toolchain folders (of the user's home, and Homebrew's), mounted read-only. */
  toolDirs?: string[]
  /** The proxy's Unix socket on this computer. */
  proxySocket?: string
  /** This bwrap has --disable-userns (bwrapDisablesUserns). */
  disableUserns?: boolean
  /** More places it may read, each mounted read-only at its real path (a check's browser). */
  readAllow?: string[]
  /** Folders in `writeDirs` that it must not move or remove: each is a mount of its own, which the kernel holds in place. */
  pinned?: string[]
  /** A browser runs in it: also the system's font settings. */
  browser?: boolean
  /** A check only: the graphics card it may draw with (gpu-check.ts). */
  card?: LinuxCard
}

const real = (p: string): string => { try { return realpathSync(p) } catch { return p } }
const inside = (child: string, parent: string) => child === parent || child.startsWith(`${parent.replace(/\/+$/, '')}/`)

/** Places of the sandbox's own: a toolchain folder that is one of them, or holds one, would put this computer's in its place. */
const OWN_PLACES = ['/run', '/var/run', '/dev', '/proc']
const OWN_FOLDERS = ['/tmp', '/var/tmp', '/etc']

/** The real folders of the toolchains to mount, each once, and the links that lead to them. */
function toolMounts(toolDirs: string[], deny: string[]): { dirs: string[]; links: { at: string; to: string }[] } {
  const found = toolDirs.map(d => ({ at: d, to: real(d) })).filter(({ to }) =>
    existsSync(to) && !deny.some(p => inside(to, p)) && !OWN_PLACES.some(p => inside(p, to) || inside(to, p)) && !OWN_FOLDERS.some(p => inside(p, to)))
  const dirs = [...new Set(found.map(f => f.to))]
  const links: { at: string; to: string }[] = []
  // A name inside a folder that is mounted (or linked) already leads there by itself.
  for (const f of found.sort((a, b) => a.at.length - b.at.length)) if (f.at !== f.to && ![...dirs, ...SYSTEM_DIRS, ...links.map(l => l.at)].some(d => inside(f.at, d))) links.push(f)
  return { dirs, links }
}

/**
 * What must be closed inside the toolchain folders beyond the deny list: every Unix socket and named pipe (a read-only mount does not stop a
 * connection to one), and every folder that cannot be looked into. Links are not followed: what they lead to is not mounted.
 */
export async function closedInTools(toolDirs: string[], readDeny: string[]): Promise<string[]> {
  const deny = new Set(readDeny.map(real))
  const out: string[] = []
  const todo = toolMounts(toolDirs, [...deny]).dirs
  for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) out.push(dir)
      continue
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isFile() || e.isSymbolicLink() || deny.has(p)) continue
      // Some file systems do not say what an entry is in the listing.
      const kind = e.isDirectory() || e.isSocket() ? e : await lstat(p).catch(() => null)
      if (kind?.isDirectory()) todo.push(p)
      else if (kind && !kind.isFile() && !kind.isSymbolicLink()) out.push(p) // a socket, a named pipe or a device
    }
  }
  return out
}

/** The bwrap arguments (without the command). Every namespace is asked for by name: bwrap stops when it cannot make one. */
export function setupBwrapArgs(s: SetupBwrapSpec): string[] {
  const a = [
    '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try',
    ...(s.disableUserns ? ['--disable-userns'] : []),
    '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--seccomp', String(SETUP_SECCOMP_FD),
  ]
  for (const d of SYSTEM_DIRS) {
    let link = false
    try { link = lstatSync(d).isSymbolicLink() } catch { continue }
    if (link) a.push('--symlink', readlinkSync(d), d)
    else a.push('--ro-bind', d, d)
  }
  for (const f of ETC) a.push('--ro-bind-try', `/etc/${f}`, `/etc/${f}`)
  if (s.browser) a.push('--ro-bind-try', '/etc/fonts', '/etc/fonts')
  a.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', '/var/tmp', '--tmpfs', '/run', '--symlink', '/run', '/var/run')
  if (s.card) {
    for (const d of s.card.devices) a.push('--dev-bind', d, d)
    for (const f of s.card.files) a.push('--ro-bind-try', f, f)
    for (const d of s.card.dirs) a.push('--dir', d)
    for (const l of s.card.links) a.push('--symlink', l.to, l.at)
  }

  const deny = s.readDeny.map(real)
  // Each at its real path only, with the link to it made again: under a second name what is closed below would be open.
  const tools = toolMounts(s.toolDirs ?? [], deny)
  for (const d of tools.dirs) a.push('--ro-bind', d, d)
  for (const l of tools.links) a.push('--symlink', l.to, l.at)
  // A closed place inside something mounted above; any other is not there at all.
  for (const p of deny) {
    if (!existsSync(p) || ![...tools.dirs, ...SYSTEM_DIRS].some(t => inside(p, t))) continue
    if (lstatSync(p).isDirectory()) a.push('--tmpfs', p)
    else a.push('--ro-bind', '/dev/null', p)
  }
  for (const p of s.readAllow ?? []) a.push('--ro-bind', real(p), real(p))
  for (const p of new Set([...s.writeDirs, ...s.pinned ?? []].map(real))) a.push('--bind', p, p)
  for (const p of s.writeDeny ?? []) if (existsSync(p)) a.push('--ro-bind', real(p), real(p))
  if (s.proxySocket) a.push('--ro-bind', s.proxySocket, SETUP_PROXY_SOCKET)
  // Last: the empty disk itself becomes read-only (the mounts on it keep their own setting).
  a.push('--remount-ro', '/', '--chdir', real(s.cwd), '--clearenv')
  for (const [k, v] of Object.entries(s.env)) a.push('--setenv', k, v)
  return a
}

/** Starts socat, waits until it listens (read from /proc, so no connection is made), then becomes the command. `$1` port, `$2` socket. */
const FORWARD = `${SOCAT} -t 10 "TCP-LISTEN:$1,bind=127.0.0.1,reuseaddr,fork" "UNIX-CONNECT:$2" </dev/null >/dev/null 2>&1 &
at=$(printf '0100007F:%04X 00000000:0000 0A ' "$1"); i=0
until grep -q "$at" /proc/net/tcp; do
  if ! kill -0 $! 2>/dev/null || [ $i -ge 200 ]; then echo "the way to the setup proxy did not start" >&2; exit 125; fi
  i=$((i+1)); sleep 0.05
done
shift 2; exec "$@"`

/** The command as it runs inside: with the forwarder in front when it has a proxy. */
export const withForwarder = (cmd: string[], proxied: boolean): string[] =>
  proxied ? [SETUP_BASH, '-c', FORWARD, 'forward', String(SETUP_PROXY_PORT), SETUP_PROXY_SOCKET, ...cmd] : cmd

const INSTALL = '(sudo apt install bubblewrap socat)'

/** Said when this computer has no sandbox program at all. For a setup step in the words that place the job elsewhere (job-setup-move.ts). */
export function noSandboxError(setup: boolean, platform: string = process.platform): string {
  if (setup && platform === 'linux') return `${SETUP_REFUSAL}: it needs bwrap ${INSTALL}`
  const none = 'this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)'
  return setup ? `${SETUP_REFUSAL}: ${none}` : none
}

/** Does this bwrap know --disable-userns (0.8 and later)? From its own `--help`. */
export const bwrapDisablesUserns = (help: string): boolean => /(^|\s)--disable-userns(\s|$)/m.test(help)

/** Run the sandbox once with nothing of setup's in it. It ends well only when the system-call filter is on in there. */
export const trySetupBwrap = (args: string[], env: Record<string, string | undefined>, timeoutMs = 15_000) =>
  runSetupBwrap(['bwrap', ...args, '--', '/usr/bin/grep', '-q', '^Seccomp:[[:space:]]*2$', '/proc/self/status'], env, timeoutMs)

/** Run one whole command line of this sandbox, with its system-call filter, to its end. What it writes on stdout is dropped. */
export function runSetupBwrap(argv: string[], env: Record<string, string | undefined>, timeoutMs?: number, unit: JobUnit = NO_UNIT): Promise<{ code: number | null; stderr: string }> {
  return new Promise(res => {
    // A real /dev/null for what bwrap reports (SETUP_INFO_FD): Bun leaves an 'ignore' there closed, and bwrap then takes that number for
    // something of its own, writes its report into it and never ends.
    const none = openSync('/dev/null', 'w')
    let c
    try {
      c = withSetupFilter(fd => unit.start(() => spawn(argv[0]!, argv.slice(1), { env, ...(timeoutMs ? { timeout: timeoutMs } : {}), killSignal: 'SIGKILL', stdio: ['ignore', 'ignore', 'pipe', none, fd] })))
    } finally { closeSync(none) }
    let stderr = ''
    c.stderr!.setEncoding('utf8').on('data', (t: string) => { stderr += t })
    c.on('error', e => res({ code: null, stderr: e.message }))
    c.on('close', code => res({ code, stderr }))
  })
}

/** Why this Linux computer cannot run a setup step in this sandbox, or null. `tryIt` runs the sandbox once (trySetupBwrap). */
export async function setupBwrapRefusal(o: { exists?: (p: string) => boolean; arch?: string; tryIt: () => Promise<{ code: number | null; stderr: string }> }): Promise<string | null> {
  const exists = o.exists ?? existsSync
  const lacks = [SOCAT, SETUP_BASH].filter(p => !exists(p))
  if (lacks.length) return `${SETUP_REFUSAL}: it needs ${lacks.join(' and ')} ${INSTALL}`
  const arch = o.arch ?? process.arch
  if (!setupFilter(arch)) return `${SETUP_REFUSAL}: there is no system-call filter for its processor (${arch})`
  const r = await o.tryIt()
  return r.code === 0 ? null : `${SETUP_REFUSAL}: bwrap could not start it (${r.stderr.trim().split('\n')[0]?.slice(0, 200) || `exit ${r.code}`})`
}
