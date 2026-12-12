// Run one command inside a sandbox that reads only what a job could read and writes only where it is told (docs/WORKERS.md).
//
// The worker uses it for the one thing it must do on a folder the job could write: pack the job's commits with git
// (lib/jobs/job-bundle.ts). That folder is untrusted, and git run on it outside the job's sandbox could be sent to places the job
// was kept out of (a link in its .git, a config that names a program). So git runs in a sandbox with the SAME deny-read list the job
// had, no network, and write access to the job's folder and one output folder only. If no sandbox is available the command is
// NOT run: never a fallback to running unsandboxed.
//
//   macOS : sandbox-exec with a generated profile (deny file-write*, deny network*, deny process-exec* but git, deny-read of the list)
//   Linux : bwrap --unshare-all --die-with-parent (new pid, net, ipc, uts namespaces), the whole disk read-only, the deny-read list
//           hidden behind empty folders, writes only into the folders named.

import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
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
}

export type SandboxKind = 'seatbelt' | 'bwrap'
const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Which sandbox this computer has, or null. */
export function sandboxKind(): SandboxKind | null {
  if (process.platform === 'darwin') return existsSync(SANDBOX_EXEC) ? 'seatbelt' : null
  if (process.platform === 'linux') return Bun.which('bwrap') ? 'bwrap' : null
  return null
}

const real = (p: string): string => { try { return realpathSync(p) } catch { return p } }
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

/** The macOS profile. Later rules win: the deny-read list first, then the places that must stay readable and writable. */
export function seatbeltProfile(spec: SandboxSpec, exec: ExecAllow): string {
  return [
    '(version 1)', '(allow default)',
    '(deny file-write*)', '(deny network*)', '(deny process-exec*)',
    `(allow process-exec ${[...exec.literals.map(d => `(literal ${q(d)})`), ...exec.subpaths.map(d => `(subpath ${q(d)})`)].join(' ')})`,
    ...spec.readDeny.map(p => `(deny file-read* (subpath ${q(p)}))`),
    // A folder the list hides can hold the job's own folder (the worker's home holds its jobs): git must still be able to see
    // that the folders above its own exist (mkdir, realpath), or it fails. Only the folder itself, never its contents or names.
    ...ancestorsOf(spec.writeDirs).map(p => `(allow file-read-metadata (literal ${q(p)}))`),
    `(allow file-read* file-write* ${spec.writeDirs.map(p => `(subpath ${q(p)})`).join(' ')})`,
    '(allow file-write* (subpath "/dev"))',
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
  a.push('--chdir', real(spec.cwd), '--clearenv')
  for (const [k, v] of Object.entries(spec.env)) a.push('--setenv', k, v)
  a.push('--')
  return a
}

export type SandboxResult = (ExecResult & { ran: true }) | { ran: false; error: string }

/** Run `cmd` in the sandbox. `ran: false` when there is no sandbox (the command was NOT run). */
export async function runSandboxed(cmd: string[], spec: SandboxSpec): Promise<SandboxResult> {
  const kind = sandboxKind()
  if (!kind) return { ran: false, error: 'this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)' }
  const opts = { cwd: spec.cwd, env: spec.env as Record<string, string | undefined>, ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}) }
  if (kind === 'seatbelt') {
    const r = await execCapture([SANDBOX_EXEC, '-p', seatbeltProfile(spec, await gitExecAllow()), ...cmd], opts)
    return { ran: true, ...r }
  }
  const r = await execCapture(['bwrap', ...bwrapArgs(spec), ...cmd], { ...opts, env: { PATH: process.env.PATH } })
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
 * other apps' containers: the system then refuses the read instead of asking the owner (SYA-591). Elsewhere, or
 * with no sandbox-exec, the command is returned unchanged.
 */
export function guardedCheckArgv(command: string, home: string, o: { platform?: NodeJS.Platform; hasSandboxExec?: boolean } = {}): string[] {
  const plain = ['/bin/sh', '-c', command]
  if ((o.platform ?? process.platform) !== 'darwin' || !(o.hasSandboxExec ?? existsSync(SANDBOX_EXEC))) return plain
  const denies = [...new Set(CONTAINER_DIRS.flatMap(d => [join(home, d), join(real(home), d)]))]
  const profile = ['(version 1)', '(allow default)', ...denies.map(p => `(deny file-read* (subpath ${JSON.stringify(p)}))`)].join('\n')
  return [SANDBOX_EXEC, '-p', profile, ...plain]
}
