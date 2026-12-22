// Low-level subprocess helper shared by git.ts and tmux.ts. Uses an argv array
// (never a shell string) so paths/values with spaces or shell metacharacters
// can't be misinterpreted — the bash originals relied on careful quoting to get
// the same safety.

import { onEnd } from './on-end.ts'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
  /** It wrote more than `maxBytes` and was ended: nothing of what it wrote is given. */
  over?: true
}

/** NUL-separated output (git's `-z`) is exact: a file name may begin with a space. Anything else is trimmed. */
const trimOutput = (s: string): string => (s.includes('\0') ? s : s.trim())

/** Everything a stream gives, or null as soon as it is more than `max` bytes. */
async function readUpTo(stream: ReadableStream<Uint8Array>, max: number, over: () => void): Promise<Buffer | null> {
  const parts: Uint8Array[] = []
  let n = 0
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(parts)
    n += value.length
    if (n > max) { over(); void reader.cancel().catch(() => {}); return null }
    parts.push(value)
  }
}

export async function execCapture(
  cmd: string[],
  /** `killSignal`: what ends it after `timeoutMs` (SIGKILL by default). `bytes`: stdout as it is, one character a byte. `maxBytes`: ended once stdout or stderr is over it (`over`); no limit when left out. */
  opts: { cwd?: string; env?: Record<string, string | undefined>; stdin?: string; timeoutMs?: number; killSignal?: 'SIGTERM' | 'SIGKILL'; bytes?: boolean; maxBytes?: number } = {},
): Promise<ExecResult> {
  try {
    const proc = Bun.spawn(cmd, {
      cwd: opts.cwd,
      env: opts.env ?? (process.env as Record<string, string | undefined>),
      stdin: opts.stdin === undefined ? 'ignore' : new Blob([opts.stdin]),
      stdout: 'pipe',
      stderr: 'pipe',
      ...(opts.timeoutMs ? { timeout: opts.timeoutMs, killSignal: opts.killSignal ?? ('SIGKILL' as const) } : {}),
    })
    if (opts.maxBytes !== undefined) {
      const end = () => proc.kill('SIGKILL')
      const [out, err, exit] = await Promise.all([readUpTo(proc.stdout, opts.maxBytes, end), readUpTo(proc.stderr, opts.maxBytes, end), proc.exited])
      if (!out || !err) return { code: exit || 1, stdout: '', stderr: `it wrote more than ${opts.maxBytes} bytes and was ended`, over: true }
      return { code: exit, stdout: opts.bytes ? out.toString('latin1') : trimOutput(out.toString('utf8')), stderr: err.toString('utf8').trim() }
    }
    const [stdout, stderr, code] = await Promise.all([
      opts.bytes ? new Response(proc.stdout).arrayBuffer().then(b => Buffer.from(b).toString('latin1')) : new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { code, stdout: opts.bytes ? stdout : trimOutput(stdout), stderr: stderr.trim() }
  } catch (err) {
    // A missing executable makes Bun.spawn throw (ENOENT) rather than exit
    // nonzero. Mirror the shell's 127 "command not found" so an absent optional
    // tool (e.g. ifconfig on modern Linux) degrades gracefully instead of
    // crashing callers like the startup banner and the restart ping.
    return { code: 127, stdout: '', stderr: err instanceof Error ? err.message : String(err) }
  }
}

/** On process.env's PATH as it is now: Bun.which alone looks on the one this process started with. */
export function commandExists(name: string): boolean {
  return Bun.which(name, { PATH: process.env.PATH ?? '' }) !== null
}

export interface GroupResult extends ExecResult {
  /** Why it was ended, when it did not end itself. `refused`: `opts.started` threw. */
  ended?: 'timeout' | 'aborted' | 'refused'
  /** With `opts.started`: the command was never let go, so nothing of it ran. */
  ran?: false
  /** The signal that ended it, whoever sent it. */
  signal?: string
}

/** Waits for one line before it becomes the command. A parent that dies first closes the pipe, and then nothing runs. */
const GATE = 'IFS= read -r go && [ "$go" = go ] || exit 125; exec "$@" </dev/null'

/** Like execCapture, for a command that starts others (git and its ssh): it and all it
 *  started are ended together, and what one of them still holds open is not waited for. */
export async function execGroup(
  cmd: string[],
  opts: {
    cwd?: string; env?: Record<string, string | undefined>; timeoutMs: number; signal?: AbortSignal
    /** Told the process (and group) id before the command runs, to write it down; the command starts only once this is done. */
    started?: (pid: number) => Promise<void>
  },
): Promise<GroupResult> {
  const spawn = () => Bun.spawn(opts.started ? ['/bin/sh', '-c', GATE, 'sh', ...cmd] : cmd, { cwd: opts.cwd, env: opts.env ?? process.env, stdin: opts.started ? 'pipe' : 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
  let proc: ReturnType<typeof spawn>
  try {
    proc = spawn()
  } catch (err) {
    return { code: 127, stdout: '', stderr: err instanceof Error ? err.message : String(err) }
  }
  let ended: GroupResult['ended']
  const kill = () => {
    try {
      process.kill(-proc.pid, 'SIGKILL')
    } catch { /* gone */ }
  }
  const end = (why: 'timeout' | 'aborted' | 'refused') => () => {
    ended ??= why
    kill()
  }
  const abort = end('aborted')
  const timer = setTimeout(end('timeout'), opts.timeoutMs)
  opts.signal?.addEventListener('abort', abort)
  if (opts.signal?.aborted) abort()
  const forget = onEnd(kill)

  let stderr = ''
  let stdout = ''
  const reader = proc.stderr.getReader()
  const outReader = proc.stdout.getReader()
  const drain = (r: typeof reader, add: (t: string) => void) => (async () => {
    const text = new TextDecoder()
    for (;;) {
      const { done, value } = await r.read()
      if (done) return
      add(text.decode(value, { stream: true }))
    }
  })().catch(() => {})
  const read = Promise.all([drain(reader, t => { stderr += t }), drain(outReader, t => { stdout += t.length + stdout.length > 1_000_000 ? '' : t })])
  let ran = !opts.started
  try {
    if (opts.started) {
      try {
        await opts.started(proc.pid)
        const gate = proc.stdin
        if (!ended && gate && typeof gate !== 'number') {
          ran = true
          gate.write('go\n')
          await gate.end()
        }
      } catch (err) {
        if (!ran) stderr += err instanceof Error ? err.message : String(err)
        end('refused')()
      }
    }
    const code = await proc.exited
    if (ended) kill() // what was being started just then
    // A helper that stays (a credential cache) can keep the pipe.
    await Promise.race([read, new Promise(r => setTimeout(r, 500))])
    return { code, stdout: trimOutput(stdout), stderr: stderr.trim(), ...(ended ? { ended } : {}), ...(ran ? {} : { ran: false as const }), ...(proc.signalCode ? { signal: proc.signalCode } : {}) }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', abort)
    forget()
    void reader.cancel().catch(() => {})
    void outReader.cancel().catch(() => {})
  }
}

export const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** Is a pid alive? EPERM means alive but not ours. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

// ---------------------------------------------------------------- the process table

/** One process, as `ps` lists it. */
export interface ProcRow {
  pid: number
  ppid: number
  /** Its process group. */
  pgid: number
  /** ps's state letters: `Z…` is a zombie, gone but not yet reaped. */
  stat: string
  /** When it started, in ms (NaN if ps's date did not parse). With the pid, who it is: pids are reused. */
  start: number
  /** Its command line. ASCII as ps prints it in the C locale: match markers, don't display it. */
  command: string
}

/** The C locale, so the start date has one shape to parse. */
const PS = ['ps', '-axo', 'pid=,ppid=,pgid=,stat=,lstart=,command=']
const psEnv = () => ({ ...process.env, LC_ALL: 'C' })
// lstart is five words: "Wed Dec  3 13:24:00 2026".
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)(?:\s+(.*))?$/

function parseProcTable(text: string): ProcRow[] {
  return text.split('\n').flatMap(line => {
    const m = PS_LINE.exec(line)
    return m ? [{ pid: +m[1]!, ppid: +m[2]!, pgid: +m[3]!, stat: m[4]!, start: Date.parse(m[5]!), command: m[6] ?? '' }] : []
  })
}

/** Every process. [] when ps can't be run: callers treat that as "can't tell", never as "gone"
 *  (ps itself is always in a table that could be read). */
export async function readProcTable(): Promise<ProcRow[]> {
  const { code, stdout } = await execCapture(PS, { env: psEnv() })
  return code === 0 ? parseProcTable(stdout) : []
}

/** readProcTable, for a caller that cannot wait (a timer that must not overlap itself). */
export function readProcTableSync(): ProcRow[] {
  try {
    const r = Bun.spawnSync(PS, { env: psEnv(), stdout: 'pipe', stderr: 'ignore' })
    return r.exitCode === 0 ? parseProcTable(r.stdout.toString()) : []
  } catch {
    return []
  }
}

/**
 * Every descendant of `roots`, without the roots themselves (unless a cycle leads back to one).
 * Scope a match to a bot this way: two bots run the SAME plugin out of the SAME cache dir, so a
 * global match would pass a dead channel on its neighbour's process.
 */
export function descendantPids(roots: number | Iterable<number>, rows: readonly Pick<ProcRow, 'pid' | 'ppid'>[]): Set<number> {
  const childrenOf = new Map<number, number[]>()
  for (const r of rows) {
    const sibs = childrenOf.get(r.ppid)
    if (sibs) sibs.push(r.pid)
    else childrenOf.set(r.ppid, [r.pid])
  }
  const out = new Set<number>()
  const queue = typeof roots === 'number' ? [roots] : [...roots]
  while (queue.length) {
    for (const child of childrenOf.get(queue.shift()!) ?? []) {
      if (out.has(child)) continue // cycle guard; ppid can be recycled
      out.add(child)
      queue.push(child)
    }
  }
  return out
}

/** pid -> ppid for every process, in one `ps`. Empty when ps can't be run. */
export async function processParents(): Promise<Map<number, number>> {
  return new Map((await readProcTable()).map(r => [r.pid, r.ppid]))
}

/** Is `pid` a descendant of any pid in `ancestors`? Walks up, bounded and cycle-guarded; stops
 *  at pid 1, where an orphan's chain ends. */
export function isDescendantOf(pid: number, ancestors: Set<number>, parents: Map<number, number>, maxDepth = 64): boolean {
  let cur = pid
  const visited = new Set<number>()
  for (let i = 0; i < maxDepth; i++) {
    if (ancestors.has(cur)) return true
    if (cur <= 1 || visited.has(cur)) return false
    visited.add(cur)
    const next = parents.get(cur)
    if (next === undefined) return false
    cur = next
  }
  return false
}

// ---------------------------------------------------------------- another process's environment

/**
 * The environment `pid` was started with, as text, or null when it cannot be read (gone, another
 * user's, no ps). Linux: /proc/<pid>/environ, one NUL-separated entry each. Elsewhere `ps eww`,
 * which prints the command and then every entry on ONE line, space-separated: a value with a
 * space in it cannot be cut out of that line, so match it with envHas, never by splitting.
 */
export async function readProcessEnv(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null
  if (process.platform === 'linux') {
    try {
      return await Bun.file(`/proc/${pid}/environ`).text()
    } catch {
      return null
    }
  }
  const { code, stdout } = await execCapture(['ps', 'eww', '-o', 'command=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C' }, timeoutMs: 5_000 })
  return code === 0 && stdout ? stdout : null
}

/** Does an environment text (readProcessEnv) hold exactly `key=value`? The whole entry, from a
 *  separator to a separator: `BOT_NAME=pip` does not match `BOT_NAME=pipbot`. Pure. */
export function envHas(text: string, key: string, value: string): boolean {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[\\s\\0])${esc(key)}=${esc(value)}(?=[\\s\\0]|$)`).test(text)
}
