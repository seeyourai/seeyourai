import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import {
  CHANNEL_RESTART_CEILING,
  CHANNEL_SETTLE_MS,
  CHANNEL_RETRY_MAX_MS,
  CHANNEL_ALERT_AFTER_ATTEMPT,
  CHANNEL_JITTER,
  channelRecovery,
  hasSplitChannelFlags,
  channelsMissingIn,
  declaredPluginChannels,
  verifyChannelsAfterLaunch,
  deafLaunchProblem,
  alertDeafLaunchOnce,
} from '../src/lib/channels/channel-health.ts'
import { descendantPids, type ProcRow } from '../src/lib/system/proc.ts'
import { claudeCacheRoot, cwdSlugs } from '../src/lib/claude/mcp-logs.ts'

/** The columns these checks read. */
type Row = Pick<ProcRow, 'pid' | 'ppid' | 'command'>

// Two typical BOT_CMDs.
const CHANNELS_FIRST_CMD =
  "claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web --dangerously-skip-permissions --chrome --remote-control"
const CHANNELS_LAST_CMD =
  "claude --dangerously-skip-permissions --remote-control --model claude-opus-4-8 --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web"

describe('declaredPluginChannels', () => {
  test('finds the plugin channel wherever --channels sits in the command', () => {
    for (const cmd of [CHANNELS_FIRST_CMD, CHANNELS_LAST_CMD]) {
      expect(declaredPluginChannels(cmd)).toEqual([
        {
          name: 'telegram',
          marketplace: 'claude-plugins-official',
          marker: '/plugins/cache/claude-plugins-official/telegram/',
        },
      ])
    }
  })

  test('ignores server: channels — they spawn no process of their own', () => {
    // server:web in particular has NO child process; treating it as missing
    // would restart-loop a healthy bot.
    expect(declaredPluginChannels('claude --dangerously-load-development-channels server:mail server:web')).toEqual([])
  })

  test('stops consuming values at the next flag', () => {
    const got = declaredPluginChannels('claude --channels plugin:a@mk --model opus plugin:b@mk')
    expect(got.map(c => c.name)).toEqual(['a'])
  })

  test('handles several channels, quoting, and duplicates', () => {
    const got = declaredPluginChannels("claude --channels 'plugin:a@mk' plugin:b@mk plugin:a@mk")
    expect(got.map(c => c.name)).toEqual(['a', 'b'])
  })

  test('no --channels at all means nothing to verify', () => {
    expect(declaredPluginChannels('claude --dangerously-skip-permissions')).toEqual([])
  })

  test('reads plugin channels out of --dangerously-load-development-channels too', () => {
    // The ONLY invocation that actually loads a plugin channel alongside
    // server: ones under Claude Code 2.1.226 — everything goes in this flag.
    // Reading just --channels here would leave the check blind.
    const got = declaredPluginChannels(
      'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail server:web --dangerously-skip-permissions',
    )
    expect(got.map(c => c.name)).toEqual(['telegram'])
    expect(got[0]!.marker).toBe('/plugins/cache/claude-plugins-official/telegram/')
  })

  test('the broken two-flag form still parses, so the check can flag its absence', () => {
    // Claude Code drops the --channels entries when both flags are present, so
    // telegram never loads. We still DECLARE it, which is what lets the health
    // check notice and (now, bounded) report it.
    expect(declaredPluginChannels(CHANNELS_FIRST_CMD).map(c => c.name)).toEqual(['telegram'])
  })

  test('marker omits the version so a plugin update does not read as an outage', () => {
    const [ch] = declaredPluginChannels('claude --channels plugin:telegram@claude-plugins-official')
    expect(ch).toBeDefined()
    expect('/Users/x/.claude/plugins/cache/claude-plugins-official/telegram/0.0.6'.includes(ch!.marker)).toBe(true)
    expect('/Users/x/.claude/plugins/cache/claude-plugins-official/telegram/9.9.9'.includes(ch!.marker)).toBe(true)
  })
})

describe('descendantPids', () => {
  const rows: Row[] = [
    { pid: 100, ppid: 1, command: 'watchdog' },
    { pid: 200, ppid: 100, command: 'sh -c claude ...' },
    { pid: 300, ppid: 200, command: 'claude --channels plugin:telegram@claude-plugins-official' },
    { pid: 400, ppid: 300, command: 'bun run --cwd /u/.claude/plugins/cache/claude-plugins-official/telegram/0.0.6 start' },
    { pid: 500, ppid: 1, command: 'unrelated' },
  ]

  test('walks the whole subtree, excluding the root itself', () => {
    expect([...descendantPids(100, rows)].sort()).toEqual([200, 300, 400])
  })

  test('a leaf has no descendants', () => {
    expect([...descendantPids(400, rows)]).toEqual([])
  })

  test('survives a ppid cycle instead of hanging', () => {
    const cyclic: Row[] = [
      { pid: 1, ppid: 2, command: 'a' },
      { pid: 2, ppid: 1, command: 'b' },
    ]
    expect([...descendantPids(1, cyclic)].sort()).toEqual([1, 2])
  })
})

describe('channelsMissingIn', () => {
  const channels = declaredPluginChannels(CHANNELS_FIRST_CMD)
  const tgCmd = 'bun run --cwd /u/.claude/plugins/cache/claude-plugins-official/telegram/0.0.6 --silent start'

  test('healthy: the channel runs under our agent', () => {
    const rows: Row[] = [
      { pid: 300, ppid: 1, command: 'claude ...' },
      { pid: 400, ppid: 300, command: tgCmd },
    ]
    expect(channelsMissingIn(300, channels, rows)).toEqual([])
  })

  test('the outage: agent up, mail up, telegram absent', () => {
    const rows: Row[] = [
      { pid: 300, ppid: 1, command: 'claude ...' },
      { pid: 401, ppid: 300, command: 'bun run --cwd /Users/you/Development/seeyourai/channels/mail --silent start' },
    ]
    expect(channelsMissingIn(300, channels, rows).map(c => c.name)).toEqual(['telegram'])
  })

  test("another bot's identical channel does not count as ours", () => {
    // This is the whole reason the check is descendant-scoped: both bots run the
    // same plugin from the same cache dir.
    const rows: Row[] = [
      { pid: 300, ppid: 1, command: 'claude (ours)' },
      { pid: 700, ppid: 1, command: 'claude (the other bot)' },
      { pid: 800, ppid: 700, command: tgCmd },
    ]
    expect(channelsMissingIn(300, channels, rows).map(c => c.name)).toEqual(['telegram'])
    expect(channelsMissingIn(700, channels, rows)).toEqual([])
  })

  test('an unreadable process table reports nothing missing', () => {
    expect(channelsMissingIn(300, channels, [])).toEqual([])
  })
})

describe('channelRecovery', () => {
  test('nothing missing is always ok, and clears the counter', () => {
    expect(channelRecovery([], 1)).toEqual({ action: 'ok', restarts: 0, delayMs: 0, alert: false })
  })

  // Deterministic jitter: 0.5 maps to the midpoint, i.e. no adjustment at all.
  const NO_JITTER = () => 0.5

  test('there are NO immediate restarts — relaunching into the storm is the bug', () => {
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    const first = channelRecovery(missing, 0, CHANNEL_RESTART_CEILING, NO_JITTER)
    expect(first.action).toBe('restart')
    expect(first.delayMs).toBe(CHANNEL_SETTLE_MS)
    expect(first.alert).toBe(false) // a blip that self-heals must not page a human
  })

  test('the settle outlasts the storms that caused it', () => {
    // A delay shorter than a restart storm lands straight back inside it.
    expect(CHANNEL_SETTLE_MS).toBeGreaterThan(216_000)
  })

  test('a second settled attempt backs off further and alerts exactly once', () => {
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    const first = channelRecovery(missing, 0, 6, NO_JITTER)
    const second = channelRecovery(missing, first.restarts, 6, NO_JITTER)
    expect(second.action).toBe('restart')
    expect(second.delayMs).toBe(CHANNEL_SETTLE_MS * 2)
    expect(second.alert).toBe(true) // the settled retry has now failed — no longer routine
    expect(CHANNEL_ALERT_AFTER_ATTEMPT).toBe(2)

    const third = channelRecovery(missing, second.restarts, 6, NO_JITTER)
    expect(third.alert).toBe(false) // alert only once, no repeat spam
  })

  test('the delay is capped, so retries never hot-loop', () => {
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    // Ceiling lifted so we can observe the cap itself.
    const far = channelRecovery(missing, 50, Infinity, NO_JITTER)
    expect(far.action).toBe('restart')
    expect(far.delayMs).toBe(CHANNEL_RETRY_MAX_MS)
  })

  test('delays are JITTERED, so a fleet that failed together does not retry together', () => {
    // Without this, every bot downed by one launch storm waits the identical
    // delay and relaunches in the same second — manufacturing the next storm.
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    const low = channelRecovery(missing, 0, CHANNEL_RESTART_CEILING, () => 0)
    const high = channelRecovery(missing, 0, CHANNEL_RESTART_CEILING, () => 1)

    expect(low.delayMs).toBe(Math.round(CHANNEL_SETTLE_MS * (1 - CHANNEL_JITTER)))
    expect(high.delayMs).toBe(Math.round(CHANNEL_SETTLE_MS * (1 + CHANNEL_JITTER)))
    expect(high.delayMs - low.delayMs).toBeGreaterThan(60_000) // a real spread, not decoration
  })

  test('BOUNDED: past the ceiling it concedes instead of killing forever', () => {
    // Each kill kills a HEALTHY agent, and because
    // the agent lived ~45s first, watchdog.ts's fast-exit backoff resets every
    // cycle — so "retry forever" is an unbounded kill loop, not resilience.
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    let restarts = 0
    for (let i = 1; i <= CHANNEL_RESTART_CEILING; i++) {
      const d = channelRecovery(missing, restarts)
      expect(d.action).toBe('restart')
      restarts = d.restarts
    }
    expect(restarts).toBe(CHANNEL_RESTART_CEILING)

    const conceded = channelRecovery(missing, restarts)
    expect(conceded.action).toBe('give-up')
    expect(conceded.delayMs).toBe(0)
    // Counter held, so a long-lived watchdog cannot drift upward forever.
    expect(conceded.restarts).toBe(CHANNEL_RESTART_CEILING)

    // …and it STAYS conceded rather than resuming the loop later.
    expect(channelRecovery(missing, conceded.restarts).action).toBe('give-up')
    expect(channelRecovery(missing, 999).action).toBe('give-up')
  })

  needs('ps').test('the agent SURVIVES a give-up — verified against a real process', async () => {
    // This check must never SIGTERM a live, healthy
    // agent forever. Spawn a real child and prove we leave it alone.
    const streak = { restarts: 0, gaveUp: false }
    const child = Bun.spawn(['sleep', '30'], { stdio: ['ignore', 'ignore', 'ignore'] })
    try {
      const logged: string[] = []
      const gaveUp: number[] = []
      // ceiling 0 → concede on the very first miss, so the test spends no time
      // in the backoff sleeps.
      const run = () =>
        verifyChannelsAfterLaunch(CHANNELS_FIRST_CMD, child.pid, async m => void logged.push(m), {
          waitMs: 10,
          ceiling: 0,
          streak,
          onGaveUp: async (_missing, after) => void gaveUp.push(after),
        })

      await run()
      expect(child.killed).toBe(false)
      expect(process.kill(child.pid, 0)).toBe(true) // throws if dead
      expect(gaveUp).toEqual([0])
      expect(logged.join('\n')).toContain('GIVING UP')

      // Repeat launches must stay quiet AND still not kill it.
      await run()
      await run()
      expect(gaveUp).toEqual([0]) // exactly one alert, no spam
      expect(process.kill(child.pid, 0)).toBe(true)
    } finally {
      child.kill()
      await child.exited
    }
  })

  test('recovery still wins after conceding — the door is not welded shut', () => {
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    expect(channelRecovery(missing, CHANNEL_RESTART_CEILING).action).toBe('give-up')
    const back = channelRecovery([], CHANNEL_RESTART_CEILING)
    expect(back).toEqual({ action: 'ok', restarts: 0, delayMs: 0, alert: false })
    // Budget restored: a later failure gets the full settled-retry budget again.
    const next = channelRecovery(missing, back.restarts, CHANNEL_RESTART_CEILING, NO_JITTER)
    expect(next.action).toBe('restart')
    expect(next.delayMs).toBe(CHANNEL_SETTLE_MS)
  })

  test('a healthy launch after a restart resets the budget', () => {
    const missing = declaredPluginChannels(CHANNELS_FIRST_CMD)
    const after = channelRecovery([], channelRecovery(missing, 0).restarts)
    expect(after.restarts).toBe(0)
    const next = channelRecovery(missing, after.restarts, CHANNEL_RESTART_CEILING, NO_JITTER)
    expect(next.action).toBe('restart')
    expect(next.delayMs).toBe(CHANNEL_SETTLE_MS) // back to a full settled attempt
  })
})

needs('ps').test.each(['checkout', 'binary'])('built-in Telegram (%s) needs a live server process', async form => {
  const home = mkdtempSync(join(tmpdir(), 'telegram-health-'))
  const botDir = join(home, 'helperbot')
  const env = { ...process.env, HOME: home, XDG_CACHE_HOME: join(home, 'cache') }
  const cacheRoot = claudeCacheRoot({ home, env })
  const invocation = form === 'checkout'
    ? [join(home, 'channels', 'telegram', 'server.ts')]
    : [join(home, 'channel.ts'), 'internal', 'channel', 'telegram']
  const agent = join(home, 'agent.ts')
  mkdirSync(botDir)
  mkdirSync(join(home, 'channels', 'telegram'), { recursive: true })
  const logDir = join(cacheRoot, cwdSlugs(botDir)[0]!, 'mcp-logs-telegram')
  mkdirSync(logDir, { recursive: true })
  const timestamp = '2026-01-02T00:00:00.001Z'
  const logLines = ['Starting connection with timeout of 30000ms', 'Successfully connected to server']
    .map(debug => JSON.stringify({ debug, timestamp, sessionId: '00000000-0000-4000-8000-000000000001', cwd: botDir }))
  writeFileSync(join(logDir, '2026-01-02T00-00-00-001Z.jsonl'), logLines.join('\n') + '\n')
  writeFileSync(invocation[0]!, 'console.log(process.pid); setInterval(() => {}, 1000)\n')
  writeFileSync(agent, `
    process.stdin.resume()
    const worker = Bun.spawn([process.execPath, ...${JSON.stringify(invocation)}], {
      stdout: 'inherit', stderr: 'inherit',
    })
    await worker.exited
    console.log('exited')
  `)
  const child = Bun.spawn([process.execPath, agent], { cwd: botDir, env, stdin: 'pipe', stdout: 'pipe' })
  let pid = 0
  try {
    const reader = child.stdout.getReader()
    const { value } = await reader.read()
    pid = Number(new TextDecoder().decode(value).trim())
    expect(pid).toBeGreaterThan(1)

    const checked: string[] = []
    const run = () => verifyChannelsAfterLaunch(
      'claude --dangerously-load-development-channels server:mail server:web server:telegram',
      child.pid,
      async line => void checked.push(line),
      {
        waitMs: 0,
        streak: { restarts: 0, gaveUp: false },
        wait: async () => void checked.push('settling for restart'),
        onHealthy: async () => void checked.push('healthy'),
      },
    )
    await run()
    expect(checked).toEqual(['healthy'])
    expect(process.kill(child.pid, 0)).toBe(true)

    process.kill(pid)
    pid = 0
    expect(new TextDecoder().decode((await reader.read()).value).trim()).toBe('exited')
    expect(process.kill(child.pid, 0)).toBe(true)
    checked.length = 0
    await run()
    expect(checked[0]).toContain('server:telegram never spawned')
    expect(checked[1]).toBe('settling for restart')
    expect(await child.exited).toBe(143)
  } finally {
    if (pid) process.kill(pid)
    child.kill()
    await child.exited
    rmSync(home, { recursive: true, force: true })
  }
})

describe('hasSplitChannelFlags', () => {
  test('detects the shape that makes claude drop channels', () => {
    expect(hasSplitChannelFlags(CHANNELS_FIRST_CMD)).toBe(true)
  })

  test('the single-flag form is NOT flagged — so the alert cannot blame it falsely', () => {
    // Blaming this when it is absent is exactly how an alert sends someone to
    // "fix" a config that is already correct.
    expect(
      hasSplitChannelFlags(
        'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail server:web',
      ),
    ).toBe(false)
    expect(hasSplitChannelFlags('claude --channels plugin:telegram@mk')).toBe(false)
    expect(hasSplitChannelFlags('claude --dangerously-skip-permissions')).toBe(false)
  })
})

needs('ps').describe('give-up alert throttling', () => {
  test('a durable latch keeps one streak to one alert across watchdog restarts', async () => {
    let latched = false
    const alertLatch = {
      read: async () => latched,
      set: async (v: boolean) => void (latched = v),
    }
    const child = Bun.spawn(['sleep', '30'], { stdio: ['ignore', 'ignore', 'ignore'] })
    try {
      const fired: number[] = []
      const run = async () => {
        // A fresh streak is a FRESH watchdog process, which is what used to
        // re-arm the in-process latch and re-alert.
        await verifyChannelsAfterLaunch(CHANNELS_FIRST_CMD, child.pid, async () => {}, {
          waitMs: 10,
          ceiling: 0,
          streak: { restarts: 0, gaveUp: false },
          alertLatch,
          onGaveUp: async (_m, after) => void fired.push(after),
        })
      }
      await run()
      await run()
      await run()
      expect(fired).toEqual([0]) // three watchdog lifetimes, ONE alert
      expect(latched).toBe(true)
      expect(process.kill(child.pid, 0)).toBe(true) // still never killed
    } finally {
      child.kill()
      await child.exited
    }
  })
})

describe('deafLaunchProblem', () => {
  test('a bare claude for an agent with a Telegram token is called out', () => {
    expect(deafLaunchProblem('claude', { telegramToken: '123:abc', declared: true })).toContain('NO channel flags')
    expect(deafLaunchProblem('claude --model opus', { declared: true })).toContain('mail and web chat are deaf')
  })
  test('any channel flag, or nothing declared, is fine', () => {
    expect(deafLaunchProblem(CHANNELS_FIRST_CMD, { telegramToken: '123:abc', declared: true })).toBeNull()
    expect(deafLaunchProblem('claude --dangerously-load-development-channels server:mail', { declared: true })).toBeNull()
    expect(deafLaunchProblem('claude', { declared: false })).toBeNull()
    expect(deafLaunchProblem('claude --channels=plugin:a@m,plugin:b@m', { declared: true })).toBeNull()
  })
})

needs('ps').describe('a channel that connects during the settle wait', () => {
  const run = async (recheck: () => Promise<{ name: string; marketplace: string; marker: string }[]>) => {
    const child = Bun.spawn(['sleep', '30'], { stdio: ['ignore', 'ignore', 'ignore'] })
    const logged: string[] = []
    const waits: number[] = []
    const streak = { restarts: 0, gaveUp: false }
    try {
      await verifyChannelsAfterLaunch(CHANNELS_FIRST_CMD, child.pid, async m => void logged.push(m), {
        waitMs: 0,
        streak,
        recheck,
        wait: async ms => void waits.push(ms),
      })
      await Bun.sleep(50)
      return { killed: child.killed || child.exitCode !== null || child.signalCode !== null, logged: logged.join('\n'), waits, streak }
    } finally {
      child.kill()
      await child.exited
    }
  }

  test('is NOT relaunched', async () => {
    const r = await run(async () => [])
    expect(r.waits.length).toBe(1)
    expect(r.killed).toBe(false)
    expect(r.logged).toContain('NOT relaunching')
    expect(r.streak.restarts).toBe(0)
  })

  test('one that is still missing is relaunched after the wait', async () => {
    const r = await run(async () => declaredPluginChannels(CHANNELS_FIRST_CMD))
    expect(r.killed).toBe(true)
  })
})

describe('alertDeafLaunchOnce', () => {
  test('two deaf launches alert once; a healthy launch re-arms it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deaf-latch-'))
    try {
      const told: string[] = []
      const tell = async (t: string) => void told.push(t)
      expect(await alertDeafLaunchOnce(dir, 'deaf', tell)).toBe(true)
      expect(await alertDeafLaunchOnce(dir, 'deaf', tell)).toBe(false)
      expect(told).toEqual(['deaf'])
      await alertDeafLaunchOnce(dir, null, tell)
      expect(await alertDeafLaunchOnce(dir, 'deaf again', tell)).toBe(true)
      expect(told).toEqual(['deaf', 'deaf again'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
