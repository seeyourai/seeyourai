// `seeyourai internal exec-disclaimed <cmd> [args…]`: become <cmd> (same pid, environment, folder,
// open files and signals, so the watchdog that started this still supervises it), and on macOS
// first tell the system that the new program answers for its own permission requests
// (responsibility_spawnattrs_setdisclaim), so its warnings name it and not seeyourai. It is
// posix_spawn with POSIX_SPAWN_SETEXEC: the process image is replaced, nothing comes back on success.
// Elsewhere, or when the system call is missing or refuses, it is a plain exec, with one line saying so.
// Last resort when even exec fails: run it as a child and return its exit code.

import { dlopen, FFIType, ptr } from 'bun:ffi'

const POSIX_SPAWN_SETSIGDEF = 0x04
const POSIX_SPAWN_SETEXEC = 0x40

/** What it uses of the system; a test passes its own so nothing is ever replaced or disclaimed. */
export interface ExecBackend {
  platform: NodeJS.Platform
  /** posix_spawn with disclaim + SETEXEC. Returns only on failure: the errno, or -1 when the call does not exist. */
  disclaimExec(argv: string[], env: Record<string, string | undefined>): number
  /** execvp, with the process's own environment. Returns only on failure. */
  plainExec(argv: string[], env: Record<string, string | undefined>): number
  /** Run it as a child and wait: the exit code. */
  runChild(argv: string[], env: Record<string, string | undefined>): Promise<number>
  log(line: string): void
}

function cStrings(items: string[]): { bufs: Buffer[]; vec: BigUint64Array } {
  const bufs = items.map(a => Buffer.from(a + '\0'))
  const vec = new BigUint64Array(items.length + 1)
  bufs.forEach((b, i) => { vec[i] = BigInt(ptr(b)) })
  return { bufs, vec }
}
const envLines = (env: Record<string, string | undefined>) => Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`)

export const realBackend: ExecBackend = {
  platform: process.platform,
  disclaimExec(argv, env) {
    try {
      const L = dlopen('/usr/lib/libSystem.B.dylib', {
        posix_spawnattr_init: { args: [FFIType.ptr], returns: FFIType.i32 },
        responsibility_spawnattrs_setdisclaim: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
        posix_spawnattr_setsigdefault: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
        posix_spawnattr_destroy: { args: [FFIType.ptr], returns: FFIType.i32 },
        posix_spawnattr_setflags: { args: [FFIType.ptr, FFIType.i16], returns: FFIType.i32 },
        posix_spawnp: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      })
      const attr = new BigUint64Array(1)
      if (L.symbols.posix_spawnattr_init(ptr(attr)) !== 0) return -1
      // Every signal back to its default (a full set), as a shell would leave it; then the disclaim; then become the program.
      const all = new Uint32Array([0xffffffff])
      const ok = L.symbols.responsibility_spawnattrs_setdisclaim(ptr(attr), 1) === 0
        && L.symbols.posix_spawnattr_setsigdefault(ptr(attr), ptr(all)) === 0
        && L.symbols.posix_spawnattr_setflags(ptr(attr), POSIX_SPAWN_SETEXEC | POSIX_SPAWN_SETSIGDEF) === 0
      if (!ok) { L.symbols.posix_spawnattr_destroy(ptr(attr)); return -1 }
      const a = cStrings(argv)
      const e = cStrings(envLines(env))
      const pid = new Int32Array(1)
      const r = L.symbols.posix_spawnp(ptr(pid), ptr(a.bufs[0]!), null, ptr(attr), ptr(a.vec), ptr(e.vec))
      L.symbols.posix_spawnattr_destroy(ptr(attr)) // reached only when the exec did not happen
      return r || -2
    } catch {
      return -1
    }
  },
  plainExec(argv, env) {
    try {
      const L = dlopen(process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', {
        execvp: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      })
      // The process's own environment goes along (this is only ever called with it).
      void env
      const a = cStrings(argv)
      return L.symbols.execvp(ptr(a.bufs[0]!), ptr(a.vec))
    } catch {
      return -1
    }
  },
  async runChild(argv, env) {
    const child = Bun.spawn(argv, { env: env as Record<string, string>, stdio: ['inherit', 'inherit', 'inherit'] })
    return await child.exited
  },
  log: line => { process.stderr.write(`${line}\n`) },
}

/** Runs it; resolves with an exit code only when it did not become the program. */
export async function runExecDisclaimed(argv: string[], backend: ExecBackend = realBackend, env: Record<string, string | undefined> = process.env): Promise<number> {
  if (argv.length === 0) {
    backend.log('usage: seeyourai internal exec-disclaimed <command> [args…]')
    return 2
  }
  if (backend.platform === 'darwin') {
    const r = backend.disclaimExec(argv, env)
    backend.log(`exec-disclaimed: could not hand over the responsibility (${r === -1 ? 'the system call is missing' : `error ${r}`}); starting ${argv[0]} the plain way`)
  } else {
    backend.log(`exec-disclaimed: ${backend.platform} has no responsible-program rule; starting ${argv[0]} as it is`)
  }
  const e = backend.plainExec(argv, env)
  backend.log(`exec-disclaimed: could not exec ${argv[0]} (${e}); running it as a child instead`)
  return backend.runChild(argv, env)
}
