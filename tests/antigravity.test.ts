// A bot on the Antigravity CLI (BOT_HARNESS=antigravity): which tool a declaration picks, what the
// hooks answer, the channel servers' hook delivery, when the watchdog wakes it, its plugin folder,
// what Home says it runs, and a fake agy playing the hook protocol end to end. No real agy runs.
import { AGENT_INBOX, envelope, type Pending, readPending } from '../src/harness/shared/agent-inbox.ts'
import { linksNeeded } from '../src/harness/shared/brain-files.ts'
import { decideStart, decideWake, runWakeLoop, START_AFTER_MS, START_LINE, START_RETRY_MS, START_TRIES, WAKE_EVERY_MS, WAKE_FALLBACK_POLL_MS, WAKE_LINE } from '../src/harness/shared/wake.ts'
import { BUSY_BELIEVED_MS, parseTurnState, type TurnState, turnWorking } from '../src/harness/shared/turn-state.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_CODE, harnessOf } from '../src/harness/which.ts'
import { AGY_STATE, PLUGIN_DIR, agyScreenOf, applyAgyEnv, decideAgyHook, renderAgyPlugin } from '../src/harness/antigravity/program.ts'
import { agentInboxOf, dropForAgent, pushToAgent } from '../channels/agent-inbox.ts'
import { runAgyHook } from '../src/harness/antigravity/hook.ts'
import { provisionAgyFolder, runAgyOnce } from '../src/harness/antigravity/run.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { agyModel, runLabel, runParts } from '../src/ui/run-label.ts'
import { gatherFleet } from '../src/agents/fleet.ts'
import { AGY_MODELS_EVERY_MS, createAgyModelCache, parseAgyModels, withAgyModel } from '../src/harness/antigravity/models.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { classifyOtherTool } from '../src/session/readiness.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { decideDefault, switchCandidate } from '../src/agent-settings/permission-default.ts'
import { OTHER_TOOL, readPermissionState, readPermissionSummary, setPermissions, switchAllDefaultBypass, switchDefaultBypassAt } from '../src/agent-settings/permissions.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { mkdtempSync } from './tmp'
import { AGY_TOOL } from '../src/harness/antigravity/run.ts'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny, tested in no-terminal-question.test.ts

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'syai-agy-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const msg = (name: string, content: string, meta: Record<string, string> = {}): Pending => ({ name, source: 'web', content, meta })

describe('harnessOf', () => {
  test('unset, claude and claude-code are Claude Code, as before there was a choice', () => {
    for (const v of [undefined, '', 'claude', 'Claude-Code']) expect(harnessOf(v === undefined ? {} : { BOT_HARNESS: v })).toEqual({ harness: CLAUDE_CODE })
  })
  test('antigravity and agy pick Antigravity', () => {
    expect(harnessOf({ BOT_HARNESS: 'antigravity' }).harness.kind).toBe('antigravity')
    expect(harnessOf({ BOT_HARNESS: ' agy ' }).harness.kind).toBe('antigravity')
  })
  test('an unknown tool is an error, never a silent Claude Code launch', () => {
    const c = harnessOf({ BOT_HARNESS: 'unknown-tool' })
    expect(c.error).toContain('BOT_HARNESS=unknown-tool')
  })
})

describe('decideAgyHook', () => {
  test('PreInvocation hands every waiting message over as a user message and says busy', () => {
    const a = decideAgyHook('PreInvocation', { conversationId: 'c1', modelName: 'gemini-x' }, [msg('1.json', 'hi', { thread: 'voice' }), msg('2.json', 'two')], 1000)
    expect(a.out).toEqual({ injectSteps: [{ userMessage: '<channel source="web" thread="voice">\nhi\n</channel>' }, { userMessage: '<channel source="web">\ntwo\n</channel>' }] })
    expect(a.state).toEqual({ state: 'busy', at: 1000, conversationId: 'c1', model: 'gemini-x' })
    expect(a.take).toEqual(['1.json', '2.json'])
  })
  test('PreInvocation with nothing waiting answers {} and still says busy', () => {
    expect(decideAgyHook('PreInvocation', {}, [], 5)).toEqual({ out: {}, state: { state: 'busy', at: 5 }, take: [] })
  })
  test('Stop with a message waiting keeps it going', () => {
    const a = decideAgyHook('Stop', { fullyIdle: true }, [msg('1.json', 'late')], 7)
    expect(a.out).toEqual({ decision: 'continue', reason: '<channel source="web">\nlate\n</channel>' })
    expect(a.state?.state).toBe('busy')
  })
  test('Stop with nothing waiting: idle, or waiting while a background task runs', () => {
    expect(decideAgyHook('Stop', { fullyIdle: true }, [], 9).state?.state).toBe('idle')
    expect(decideAgyHook('Stop', { fullyIdle: false }, [], 9).state?.state).toBe('waiting')
  })
  test('another event says nothing and takes nothing', () => {
    expect(decideAgyHook('PostToolUse', {}, [msg('1.json', 'x')], 1)).toEqual({ out: {}, take: [] })
  })
  test('the envelope escapes its attributes and drops odd keys', () => {
    expect(envelope({ name: 'n', source: 'mail', content: 'body', meta: { from: 'a"<b>', 'Bad-Key': 'x' } })).toBe('<channel source="mail" from="a&quot;&lt;b&gt;">\nbody\n</channel>')
  })
})

describe('busy and idle', () => {
  const st = (state: TurnState['state'], at: number): TurnState => ({ state, at })
  test('busy is believed for a while, then is unknown', () => {
    expect(turnWorking(st('busy', 0), BUSY_BELIEVED_MS)).toBe(true)
    expect(turnWorking(st('busy', 0), BUSY_BELIEVED_MS + 1)).toBeUndefined()
  })
  test('idle is not working, waiting is', () => {
    expect(turnWorking(st('idle', 0), 1)).toBe(false)
    expect(turnWorking(st('waiting', 0), 1)).toBe(true)
    expect(turnWorking(undefined, 1)).toBeUndefined()
  })
  test('parseTurnState refuses what is not a state', () => {
    expect(parseTurnState(null)).toBeUndefined()
    expect(parseTurnState('{"state":"asleep","at":1}')).toBeUndefined()
    expect(parseTurnState('nope')).toBeUndefined()
    expect(parseTurnState('{"state":"idle","at":3}')).toEqual({ state: 'idle', at: 3 })
  })
})

describe('decideWake', () => {
  const idle = (at: number): TurnState => ({ state: 'idle', at })
  test('wakes only when idle since this launch, with messages waiting, and not too often', () => {
    const base = { launchedAt: 100, now: 1000 }
    expect(decideWake({ ...base, state: idle(200), pending: 1, lastWakeAt: null })).toBe(true)
    expect(decideWake({ ...base, state: idle(200), pending: 0, lastWakeAt: null })).toBe(false)
    expect(decideWake({ ...base, state: { state: 'busy', at: 200 }, pending: 1, lastWakeAt: null })).toBe(false)
    expect(decideWake({ ...base, state: undefined, pending: 1, lastWakeAt: null })).toBe(false)
    expect(decideWake({ ...base, state: idle(50), pending: 1, lastWakeAt: null })).toBe(false)
    // no hook since the last wake line: it may still be starting a turn
    expect(decideWake({ ...base, state: idle(200), pending: 1, lastWakeAt: 300 })).toBe(false)
    expect(decideWake({ ...base, state: idle(200), pending: 1, lastWakeAt: 1000 - WAKE_EVERY_MS })).toBe(true)
  })

  test('a hook since the last wake (that turn ran and ended) lets the next message wake it at once', () => {
    expect(decideWake({ launchedAt: 100, now: 1000, state: idle(900), pending: 1, lastWakeAt: 800 })).toBe(true)
    expect(decideWake({ launchedAt: 100, now: 1000, state: idle(800), pending: 1, lastWakeAt: 800 })).toBe(true)
    expect(decideWake({ launchedAt: 100, now: 1000, state: idle(799), pending: 1, lastWakeAt: 800 })).toBe(false)
  })

  test('a busy that no Stop hook ended (a turn stopped with Esc) is believed only for a while', () => {
    const busy: TurnState = { state: 'busy', at: 200 }
    expect(decideWake({ launchedAt: 100, now: 200 + BUSY_BELIEVED_MS, state: busy, pending: 1, lastWakeAt: null })).toBe(false)
    expect(decideWake({ launchedAt: 100, now: 201 + BUSY_BELIEVED_MS, state: busy, pending: 1, lastWakeAt: null })).toBe(true)
  })

  test('starts one turn after a launch when no hook has run yet: agy starts its plugin servers only then', () => {
    const base = { launchedAt: 100, starts: 0, lastStartAt: null }
    expect(decideStart({ ...base, state: undefined, now: 100 + START_AFTER_MS })).toBe(true)
    expect(decideStart({ ...base, state: undefined, now: 100 + START_AFTER_MS - 1 })).toBe(false)
    // a state from an earlier launch says nothing about this one
    expect(decideStart({ ...base, state: idle(50), now: 100 + START_AFTER_MS })).toBe(true)
    // a hook ran in this launch: a turn happened already
    expect(decideStart({ ...base, state: { state: 'busy', at: 150 }, now: 100 + START_AFTER_MS })).toBe(false)
  })

  test('a start line typed before agy reads its input is lost: it is typed again, a few times at most', () => {
    const base = { launchedAt: 0, state: undefined, starts: 1, lastStartAt: 1000 }
    expect(decideStart({ ...base, now: 1000 + START_RETRY_MS - 1 })).toBe(false)
    expect(decideStart({ ...base, now: 1000 + START_RETRY_MS })).toBe(true)
    expect(decideStart({ ...base, starts: START_TRIES, now: 1000 + START_RETRY_MS })).toBe(false)
    expect(decideStart({ ...base, state: idle(1500), now: 1000 + START_RETRY_MS })).toBe(false)
  })

  test('the loop types the start line once, then the wake line only once the hooks say idle', async () => {
    let now = 0
    let polls = 0
    const typed: string[] = []
    let state: string | null = null
    await runWakeLoop({ tool: AGY_TOOL,
      alive: () => polls < 4,
      now: () => now,
      readState: async () => state,
      pending: async () => (typed.includes(WAKE_LINE) ? 0 : 1), // its turn took the message
      wake: async line => {
        typed.push(line)
        state = JSON.stringify(idle(now)) // its turn ends: the Stop hook says idle
      },
      sleep: async () => {
        polls++
        now += START_AFTER_MS
      },
      launchedAt: 0,
    })
    expect(typed).toEqual([START_LINE, WAKE_LINE])
  })

  test('the loop types the wake line again only after a gap while no hook answers it, and stops with the agent', async () => {
    let now = 1000
    let polls = 0
    let woke = 0
    const n = await runWakeLoop({ tool: AGY_TOOL,
      alive: () => polls < 6,
      now: () => now,
      readState: async () => JSON.stringify(idle(1000)),
      pending: async () => 2,
      wake: async () => {
        woke++
      },
      sleep: async () => {
        polls++
        now += 10_000
      },
      launchedAt: 1000,
    })
    // polls at 11k, 21k, 31k, 41k, 51k: wakes at 11k and 41k (30 s apart)
    expect([n, woke]).toEqual([2, 2])
  })

  test('with a watcher it looks the moment a message lands, not at the next poll', async () => {
    let now = 1000
    let changed: (() => void) | null = null
    let stopped = false
    const typed: number[] = []
    let state = JSON.stringify(idle(1000))
    let pending = 0
    let sleeps = 0
    let alive = true
    const done = runWakeLoop({ tool: AGY_TOOL,
      alive: () => alive,
      now: () => now,
      readState: async () => state,
      pending: async () => pending,
      wake: async () => {
        typed.push(now)
      },
      // the fallback poll never comes: only the watcher can end a wait
      sleep: () => {
        sleeps++
        return new Promise(() => {})
      },
      watch: cb => {
        changed = cb
        return () => {
          stopped = true
        }
      },
      launchedAt: 1000,
    })
    const settle = () => new Promise(r => setTimeout(r, 0))
    await settle()
    // a message lands: one look, one wake, at once
    now = 1200
    pending = 1
    changed!()
    await settle()
    expect(typed).toEqual([1200])
    // its turn ran (a hook) and ended; the next message wakes it at once too
    now = 5000
    state = JSON.stringify(idle(4000))
    changed!()
    await settle()
    expect(typed).toEqual([1200, 5000])
    alive = false
    changed!()
    expect(await done).toBe(2)
    expect(stopped).toBe(true)
    expect(sleeps).toBeGreaterThan(0)
  })

  // Timeline, file arrival to the wake line typed (measured here, clock injected, no polling):
  //   idle agent, watcher on: 0 ms (the look runs on the file event; one tmux write follows)
  //   busy agent: never typed; the Stop/PreInvocation hook hands the message over
  //   a second message after a wake and before any hook: held back, WAKE_EVERY_MS after the first
  test('timeline: idle wakes at the arrival instant, busy never, a burst once, a lost wake line again after WAKE_EVERY_MS', async () => {
    let now = 1000
    let changed: (() => void) | null = null
    const typed: number[] = []
    let state = JSON.stringify(idle(1000))
    let pending = 0
    let alive = true
    const done = runWakeLoop({ tool: AGY_TOOL,
      alive: () => alive,
      now: () => now,
      readState: async () => state,
      pending: async () => pending,
      wake: async () => {
        typed.push(now)
      },
      sleep: () => new Promise(() => {}), // no poll at all: only the watcher can start a look
      watch: cb => {
        changed = cb
        return () => {}
      },
      launchedAt: 1000,
    })
    const settle = () => new Promise(r => setTimeout(r, 0))
    await settle()
    // busy: a message lands mid-turn, nothing is typed
    state = JSON.stringify({ state: 'busy', at: 1500 })
    now = 2000
    pending = 1
    changed!()
    await settle()
    expect(typed).toEqual([])
    // its turn ends idle and the message is handed over by the hook: nothing waits, nothing typed
    pending = 0
    state = JSON.stringify(idle(3000))
    now = 3000
    changed!()
    await settle()
    expect(typed).toEqual([])
    // idle: a burst of five files fires five events inside the same ms; one wake, at the arrival instant
    now = 4000
    pending = 5
    for (let i = 0; i < 5; i++) changed!()
    await settle()
    expect(typed).toEqual([4000])
    // more events before any hook ran: no second wake until WAKE_EVERY_MS has passed
    now = 4000 + WAKE_EVERY_MS - 1
    changed!()
    await settle()
    expect(typed).toEqual([4000])
    now = 4000 + WAKE_EVERY_MS
    changed!()
    await settle()
    expect(typed).toEqual([4000, 4000 + WAKE_EVERY_MS])
    alive = false
    changed!()
    await done
  })

  test('a silent watcher costs at most the fallback poll: a message that lands is woken for within WAKE_FALLBACK_POLL_MS', async () => {
    let now = 1000
    let alive = true
    let pending = 0
    const typed: number[] = []
    let sleeps: Array<number> = []
    const done = runWakeLoop({ tool: AGY_TOOL,
      alive: () => alive,
      now: () => now,
      readState: async () => JSON.stringify(idle(1000)),
      pending: async () => pending,
      wake: async () => {
        typed.push(now)
        alive = false
      },
      sleep: async ms => {
        sleeps.push(ms)
        now += ms
        if (now === 1000 + ms) pending = 1 // lands during the first wait
      },
      watch: () => () => {}, // a watcher that never fires
      launchedAt: 1000,
    })
    await done
    expect(sleeps).toEqual([WAKE_FALLBACK_POLL_MS])
    expect(WAKE_FALLBACK_POLL_MS).toBeLessThanOrEqual(1000)
    expect(typed).toEqual([1000 + WAKE_FALLBACK_POLL_MS])
  })
})

describe("agy's own screens", () => {
  const trust = 'Accessing workspace:\n/demo/bots/helperbot\nDo you trust the contents of this project?\n> Yes, I trust this folder\n  No, exit\n'
  test('trust, terms and sign-in are seen; its prompt is not', () => {
    expect(agyScreenOf(trust)).toBe('trust')
    expect(agyScreenOf('Terms of Service & Data Use\n[x] Help improve')).toBe('terms')
    expect(agyScreenOf('Select login method:\n> Google')).toBe('login')
    expect(agyScreenOf('Antigravity CLI 1.5.25\n>\n? for shortcuts')).toBeNull()
    expect(agyScreenOf(null)).toBeNull()
  })

  test('nothing is typed while it shows one (Enter would answer it), and the start line follows once the owner has', async () => {
    let now = 0
    let polls = 0
    const typed: string[] = []
    const logs: string[] = []
    let screen: string | null = trust
    await runWakeLoop({ tool: AGY_TOOL,
      alive: () => polls < 5,
      now: () => now,
      readState: async () => null,
      pending: async () => 0,
      wake: async line => {
        typed.push(line)
      },
      screen: async () => screen,
      sleep: async () => {
        polls++
        now += START_AFTER_MS
        if (polls === 3) screen = '>\n? for shortcuts' // the owner said yes in its terminal
      },
      launchedAt: 0,
      log: async l => {
        logs.push(l)
      },
    })
    expect(typed).toEqual([START_LINE])
    expect(logs.filter(l => l.includes('trust this agent\'s folder'))).toHaveLength(1)
    expect(logs.some(l => l.includes('its own screen is gone'))).toBe(true)
  })
})

describe('agent inbox (channel servers in hook delivery)', () => {
  test('hook delivery only with both keys', () => {
    expect(agentInboxOf({ BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: '/x' })).toBe('/x')
    expect(agentInboxOf({ BOT_AGENT_INBOX: '/x' })).toBeNull()
    expect(agentInboxOf({ BOT_CHANNEL_DELIVERY: 'hook' })).toBeNull()
  })
  test('a dropped message reads back in arrival order, and no temp file is left', () => {
    const inbox = join(dir, 'in')
    dropForAgent(inbox, 'web', { content: 'second', meta: { id: '2' } }, 2000)
    dropForAgent(inbox, 'mail', { content: 'first', meta: { from: 'helperbot' } }, 1000)
    expect(readPending(inbox).map(p => [p.source, p.content])).toEqual([['mail', 'first'], ['web', 'second']])
    expect(readdirSync(inbox).filter(n => n.startsWith('.'))).toEqual([])
  })
  test('pushToAgent: a notification for Claude Code, a file for hook delivery', async () => {
    const sent: unknown[] = []
    const mcp = { notification: async (n: unknown) => void sent.push(n) }
    await pushToAgent(mcp, 'web', { content: 'a', meta: {} }, {})
    expect(sent).toEqual([{ method: 'notifications/claude/channel', params: { content: 'a', meta: {} } }])
    await pushToAgent(mcp, 'web', { content: 'b', meta: {} }, { BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: join(dir, 'in') })
    expect(sent.length).toBe(1)
    expect(readPending(join(dir, 'in')).map(p => p.content)).toEqual(['b'])
  })
})

describe('runAgyHook', () => {
  test('hands a message over once, moves it to delivered, and writes the state', () => {
    const inbox = join(dir, '.watchdog', AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'hello', meta: { thread: 'voice' } }, 1)
    const out = JSON.parse(runAgyHook('PreInvocation', dir, JSON.stringify({ conversationId: 'c9', modelName: 'm' }), 42))
    expect(out.injectSteps).toHaveLength(1)
    expect(readPending(inbox)).toEqual([])
    expect(readdirSync(join(inbox, 'delivered'))).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir, '.watchdog', AGY_STATE), 'utf8'))).toEqual({ state: 'busy', at: 42, conversationId: 'c9', model: 'm' })
    // the next hook finds nothing
    expect(JSON.parse(runAgyHook('PreInvocation', dir, '{}', 43))).toEqual({})
  })
  test('bad stdin still answers, and an unknown event writes no state', () => {
    expect(runAgyHook('Stop', dir, 'not json', 1)).toBe('{}')
    expect(JSON.parse(readFileSync(join(dir, '.watchdog', AGY_STATE), 'utf8')).state).toBe('idle')
    rmSync(join(dir, '.watchdog', AGY_STATE))
    expect(runAgyHook('Whatever', dir, '{}', 1)).toBe('{}')
    expect(existsSync(join(dir, '.watchdog', AGY_STATE))).toBe(false)
  })
})

describe('plugin folder', () => {
  test('renders plugin.json, hooks for both events and the channel servers', () => {
    const files = renderAgyPlugin({ launcher: '/opt/sya/bin/seeyourai', botDir: "/srv/bots/it's", servers: { web: { command: 'bun', args: ['/opt/sya/channels/web/server.ts'] } } })
    expect(Object.keys(files).sort()).toEqual([`${PLUGIN_DIR}/hooks.json`, `${PLUGIN_DIR}/mcp_config.json`, `${PLUGIN_DIR}/plugin.json`])
    const hooks = JSON.parse(files[`${PLUGIN_DIR}/hooks.json`]!)
    expect(hooks.seeyourai.Stop[0].command).toBe(`'/opt/sya/bin/seeyourai' internal agy-hook Stop '/srv/bots/it'\\''s'`)
    expect(Object.keys(hooks.seeyourai)).toEqual(['PreInvocation', 'Stop'])
    expect(JSON.parse(files[`${PLUGIN_DIR}/mcp_config.json`]!).mcpServers.web.command).toBe('bun')
  })
  test('provisioning writes once, ignores itself in git, and reports only changes', async () => {
    const ctx = makeTestCtx('agybot', { botDir: dir, harnessDir: '/opt/sya' })
    const lines: string[] = []
    const log = async (l: string) => void lines.push(l)
    const first = await provisionAgyFolder(ctx, log, '/opt/sya/bin/seeyourai')
    expect(first).toContain(`${PLUGIN_DIR}/.gitignore`)
    expect(readFileSync(join(dir, PLUGIN_DIR, '.gitignore'), 'utf8')).toBe('*\n')
    expect(Object.keys(JSON.parse(readFileSync(join(dir, PLUGIN_DIR, 'mcp_config.json'), 'utf8')).mcpServers)).toEqual(['mail', 'web'])
    expect(await provisionAgyFolder(ctx, log, '/opt/sya/bin/seeyourai')).toEqual([])
    expect(lines).toHaveLength(2) // the plugin folder, and AGENTS.md with the managed rules
  })
  test('the seeyourai skill is copied into the plugin (agy skips links out of the folder), and only that one', async () => {
    const harness = join(dir, 'harness')
    mkdirSync(join(harness, '.agents/skills/seeyourai/references'), { recursive: true })
    mkdirSync(join(harness, '.agents/skills/claude-plan-limits'), { recursive: true })
    writeFileSync(join(harness, '.agents/skills/seeyourai/SKILL.md'), '---\nname: seeyourai\n---\nhello\n')
    writeFileSync(join(harness, '.agents/skills/seeyourai/references/restart.md'), 'restart\n')
    writeFileSync(join(harness, '.agents/skills/claude-plan-limits/SKILL.md'), 'plan\n')
    const bot = join(dir, 'bot')
    mkdirSync(bot)
    const ctx = makeTestCtx('agybot', { botDir: bot, harnessDir: harness })
    await provisionAgyFolder(ctx, async () => {}, '/opt/sya/bin/seeyourai')
    const skills = join(bot, PLUGIN_DIR, 'skills')
    expect(readdirSync(skills)).toEqual(['seeyourai'])
    expect(lstatSync(join(skills, 'seeyourai/SKILL.md')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(skills, 'seeyourai/references/restart.md'), 'utf8')).toBe('restart\n')
    // A file the harness no longer has goes; a changed one is written again.
    rmSync(join(harness, '.agents/skills/seeyourai/references/restart.md'))
    writeFileSync(join(harness, '.agents/skills/seeyourai/SKILL.md'), 'changed\n')
    expect((await provisionAgyFolder(ctx, async () => {}, '/opt/sya/bin/seeyourai')).sort()).toEqual([`${PLUGIN_DIR}/skills/seeyourai/SKILL.md`, `${PLUGIN_DIR}/skills/seeyourai/references/restart.md`])
    expect(existsSync(join(skills, 'seeyourai/references/restart.md'))).toBe(false)
    expect(readFileSync(join(skills, 'seeyourai/SKILL.md'), 'utf8')).toBe('changed\n')
  })
})

describe('instructions and skills agy can find', () => {
  const has = (...names: string[]) => (n: string) => names.includes(n)
  test('CLAUDE.md alone gets an AGENTS.md link; AGENTS.md or GEMINI.md already there gets nothing', () => {
    expect(linksNeeded(has('CLAUDE.md'), false)).toEqual([['AGENTS.md', 'CLAUDE.md']])
    expect(linksNeeded(has('CLAUDE.md', 'AGENTS.md'), false)).toEqual([])
    expect(linksNeeded(has('CLAUDE.md', 'GEMINI.md'), false)).toEqual([])
    expect(linksNeeded(has('AGENTS.md'), false)).toEqual([])
    expect(linksNeeded(has(), false)).toEqual([])
  })
  test('a real .claude/skills folder gets an .agents/skills link, unless .agents/skills is there', () => {
    expect(linksNeeded(has(), true)).toEqual([['.agents/skills', '../.claude/skills']])
    expect(linksNeeded(has('.agents/skills'), true)).toEqual([])
  })
  test('an older bot: AGENTS.md is made from CLAUDE.md with the managed rules, .agents/skills is linked, CLAUDE.md is untouched, and a second launch changes nothing', async () => {
    const bot = join(dir, 'bot')
    mkdirSync(join(bot, '.claude/skills/own'), { recursive: true })
    writeFileSync(join(bot, 'CLAUDE.md'), 'be helpful\n')
    const ctx = makeTestCtx('agybot', { botDir: bot, harnessDir: '/opt/sya' })
    const lines: string[] = []
    await provisionAgyFolder(ctx, async l => void lines.push(l), '/opt/sya/bin/seeyourai')
    expect(lstatSync(join(bot, 'AGENTS.md')).isFile()).toBe(true)
    expect(readFileSync(join(bot, 'AGENTS.md'), 'utf8')).toContain('be helpful\n')
    expect(readFileSync(join(bot, 'AGENTS.md'), 'utf8')).toContain('seeyourai:rules begin')
    expect(readFileSync(join(bot, 'CLAUDE.md'), 'utf8')).toBe('be helpful\n')
    expect(lstatSync(join(bot, 'CLAUDE.md')).isSymbolicLink()).toBe(false)
    expect(readlinkSync(join(bot, '.agents/skills'))).toBe('../.claude/skills')
    expect(existsSync(join(bot, '.agents/skills/own'))).toBe(true)
    expect(lines.filter(l => l.includes('links to'))).toHaveLength(2)
    lines.length = 0
    await provisionAgyFolder(ctx, async l => void lines.push(l), '/opt/sya/bin/seeyourai')
    expect(lines).toEqual([])
  })
  test('a new bot (AGENTS.md, .agents/skills) gets no links', async () => {
    const bot = join(dir, 'bot')
    mkdirSync(join(bot, '.agents/skills'), { recursive: true })
    mkdirSync(join(bot, '.claude'))
    symlinkSync('../.agents/skills', join(bot, '.claude/skills'))
    writeFileSync(join(bot, 'AGENTS.md'), 'be helpful\n')
    await provisionAgyFolder(makeTestCtx('agybot', { botDir: bot, harnessDir: '/opt/sya' }), async () => {}, '/opt/sya/bin/seeyourai')
    expect(lstatSync(join(bot, 'AGENTS.md')).isSymbolicLink()).toBe(false)
    expect(lstatSync(join(bot, '.agents/skills')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(bot, 'CLAUDE.md'))).toBe(false)
  })
})

describe('bot context', () => {
  const resolve = async (lines: string[]) => {
    const env = join(dir, 'pip.env')
    mkdirSync(join(dir, 'bot'), { recursive: true })
    writeFileSync(env, [`BOT_DIR=${dir}/bot`, ...lines, ''].join('\n'))
    return resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: env, botNameOverride: 'pip', env: { PATH: '/usr/bin:/bin', SEEYOURAI_HOME: process.env.SEEYOURAI_HOME } })
  }
  test('a Claude Code bot has no harness field and its usual command', async () => {
    const ctx = await resolve([])
    expect([ctx.harness, ctx.harnessError, noAsk(ctx.botCmd).replace(/ --settings '[^']*claude-settings\.json'/, ''), ctx.childEnv.BOT_CHANNEL_DELIVERY]).toEqual([undefined, undefined, 'claude', undefined])
  })
  test('an Antigravity bot: agy by default, hook delivery, no self-update, no Telegram token', async () => {
    const ctx = await resolve(['BOT_HARNESS=antigravity', 'TELEGRAM_BOT_TOKEN=x'])
    expect(ctx.harness).toBe('antigravity')
    expect(ctx.botCmd).toBe('agy --dangerously-skip-permissions')
    expect(ctx.childEnv.BOT_CHANNEL_DELIVERY).toBe('hook')
    expect(ctx.childEnv.BOT_AGENT_INBOX).toBe(join(ctx.stateDir, AGENT_INBOX))
    expect(ctx.childEnv.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('1')
    expect(ctx.childEnv.TELEGRAM_BOT_TOKEN).toBeUndefined()
  })
  test('a model provider on an Antigravity bot is refused', async () => {
    const ctx = await resolve(['BOT_HARNESS=antigravity', 'BOT_PROVIDER=ollama'])
    expect(ctx.harnessError).toContain('BOT_PROVIDER')
    expect(ctx.provider).toBeUndefined()
  })
  test('an unknown tool is refused', async () => {
    expect((await resolve(['BOT_HARNESS=nope'])).harnessError).toContain('BOT_HARNESS=nope')
  })
  test('applyAgyEnv sets only its own keys', () => {
    const env: Record<string, string> = { BOT_NAME: 'pip', TELEGRAM_CHAT_ID: '1' }
    applyAgyEnv(env, '/s')
    expect(env).toEqual({ BOT_NAME: 'pip', AGY_CLI_DISABLE_AUTO_UPDATE: '1', BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: '/s/agent-inbox' })
  })
})

describe('Home run line', () => {
  test('an Antigravity bot never says Claude', () => {
    const p = runParts({ harness: 'antigravity', observedModel: 'gemini-4-hydrogen-medium', model: 'system-default' })!
    expect(runLabel(p)).toBe('Antigravity · Gemini 4 Hydrogen')
    expect(agyModel('gemini-4-carbon-xhigh')).toEqual({ model: 'Gemini 4 Carbon', effort: 'xhigh' })
    expect(agyModel('gemini-pro-orchestrator')).toEqual({ model: 'Gemini Pro Orchestrator', effort: '' })
    expect(runLabel(runParts({ harness: 'antigravity', model: 'system-default' })!)).toBe('Antigravity')
  })
})

describe('readiness', () => {
  const o = { bot: 'pip', label: 'Antigravity', log: '' }
  test('a running session is ready: its screen is not read as Claude Code\'s', () => {
    expect(classifyOtherTool({ ...o, sessionUp: true }).state).toBe('ready')
    expect(classifyOtherTool({ ...o, sessionUp: false }).state).toBe('stopped')
  })
  test('missing program and repeated exits are said in its own name', () => {
    expect(classifyOtherTool({ ...o, sessionUp: false, missingBinary: 'agy' }).fix?.text).toBe('Install Antigravity, then start the agent again.')
    const log = 'agent exited with code 1\nagent exited with code 1\n'
    expect(classifyOtherTool({ ...o, sessionUp: true, log }).detail).toContain('Antigravity keeps exiting (2 times')
  })
  test('one of its own screens that waits for a person is stuck, said in plain words', () => {
    const r = classifyOtherTool({ ...o, sessionUp: true, ownScreen: { kind: 'trust', says: 'Antigravity is asking whether to trust this agent\'s folder.' } })
    expect(r.state).toBe('stuck')
    expect(r.stuck).toBe('trust')
    expect(r.detail).toContain('Messages wait until you answer it')
  })
})

describe('fleet brief', () => {
  test('says Antigravity, and takes the model from its hooks, not a Claude transcript', async () => {
    const bot = join(dir, 'bot')
    mkdirSync(join(bot, '.watchdog'), { recursive: true })
    mkdirSync(join(dir, 'bots'), { recursive: true })
    writeFileSync(join(dir, 'bots', 'pip.env'), `BOT_DIR=${bot}\nBOT_HARNESS=antigravity\n`)
    writeFileSync(join(dir, 'bots', 'kit.env'), `BOT_DIR=${dir}/kit\n`)
    mkdirSync(join(dir, 'kit'))
    writeFileSync(join(bot, '.watchdog', AGY_STATE), JSON.stringify({ state: 'idle', at: Date.UTC(2026, 0, 2), model: 'gemini-4-hydrogen-medium' }))
    const fleet = await gatherFleet({ claudeProjectsDir: join(dir, 'projects'), seeyouraiHome: dir, hasSession: async () => false })
    const pip = fleet.bots.find(b => b.bot === 'pip')!
    expect([pip.harness, pip.observedModel, pip.observedModelAt, pip.working]).toEqual(['antigravity', 'gemini-4-hydrogen-medium', '2026-01-02T00:00:00.000Z', undefined])
    expect(fleet.bots.find(b => b.bot === 'kit')!.harness).toBeUndefined()
  })
})

describe('fake agy plays the hook protocol', () => {
  test('a waiting message reaches it once, as a user message, and it ends idle with its model recorded', async () => {
    const ctx = makeTestCtx('agybot', { botDir: dir, harnessDir: process.cwd() })
    // The hook command is this repo's handler without the CLI around it.
    const launcher = join(dir, 'hook-launcher')
    writeFileSync(launcher, `#!/bin/sh\nexec bun ${JSON.stringify(join(process.cwd(), 'tests/fixtures/agy-hook-entry.ts'))} "$@"\n`)
    chmodSync(launcher, 0o755)
    await provisionAgyFolder(ctx, async () => {}, launcher)
    const inbox = join(dir, '.watchdog', AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'are you there?', meta: { thread: 'voice', id: 'm1' } })
    const record = join(dir, 'record.jsonl')
    const r = Bun.spawnSync(['bun', join(process.cwd(), 'tests/fixtures/fake-agy.ts'), dir, '1', record], { env: { PATH: process.env.PATH ?? '' } })
    expect(r.exitCode).toBe(0)
    const saw = readFileSync(record, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(saw).toEqual([{ kind: 'user', text: '<channel source="web" thread="voice" id="m1">\nare you there?\n</channel>' }])
    const st = parseTurnState(readFileSync(join(dir, '.watchdog', AGY_STATE), 'utf8'))
    expect([st?.state, st?.model, st?.conversationId]).toEqual(['idle', 'fake-model-low', 'conv-1'])
    expect(readPending(inbox)).toEqual([])
  })
})

describe('launch wrapping', () => {
  test('on macOS the launch goes through exec-disclaimed; elsewhere it is the plain command', async () => {
    const run = async (platform: NodeJS.Platform) => {
      const ctx = makeTestCtx('agybot', { botDir: dir, harnessDir: process.cwd(), stateDir: join(dir, '.watchdog'), botCmd: 'agy --demo-flag', seeyouraiHome: dir })
      mkdirSync(join(dir, '.watchdog'), { recursive: true })
      let cmd = ''
      await runAgyOnce(ctx, async () => {}, 0, {
        staggerMs: 0, wake: async () => {}, paneNow: async () => null, screen: async () => null,
        spawn: c => { cmd = c; return { exited: Promise.resolve(0) } },
        disclaim: { computerOn: true, platform, selfRun: ['/opt/demo/bun', '/opt/demo/cli.ts'], exists: () => true },
      })
      return cmd
    }
    expect(await run('darwin')).toBe("exec '/opt/demo/bun' '/opt/demo/cli.ts' internal exec-disclaimed agy --demo-flag")
    expect(await run('linux')).toBe('agy --demo-flag')
  })
})

describe('model chooser (agy models)', () => {
  const LISTED = 'Fetching available models...\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-neon-high\tGemini 4 Neon (High)\n\n'

  test('reads `agy models`: one id and name a line, the "Fetching" line skipped', () => {
    expect(parseAgyModels(LISTED)).toEqual([
      { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    ])
    expect(parseAgyModels('agy: not signed in')).toEqual([])
  })

  test('sets --model in the launch command, keeping the rest as written', () => {
    expect(withAgyModel('agy --dangerously-skip-permissions', 'gemini-4-neon-high')).toBe('agy --model gemini-4-neon-high --dangerously-skip-permissions')
    expect(withAgyModel('agy --model old-one --dangerously-skip-permissions', 'gemini-4-neon-high')).toBe('agy --model gemini-4-neon-high --dangerously-skip-permissions')
    expect(withAgyModel("agy --model='old one' --x", '')).toBe('agy --x')
    expect(withAgyModel('agy', 'm1')).toBe('agy --model m1')
    expect(() => withAgyModel('agy', 'x; rm -rf ~')).toThrow()
  })

  test('the list is kept: agy runs again only when asked, and not more than once a minute; a failure keeps the last list', async () => {
    let now = 0
    let runs = 0
    let fail = false
    const cache = createAgyModelCache(async () => {
      runs++
      if (fail) throw new Error('agy is not installed on this computer')
      return LISTED
    }, () => now)
    expect((await cache.get(false)).models.length).toBe(2)
    await cache.get(false)
    await cache.get(true)
    expect(runs).toBe(1)
    now = AGY_MODELS_EVERY_MS
    fail = true
    const after = await cache.get(true)
    expect([runs, after.models.length, after.error]).toEqual([2, 2, 'agy is not installed on this computer'])
  })

  const route = async (bot: string, init: RequestInit & { q?: string } = {}, access?: 'full' | 'login') => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/model${init.q ?? ''}`)
    let runs = 0
    const agyModels = createAgyModelCache(async () => { runs++; return LISTED })
    const r = await insightRoutes(new Request(url.href, init), url, access ? { access } : {}, { botsDir: join(dir, 'bots'), seeyouraiHome: dir, hasSession: async () => false, remote: {} as never, agyModels })
    return { status: r!.status, body: await r!.json() as Record<string, any>, runs }
  }
  const agyBot = (cmd?: string) => {
    const bot = join(dir, 'pip')
    mkdirSync(join(bot, '.watchdog'), { recursive: true })
    mkdirSync(join(dir, 'bots'), { recursive: true })
    writeFileSync(join(dir, 'bots', 'pip.env'), `BOT_DIR=${bot}\nBOT_HARNESS=antigravity\n${cmd ? `BOT_CMD="${cmd}"\n` : ''}`)
    writeFileSync(join(bot, '.watchdog', AGY_STATE), JSON.stringify({ state: 'idle', at: Date.UTC(2026, 0, 2), model: 'gemini-4-hydrogen-medium' }))
  }

  test('GET answers from its hooks, and lists the models only when asked', async () => {
    agyBot()
    const plain = await route('pip')
    expect(plain.status).toBe(200)
    expect(plain.body).toMatchObject({ harness: 'antigravity', observed: { model: 'gemini-4-hydrogen-medium' }, configured: null })
    expect(plain.body.choices).toBeUndefined()
    expect(plain.runs).toBe(0)
    const asked = await route('pip', { q: '?choices=1&refresh=1' })
    expect(asked.body.choices.models.map((m: { id: string }) => m.id)).toEqual(['gemini-4-hydrogen-medium', 'gemini-4-neon-high'])
  })

  test('POST writes --model into its BOT_CMD (agy\'s default command when it has none); full access only', async () => {
    agyBot()
    const post = (model: string, access?: 'full' | 'login') => route('pip', { method: 'POST', body: JSON.stringify({ model }), headers: { 'content-type': 'application/json' } }, access)
    expect((await post('gemini-4-neon-high', 'login')).status).toBe(403)
    expect((await post('bad; id')).status).toBe(400)
    const ok = await post('gemini-4-neon-high')
    expect(ok.body).toMatchObject({ ok: true, configured: 'gemini-4-neon-high', restart: true })
    const env = readFileSync(join(dir, 'bots', 'pip.env'), 'utf8')
    expect(env).toContain('agy --model gemini-4-neon-high --dangerously-skip-permissions')
    expect((await route('pip')).body.configured).toBe('gemini-4-neon-high')
  })
})

describe('auto permission mode leaves an Antigravity bot alone', () => {
  const AGY_CMDS = [
    'agy --dangerously-skip-permissions',
    'agy --model gemini-4-hydrogen-low --dangerously-skip-permissions',
    'AGY_CLI_DISABLE_AUTO_UPDATE=1 /opt/agy/bin/agy --dangerously-skip-permissions',
  ]
  test('decideDefault keeps every agy launch command as it is, and never reads its settings files', () => {
    for (const cmd of AGY_CMDS) {
      expect(decideDefault({ BOT_HARNESS: 'antigravity', BOT_CMD: cmd })).toEqual({ action: 'keep', why: 'no-claude' })
      expect(switchCandidate({ BOT_HARNESS: 'antigravity', BOT_CMD: cmd })).toBe(false)
    }
    // the tool, not the word: even a launch command that names claude is not switched on an Antigravity bot
    expect(decideDefault({ BOT_HARNESS: 'antigravity', BOT_CMD: 'claude --dangerously-skip-permissions' }).action).toBe('keep')
    expect(decideDefault({ BOT_HARNESS: 'antigravity' }).action).toBe('keep')
  })

  test("the dashboard's switch, the watchdog's switch and Settings never change its BOT_CMD; no Claude mode is claimed for it", async () => {
    const botsDir = join(dir, 'bots')
    mkdirSync(botsDir, { recursive: true })
    const env = join(botsDir, 'helperbot.env')
    const cmd = AGY_CMDS[1]!
    writeFileSync(env, `BOT_HARNESS=antigravity\nBOT_DIR=${join(dir, 'helperbot')}\nBOT_CMD='${cmd}'\n`)
    const before = readFileSync(env, 'utf8')
    expect(await switchAllDefaultBypass(botsDir, { home: dir, claudeHome: join(dir, 'claude') })).toEqual({ switched: [], warned: [], failed: [] })
    expect((await switchDefaultBypassAt(env))?.decision).toEqual({ action: 'keep', why: 'no-claude' })
    expect((await readPermissionState({ botsDir, bot: 'helperbot' })).fixed).toBe(OTHER_TOOL)
    // Settings → Permissions would have written `agy --permission-mode auto`, a flag agy does not have
    await expect(setPermissions({ botsDir, bot: 'helperbot' }, 'auto')).rejects.toMatchObject({ status: 409 })
    expect(readFileSync(env, 'utf8')).toBe(before)
    expect(parseEnvFile(readFileSync(env, 'utf8')).BOT_CMD).toBe(cmd)
    // no "· auto mode" / "· skips nearly all checks" on its page or Home
    expect(await readPermissionSummary({ botsDir, bot: 'helperbot', home: dir, dir: join(dir, 'helperbot'), running: true, started: null })).toBeNull()
  })
})
