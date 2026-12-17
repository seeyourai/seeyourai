// A channel server (channels/*/server.ts) as Claude Code runs it: a real process on real
// stdio, with the test standing in for Claude Code. Every wait is on what the server says
// (a JSON-RPC line on stdout, a line on stderr, the end of its output), never on the clock.
//
// The server's own timers are set short (channels/follow.ts): a record whose fs.watch event
// is lost is still delivered by the sweep, so no test depends on a watch event arriving.
import { closeSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { Changes, readText, SAFETY_MS } from './wait.ts'

const ROOT = join(import.meta.dir, '..')

export type ChannelServer = ReturnType<typeof startChannelServer>

/** `server` is relative to the repo, e.g. 'channels/mail/server.ts'. `env` goes over this process's. */
export function startChannelServer(server: string, env: Record<string, string>, opts: { cwd?: string } = {}) {
  const proc = Bun.spawn(['bun', join(ROOT, server)], {
    // The launcher marks the agent's own session (SEEYOURAI_AGENT_SESSION); a test's server is that session unless it says otherwise.
    env: { ...process.env, CHANNEL_READY_SETTLE_MS: '1', CHANNEL_SWEEP_MS: '200', ...(env.BOT_NAME ? { SEEYOURAI_AGENT_SESSION: env.BOT_NAME } : {}), ...env },
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', cwd: opts.cwd,
  })
  const changes = new Changes()
  const sent: any[] = []
  let out = ''
  let err = ''
  let partial = ''
  let ended = false
  const reading = Promise.all([
    readText(proc.stdout, s => {
      out += s
      const lines = (partial + s).split('\n')
      partial = lines.pop()!
      for (const l of lines) if (l.trim()) sent.push(JSON.parse(l))
      changes.ping()
    }),
    readText(proc.stderr, s => {
      err += s
      changes.ping()
    }),
  ]).then(() => {
    ended = true
    changes.ping()
  })

  const send = (o: object) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
    proc.stdin.flush()
  }
  let n = 0
  const call = async (method: string, params: object = {}) => {
    const id = ++n
    send({ id, method, params })
    return (await changes.until(() => sent.find(m => m.id === id), `an answer to ${method}`)).result
  }
  const initialize = () => call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  const initialized = () => send({ method: 'notifications/initialized' })

  return {
    proc,
    /** Every JSON-RPC message the server sent. */
    sent: () => sent,
    /** Its stdout as it came. */
    stdout: () => out,
    stderr: () => err,
    /** The params of each channel notification: what reached the session. */
    delivered: () => sent.filter(m => m.method === 'notifications/claude/channel').map(m => m.params),
    /** Resolves once `pred` holds, looked at again each time the server says something. */
    until: <T>(pred: () => T, what: string, ms?: number) => changes.until(pred, what, ms),
    /** Resolves once `text` is on its stderr. */
    logged: (text: string) => changes.until(() => err.includes(text), `"${text}" on its stderr`),
    send,
    call,
    initialize,
    initialized,
    /** What Claude Code does first: initialize, wait for the answer, then `initialized`. */
    handshake: async () => {
      const r = await initialize()
      initialized()
      return r
    },
    /** A round trip on stdout: everything the server sent before it has been read. */
    settled: () => call('tools/list'),
    /** Resolves when its stdout and stderr have closed, i.e. it has exited. */
    ended: () => changes.until(() => ended, 'the server to exit'),
    stop: async () => {
      proc.kill('SIGKILL')
      await proc.exited
      await reading
    },
  }
}

/**
 * A stand-in for Claude Code that starts the server as its own child and prints the child's
 * pid; the server writes its stderr straight to the test. Kill the stand-in and the server is
 * an orphan. Its stderr ends when it has exited (the stand-in being dead): `ended` waits for that.
 *
 * `held`: the server reads a FIFO that this test holds open, so only the death of its parent
 * can tell it that its session is gone. (Inheriting the stand-in's stdin does not do that: it
 * ends with the stand-in.) `pipe`: it reads a pipe from the stand-in, which closes when it dies.
 */
export async function startOrphanable(server: string, stdin: 'pipe' | 'held', env: Record<string, string>, dir: string) {
  const fifo = join(dir, 'stdin.fifo')
  let held: number | undefined
  if (stdin === 'held') {
    Bun.spawnSync(['mkfifo', fifo])
    held = openSync(fifo, 'r+') // read-write: does not wait for a reader, and never sees an end
  }
  const parent = join(dir, 'parent.ts')
  await Bun.write(parent, `
    const p = Bun.spawn(['bun', ${JSON.stringify(join(ROOT, server))}], { stdin: ${stdin === 'held' ? `Bun.file(${JSON.stringify(fifo)})` : "'pipe'"}, stdout: 'ignore', stderr: 'inherit', env: process.env })
    console.log(p.pid)
    await p.exited
  `)
  // The server checks for its parent every 20ms here, not every 5s.
  const proc = Bun.spawn(['bun', parent], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { CHANNEL_ORPHAN_CHECK_MS: '20', ...(env.BOT_NAME ? { SEEYOURAI_AGENT_SESSION: env.BOT_NAME } : {}), ...env } })
  const changes = new Changes()
  let out = ''
  let err = ''
  let ended = false
  void readText(proc.stdout, s => ((out += s), changes.ping()))
  void readText(proc.stderr, s => ((err += s), changes.ping())).then(() => {
    ended = true
    if (held !== undefined) closeSync(held)
    changes.ping()
  })
  const pid = Number((await changes.until(() => /^(\d+)\n/.exec(out), 'the pid of the server'))[1])
  return {
    proc,
    pid,
    stderr: () => err,
    logged: (text: string) => changes.until(() => err.includes(text), `"${text}" on its stderr`),
    ended: () => changes.until(() => ended, 'the server to exit'),
  }
}

/** Not running: no such process, or one that has exited and waits to be reaped. */
export function gone(pid: number): boolean {
  const stat = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return stat === '' || stat.startsWith('Z')
}

/**
 * Waits until `gone(pid)` holds. The end of the server's stderr says it has closed its files,
 * which happens while the process is still exiting: the kernel has no event for a process that
 * is not our child (it was reparented), so this looks again until it has gone, failing loudly.
 */
export async function goneSoon(pid: number, ms = SAFETY_MS): Promise<boolean> {
  const deadline = performance.now() + ms
  while (!gone(pid)) {
    if (performance.now() > deadline) throw new Error(`pid ${pid} still running ${ms}ms after its stderr closed`)
    await new Promise(r => setImmediate(r))
  }
  return true
}
