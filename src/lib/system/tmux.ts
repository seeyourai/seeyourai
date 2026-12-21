// tmux wrapper used by launch/bot/watchdog/run-schedule/reconcile-check/restart.
// Every target below is exact: `-t foo` also matches a session named `foobar`
// when there is no `foo`, so a plain name can kill, type into or read another bot.

import { basename, dirname } from 'node:path'
import { execCapture, commandExists } from '../core/proc.ts'
import { TERMINAL_KEYS, type TerminalKey } from './terminal-keys.ts'
import { type ProcRow, descendantPids } from '../core/proc.ts'

export function tmuxAvailable(): boolean {
  return commandExists('tmux')
}

/** A session, by exact name, where tmux wants a target-session. */
const exactSession = (name: string) => `=${name}`
/** The session's active pane, where tmux wants a target-pane or target-window. The
 *  colon matters: without it `=` is not read as a session prefix there (most commands
 *  then find no pane, and list-panes matches by prefix again). */
const exactPane = (t: Target) => (typeof t === 'string' ? `=${t}:` : t.pane)

/** A session by name, or one pane by its id (`%3`), which is exact already. */
export type Target = string | { pane: string }

/** The pane's mode count ('0' = not in copy mode), or null when there is no such pane. */
export async function paneInMode(target: Target): Promise<string | null> {
  const r = await execCapture(['tmux', 'display-message', '-p', '-t', exactPane(target), '#{pane_in_mode}'])
  return r.code === 0 && r.stdout !== '' ? r.stdout : null
}

/**
 * "Is session X running, and since when?" asked by many at once (the dashboard asks for every agent on each poll):
 * the questions that arrive within SESSION_BATCH_MS share one `tmux list-sessions`, which starts only after the last
 * of them was asked, so no answer is older than its question. A question asked alone is asked as before
 * (`has-session -t =X`, `display-message -t =X: #{session_created}`); both ways, no server or no such session is
 * not running.
 */
const SESSION_BATCH_MS = 3
type SessionAsk = { kind: 'has' | 'created'; name: string }
let sessionBatch: { asks: SessionAsk[]; answer: Promise<(a: SessionAsk) => boolean | string | null> } | null = null
function askSession(ask: SessionAsk): Promise<boolean | string | null> {
  if (!sessionBatch) {
    const batch: { asks: SessionAsk[]; answer: Promise<(a: SessionAsk) => boolean | string | null> } = { asks: [], answer: null as never }
    batch.answer = new Promise(resolve => {
      setTimeout(() => {
        sessionBatch = null
        void answerBatch(batch.asks).then(resolve, () => resolve(a => (a.kind === 'has' ? false : null)))
      }, SESSION_BATCH_MS)
    })
    sessionBatch = batch
  }
  sessionBatch.asks.push(ask)
  return sessionBatch.answer.then(f => f(ask))
}
async function answerBatch(asks: SessionAsk[]): Promise<(a: SessionAsk) => boolean | string | null> {
  if (asks.length === 1) {
    const one = asks[0]!
    const v = one.kind === 'has' ? await hasSessionAlone(one.name) : await sessionCreatedAlone(one.name)
    return () => v
  }
  const live = new Map((await listSessions()).map(x => [x.name, x.created]))
  return a => (a.kind === 'has' ? live.has(a.name) : live.get(a.name) ?? null)
}
async function hasSessionAlone(session: string): Promise<boolean> {
  const r = await execCapture(['tmux', 'has-session', '-t', exactSession(session)])
  return r.code === 0
}

export async function hasSession(session: string): Promise<boolean> {
  return (await askSession({ kind: 'has', name: session })) === true
}

export interface NewSessionOpts {
  cwd: string
  command: string[]
  env?: Record<string, string>
  /** Goes in front of `tmux` (own-responsibility.ts serverStartPrefix). Default: the provider's. */
  prefix?: readonly string[]
}

/**
 * What goes in front of `tmux` when a session is started (the exec-disclaimed wrapper, own-responsibility.ts),
 * set once by cli/context.ts, which knows the computer's home and how seeyourai is run. Nothing until then,
 * so a test or a library user starts tmux as usual.
 */
let serverPrefixProvider: () => readonly string[] = () => []
export function setServerPrefixProvider(fn: () => readonly string[]): void { serverPrefixProvider = fn }

/** tmux expands `#(command)` and `#{…}` in these; `##` is a plain `#`. */
const literal = (s: string) => s.replaceAll('#', '##')

// `tmux new-session -d -s <session> -c <cwd> [-e K=V ...] <command...>`
export async function newSession(session: string, opts: NewSessionOpts): Promise<boolean> {
  const args = ['tmux', 'new-session', '-d', '-s', literal(session), '-c', literal(opts.cwd)]
  for (const [k, v] of Object.entries(opts.env ?? {})) {
    args.push('-e', `${k}=${v}`)
  }
  args.push(...opts.command)
  // Only a server this call starts takes the prefix; a running one keeps what it has.
  const prefix = [...(opts.prefix ?? serverPrefixProvider())]
  if (prefix.length && (await serverPath()) === null) {
    if ((await execCapture([...prefix, ...args])).code === 0) return true
    if (await hasSession(session)) return true
  }
  const r = await execCapture(args)
  return r.code === 0
}

/** The PATH a new session starts with: the running server's, not ours. null = no server yet. */
export async function serverPath(): Promise<string | null> {
  const r = await execCapture(['tmux', 'show-environment', '-g', 'PATH'])
  return r.code === 0 && r.stdout.startsWith('PATH=') ? r.stdout.slice(5) : null
}

/** What a new session starts with: the running server's environment, not ours. null = no server yet. */
export async function serverEnv(): Promise<Record<string, string> | null> {
  const r = await execCapture(['tmux', 'show-environment', '-g'])
  return r.code === 0 ? parseServerEnv(r.stdout) : null
}

export function parseServerEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const l of text.split('\n')) {
    const m = /^([A-Za-z_]\w*)=(.*)$/.exec(l) // `-NAME` = removed
    if (m) out[m[1]!] = m[2]!
  }
  return out
}

/** One variable of a session's own environment, or null. */
export async function sessionEnv(session: string, name: string): Promise<string | null> {
  const r = await execCapture(['tmux', 'show-environment', '-t', exactSession(session), name])
  return r.code === 0 && r.stdout.startsWith(`${name}=`) ? r.stdout.slice(name.length + 1) : null
}

export async function killSession(session: string): Promise<boolean> {
  const r = await execCapture(['tmux', 'kill-session', '-t', exactSession(session)])
  return r.code === 0
}

// -l = literal (so tmux doesn't interpret a bracketed prefix like
// "[scheduled-tick ...]" as a key binding), followed by a separate Enter.
export async function sendKeysLiteral(session: string, text: string): Promise<void> {
  await execCapture(['tmux', 'send-keys', '-t', exactPane(session), '-l', text])
}

export async function sendEnter(target: Target): Promise<boolean> {
  return (await execCapture(['tmux', 'send-keys', '-t', exactPane(target), 'Enter'])).code === 0
}

// Escape alone: Claude Code stops the turn it is on (the owner's Interrupt).
export async function sendEscape(session: string): Promise<boolean> {
  return (await execCapture(['tmux', 'send-keys', '-t', exactPane(session), 'Escape'])).code === 0
}

// One named key (no Enter), e.g. to move a dialog's cursor.
export async function sendKey(session: string, key: 'Up' | 'Down' | 'Enter'): Promise<void> {
  await execCapture(['tmux', 'send-keys', '-t', exactPane(session), key])
}

// One allow-listed key from the Terminal page (see terminal-keys.ts). False = tmux refused it.
export async function sendTerminalKey(session: string, key: TerminalKey): Promise<boolean> {
  return (await execCapture(['tmux', 'send-keys', '-t', exactPane(session), TERMINAL_KEYS[key]])).code === 0
}

// Monotonic per-process counter so concurrent pastes (several bots' schedules
// firing in the same machine-level tick) never collide on a buffer name.
let pasteSeq = 0

// Paste a block with `-p` (bracketed paste): the TUI then treats newlines as soft, where a
// send-keys would SUBMIT after the first line. The caller sends Enter. A uniquely named buffer
// and `-d` leave the user's paste buffer alone. On stdin, because tmux refuses an argument over
// 16 KB. False = nothing was pasted.
export async function pasteBlock(target: Target, text: string): Promise<boolean> {
  const buf = `syai-paste-${process.pid}-${pasteSeq++}`
  if ((await execCapture(['tmux', 'load-buffer', '-b', buf, '-'], { stdin: text })).code !== 0) return false
  if ((await execCapture(['tmux', 'paste-buffer', '-p', '-d', '-b', buf, '-t', exactPane(target)])).code === 0) return true
  await execCapture(['tmux', 'delete-buffer', '-b', buf])
  return false
}

export async function capturePane(target: Target, opts: { scrollbackLines?: number; escapes?: boolean } = {}): Promise<string | null> {
  // -S -<N> pulls in N lines of history (0 = only the visible pane); -N
  // preserves trailing spaces so captured text doesn't look ragged-right.
  const args = ['tmux', 'capture-pane', '-t', exactPane(target), '-p', '-N']
  if (opts.escapes) args.push('-e')
  if (opts.scrollbackLines) args.push('-S', `-${opts.scrollbackLines}`)
  const r = await execCapture(args)
  return r.code === 0 ? r.stdout : null
}

// The pid of each pane: the ROOT of the session's process tree (pane -> watchdog -> claude ->
// channels). Empty when absent or tmux fails, which means "unknown", never "not owned".
export async function panePids(session: string): Promise<number[]> {
  const r = await execCapture(['tmux', 'list-panes', '-t', exactPane(session), '-F', '#{pane_pid}'])
  if (r.code !== 0) return []
  return r.stdout
    .split('\n')
    .map(l => Number(l.trim()))
    .filter(n => Number.isInteger(n) && n > 0)
}

// Every live tmux session (name + creation time). Used to surface ad-hoc
// standalone sessions in the Terminal tab alongside the declared bots.
export async function listSessions(): Promise<Array<{ name: string; created: string | null }>> {
  // created-first + a space: session_created is numeric and session names never
  // contain spaces, so splitting on the first space is unambiguous.
  const r = await execCapture(['tmux', 'list-sessions', '-F', '#{session_created} #{session_name}'])
  if (r.code !== 0) return []
  return r.stdout
    .split('\n')
    .filter(l => l.trim())
    .map(l => {
      const sp = l.indexOf(' ')
      const secs = Number(l.slice(0, sp))
      const name = l.slice(sp + 1)
      return { name, created: Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000).toISOString() : null }
    })
    .filter(s => s.name)
}

// When the session was created, as an ISO timestamp (from tmux's
// #{session_created} epoch-seconds), or null if the session isn't running.
// Used for a bot's uptime on the Fleet board.
export async function sessionCreated(session: string): Promise<string | null> {
  const v = await askSession({ kind: 'created', name: session })
  return typeof v === 'string' ? v : null
}

async function sessionCreatedAlone(session: string): Promise<string | null> {
  const r = await execCapture(['tmux', 'display-message', '-p', '-t', exactPane(session), '#{session_created}'])
  if (r.code !== 0) return null
  const secs = Number(r.stdout.trim())
  if (!Number.isFinite(secs) || secs <= 0) return null
  return new Date(secs * 1000).toISOString()
}

// How many tmux clients are attached to the session (a terminal open on it), or null if it can't be read.
export async function sessionClients(session: string): Promise<number | null> {
  const r = await execCapture(['tmux', 'display-message', '-p', '-t', exactPane(session), '#{session_attached}'])
  if (r.code !== 0) return null
  const n = Number(r.stdout.trim())
  return Number.isFinite(n) ? n : null
}

// Name of the tmux session the CURRENT process is attached inside, if any
// (mirrors `tmux display-message -p '#S'`, only meaningful when $TMUX is set).
export async function currentSessionName(): Promise<string | null> {
  if (!process.env.TMUX) return null
  const r = await execCapture(['tmux', 'display-message', '-p', '#S'])
  return r.code === 0 ? r.stdout : null
}

/** For a process that outlives the pane it was started in: not "inside" that session any
 *  more. A server on the default socket of some folder is still the one it talks to. */
export function leaveTmux(env: Record<string, string | undefined>): void {
  const socket = env.TMUX?.split(',')[0]
  if (!socket) return
  if (basename(socket) !== 'default' || !/^tmux-\d+$/.test(basename(dirname(socket)))) return
  env.TMUX_TMPDIR = dirname(dirname(socket))
  delete env.TMUX
  delete env.TMUX_PANE
}

export async function attach(session: string): Promise<number> {
  const proc = Bun.spawn(['tmux', 'attach', '-t', exactSession(session)], { stdio: ['inherit', 'inherit', 'inherit'], env: process.env })
  return proc.exited
}

export async function switchClient(session: string): Promise<number> {
  const proc = Bun.spawn(['tmux', 'switch-client', '-t', exactSession(session)], { stdio: ['inherit', 'inherit', 'inherit'], env: process.env })
  return proc.exited
}

/** Every pid under a bot's tmux session, including the pane roots themselves. */
export async function botSubtreePids(tmuxSession: string, rows: readonly Pick<ProcRow, 'pid' | 'ppid'>[]): Promise<Set<number>> {
  const roots = await panePids(tmuxSession)
  return new Set([...roots, ...descendantPids(roots, rows)])
}
