// A reader that goes away (`seeyourai job status ID | head -1`) ends a short command quietly,
// the way `cat` or `git` end: no stack trace. Only EPIPE on stdout or stderr is treated so; every
// other error still shows and still exits non-zero.

/** Exit code when the reader closed the pipe: 128 + SIGPIPE, what `cat` and `git` leave. Quiet, but a script with `pipefail` can still tell the output was cut short. */
export const BROKEN_PIPE_EXIT = 141

/**
 * Left exactly as they were (no listener, no exit): commands that keep running or that the computer starts
 * by itself (`internal` is also the channel servers), and the ones that change the
 * install step by step, where stopping halfway must never be silent.
 */
const KEEPS_RUNNING = new Set(['dashboard', 'internal', 'logs', 'launch', 'tick', 'update', 'migrate', 'setup', 'uninstall'])

/** Is this one of those? `agent run` / `bot run` is the agent's own supervisor. */
export function keepsRunning(argv: readonly string[]): boolean {
  const [verb, sub] = argv
  if (!verb) return false
  if (KEEPS_RUNNING.has(verb)) return true
  return verb === 'run' || ((verb === 'agent' || verb === 'bot') && sub === 'run')
}

/** Is this the error a write to a closed pipe gives? */
export const isBrokenPipe = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'EPIPE'

interface Stream {
  on(event: 'error', fn: (err: Error) => void): unknown
}
interface Proc {
  stdout: Stream
  stderr: Stream
  exit(code: number): never | void
}

let active = false

/** Starts treating a closed stdout/stderr as the end of the command, unless `argv` is a command that keeps running. Safe to call twice. */
export function quietBrokenPipe(argv: readonly string[], proc: Proc = process as unknown as Proc): void {
  if (active || keepsRunning(argv)) return
  active = true
  for (const stream of [proc.stdout, proc.stderr]) {
    stream.on('error', err => {
      if (isBrokenPipe(err)) return void proc.exit(BROKEN_PIPE_EXIT)
      // A listener replaces the default of throwing; any other error must still surface and exit non-zero.
      throw err
    })
  }
}

/** Is a thrown error one to end quietly on (a synchronous write to a closed pipe)? False for a command that keeps running. */
export const endsQuietly = (err: unknown): boolean => active && isBrokenPipe(err)

/** For tests. */
export const resetQuietBrokenPipe = (): void => { active = false }
