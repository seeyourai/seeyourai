// What this computer lets a test do, found once per test process.
//
// A job runs these tests inside Claude Code's sandbox, which blocks some of what a test may need: a tmux server (its socket
// folder is closed), ps and lsof (they look at other processes), listening on a port, starting a sandbox inside the
// sandbox (sandbox-exec on macOS), opening a terminal (PTY), file-change events (macOS), a Swift build (macOS) and reading the user's home. A test
// that needs one of those fails there for the sandbox's reason, and a job could not tell that from a regression. Such a test asks for what it needs here and is SKIPPED, with "needs <capability>" in its name,
// where it is missing. Outside a sandbox every capability is there, so nothing is skipped.
//
//   import { needs } from './helpers/capabilities.ts'
//   needs('listen').test('serves the page', async () => { ... })
//   needs('tmux', 'ps').describe('a real pane', () => { ... })
//   const { test, describe } = needs('listen')  // a whole file, in place of bun:test's own
//   test.skipIf(!can('tmux'))(...)              // when the name must stay as it is
//
// Where a capability must be there, TESTS_MUST_HAVE names it (comma-separated; CI sets it, see .github/workflows/test.yml): its
// tests then run and fail instead of being skipped, with one more that says what is missing.

import { afterAll, afterEach, beforeAll, beforeEach, describe, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from '../tmp.ts'

export type Capability = 'tmux' | 'ps' | 'lsof' | 'listen' | 'sandbox-exec' | 'bwrap' | 'setup-bwrap' | 'pty' | 'fs-watch' | 'real-home' | 'swift-build' | 'systemd-user'

/** What each one is, in the skip reason. */
const WHAT: Record<Capability, string> = {
  tmux: 'a tmux server',
  ps: 'looking at other processes',
  lsof: 'listing open files and ports',
  listen: 'listening on a loopback port',
  'sandbox-exec': 'a nested sandbox-exec',
  'setup-bwrap': 'Linux with a working bwrap, and socat',
  bwrap: 'Linux bubblewrap that may start',
  pty: 'opening a terminal',
  'fs-watch': 'file-change events from fs.watch',
  'real-home': "reading the user's own home",
  'swift-build': 'a Swift compiler that can build here',
  'systemd-user': 'Linux, run under a systemd user manager',
}

const ok = (cmd: string, args: string[]): boolean => {
  try {
    const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 5_000 })
    return r.status === 0
  } catch { return false }
}

// Watch a throwaway folder, keep writing in it, and leave with 0 at the first event. In a process of its own, so the
// answer can be waited for here; where events are closed off, none ever comes and no error is raised.
const WATCH_PROBE = `
const { watch, writeFileSync } = require('node:fs')
const d = process.argv.at(-1)
watch(d, () => process.exit(0)).on('error', () => process.exit(1))
setInterval(() => writeFileSync(d + '/x', String(Date.now())), 100)
setTimeout(() => process.exit(1), 5000)
`

// Build a one-line program the way the code under test does: the compiler also writes caches outside the temp folder,
// which a sandbox may refuse.
const swiftBuilds = (): boolean => {
  if (process.platform !== 'darwin' || !Bun.which('swiftc')) return false
  const dir = mkdtempSync(join(tmpdir(), 'cap-swift-'))
  writeFileSync(join(dir, 'a.swift'), 'import AppKit\n')
  return spawnSync('swiftc', ['-O', join(dir, 'a.swift'), '-o', join(dir, 'a')], { stdio: 'ignore', timeout: 120_000 }).status === 0
}

const PROBES: Record<Capability, () => boolean> = {
  // A throwaway server on a socket of its own name, in tmux's usual socket folder (where the code under test looks).
  tmux: () => {
    if (!Bun.which('tmux')) return false
    const name = `seeyourai-cap-${process.pid}`
    // new-session can say yes while nothing can reach the server afterwards (the sandbox refuses the connection): ask it again.
    const up = ok('tmux', ['-L', name, '-f', '/dev/null', 'new-session', '-d', '-s', 'cap', 'sleep 5']) && ok('tmux', ['-L', name, 'has-session', '-t', 'cap'])
    ok('tmux', ['-L', name, 'kill-server']) // where it could not be reached, it ends by itself with its one command
    return up
  },
  // Another process than this one: the sandbox lets a process look at itself.
  ps: () => ok('ps', ['-o', 'pid=', '-p', String(process.ppid || 1)]),
  lsof: () => !!Bun.which('lsof') && ok('lsof', ['-nP', '-a', '-p', String(process.ppid || 1), '-d', 'cwd']),
  listen: () => {
    try {
      const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
      s.stop(true)
      return true
    } catch { return false }
  },
  'sandbox-exec': () => process.platform === 'darwin' && ok('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']),
  'setup-bwrap': () => process.platform === 'linux' && ok('/usr/bin/socat', ['-V']) && ok('bwrap', ['--unshare-user', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--', '/usr/bin/true']),
  bwrap: () => process.platform === 'linux' && !!Bun.which('bwrap') && ok('bwrap', ['--unshare-all', '--ro-bind', '/', '/', 'true']),
  pty: () => {
    try {
      const p = Bun.spawn(['/usr/bin/true'], { terminal: { cols: 80, rows: 24, data() {} } })
      p.terminal?.close()
      return true
    } catch { return false }
  },
  'fs-watch': () => spawnSync(process.execPath, ['-e', WATCH_PROBE, mkdtempSync(join(tmpdir(), 'cap-watch-'))], { stdio: 'ignore', timeout: 15_000 }).status === 0,
  // A file that is not there is fine; one that may not be opened is not.
  'real-home': () => {
    try { closeSync(openSync(join(homedir(), '.claude.json'), 'r')); return true }
    catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' }
  },
  'swift-build': swiftBuilds,
  // From under it: a process of another unit of the system's may not be moved into one of the user's.
  'systemd-user': () => process.platform === 'linux' && /\/user@\d+\.service\//.test(readFileSync('/proc/self/cgroup', 'utf8')) && ok('systemd-run', ['--user', '--scope', '--quiet', '--collect', '/bin/true']),
}

const found = new Map<Capability, boolean>()

/** Whether this computer (or the sandbox the tests run in) has it. Probed on first ask, then remembered. */
export function can(c: Capability): boolean {
  let v = found.get(c)
  if (v === undefined) { v = PROBES[c](); found.set(c, v) }
  return v
}

/** The skip reason for what is missing of `caps` ("needs tmux (a tmux server), ps (looking at other processes)"), or null when all are there. */
export function missing(...caps: Capability[]): string | null {
  const gone = caps.filter(c => !can(c))
  return gone.length ? `needs ${gone.map(c => `${c} (${WHAT[c]})`).join(', ')}` : null
}

/** Is this one named in TESTS_MUST_HAVE: missing is a failure here, never a skip? */
export const mustHave = (c: Capability): boolean => (process.env.TESTS_MUST_HAVE ?? '').split(',').map(x => x.trim()).includes(c)

/** A stand-in for `test` or `describe` that skips everything it is given, with `why` in each name; `.each`, `.only`, `.skipIf(...)` and the rest skip too. */
function skipping<T extends object>(skip: T, why: string): T {
  const label = (name: unknown) => typeof name === 'string' ? `${name} [skipped here: ${why}]` : name
  const call = skip as unknown as (...a: unknown[]) => unknown
  const each = (skip as unknown as { each: (table: unknown) => (...a: unknown[]) => unknown }).each
  const wrapped: T = new Proxy(((name: unknown, ...rest: unknown[]) => call(label(name), ...rest)) as unknown as T, {
    get: (_t, k) => k === 'each' ? (table: unknown) => { const f = each.call(skip, table); return (name: unknown, ...rest: unknown[]) => f(label(name), ...rest) }
      : k === 'skipIf' || k === 'if' || k === 'todoIf' || k === 'failingIf' ? () => wrapped
      : wrapped,
  })
  return wrapped
}

/**
 * `test` and `describe` that run only where every capability is there, and otherwise are skipped with the reason in their name
 * ("serves the page [skipped here: needs listen (listening on a loopback port)]"). For a whole file, in place of bun:test's:
 * `const { test, describe } = needs('listen')`.
 */
export function needs(...caps: Capability[]): { test: typeof test; describe: typeof describe; beforeAll: typeof beforeAll; afterAll: typeof afterAll; beforeEach: typeof beforeEach; afterEach: typeof afterEach } {
  const why = missing(...caps)
  const demanded = caps.filter(c => mustHave(c) && !can(c))
  if (demanded.length) test(`${demanded.join(', ')} must be here (TESTS_MUST_HAVE)`, () => { throw new Error(missing(...demanded)!) })
  if (!why || demanded.length) return { test, describe, beforeAll, afterAll, beforeEach, afterEach }
  // A file's own hooks (a server started in beforeAll) do not run either: every test they serve is skipped.
  const none = (() => {}) as never
  return { test: skipping(test.skip, why), describe: skipping(describe.skip, why), beforeAll: none, afterAll: none, beforeEach: none, afterEach: none }
}
