// Sign in to Claude from the dashboard: the real pty with a fake claude, and the rules
// about what may be shown.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkCode, ClaudeLogin, findUrl, loginEnv, signInUrl, type LoginDeps } from '../src/ai-setup/claude-login.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { parseServerEnv } from '../src/lib/system/tmux.ts'
import { fakeClock } from './talk-sdk-fakes.ts'
import { mkdtempSync } from './tmp'

const FIXTURE = join(import.meta.dir, 'fixtures', 'fake-claude-login.ts')
const CODE = 'good-Code_1234567890#state-ABCDEF'
let dir: string
let fake: string
let live: ClaudeLogin[] = []
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-login-')))
  // Process checks must only see the fixture started by this test.
  fake = join(dir, 'fake-claude-login.ts')
  symlinkSync(FIXTURE, fake)
})
afterEach(() => { for (const l of live) l.cancel(); live = []; rmSync(dir, { recursive: true, force: true }) })

const make = (env: Record<string, string> = {}, over: LoginDeps = {}): ClaudeLogin => {
  const all = { PATH: process.env.PATH, HOME: dir, FAKE_CLAUDE_DIR: dir, ANTHROPIC_API_KEY: 'sk-secret', CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'r', ...env }
  const l = new ClaudeLogin({
    which: () => fake, path: async () => process.env.PATH!, home: dir, platform: 'linux', env: all,
    exec: cmd => execCapture(cmd, { env: all }), ...over,
  })
  live.push(l)
  return l
}
const until = async (l: ClaudeLogin, ...states: string[]) => {
  for (let i = 0; i < 400; i++) {
    if (states.includes(l.state().state)) return l.state()
    await Bun.sleep(20)
  }
  throw new Error(`still ${l.state().state}, wanted ${states}`)
}
const log = () => (existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8') : '')

describe('what is shown as a link', () => {
  test('only Claude\'s own sign-in pages, https', () => {
    for (const ok of ['https://claude.com/cai/oauth/authorize?code=true', 'https://claude.ai/oauth/authorize?x', 'https://platform.claude.com/oauth/authorize?x', 'https://console.anthropic.com/oauth/authorize?x']) expect(signInUrl(ok)).toBe(ok)
    for (const no of [
      'http://claude.ai/oauth/authorize', 'https://claude.ai.evil.example/oauth/authorize', 'https://evil.example/oauth/authorize?https://claude.ai/oauth/authorize',
      'https://claude.ai@evil.example/oauth/authorize', 'https://user@claude.ai/oauth/authorize', 'https://claude.ai:8443/oauth/authorize', 'https://xclaude.ai/oauth/authorize',
      'https://claude.ai/share/abc', 'https://claude.ai/oauth/authorize/../../share', 'javascript:alert(1)', 'not a url', `https://claude.ai/oauth/authorize?${'a'.repeat(5000)}`,
    ]) expect([no, signInUrl(no)]).toEqual([no, null])
  })

  test('a link that has not arrived whole is not used yet', () => {
    expect(findUrl('visit: https://claude.ai/oauth/authorize?code=tr')).toEqual({ url: null, other: false })
    expect(findUrl('visit: https://claude.ai/oauth/authorize?code=true&state=1\x07').url).toBe('https://claude.ai/oauth/authorize?code=true&state=1')
    expect(findUrl('go to https://evil.example/oauth/authorize?x \n')).toEqual({ url: null, other: true })
  })

  needs('pty').test('an address that is not Claude\'s is never shown', async () => {
    const l = make({ FAKE_CLAUDE_URL: 'https://evil.example/oauth/authorize?code=true' }, { urlMs: 700 })
    await l.start()
    const v = await until(l, 'failed')
    expect(v.detail).toContain('not Claude\'s own sign-in page')
    expect(JSON.stringify(v)).not.toContain('evil')
  })
})

test('a code is one line of plain characters', () => {
  expect(checkCode(`  ${CODE}\n`)).toEqual({ code: CODE })
  for (const bad of ['', ' ', 'two words', 'a\nb', 'a\x03b', 'a\x1b[A', 'ü#x', 'x'.repeat(3000), 5, null]) expect(checkCode(bad)).toHaveProperty('error')
})

describe('a sign-in', () => {
  needs('pty').test('link, code, signed in; run in a terminal, with no browser and no other credentials', async () => {
    const l = make()
    await l.start()
    const w = await until(l, 'waiting')
    expect(w.url).toStartWith('https://claude.com/cai/oauth/authorize?code=true&client_id=fake')
    expect(w.url).toEndWith('state=xyz')
    expect(l.code(CODE)).toEqual({})
    expect(l.state().state).toBe('checking')
    expect(l.code(CODE)).toEqual({ error: 'A code is being checked.', status: 409 })
    const done = await until(l, 'done')
    expect(done.detail).toContain('logged in')
    expect(log()).toContain('tty=true browser=true key=\n')
    expect(log()).not.toContain('logout')
  })

  needs('pty').test('the code is nowhere afterwards, and nothing it printed is either', async () => {
    for (const code of [CODE, 'no-hash-in-this-code-1234567890']) {
      const l = make()
      await l.start()
      await until(l, 'waiting')
      l.code(code)
      const seen: string[] = []
      for (let i = 0; i < 40; i++) { seen.push(JSON.stringify(l.state())); await Bun.sleep(10) }
      expect(seen.join()).not.toContain(code)
      expect(seen.join()).not.toContain('Paste code here')
      expect(seen.join()).not.toContain('Signing in')
      expect(Bun.inspect(l, { depth: 6 })).not.toContain(code)
      l.cancel()
      rmSync(join(dir, 'signed-in'), { force: true })
    }
  })

  needs('pty').test('something that is not the code: says which, and the same link takes another', async () => {
    const l = make()
    await l.start()
    const { url } = await until(l, 'waiting')
    l.code('https://platform.claude.com/oauth/code/callback?code=1')
    expect((await until(l, 'waiting')).problem).toContain('web address')
    l.code('halfacode1234567')
    expect((await until(l, 'waiting')).problem).toContain('whole code')
    expect(l.state().url).toBe(url)
    l.code(CODE)
    await until(l, 'done')
  })

  needs('pty').test('a wrong code ends it, and says so', async () => {
    const l = make()
    await l.start()
    await until(l, 'waiting')
    l.code('wrong-code#abc')
    expect((await until(l, 'failed')).detail).toContain('did not accept the code')
    expect(l.code(CODE)).toMatchObject({ status: 409 })
    await l.start() // and a new one can be started
    await until(l, 'waiting')
  })

  needs('pty').test('what `claude auth status` says decides, not what the command said', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'unsaved' }, { platform: 'darwin' })
    await l.start()
    await until(l, 'waiting')
    l.code(CODE)
    const v = await until(l, 'failed')
    expect(v.detail).toContain('says it is not logged in')
    expect(v.detail).toContain('keychain')
  })

  needs('pty').test('a refused keychain is named, and SSH as its likely reason', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'keychain', SSH_CONNECTION: '1 2 3 4' }, { platform: 'darwin' })
    expect(l.keychainNote()).toContain('SSH')
    expect(make({}, { platform: 'darwin' }).keychainNote()).toBeNull()
    await l.start()
    await until(l, 'waiting')
    l.code(CODE)
    expect((await until(l, 'failed')).detail).toContain('keychain refused')
  })

  test('already signed in: says so, and runs nothing', async () => {
    writeFileSync(join(dir, 'signed-in'), '')
    const l = make()
    await l.start()
    expect(l.state()).toMatchObject({ state: 'done', detail: 'This machine is already signed in to Claude.' })
    expect(log()).toBe('auth status\n')
  })

  needs('pty').test('signed in = as a bot would find it, not with this process\'s own key', async () => {
    const real = (cmd: string[], env: Record<string, string | undefined>) => execCapture(cmd, { env })
    const bots = { PATH: '/nowhere', HOME: dir, FAKE_CLAUDE_DIR: dir }
    const l = make({ ANTHROPIC_API_KEY: 'sk-counts' }, { exec: real, botsEnv: async () => bots })
    expect(await l.status()).toEqual({ installed: true, loggedIn: false })
    await l.start()
    await until(l, 'waiting')
    expect(await make({}, { exec: real, botsEnv: async () => ({ ...bots, ANTHROPIC_API_KEY: 'sk-counts' }) }).status()).toEqual({ installed: true, loggedIn: true })
    const seen: (string | undefined)[] = []
    await make({}, { exec: async (_c, env) => { seen.push(env.PATH, env.HOME); return { code: 1, stdout: '{}', stderr: '' } }, botsEnv: async () => bots, path: async () => '/bots/path' }).status()
    expect(seen).toEqual(['/bots/path', dir])
  })

  needs('pty').test('a code that was not taken is not "signed in", whoever else signed in meanwhile', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'elsewhere' })
    await l.start()
    await until(l, 'waiting')
    l.code('wrong-code#abc')
    const v = await until(l, 'failed', 'done')
    expect(v.state).toBe('failed')
    expect(v.detail).toContain('did not accept the code')
    expect(v.detail).toContain('though not by this sign-in')
  })

  needs('pty').test('signed in some other way: ended, but not while a code is checked', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'hang' })
    l.signedIn()
    expect(l.state().state).toBe('idle')
    await l.start()
    await until(l, 'waiting')
    l.signedIn()
    expect(l.state()).toEqual({ state: 'done', detail: 'This machine was signed in to Claude some other way, so this sign-in was ended.' })
    await l.start()
    await until(l, 'waiting')
    l.code(CODE)
    l.signedIn()
    expect(l.state().state).toBe('checking')
  })

  test('no Claude Code', async () => {
    const l = make({}, { which: () => null })
    await l.start()
    expect(l.state()).toMatchObject({ state: 'failed' })
    expect(l.state().detail).toContain('not installed')
  })

  needs('pty').test('one at a time', async () => {
    const l = make()
    const a = l.start()
    expect(await l.start()).toEqual({ refused: 'A sign-in is already going on.' })
    await a
    await until(l, 'waiting')
    expect(await l.start()).toHaveProperty('refused')
    expect(log().match(/auth login/g)?.length).toBe(1)
  })

  test('cancelled while it is still being asked whether it is signed in: nothing is started', async () => {
    let spawned = 0
    const l = make({}, { exec: async () => { l.cancel(); return { code: 1, stdout: '{"loggedIn":false}', stderr: '' } }, spawn: () => { spawned++; throw new Error('no') } })
    await l.start()
    expect(l.state().state).toBe('cancelled')
    expect(spawned).toBe(0)
  })
})

describe('it always ends', () => {
  const pids = async () => (await execCapture(['/usr/bin/pgrep', '-f', `${fake} auth login`])).stdout.split('\n').filter(Boolean)
  const gone = async () => {
    for (let i = 0; i < 100 && (await pids()).length; i++) await Bun.sleep(30)
    return (await pids()).length === 0
  }

  test('cancel ends the process, also one that ignores being asked', async () => {
    for (const stubborn of [false, true]) {
      const clock = fakeClock()
      const signals: boolean[] = []
      const { promise: exited, resolve: exit } = Promise.withResolvers<number>()
      let output!: (text: string) => void
      const killMs = 150
      const l = make({}, {
        exec: async () => ({ code: 1, stdout: '{"loggedIn":false}', stderr: '' }),
        spawn: (cmd, { onData }) => {
          expect(cmd).toEqual([fake, 'auth', 'login'])
          output = onData
          return {
            write() {},
            kill(hard) {
              signals.push(hard)
              if (hard || !stubborn) exit(1)
            },
            exited,
          }
        },
        killMs, now: clock.now, timers: clock,
      })
      await l.start()
      output('https://claude.ai/oauth/authorize?code=true\n')
      expect(l.state().state).toBe('waiting')
      l.cancel()
      expect(l.state()).toEqual({ state: 'cancelled', detail: 'The sign-in was cancelled.' })
      expect(signals).toEqual([false])
      if (stubborn) {
        clock.advance(killMs - 1)
        expect(signals).toEqual([false])
        clock.advance(1)
        expect(signals).toEqual([false, true])
      }
      await exited
      await Promise.resolve()
      clock.advance(killMs)
      expect(signals).toEqual(stubborn ? [false, true] : [false])
      expect(clock.pending()).toBe(0)
    }
  })

  needs('pty', 'ps').test('the time limit', async () => {
    const l = make({}, { limitMs: 1200 })
    await l.start()
    await until(l, 'waiting')
    const v = await until(l, 'timeout')
    expect(v.url).toBeUndefined()
    expect(v.detail).toContain('not finished')
    expect(await gone()).toBe(true)
  })

  needs('pty', 'ps').test('no address', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'silent' }, { urlMs: 600 })
    await l.start()
    expect((await until(l, 'failed')).detail).toContain('showed no sign-in address')
    expect(await gone()).toBe(true)
  })

  needs('pty', 'ps').test('a code that is never answered', async () => {
    const l = make({ FAKE_CLAUDE_MODE: 'hang' }, { checkMs: 500 })
    await l.start()
    await until(l, 'waiting')
    l.code(CODE)
    expect((await until(l, 'failed')).detail).toContain('said nothing')
    expect(await gone()).toBe(true)
  })

  needs('pty', 'ps').test('the dashboard is stopped', async () => {
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
      const script = join(dir, 'host.ts')
      writeFileSync(script, `
        import { ClaudeLogin } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'ai-setup', 'claude-login.ts'))}
        const l = new ClaudeLogin({ which: () => ${JSON.stringify(fake)}, path: async () => process.env.PATH!, home: ${JSON.stringify(dir)}, env: process.env })
        await l.start()
        while (l.state().state !== 'waiting') await Bun.sleep(20)
        console.log('waiting')
        await new Promise(() => setInterval(() => {}, 1000))`)
      const p = Bun.spawn([process.execPath, script], { env: { PATH: process.env.PATH, HOME: dir, FAKE_CLAUDE_DIR: dir, FAKE_CLAUDE_MODE: 'stubborn' }, stdout: 'pipe' })
      expect(new TextDecoder().decode((await p.stdout.getReader().read()).value)).toContain('waiting')
      expect((await pids()).length).toBe(1)
      p.kill(sig)
      await p.exited
      expect(p.signalCode).toBe(sig) // it still ends as it would have
      expect([sig, await gone()]).toEqual([sig, true])
    }
  }, 20_000)

  needs('pty', 'ps').test('a signal is nobody\'s when none is running', async () => {
    const before = process.listenerCount('SIGTERM')
    const l = make()
    await l.start()
    await until(l, 'waiting')
    expect(process.listenerCount('SIGTERM')).toBe(before + 1)
    l.cancel()
    expect(await gone()).toBe(true)
    for (let i = 0; i < 50 && process.listenerCount('SIGTERM') > before; i++) await Bun.sleep(20)
    expect(process.listenerCount('SIGTERM')).toBe(before)
  })

  needs('pty', 'ps').test('killed from outside', async () => {
    const l = make()
    await l.start()
    await until(l, 'waiting')
    for (const p of await pids()) process.kill(Number(p), 'SIGKILL')
    expect((await until(l, 'failed')).detail).toContain('stopped before')
  })
})

test('what bots start in, from the tmux server', () => {
  expect(parseServerEnv('HOME=/h\n-ANTHROPIC_API_KEY\nPATH=/a:/b\nX=a=b c\nEMPTY=\nrest of a value')).toEqual({ HOME: '/h', PATH: '/a:/b', X: 'a=b c', EMPTY: '' })
})

test('its environment: no other credentials, no browser', () => {
  const e = loginEnv({ HOME: '/h', ANTHROPIC_AUTH_TOKEN: 'a', CLAUDE_CODE_OAUTH_TOKEN: 'b', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/c', BROWSER: 'firefox' }, '/bin')
  expect(e).toEqual({ HOME: '/h', CLAUDE_CONFIG_DIR: '/c', PATH: '/bin', TERM: 'xterm-256color', BROWSER: 'true', CLAUDE_CODE_FULL_SIGN_IN_LINK: '1' })
})

test('a test without a stand-in never opens the real sign-in', async () => {
  const was = process.env.SEEYOURAI_TEST_SANDBOX
  process.env.SEEYOURAI_TEST_SANDBOX = '1'
  try {
    const l = new ClaudeLogin({})
    expect(await l.start()).toEqual({ refused: 'No real sign-in from a test.' })
    expect(l.state().state).toBe('idle')
  } finally { if (was === undefined) delete process.env.SEEYOURAI_TEST_SANDBOX; else process.env.SEEYOURAI_TEST_SANDBOX = was }
})
