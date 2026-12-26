// Tests for session/launch.ts, commands/bot.ts, session/restart.ts.
//
// tmux IS available on this machine (checked via `command -v tmux`), so per
// this repo's "test real behavior" convention these drive REAL tmux sessions
// with short-lived dummy commands rather than mocking the tmux binary. Every
// session created here is uniquely named (syai-test-<label>-<random>) and
// force-killed in afterEach so a failed run can't leave stray sessions
// behind or collide with a real bot's session name.
//
// Session names alone aren't enough isolation, though: plain `tmux -t <name>`
// (no -L/-S) resolves to this user's DEFAULT server socket
// (/tmp/tmux-<uid>/default) — the exact same server real seeyourai bots
// (e.g. "alphabot") run their tmux sessions on. Mirroring the isolation
// spawn.test.ts's spawnSession suite already uses, point TMUX_TMPDIR at a
// private socket dir for this whole file so every tmux invocation here spins
// up (and tears down) its own throwaway server, never the shared default one.

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { can, needs } from './helpers/capabilities.ts'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ASK_TMUX_EVERY, launchService, whileSessionLives } from '../src/session/launch.ts'
import { attachOrStart } from '../src/commands/bot.ts'
import { restartService } from '../src/session/restart.ts'
import { hasSession, leaveTmux, newSession, killSession } from '../src/lib/system/tmux.ts'
import { sessionHome } from '../src/lib/system/session-owner.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp, mkdtempSync } from './tmp'

const scratch = mkdtempSync(join(tmpdir(), 'syai-tests-'))
const workerScript = join(import.meta.dir, 'fixtures', 'restart-guard-worker.ts')

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let createdSessions: string[] = []
let sockDir: string | undefined
let origTmuxTmpdir: string | undefined

function uniqueSession(label: string): string {
  const name = `syai-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  createdSessions.push(name)
  return name
}

async function waitUntil(pred: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true
    await sleep(100)
  }
  return await pred()
}

beforeAll(async () => {
  sockDir = await mkdtemp(join(tmpdir(), 'syai-test-tmux-'))
  origTmuxTmpdir = process.env.TMUX_TMPDIR
  process.env.TMUX_TMPDIR = sockDir
  if (!can('tmux')) return
  // Killing a server's last session makes it exit, and a session asked for while it exits
  // fails (restart.ts retries for that reason). Every test here kills its sessions, and the
  // next one asks for a session at once, so on a busy CI box a newSession could land on a
  // dying server: it failed, and the guard test below found no session and no result 8 ms
  // in. A session that lives as long as this file means the server never exits mid-file.
  expect(await newSession(`syai-test-anchor-${process.pid}`, { cwd: scratch, command: ['sh', '-c', 'sleep 3600'] })).toBe(true)
})

afterAll(async () => {
  await killTestServer(sockDir)
  if (origTmuxTmpdir === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = origTmuxTmpdir
  if (sockDir) await rm(sockDir, { recursive: true, force: true })
})

afterEach(async () => {
  for (const s of createdSessions) {
    await killSession(s)
  }
  createdSessions = []
})

needs('tmux').describe('launchService', () => {
  test('detects an already-running session, logs it, and returns once the session ends', async () => {
    const session = uniqueSession('launch-already')
    const ctx = makeTestCtx(session)
    await newSession(session, { cwd: scratch, command: ['sh', '-c', 'sleep 8'] })

    const logs: string[] = []
    let logged!: () => void
    const firstLine = new Promise<void>(r => { logged = r })
    const log = async (m: string) => {
      logs.push(m)
      logged()
    }

    const pending = launchService(ctx, ['sh', '-c', 'sleep 100'], log, { pollMs: 100 })

    // launchService observes the pre-existing session and logs the "already running" branch (it
    // must NOT spawn a duplicate/second session — there's only ever one tmux session per name
    // anyway, so a silent no-op would be indistinguishable from a crash without this check).
    // Its first line is that one.
    await firstLine
    expect(logs.some(l => l.includes(`session '${session}' already running`))).toBe(true)

    await killSession(session)
    await pending // resolves once launchService's poll loop observes the session is gone

    expect(logs.some(l => l.includes(`session '${session}' ended`))).toBe(true)
  }, 10_000)

  test('starts a new session with the given watchdogCommand and forwards BOT_DIR/BOT_NAME/BOT_ENV via -e', async () => {
    const session = uniqueSession('launch-start')
    const envFile = join(scratch, `${session}.env.out`)
    const ctx = makeTestCtx(session, { botEnvPath: join(scratch, 'bot.env') })

    const logs: string[] = []
    const log = async (m: string) => {
      logs.push(m)
    }

    // tmux new-session on an already-running server does NOT propagate a
    // parent process's exported vars to a new session — only `-e K=V` does.
    // Have the session's own command dump its env to a file so we can verify
    // launchService actually passed BOT_DIR/BOT_NAME/BOT_ENV through `-e`,
    // not just that the session started.
    await launchService(ctx, ['sh', '-c', `env > ${envFile}; sleep 1`], log, { pollMs: 100 })

    expect(logs.some(l => l.includes(`started session '${session}'`))).toBe(true)
    expect(logs.some(l => l.includes(`session '${session}' ended`))).toBe(true)

    const dumped = await Bun.file(envFile).text()
    expect(dumped).toContain(`BOT_DIR=${ctx.botDir}`)
    expect(dumped).toContain(`BOT_NAME=${session}`)
    expect(dumped).toContain(`BOT_ENV=${ctx.botEnvPath}`)
  }, 10_000)
})

// What launch does every 5 s for a bot's whole life, with tmux and the clock replaced: each
// look either asks tmux (a process) or only checks the pane's pid (a syscall).
describe('whileSessionLives', () => {
  function world(o: { alive: (look: number) => boolean; session: (look: number) => boolean }) {
    let look = 0
    const asked: number[] = []
    const deps = {
      hasSession: async () => (asked.push(look), o.session(look)),
      panePids: async () => [4242],
      pidAlive: (pid: number) => pid === 4242 && o.alive(look),
      sleep: async () => void look++,
    }
    return { deps, asked, looks: () => look }
  }

  test('while the pane process lives, tmux is asked only every ASK_TMUX_EVERY looks', async () => {
    const w = world({ alive: () => true, session: look => look < 3 * ASK_TMUX_EVERY })
    await whileSessionLives('s', { deps: w.deps })
    expect(w.asked).toEqual([0, ASK_TMUX_EVERY, 2 * ASK_TMUX_EVERY, 3 * ASK_TMUX_EVERY])
  })

  test('the look after the pane process dies asks tmux, and an ended session returns at once', async () => {
    const w = world({ alive: look => look < 5, session: look => look < 5 })
    await whileSessionLives('s', { deps: w.deps })
    expect(w.asked).toEqual([0, 5])
    expect(w.looks()).toBe(5)
  })

  test('a session that outlives its pane process is asked about on every look until it ends', async () => {
    // pidAlive is false from look 2 on, but the session lives until look 7: tmux is asked each look.
    const w = world({ alive: look => look < 2, session: look => look < 7 })
    await whileSessionLives('s', { deps: w.deps })
    expect(w.asked).toEqual([0, 2, 3, 4, 5, 6, 7])
  })
})

needs('tmux').describe('attachOrStart', () => {
  test('bootstraps the session when none is running, then returns a numeric exit code', async () => {
    const session = uniqueSession('bot-bootstrap')
    const ctx = makeTestCtx(session)

    expect(await hasSession(session)).toBe(false)
    const code = await attachOrStart(ctx, ['sh', '-c', 'sleep 5'])

    // No controlling terminal in the test runner, so `tmux attach` fails fast
    // ("open terminal failed: not a terminal") instead of hanging — that's
    // expected here; what we're verifying is that the session got bootstrapped
    // and attachOrStart returned tmux's own exit code rather than throwing.
    expect(typeof code).toBe('number')
    expect(await hasSession(session)).toBe(true)
  }, 10_000)

  test('does not recreate an already-running session', async () => {
    const session = uniqueSession('bot-no-dup')
    const ctx = makeTestCtx(session)
    const markerFile = join(scratch, `${session}.marker`)

    // Session already running, with a command that would overwrite the
    // marker file with 'FIRST' if (and only if) tmux ever re-execs it.
    await newSession(session, { cwd: scratch, command: ['sh', '-c', `echo FIRST > ${markerFile}; sleep 5`] })
    await waitUntil(async () => (await Bun.file(markerFile).exists()), 3000)

    await attachOrStart(ctx, ['sh', '-c', `echo DUPLICATE > ${markerFile}; sleep 5`])

    expect(await hasSession(session)).toBe(true)
    expect((await Bun.file(markerFile).text()).trim()).toBe('FIRST')
  }, 10_000)
})

describe('what tmux says is believed', () => {
  // A tmux of our own in front of the real one.
  async function withTmux(body: string, env: Record<string, string>, fn: (log: () => Promise<string>) => Promise<void>) {
    const dir = await mkdtemp(join(tmpdir(), 'syai-faketmux-'))
    await writeFile(join(dir, 'tmux'), `#!/bin/sh\necho "$*" >> ${dir}/log\n${body}\n`)
    await chmod(join(dir, 'tmux'), 0o755)
    const was = { ...process.env }
    Object.assign(process.env, { PATH: `${dir}:${was.PATH}` }, env)
    try {
      await fn(() => readFile(join(dir, 'log'), 'utf8'))
    } finally {
      process.env.PATH = was.PATH
      for (const k of Object.keys(env)) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]
      await rm(dir, { recursive: true, force: true })
    }
  }

  test('run and launch fail when the session cannot be made', async () => {
    await withTmux('exit 1', {}, async log => {
      const ctx = makeTestCtx('no-tmux')
      await expect(attachOrStart(ctx, ['watchdog'])).rejects.toThrow("tmux could not start a session called 'no-tmux'")
      const said: string[] = []
      await expect(launchService(ctx, ['watchdog'], async m => void said.push(m))).rejects.toThrow('tmux could not start')
      expect(said.join()).not.toContain('started session')
      expect(await log()).toContain('new-session')
    })
  })

  test('run: removed or changed just before', async () => {
    await withTmux('[ "$1" = new-session ] && touch "$0.up"; [ "$1" != has-session ] || [ -f "$0.up" ]', {}, async log => {
      const env = join(scratch, `gone-${Date.now()}.env`)
      const ctx = makeTestCtx('gone-bot', { botEnvPath: env })
      await expect(attachOrStart(ctx, ['watchdog'])).rejects.toThrow('no such agent')
      expect(await log()).not.toContain('new-session')
      await writeFile(env, '')
      await attachOrStart(ctx, ['watchdog'], async () => makeTestCtx('renamed-bot', { botEnvPath: env }))
      expect(await log()).toContain('new-session -d -s renamed-bot')
    })
  })

  test('inside tmux it is switched to, terminal or not', async () => {
    await withTmux('exit 0', { TMUX: '/tmp/x/default,1,0' }, async log => {
      const src = `import { attachOrStart } from '${join(import.meta.dir, '../src/commands/bot.ts')}'
        process.exit(await attachOrStart({ botName: 'switch', tmuxSession: 'switch' }, ['watchdog']))`
      const p = Bun.spawn([process.execPath, '-e', src], { env: process.env, stdin: 'ignore', stdout: 'pipe' })
      expect(await p.exited).toBe(0)
      expect(await log()).toContain('switch-client -t =switch')
    })
  })

  needs('tmux').test('which home a session is of', async () => {
    const said = async (env: Record<string, string>) => {
      const session = uniqueSession('home')
      expect(await newSession(session, { cwd: scratch, command: ['sleep', '5'], env })).toBe(true)
      return sessionHome(session)
    }
    expect(await said({ SEEYOURAI_HOME: '/a b/home', BOT_ENV: '/x/bots/one.env' })).toBe('/a b/home')
    expect(await said({ BOT_ENV: '/x/bots/one.env' })).toBe('/x') // an older version's
    expect(await said({ BOT_ENV: '/x/config/bot.env' })).toBeNull()
    expect(await said({})).toBeNull()
    expect(await sessionHome('no-such-session')).toBeNull()
  })

  needs('tmux').test('a folder name is not a format: nothing in it is run', async () => {
    for (const name of ['a#(touch pwned)b', 'c##d', 'e#{pid}']) {
      const dir = join(scratch, `lit-${Date.now()}`, name)
      await mkdir(dir, { recursive: true })
      const session = uniqueSession('literal')
      expect(await newSession(session, { cwd: dir, command: ['sh', '-c', `pwd > '${dir}/out'; sleep 5`] })).toBe(true)
      await waitUntil(async () => Bun.file(join(dir, 'out')).size > 0, 3000)
      expect((await readFile(join(dir, 'out'), 'utf8')).trim()).toEndWith(dir)
    }
  }, 15_000)

  test('what outlives a pane is not inside it', () => {
    const left = (env: Record<string, string | undefined>) => (leaveTmux(env), env)
    expect(left({ TMUX: '/private/tmp/tmux-501/default,1,0', TMUX_PANE: '%1', A: '1' })).toEqual({ TMUX_TMPDIR: '/private/tmp', A: '1' })
    // A socket that only $TMUX names: without it, another server would be talked to.
    for (const s of ['/private/tmp/tmux-501/mine,1,0', '/x/default,1,0']) expect(left({ TMUX: s })).toEqual({ TMUX: s })
    expect(left({ A: '1' })).toEqual({ A: '1' })
  })
})

needs('tmux').describe('restartService', () => {
  test('kills the running session, and throws when the (fake) service label brings nothing back', async () => {
    const session = uniqueSession('restart-normal')
    const ctx = makeTestCtx(session)
    await newSession(session, { cwd: scratch, command: ['sh', '-c', 'sleep 30'] })
    expect(await hasSession(session)).toBe(true)

    const logs: string[] = []
    const log = async (m: string) => {
      logs.push(m)
    }

    // Deliberately bogus label so this never touches a real LaunchAgent on
    // the machine this test runs on. Short waitMs so the "did it come back?"
    // poll gives up quickly instead of waiting the full default window.
    await expect(restartService(ctx, { launchdLabel: 'seeyourai-test-guard-nonexistent', waitMs: 1500 }, log)).rejects.toThrow('did not come back')

    expect(logs.some(l => l.includes('session killed'))).toBe(true)
    expect(await hasSession(session)).toBe(false)
    expect(logs.some(l => l.includes('did not come back'))).toBe(true)
    // It failed, so nothing is left to silence the "back online" of whatever brings it up.
    expect(await Bun.file(join(ctx.stateDir, 'planned_start')).exists()).toBe(false)
  }, 10_000)

  test('leaves a bot running whose provider declaration its launch would refuse', async () => {
    const session = uniqueSession('restart-provider')
    const provider = { name: 'ollama', url: 'http://127.0.0.1:1', model: 'm', configDir: '/nonexistent', allowBypass: false, replyFallback: false, textReplies: false, error: 'BOT_PROVIDER_MODEL is required' }
    await newSession(session, { cwd: scratch, command: ['sh', '-c', 'sleep 30'] })
    const logs: string[] = []
    const watchdogCommand = ['sh', '-c', 'sleep 30']
    await expect(restartService(makeTestCtx(session, { provider }), { watchdogCommand }, async m => void logs.push(m))).rejects.toThrow('not restarting')
    expect(logs.join()).toContain('BOT_PROVIDER_MODEL is required')
    expect(logs.join()).not.toContain('killed')
    expect(await hasSession(session)).toBe(true)
  })

  test('refuses to run from inside the managed tmux session (real tmux, driven from a worker inside the session)', async () => {
    const session = uniqueSession('restart-guard')
    const resultFile = join(scratch, `${session}.result`)
    const logFile = join(scratch, `${session}.log`)

    // currentSessionName() (and thus restartService's guard) only reflects
    // reality when the calling process is actually attached inside a tmux
    // client — process.env.TMUX plus `tmux display-message -p '#S'` can't be
    // faked from this outer, non-tmux test process. So run a worker script
    // AS the session's own command; tmux sets $TMUX for it automatically.
    // The worker's own output too: if it dies before it writes a result, this says why.
    const outFile = join(scratch, `${session}.out`)
    expect(await newSession(session, {
      cwd: join(import.meta.dir, '..'),
      command: ['sh', '-c', 'out=$1; shift; exec "$@" >"$out" 2>&1', 'sh', outFile, 'bun', 'run', workerScript, session, resultFile, logFile],
    })).toBe(true)

    const ended = await waitUntil(async () => !(await hasSession(session)), 10_000)
    const text = (p: string) => readFile(p, 'utf8').catch(e => `(${e.code ?? e})`)
    const result = await text(resultFile)
    const said = `result: ${result}\nlog: ${await text(logFile)}\noutput: ${await text(outFile)}`
    expect({ ended, said }).toEqual({ ended: true, said: expect.stringContaining('result: THREW:') })
    expect(result).toContain(`refusing to run from inside the '${session}' tmux session`)
  }, 15_000)
})
