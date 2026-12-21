// Test preload (wired via bunfig.toml [test].preload) — runs ONCE before any
// test, in the test process.
//
// Why this exists: a bot session exports BOT_MAIL_DIR / SEEYOURAI_HOME /
// BOT_NAME into the environment. `resolveMailDir()` prefers an ambient
// BOT_MAIL_DIR over the home a test passes in — so a mail test run INSIDE a bot
// session (a bot running `bun test` on its own checkout) would operate on the
// LIVE mailbox: creating phantom mailboxes that shadow real participants and
// dropping fixtures into real inboxes. This neutralizes
// the inherited env so each test's own temp home is what takes effect, and arms
// a run-time backstop (see resolveMailDir) that refuses to touch a real mailbox.

import { afterAll, beforeEach } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { registerOwnDir, stopOwnServerSync } from './own-tmux.ts'
import { removeEarlierFilesTempDirs, removeTempDirs } from './tmp.ts'

// Remember any inherited live mail dir and home so the backstop can forbid them explicitly,
// THEN strip every ambient bot-identity var so tests fall back to their temp home.
// Every SEEYOURAI_* setting goes, and so does any *HARNESS* one an older install's session
// may still export: no test may see an operator's home, port or service directory.
// Every BOT_* variable goes too (identity, launch command, mail dir, under any older name):
// a test sets the ones it needs.
const ours = (k: string) => k.startsWith('SEEYOURAI_') || k.includes('HARNESS')
const botVar = (k: string) => k.startsWith('BOT_')
const inheritedHomes = Object.entries(process.env)
  .filter(([k, v]) => ours(k) && k.endsWith('_HOME') && v)
  .map(([, v]) => v!)
const inheritedMailDirs = Object.entries(process.env)
  .filter(([k, v]) => botVar(k) && k.endsWith('_DIR') && k !== 'BOT_DIR' && v)
  .map(([, v]) => v!)
for (const k of Object.keys(process.env)) if (ours(k) || botVar(k)) delete process.env[k]
// And a bot's Telegram token and admin chat, and its notify command: the mail server alerts
// the operator when it dead-letters a record, and tests dead-letter on purpose. With these
// inherited, a test run inside a bot session sent each of those alerts to the real operator.
for (const k of Object.keys(process.env)) if (k.startsWith('TELEGRAM_') || k === 'NOTIFY_CMD') delete process.env[k]
// An agent's own markers: the owner checks refuse inside an agent session, and a test
// run from one must not inherit that. A test that wants it sets it.
for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'GEMINI_CLI']) delete process.env[k]

// No test may bind a FIXED port by accident: startDaemon() also opens the
// loopback app talk API on 4302 by default, which would collide with a live
// daemon (or another test). Tests that want it pass appApiPort explicitly.
process.env.SEEYOURAI_APP_PORT = 'off'

// Arm the backstop. resolveMailDir() throws if it would resolve to any path in
// this list while the flag is set — a no-op in production (only tests set it).
process.env.SEEYOURAI_TEST_SANDBOX = '1'
// No test may bind the dashboard's default port 4300 either: a test's daemon once took it from the
// real dashboard while that was restarting. Bun.serve, Bun.listen and node's listen throw a clear
// error on it here; every `seeyourai` a test starts arms the same guard from this flag (src/cli.ts main).
const { armTestPortGuard } = await import('../src/lib/core/test-port-guard.ts')
armTestPortGuard()
// Where "no home given" goes (lib/core/harness-home), here and in any child that inherits this env.
// Short /tmp paths first (unix socket paths have a length limit); a sandboxed job cannot write /tmp, so then its own TMPDIR.
const shortTemp = (prefix: string): string => { try { return mkdtempSync(`/tmp/${prefix}`) } catch { return mkdtempSync(join(tmpdir(), prefix)) } }
const preloadHome = shortTemp('bhh-')
process.env.SEEYOURAI_TEST_HOME = preloadHome
// Refuse to run at all if that is not a throwaway folder outside the operator's home.
{
  const here = realpathSync(process.env.SEEYOURAI_TEST_HOME)
  const temps = [tmpdir(), '/tmp'].map(t => realpathSync(t) + sep)
  if (!temps.some(t => here.startsWith(t)))
    throw new Error(`test preload: the test home ${here} is not under the OS temp dir`)
}
const forbidden = new Set<string>([resolve(join(homedir(), '.seeyourai', 'mail'))])
for (const d of inheritedMailDirs) forbidden.add(resolve(d))
for (const h of inheritedHomes) forbidden.add(resolve(h, 'mail'))
process.env.SEEYOURAI_FORBIDDEN_MAIL = JSON.stringify([...forbidden])

// tmux prefers $TMUX over TMUX_TMPDIR when picking a socket, and every bot pane
// exports $TMUX. So a suite that pointed TMUX_TMPDIR at a private dir and then
// ran `tmux kill-server` would kill the LIVE server — every bot on the host, and the
// session running the tests. Strip it, so TMUX_TMPDIR is
// what decides; and default TMUX_TMPDIR to a private dir, so a test that forgets
// to set one still can't reach the real server.
delete process.env.TMUX
delete process.env.TMUX_PANE
const preloadTmuxDir = shortTemp('bht-')
process.env.TMUX_TMPDIR = preloadTmuxDir
registerOwnDir(preloadTmuxDir)

// Bun.spawn and Bun.spawnSync without an `env` give the child the environment this process
// STARTED with, not process.env as changed above (Bun 1.x). So every child a test or the
// code under test starts would still get the operator's home, port and $TMUX, and none of
// the sandbox settings. Make "no env given" mean process.env, as it does for node:child_process.
for (const name of ['spawn', 'spawnSync'] as const) {
  const original = Bun[name] as (...a: any[]) => any
  const withEnv = (o: any) => (o && o.env ? o : { ...o, env: { ...process.env } })
  ;(Bun as any)[name] = (a: any, b?: any) => (Array.isArray(a) ? original(a, withEnv(b)) : original(withEnv(a)))
}

// Claude Code jobs on Linux check for seeyourai's bwrap copy; here that is always fine unless a test gives its own check
// (a Linux CI host with Ubuntu's restriction on would otherwise refuse every job).
// (Imported late, after the environment above is cleaned.)
const { setJobSandboxCheckForTests } = await import('../src/workers/worker-run-job.ts')
setJobSandboxCheckForTests(async () => ({ ok: true }))

// Temp folders: tests make theirs through ./tmp.ts. Bun (1.4) runs this preload's afterAll after
// every test file only with --parallel; a plain `bun test` runs it ONCE, after the last file, and
// reports it under that file as "(fail) (unnamed) ... a beforeEach/afterEach hook timed out" when
// removing the whole run's folders (thousands) takes longer than the hook timeout. So the folders
// of earlier files also go as soon as the next file's first test starts, and the afterAll is left
// with the last file's only.
beforeEach(() => removeEarlierFilesTempDirs())
// When the process exits, for a runner where 'exit' does fire.
const cleanupOwn = () => {
  removeTempDirs()
  try { stopOwnServerSync(preloadTmuxDir) } catch {}
  for (const d of [preloadHome, preloadTmuxDir])
    try { rmSync(d, { recursive: true, force: true }) } catch {}
}
process.on('exit', cleanupOwn)
// The two folders this preload made itself go in the afterAll too: 'exit' does not fire under bun test, so the
// afterAll is what removes them. Safe: a plain run runs it once after the last file, and with --parallel
// the preload runs again for each file (making new folders), so no later file uses these.
afterAll(() => { cleanupOwn() })
// A timeout or CI cancel ends the process with a signal, and 'exit' does not fire for that.
// (SIGKILL cannot be caught; nothing can clean up after it.)
for (const [sig, code] of [['SIGTERM', 15], ['SIGINT', 2], ['SIGHUP', 1]] as const)
  process.on(sig, () => { cleanupOwn(); process.exit(128 + code) })

// A job sandbox can put the temp folder inside the repo checkout. A test that runs git in one of its
// temp folders without its own `git init` would then find the outer repo and sync that. Stop git's
// search for a repository at the checkout's folder (only parents are cut off: git run in the checkout itself still works).
{
  const root = resolve(import.meta.dir, '..')
  let tmp = ''
  try { tmp = realpathSync(tmpdir()) } catch {}
  if (tmp && (tmp + sep).startsWith(realpathSync(root) + sep)) {
    const keep = process.env.GIT_CEILING_DIRECTORIES
    process.env.GIT_CEILING_DIRECTORIES = [realpathSync(root), keep].filter(Boolean).join(':')
  }
}
