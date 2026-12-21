// Touch ID (or the Mac login password) as a way to confirm the owner at a terminal, macOS only.
//
// How: the system's LocalAuthentication, called straight from the binary through bun:ffi into the
// Objective-C runtime. Nothing to install, no helper program, no Xcode, and no privacy permission:
// the system shows its own sign-in sheet, and policy "device owner authentication" falls back to
// the Mac login password when Touch ID is not there or fails. The one hard part is the reply, an
// Objective-C block; a global block is a small struct, built by hand below, whose function is a
// JSCallback the system calls from its own thread.
//
// The result is a yes or a no, never remembered: each call asks again.

import { spawnSync } from 'node:child_process'
import { dlopen, JSCallback, ptr } from 'bun:ffi'

const OBJC = '/usr/lib/libobjc.A.dylib'
const SYSTEM = '/usr/lib/libSystem.B.dylib'
const LA = '/System/Library/Frameworks/LocalAuthentication.framework/LocalAuthentication'
/** LAPolicyDeviceOwnerAuthentication: Touch ID, else the Mac login password. */
const POLICY_DEVICE_OWNER = 2
const BLOCK_IS_GLOBAL = 1 << 28
/** The system sheet has its own time limit; this only stops the terminal waiting forever. */
const GIVE_UP_MS = 3 * 60_000

const cstr = (s: string): Buffer => Buffer.from(`${s}\0`)

interface Objc {
  getClass: (n: string) => bigint | number
  sel: (n: string) => bigint | number
  send: (args: string[], ret: string) => (...a: unknown[]) => unknown
  blockIsa: bigint | number
}

let loaded: Objc | null | undefined
function load(): Objc | null {
  if (loaded === undefined) loaded = loadOnce()
  return loaded
}

function loadOnce(): Objc | null {
  if (process.platform !== 'darwin') return null
  try {
    const sys = dlopen(SYSTEM, {
      dlopen: { args: ['ptr', 'i32'], returns: 'ptr' },
      dlsym: { args: ['ptr', 'ptr'], returns: 'ptr' },
    }).symbols
    if (!sys.dlopen(ptr(cstr(LA)), 2)) return null
    const base = dlopen(OBJC, {
      objc_getClass: { args: ['ptr'], returns: 'ptr' },
      sel_registerName: { args: ['ptr'], returns: 'ptr' },
    }).symbols
    const isa = sys.dlsym(sys.dlopen(ptr(cstr(SYSTEM)), 2), ptr(cstr('_NSConcreteGlobalBlock')))
    if (!isa) return null
    return {
      getClass: n => base.objc_getClass(ptr(cstr(n))) as bigint | number,
      sel: n => base.sel_registerName(ptr(cstr(n))) as bigint | number,
      send: (args, ret) => cached(`${args}>${ret}`, () => (dlopen(OBJC, { objc_msgSend: { args: ['ptr', 'ptr', ...args], returns: ret } } as never) as unknown as { symbols: { objc_msgSend: (...a: unknown[]) => unknown } }).symbols.objc_msgSend),
      blockIsa: isa as bigint | number,
    }
  } catch { return null }
}

const trampolines = new Map<string, (...a: unknown[]) => unknown>()
function cached(key: string, make: () => (...a: unknown[]) => unknown): (...a: unknown[]) => unknown {
  let f = trampolines.get(key)
  if (!f) trampolines.set(key, f = make())
  return f
}

function newContext(o: Objc): unknown {
  const cls = o.getClass('LAContext')
  if (!cls) return null
  const send = o.send([], 'ptr')
  const ctx = send(send(cls, o.sel('alloc')), o.sel('init'))
  return ctx || null
}

/**
 * Is a program that is an agent (Claude Code, Codex, Gemini, Grok) above this process? Walks the
 * parent chain with ps. Best effort: a process that detached from its parent (a daemon, setsid)
 * breaks the chain, so this adds to the environment check in ownerAtTerminal and never replaces it.
 * If ps fails, times out or cannot be read, the answer is "yes" (no Touch ID). `commandOf` is injectable for tests: pid -> [parent pid, command line].
 */
export function agentAbove(
  start = process.pid,
  commandOf: (pid: number) => [number, string] | null = pid => {
    const r = spawnSync('/bin/ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 })
    const m = r.status === 0 ? /^\s*(\d+)\s+(.*)$/.exec(r.stdout.trim()) : null
    return m ? [Number(m[1]), m[2]!] : null
  },
): boolean {
  let pid = start
  for (let i = 0; i < 40 && pid > 1; i++) {
    const row = commandOf(pid)
    if (!row) return true // cannot tell: assume an agent, so only a typed secret works
    if (i > 0 && /(^|\/)(claude|codex|gemini|agy|grok)(\s|$)|claude-code|@anthropic-ai|@openai\/codex|@google\/gemini-cli/.test(row[1])) return true
    pid = row[0]
  }
  return false
}

/** Can this Mac confirm the owner with Touch ID or its login password? macOS only; never shows anything. */
export function touchIdAvailable(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  // Inside tmux (the fleet's agents all run on the default tmux server) an agent could start a
  // session and feed keys to it, outside the checks above; there only a typed secret works.
  if (env.TMUX) return false
  const o = load()
  if (!o || agentAbove()) return false
  try {
    const ctx = newContext(o)
    return !!ctx && o.send(['i64', 'ptr'], 'bool')(ctx, o.sel('canEvaluatePolicy:error:'), POLICY_DEVICE_OWNER, null) === true
  } catch { return false }
}

/**
 * Show the system sheet and say whether the owner passed it. Cancel, failure, no screen to show it
 * on, and any error all mean false. `what` is a bare phrase ("approve device AB12 ..."): macOS puts the app's name
 * in front of it. Control characters are dropped and it is cut to 300 characters.
 */
export async function touchIdApprove(what: string): Promise<boolean> {
  const o = load()
  if (!o) return false
  let callback: JSCallback | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let ctx: unknown = null
  let gaveUp = false
  const keep: unknown[] = []
  try {
    ctx = newContext(o)
    if (!ctx) return false
    const answer = new Promise<boolean>(resolve => {
      callback = new JSCallback((_block: unknown, ok: boolean) => resolve(ok === true), { args: ['ptr', 'bool', 'ptr'], returns: 'void', threadsafe: true })
      timer = setTimeout(() => { gaveUp = true; resolve(false) }, GIVE_UP_MS)
    })
    // struct Block { void *isa; int flags; int reserved; void *invoke; struct Descriptor *descriptor }
    const descriptor = new BigUint64Array([0n, 32n])
    const block = new BigUint64Array(4)
    keep.push(descriptor, block)
    new Uint32Array(block.buffer)[2] = BLOCK_IS_GLOBAL
    block[0] = BigInt(o.blockIsa as bigint)
    block[2] = BigInt(callback!.ptr as unknown as bigint)
    block[3] = BigInt(ptr(descriptor))
    const reason = o.send(['ptr'], 'ptr')(o.getClass('NSString'), o.sel('stringWithUTF8String:'), ptr(cstr(what.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300))))
    o.send(['i64', 'ptr', 'ptr'], 'void')(ctx, o.sel('evaluatePolicy:localizedReason:reply:'), POLICY_DEVICE_OWNER, reason, ptr(block))
    const ok = await answer
    return ok
  } catch { return false } finally {
    if (timer) clearTimeout(timer)
    // Cancel the request first, so a late answer cannot call the callback once it is freed.
    try { if (ctx) o.send([], 'void')(ctx, o.sel('invalidate')) } catch { /* nothing to cancel */ }
    if (!gaveUp) keep.length = 0
    // After a give-up a late reply could still arrive: leave the callback alive (the process ends soon).
    const cb = callback as JSCallback | null
    if (!gaveUp) cb?.close()
  }
}
