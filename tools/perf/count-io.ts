// Preload for tools/perf/daemon-busy.ts: counts what the code under src/ asks of the file system and
// how many processes it starts, by the source file that asked. Loaded with `bun --preload`; nothing
// here changes what a call does or returns.
//
// Bun does not let a builtin module be replaced, so each src/ file is loaded with its `node:fs`,
// `node:fs/promises` and `node:child_process` imports pointed at a counting copy of the module made
// for that file. Bun.file and Bun.spawn are counted by the stack of the call.

import * as realFsp from 'node:fs/promises'
import * as realFs from 'node:fs'
import * as realCp from 'node:child_process'

export interface IoCount { calls: number; bytes: number }
/** "<src file>\t<function>" → count. */
const counts = new Map<string, IoCount>()
const bump = (file: string, fn: string, bytes = 0) => {
  const k = `${file}\t${fn}`
  const c = counts.get(k) ?? { calls: 0, bytes: 0 }
  c.calls++
  c.bytes += bytes
  counts.set(k, c)
}
const sizeOf = (v: unknown): number => typeof v === 'string' ? Buffer.byteLength(v) : v instanceof Uint8Array ? v.byteLength : Array.isArray(v) ? v.length : 0

const SRC = `${import.meta.dir.replace(/\/tools\/perf$/, '')}/src/`
const rel = (p: string) => p.startsWith(SRC) ? p.slice(SRC.length) : p

const WHY = process.env.COUNT_IO_WHY
function chain(): string {
  const out: string[] = []
  for (const line of (new Error().stack ?? '').split('\n').slice(3)) {
    const m = /\((\/[^):]+):(\d+):\d+\)|at (\/[^\s:]+):(\d+):\d+/.exec(line)
    const p = m?.[1] ?? m?.[3]
    if (p && p.startsWith(SRC)) { const r = `${rel(p)}:${m?.[2] ?? m?.[4]}`; if (!r.startsWith(WHY!)) out.push(r) }
    if (out.length >= 3) break
  }
  return out.join(' <- ') || '?'
}
function wrapModule(mod: Record<string, unknown>, file0: string, kind: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(mod)) {
    const v = mod[k]
    if (typeof v !== 'function' || !/^[a-z]/.test(k) || k === 'constants') { out[k] = v; continue }
    const f = v as (...a: unknown[]) => unknown
    out[k] = function (this: unknown, ...a: unknown[]) {
      let file = file0
      const r = f.apply(this, a)
      const name = `${kind}.${k}`
      // COUNT_IO_WHY=<src file>: that file's calls are counted by the chain of src/ callers that led to them.
      if (WHY && file === WHY) file = `${WHY} <- ${chain()}`
      if (r && typeof (r as Promise<unknown>).then === 'function') {
        return (r as Promise<unknown>).then(x => { bump(file, name, /readFile|readdir/.test(k) ? sizeOf(x) : 0); return x }, e => { bump(file, name); throw e })
      }
      bump(file, name, /readFile|readdir/.test(k) ? sizeOf(r) : 0)
      return r
    }
  }
  return out
}

/** The first src/ frame of the current stack that is not the process helper itself. */
function caller(): string {
  const stack = new Error().stack ?? ''
  for (const line of stack.split('\n').slice(2)) {
    const m = /\((\/[^):]+):\d+:\d+\)|at (\/[^\s:]+):\d+:\d+/.exec(line)
    const p = m?.[1] ?? m?.[2]
    if (p && p.startsWith(SRC) && !/\/lib\/system\/(proc|tmux)\.ts$/.test(p)) return rel(p)
  }
  return '(outside src)'
}

const spawned = new Map<string, number>()
const realSpawn = Bun.spawn
const realSpawnSync = Bun.spawnSync
const argv0 = (a: unknown): string => {
  const cmd = Array.isArray(a) ? a : (a as { cmd?: string[] })?.cmd
  return String(cmd?.[0] ?? '?').split('/').pop()!
}
const noteSpawn = (a: unknown) => {
  const k = `${caller()}\t${argv0(a)}`
  spawned.set(k, (spawned.get(k) ?? 0) + 1)
}
// Only on the main thread (and `require` inside a worker's source text is left alone): a worker (the folder watcher's, lib/core/off-thread-watch.ts) is left as it is.
if (Bun.isMainThread) {
  ;(Bun as unknown as Record<string, unknown>).spawn = (...a: unknown[]) => { noteSpawn(a[0]); return (realSpawn as (...x: unknown[]) => unknown)(...a) }
  ;(Bun as unknown as Record<string, unknown>).spawnSync = (...a: unknown[]) => { noteSpawn(a[0]); return (realSpawnSync as (...x: unknown[]) => unknown)(...a) }
  const realBunFile = Bun.file
  ;(Bun as unknown as Record<string, unknown>).file = (...a: unknown[]) => { bump(caller(), 'Bun.file'); return (realBunFile as (...x: unknown[]) => unknown)(...a) }

  const made = new Set<string>()
  const SPEC = /(\bfrom\s*|\bimport\s*\(\s*)(['"])(?:node:)?(fs\/promises|fs|child_process)\2/g
  Bun.plugin({
    name: 'count-io',
    setup(b) {
      b.onLoad({ filter: /\/src\/.*\.tsx?$/ }, async args => {
        const text = await realFsp.readFile(args.path, 'utf8')
        const file = rel(args.path)
        const contents = text.replace(SPEC, (_m, pre: string, q: string, which: string) => {
          const v = `count-io-${which.replace('/', '-')}:${file}`
          if (!made.has(v)) {
            made.add(v)
            const w = which === 'fs/promises' ? wrapModule(realFsp as unknown as Record<string, unknown>, file, 'fsp')
              : which === 'fs' ? { ...wrapModule(realFs as unknown as Record<string, unknown>, file, 'fs'), promises: wrapModule(realFsp as unknown as Record<string, unknown>, file, 'fsp') }
              : wrapModule(realCp as unknown as Record<string, unknown>, file, 'cp')
            if (which === 'child_process') for (const k of Object.keys(w)) { const f = w[k]; if (typeof f === 'function') w[k] = (...a: unknown[]) => { const k2 = `${file}\t${String(a[0]).split('/').pop()}`; spawned.set(k2, (spawned.get(k2) ?? 0) + 1); return (f as (...x: unknown[]) => unknown)(...a) } }
            b.module(v, () => ({ exports: { ...w, default: w }, loader: 'object' }))
          }
          return `${pre}${q}${v}${q}`
        })
        return { contents, loader: args.path.endsWith('x') ? 'tsx' : 'ts' }
      })
    },
  })
}

/** What was counted since the last reset. */
export function ioSnapshot(): { fs: Record<string, IoCount>; spawns: Record<string, number> } {
  return { fs: Object.fromEntries(counts), spawns: Object.fromEntries(spawned) }
}
export function ioReset(): void { counts.clear(); spawned.clear() }
;(globalThis as Record<string, unknown>).__countIo = { ioSnapshot, ioReset }
