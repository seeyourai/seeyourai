import { describe, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asksForTool, classify, firstRunScreen, logSince, type Observed } from '../src/session/readiness.ts'
import { THINKING_OFF } from '../src/agent-settings/provider.ts'
import { exitLine } from '../src/session/last-exit.ts'
import { expectedChannels } from '../src/channels/index.ts'
import { botNow, launchedBinary, waitUntilReady } from '../src/session/ready.ts'
import type { DeclaredBot } from '../src/agents/declared.ts'
import { mkdtempSync } from './tmp'

const rule = '─'.repeat(60)
const box = (above = '', footer = '  ? for shortcuts') => `${above}\n${rule}\n❯ \n${rule}\n${footer}`
const TRUST = `${rule}\n Accessing workspace:\n\n /srv/scout\n\n Quick safety check: Is this a project you created or one you trust?\n\n ❯ No, exit\n   Yes, I trust this folder\n\n Enter to confirm · Esc to cancel\n`
const DEV = ' WARNING: Loading development channels\n ❯ 1. I am using this for local development\n   2. Exit\n Enter to confirm · Esc to cancel\n'
const BYPASS = `${rule}\n WARNING: Claude Code running in Bypass Permissions mode\n ❯ 1. No, exit\n   2. Yes, I accept\n Enter to confirm · Esc to cancel`
const up = [{ name: 'mail', health: 'connected' as const }, { name: 'web', health: 'connected' as const }]
const at = (o: Partial<Observed>) => classify({ bot: 'scout', sessionUp: true, ageSec: 60, pane: box(), channels: up, log: '[x] launching: claude', ...o })

describe('what it is stuck on', () => {
  test('only a launch that waits says it waits its turn', () => {
  expect(at({ pane: '', log: '' }).detail).toBe('Its session is starting.')
  expect(at({ pane: '', log: '[x] launch gate: waiting 9000ms since this machine\'s last bot launch' }).detail).toContain('Waiting its turn')
})

test('ready only with its prompt on screen and every channel running', () => {
    expect(at({}).state).toBe('ready')
    expect(at({ ageSec: 10, channels: [up[0]!, { name: 'web', health: 'not-connected' }] })).toMatchObject({ state: 'starting', detail: 'Claude Code is up; waiting for web.' })
    expect(at({ ageSec: 90, channels: [up[0]!, { name: 'web', health: 'not-connected' }] })).toMatchObject({ state: 'stuck', stuck: 'channels' })
    expect(at({ ageSec: 90, channels: [{ name: 'web', health: 'unknown' }] })).toMatchObject({ state: 'stuck', stuck: 'channels' })
    expect(at({ pane: '', ageSec: 10 }).state).toBe('starting')
    expect(at({ pane: null, ageSec: 10 }).state).toBe('starting')
    expect(at({ pane: '', ageSec: 300 })).toMatchObject({ state: 'stuck', stuck: 'slow' })
  })

  test('not running', () => {
    expect(at({ sessionUp: false, pane: null })).toEqual({ state: 'stopped', detail: 'It is not running.' })
    expect(at({ sessionUp: false, pane: null, missingBinary: 'claude' })).toMatchObject({ state: 'stopped', stuck: 'claude-missing' })
  })

  const cases: [string, Partial<Observed>, string][] = [
    ['claude not installed', { missingBinary: 'claude', pane: 'sh: claude: command not found' }, 'claude-missing'],
    ['exit 127', { pane: 'sh: claude: command not found', log: 'launching: claude\nagent exited with code 127 after 0s' }, 'claude-missing'],
    ['crashing', { pane: 'boom', log: 'launching: c\nagent exited with code 1\nlaunching: c\nagent exited with code 1' }, 'exits'],
    ['trust, unanswered', { pane: TRUST, ageSec: 60 }, 'trust'],
    ['channels question, unanswered', { pane: DEV, ageSec: 60 }, 'dev-channels'],
    ['bypass', { pane: BYPASS, ageSec: 3 }, 'bypass'],
    ['theme', { pane: ' Choose the text style that looks best with your terminal\n\n ❯ 1. Auto\n   2. Dark mode', ageSec: 5 }, 'first-run'],
    ['security notes', { pane: ' Security notes:\n\n  1. Claude can make mistakes.\n\n Press Enter to continue…', ageSec: 5 }, 'first-run'],
    ['login method', { pane: ' Select login method:\n ❯ 1. Claude account with subscription' }, 'login'],
    ['a logged-out turn', { pane: box('⏺ hello\n  ⎿  Not logged in · Please run /login') }, 'login'],
    ['a logged-out footer', { pane: box('', '   Not logged in · Run /login') }, 'login'],
    ['expired', { pane: box('  ⎿  Login expired · Please run /login') }, 'login'],
    ['a permission', { pane: `${rule}\n Bash command\n Do you want to proceed?\n ❯ 1. Yes\n   2. No` }, 'prompt'],
  ]
  for (const [name, o, kind] of cases) test(name, () => {
    const r = at(o)
    expect(r).toMatchObject({ state: 'stuck', stuck: kind })
    expect(r.fix?.text).toBeString()
  })

  describe('a crash loop says why, in its own words', () => {
    const twice = (said: string | null) => ['launching: c', exitLine(1, 'an older reason'), 'launching: c', exitLine(1, said)].join('\n')
    test('the words logged at the last exit', () => {
      const r = at({ pane: '', log: twice('Error: unknown option --bogus') })
      expect(r).toMatchObject({ state: 'stuck', stuck: 'exits' })
      expect(r.detail).toBe('Claude Code keeps exiting (2 times, last with code 1). It said: "Error: unknown option --bogus".')
      expect(r.detail).not.toContain('older reason')
      expect(r.fix).toEqual({ text: 'Fix what it says, then restart it.', command: 'seeyourai agent restart scout' })
    })
    test('not logged in, as it exits: the sign-in verdict, with the one instruction', () => {
      const r = at({ pane: '', log: twice('Not logged in · Please run /login') })
      expect(r).toMatchObject({ state: 'stuck', stuck: 'login' })
      expect(r.fix?.command).toBe('claude auth login')
      expect(r.fix?.text).toContain('seeyourai agent restart scout')
    })
    test('nothing logged: what is still on its screen; nothing there either: say so', () => {
      expect(at({ pane: 'Error: boom', log: twice(null) }).detail).toContain('It said: "Error: boom".')
      const r = at({ pane: '', log: twice(null) })
      expect(r.detail).toContain('It left nothing on its screen.')
      expect(r.detail).not.toContain('say why')
      expect(r.fix?.command).toBe('seeyourai agent logs scout')
    })
  })

  test('the watchdog gets to answer its two dialogs first', () => {
    expect(at({ pane: TRUST, ageSec: 5 }).state).toBe('starting')
    expect(at({ pane: DEV, ageSec: 5 }).state).toBe('starting')
  })

  test('a bot that talks about these is not stuck on them', () => {
    for (const said of [TRUST, DEV, BYPASS, 'Choose the text style', 'It said "Not logged in · Please run /login" and I told them to fix it.', 'Select login method']) {
      expect(at({ pane: box(said) }).state, said).toBe('ready')
    }
  })

  test('first-run words in a transcript are not the first run', () => {
    const permission = (cmd: string) => `⏺ The README says:\n\n Security notes:\n  1. Back up first.\n\n Press Enter to continue…\n\n${rule}\n Bash command\n\n   ${cmd}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`
    for (const cmd of ['ls', 'rm -rf ~/x']) expect(at({ pane: permission(cmd) })).toMatchObject({ stuck: 'prompt' })
    // Its own marks scrolled off.
    expect(at({ pane: permission('ls').replace(/^.*\n/, '') })).toMatchObject({ stuck: 'prompt' })
    const theme = ' Choose the text style that looks best with your terminal\n ❯ 1. Dark mode\n   2. Light mode\n'
    expect(firstRunScreen(`${theme}\n Do you want to proceed?`)).toBeNull()
    expect(['Do you want to proceed?', 'Allow computer use? Enter to confirm', 'Do you trust it? Enter to confirm'].map(asksForTool)).toEqual([true, true, false])
    expect(at({ pane: `Security notes:\n  be careful\n\n✻ Baking… (12s · esc to interrupt)` })).toMatchObject({ state: 'ready' })
    expect(at({ pane: `${theme}\n✻ Baking… (12s · esc to interrupt)` })).toMatchObject({ state: 'ready' })
    for (const pane of [`⏺ It shows:\n${theme}`, `  ⎿ ${theme.trim()}`, `⏺ Text\n Security notes:\n\n Press Enter to continue…`, ' Security notes:\n\n and more text', ' Press Enter to continue…', ' Security notes:\n\n ❯ 1. One\n   2. Two\n\n Press Enter to continue…', ' Security notes:\n\n Press Enter to continue…\n\n more text', theme.replace('Choose', 'It says: Choose'), theme.replace('Dark', 'Fast').replace('Light', 'Slow')]) {
      expect([pane, at({ pane, ageSec: 600 }).stuck]).toEqual([pane, 'slow'])
    }
  })

  test('a claude only the bot can find is not missing', () => {
    expect(at({ missingBinary: 'claude' }).state).toBe('ready')
  })

  test('busy on a turn counts as up', () => {
    expect(at({ pane: '✻ Baking… (12s · esc to interrupt)' }).state).toBe('ready')
  })
})

test('the log of this launch only', () => {
  const t = '[2026-01-02 03:04:05] agent exited with code 1\n[2026-01-02 03:10:00] launching: x\nmore\n'
  expect(logSince(t, new Date(2026, 0, 2, 3, 9, 0).getTime())).toBe('[2026-01-02 03:10:00] launching: x\nmore\n')
})

describe('observing', () => {
  const bot = (raw: Record<string, string> = {}, botCmd = 'claude --x --dangerously-load-development-channels server:mail server:web'): DeclaredBot =>
    ({ name: 'scout', envPath: '/x', dir: '/nonexistent/scout', session: 'scout', botCmd, raw, provisioned: false })
  const seen = { hasSession: async () => true, sessionCreated: async () => new Date(Date.now() - 20_000).toISOString(), which: () => '/usr/bin/claude' }

  test('the launched program', () => {
    expect(launchedBinary('claude --x')).toBe('claude')
    expect(launchedBinary('FOO=1 exec /opt/claude')).toBe('/opt/claude')
    expect(launchedBinary("claude --x 'a; b' \"c | d\"")).toBe('claude')
    expect(launchedBinary(`${THINKING_OFF} claude --x "Read(//a/**)"`)).toBe('claude')
    expect(launchedBinary('./run.sh')).toBe('./run.sh')
    // More shell than is read here, so nothing is known to be missing.
    for (const c of ['cd x && claude', '"$(which claude)" -x', '. ~/.nvm/nvm.sh; claude', 'source x; claude', 'source x', 'export A=1; claude', 'env A=1 claude', 'A=1; claude',
      'PATH=/x:$PATH claude', "A='b c' claude", 'claude | tee x', 'claude > x', '(claude)', 'x\nclaude', 'if true; then claude; fi', 'command claude', '`which claude`']) expect(launchedBinary(c), c).toBeNull()
  })

  test('what has to be running', () => {
    expect(expectedChannels(bot()).map(c => c.name)).toEqual(['mail', 'web'])
    expect(expectedChannels(bot({ BOT_PROVIDER: 'ollama' }, 'claude')).map(c => c.name)).toEqual(['web'])
  })

  test('waits through starting, and wants a verdict twice', async () => {
    let n = 0
    const r = await waitUntilReady(bot(), {
      sleep: async () => {},
      deps: { ...seen, capture: async () => (++n < 3 ? '' : box()), channels: async () => (n < 5 ? [{ name: 'web', health: 'not-connected' }] : up) },
    })
    expect(r.state).toBe('ready')
    expect(n).toBe(7)
  })

  test('gives up after its time, still saying what it saw', async () => {
    const r = await waitUntilReady(bot(), { timeoutMs: 5000, sleep: async () => {}, deps: { ...seen, capture: async () => '', channels: async () => [] } })
    expect(r.state).toBe('starting')
  })

  test('one that died meanwhile', async () => {
    const r = await waitUntilReady(bot(), { sleep: async () => {}, deps: { ...seen, hasSession: async () => false } })
    expect(r.state).toBe('stopped')
  })

  test('a declared EXTRA_PATH is where it looks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-ready-'))
    await Bun.write(join(dir, 'oddclaude'), '#!/bin/sh\n')
    Bun.spawnSync(['chmod', '+x', join(dir, 'oddclaude')])
    const look = async (raw: Record<string, string>) => (await botNow(bot(raw, 'oddclaude'), { hasSession: async () => false })).stuck
    expect(await look({})).toBe('claude-missing')
    expect(await look({ EXTRA_PATH: dir })).toBeUndefined()
    rmSync(dir, { recursive: true })
  })
})
