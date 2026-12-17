import { describe, expect, test } from 'bun:test'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp.ts'
import { join } from 'node:path'
import {
  askToRestart, decideRestart, launchCannotMarkReady, launchHasNoShell, markReady, readPending, restartAfterUpdateOn, restartPendingStep,
  RESTART_GIVE_UP_MS, RESTART_GRACE_MS, RESTART_PENDING_FILE, RESTART_QUIET_MS,
} from '../src/lib/bot/restart-after-update.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'

// Recorded screens, captured with escapes as the tick captures them: only the empty input box is idle.
const IDLE = CLAUDE_CODE_SCREENS.idle
const BUSY = CLAUDE_CODE_SCREENS.busy
const dir = () => mkdtempSync(join(tmpdir(), 'rau-'))

describe('restart after update', () => {
  test('setting defaults on', () => {
    expect(restartAfterUpdateOn({})).toBe(true)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: 'off' })).toBe(false)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: '0' })).toBe(false)
    expect(restartAfterUpdateOn({ RESTART_AGENTS_AFTER_UPDATE: 'on' })).toBe(true)
  })

  test('ask records and mails', async () => {
    const d = dir()
    const sent: string[] = []
    expect(await askToRestart(d, 'v1', 1000, async m => { sent.push(m); return true })).toBe(true)
    expect(sent[0]).toContain('v1')
    expect(await readPending(d)).toEqual({ version: 'v1', askedAt: 1000 })
  })

  test('decide: idle waits for ready or the grace; busy never restarts', () => {
    const p = { version: 'v1', askedAt: 0 }
    expect(decideRestart(null, IDLE, 5)).toBe('none')
    expect(decideRestart(p, IDLE, 60_000)).toBe('wait-not-ready')
    expect(decideRestart({ ...p, readyAt: 10 }, IDLE, 60_000)).toBe('restart')
    expect(decideRestart(p, IDLE, RESTART_GRACE_MS)).toBe('restart')
    expect(decideRestart({ ...p, readyAt: 10 }, BUSY, RESTART_GRACE_MS)).toBe('busy')
    expect(decideRestart(p, null, RESTART_GRACE_MS)).toBe('busy')
    expect(decideRestart(p, BUSY, RESTART_GIVE_UP_MS)).toBe('give-up')
  })

  test('step: restarts when ready and idle, once; fake pane and restarter', async () => {
    const d = dir()
    await askToRestart(d, 'v1', 0, async () => true)
    let now = 1000
    let pane = IDLE
    const restarts: number[] = []
    const logs: string[] = []
    const deps = { stateDir: d, now: () => now, pane: async () => pane, restart: async () => { restarts.push(now) }, log: (m: string) => { logs.push(m) } }
    expect(await restartPendingStep(deps)).toBe('wait-not-ready')
    expect(await markReady(d, now)).toBe(true)
    pane = BUSY
    expect(await restartPendingStep(deps)).toBe('busy')
    expect(restarts).toEqual([])
    pane = IDLE
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts).toEqual([1000])
    expect(existsSync(join(d, RESTART_PENDING_FILE))).toBe(false)
    expect(await restartPendingStep(deps)).toBe('none')
    expect(restarts.length).toBe(1)
  })

  test('step: not ready, idle after the grace restarts; busy 6 hours gives up and logs', async () => {
    const d = dir()
    await askToRestart(d, 'v1', 0, async () => true)
    const restarts: number[] = []
    const logs: string[] = []
    let now = RESTART_GRACE_MS
    const deps = { stateDir: d, now: () => now, pane: async () => IDLE, restart: async () => { restarts.push(1) }, log: (m: string) => { logs.push(m) } }
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts.length).toBe(1)

    await askToRestart(d, 'v2', 0, async () => true)
    now = RESTART_GIVE_UP_MS
    expect(await restartPendingStep({ ...deps, pane: async () => BUSY })).toBe('give-up')
    expect(restarts.length).toBe(1)
    expect(logs.some(l => l.includes('given up'))).toBe(true)
    expect(await readPending(d)).toBeNull()
  })

  test('markReady with nothing pending does nothing', async () => {
    expect(await markReady(dir(), 5)).toBe(false)
  })
})

describe('tick wiring', () => {
  test('tickOne restarts a pending, ready, idle agent through the injected restarter', async () => {
    const { tickOne } = await import('../src/commands/tick.ts')
    const home = mkdtempSync(join(tmpdir(), 'rau-tick-'))
    const stateDir = join(home, 'state')
    await askToRestart(stateDir, 'v9', 0, async () => true)
    await markReady(stateDir, 1)
    const restarted: string[] = []
    const ctx = { botName: 'helperbot', botDir: home, stateDir, schedulesDir: join(home, 'none'), seeyouraiHome: home, tmuxSession: 'never-used', raw: {}, botCmd: '' } as never
    await tickOne(ctx, { autosync: async () => {}, log: async () => {} }, new Date(5000), {
      now: () => 5000, pane: async () => IDLE, restart: async c => { restarted.push((c as { botName: string }).botName) },
    })
    expect(restarted).toEqual(['helperbot'])
  })

  test('no shell, through the tick: not between two messages of a chat; restarted once it was quiet for a while', async () => {
    const { tickOne } = await import('../src/commands/tick.ts')
    const { threadsDir } = await import('../src/commands/chat.ts')
    const home = mkdtempSync(join(tmpdir(), 'rau-chat-'))
    const stateDir = join(home, 'state')
    const said = Date.now()
    await askToRestart(stateDir, 'v9', said - 60_000, async () => true, { noShell: true })
    mkdirSync(threadsDir(home, 'helperbot'), { recursive: true })
    writeFileSync(join(threadsDir(home, 'helperbot'), 'main.jsonl'), `${JSON.stringify({ id: 'a1', direction: 'in', text: 'tell me a riddle', ts: new Date(said).toISOString() })}\n`)
    const restarted: number[] = []
    const ctx = { botName: 'helperbot', botDir: home, botMailDir: join(home, 'mail'), stateDir, schedulesDir: join(home, 'none'), seeyouraiHome: home, tmuxSession: 'never-used', raw: {}, botCmd: '' } as never
    const tickAt = (at: number) => tickOne(ctx, { autosync: async () => {}, log: async () => {} }, new Date(at), { now: () => at, pane: async () => IDLE, restart: async () => { restarted.push(at) } })
    await tickAt(said + 60_000)
    await tickAt(said + RESTART_QUIET_MS - 1000)
    expect(restarted).toEqual([])
    await tickAt(said + RESTART_QUIET_MS + 60_000)
    expect(restarted).toEqual([said + RESTART_QUIET_MS + 60_000])
  })

  test('launch: no shell only when certain', () => {
    expect(launchHasNoShell('claude --restricted --tools Read,Write,Edit,Glob,Grep --settings /x/s.json')).toBe(true)
    expect(launchHasNoShell("claude --tools ''")).toBe(true)
    expect(launchHasNoShell('claude --disallowedTools Bash,WebFetch')).toBe(true)
    expect(launchHasNoShell('claude --tools Read,Bash')).toBe(false)
    expect(launchHasNoShell('claude --tools default')).toBe(false)
    expect(launchHasNoShell('claude --dangerously-skip-permissions')).toBe(false)
    expect(launchHasNoShell('')).toBe(false)
    expect(launchHasNoShell('other-tool --tools Read')).toBe(false)
  })

  test('launch: a locked-down agent has no shell unless a --tools list gives it Bash', () => {
    expect(launchHasNoShell('claude --restricted --settings /x/s.json')).toBe(true) // no --tools list at all
    expect(launchHasNoShell('/opt/bin/claude --restricted --allowedTools Read')).toBe(true)
    expect(launchHasNoShell('claude --dangerously-skip-permissions', { PROVISIONED_PROFILE: 'restricted' })).toBe(true)
    expect(launchHasNoShell('', { PROVISIONED: '1' })).toBe(true)
    expect(launchHasNoShell('claude --restricted --tools Read,Bash')).toBe(false)
    expect(launchHasNoShell('claude --dangerously-skip-permissions', { PROVISIONED: '0' })).toBe(false)
  })

  test('a locked-down agent without a --tools list is not asked for a command and is restarted when idle', async () => {
    const d = dir()
    const sent: string[] = []
    await askToRestart(d, 'v1', 0, async m => { sent.push(m); return true }, { noShell: launchHasNoShell('claude --restricted', {}) })
    expect(sent[0]).not.toContain('ready-to-restart')
    expect(sent[0]).toContain('restarted')
    expect(decideRestart((await readPending(d))!, IDLE, 60_000)).toBe('restart')
  })

  test('no shell: ask has no command; idle restarts at once; busy or in use does not; 2 hour limit holds', async () => {
    const d = dir()
    const sent: string[] = []
    await askToRestart(d, 'v1', 0, async m => { sent.push(m); return true }, { noShell: true })
    expect(sent[0]).not.toContain('ready-to-restart')
    expect((await readPending(d))?.noShell).toBe(true)
    const p = (await readPending(d))!
    expect(decideRestart(p, IDLE, 60_000)).toBe('restart')
    expect(decideRestart(p, BUSY, 60_000)).toBe('busy')
    expect(decideRestart(p, IDLE, 60_000, true)).toBe('in-use')
    expect(decideRestart(p, IDLE, RESTART_GRACE_MS, true)).toBe('restart')
    expect(decideRestart(p, BUSY, RESTART_GIVE_UP_MS)).toBe('give-up')
    let used = true
    const asked: number[] = []
    const restarts: number[] = []
    const deps = { stateDir: d, now: () => 60_000, pane: async () => IDLE, inUseSince: (since: number) => { asked.push(since); return used }, restart: async () => { restarts.push(1) }, log: () => {} }
    expect(await restartPendingStep(deps)).toBe('in-use')
    expect(asked).toEqual([60_000 - RESTART_QUIET_MS])
    expect(await restartPendingStep({ ...deps, inUseSince: () => { throw new Error('unreadable') } })).toBe('in-use') // cannot tell: not now
    expect(await restartPendingStep({ ...deps, inUseSince: undefined })).toBe('in-use')
    used = false
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts).toEqual([1])
  })

  test('unknown launch keeps the ask and the wait for ready', async () => {
    const d = dir()
    const sent: string[] = []
    await askToRestart(d, 'v1', 0, async m => { sent.push(m); return true }, { noShell: launchHasNoShell('claude --foo') })
    expect(sent[0]).toContain('ready-to-restart')
    expect(decideRestart((await readPending(d))!, IDLE, 60_000)).toBe('wait-not-ready')
  })

  test('a second ask keeps the first askedAt and readyAt, and moves the version', async () => {
    const d = dir()
    await askToRestart(d, 'v1', 1000, async () => true)
    await markReady(d, 2000)
    await askToRestart(d, 'v2', 900_000, async () => true)
    expect(await readPending(d)).toEqual({ version: 'v2', askedAt: 1000, readyAt: 2000 })
    const e = dir()
    await askToRestart(e, 'v1', 1000, async () => true)
    await askToRestart(e, 'v2', 5000, async () => true, { noShell: true })
    expect(await readPending(e)).toEqual({ version: 'v2', askedAt: 1000, noShell: true })
  })

  test('an agent without the mail channel cannot mark ready', () => {
    expect(launchCannotMarkReady('claude --channels server:telegram')).toBe(true)
    expect(launchCannotMarkReady('claude')).toBe(true)
    expect(launchCannotMarkReady('claude --channels server:telegram,server:mail')).toBe(false)
    expect(launchCannotMarkReady('claude --channels server:mail')).toBe(false)
    expect(launchCannotMarkReady('claude --tools Read')).toBe(true) // no shell
    expect(launchCannotMarkReady('')).toBe(false)
    expect(launchCannotMarkReady('other-tool')).toBe(false)
  })

  test('leading env assignments do not hide the claude command', () => {
    expect(launchHasNoShell('FOO={"a":1} BAR=false claude --tools Read,Write')).toBe(true)
    expect(launchHasNoShell('FOO=1 claude --tools Read,Bash')).toBe(false)
    expect(launchHasNoShell('FOO=1 other-tool --tools Read')).toBe(false)
    expect(launchCannotMarkReady('FOO=1 claude --channels server:mail')).toBe(false)
  })
})
