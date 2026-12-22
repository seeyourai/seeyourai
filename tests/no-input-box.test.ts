// The input-box check's opposite risk: if a Claude Code update draws the input box another way, it
// is never found, and everything that types into an agent is held. That must be loud: the owner is
// told once per agent and Claude Code version, the dashboard says so, and a schedule that is
// dropped is told too. A sleeping agent is still restarted by the dashboard's queue. Injected
// clocks throughout; the end-to-end parts run against a stand-in `tmux` on PATH, never a real one.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkFleetNoBox, checkNoInputBox, FLEET_ALERT_MS, lastLines, NO_BOX_ALERT_MS, noteNoBox, readNoBox, type NoBoxCheckDeps } from '../src/screen/no-input-box.ts'
import { idleClear } from '../src/session/idle-clear.ts'
import { runSchedule, runWaitingSchedules } from '../src/schedules/run.ts'
import { nextToRestart, RestartQueue } from '../src/session/restart-queue.ts'
import { botTrouble } from '../src/session/trouble.ts'
import { troubleWords } from '../src/session/trouble-words.ts'
import type { BotNow } from '../src/session/ready.ts'
import type { DeclaredBot } from '../src/agents/declared.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'
import { mkdtempSync } from './tmp'
import { lastDreamingPass, noteDreamingPass } from '../src/schedules/dreaming-run.ts'
import { checkWords, latestCheck, readChecks } from '../src/schedules/check.ts'

const plain = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, '')
const RULE = `\x1b[38;5;244m${'─'.repeat(72)}\x1b[39m`
const MIN = 60_000
const T0 = 1_800_000_000_000

/** An empty input box drawn in a way this version of seeyourai does not read (a future Claude Code). */
const REDRAWN = ['⏺ The notes are saved.', '', RULE, ' › Type a message', RULE, ' ? for shortcuts', ''].join('\n')
const IDLE = CLAUDE_CODE_SCREENS.idle
const KNOWN_QUESTION = CLAUDE_CODE_SCREENS.toolPermission
const BUSY_NO_BOX = ['⏺ Reading the board.', '', '✻ Pondering… (12s · esc to interrupt)', RULE, ' › ', RULE, ''].join('\n')

function watch(stateDir: string) {
  let t = T0
  let screen: string | null = REDRAWN
  let version: string | undefined = '9.9.1'
  const alerts: { message: string; key: string }[] = []
  const logs: string[] = []
  const deps: NoBoxCheckDeps = {
    stateDir,
    bot: 'helperbot',
    now: () => t,
    screen: async () => screen,
    version: async () => version,
    alert: async (message, key) => { alerts.push({ message, key }); return true },
    log: m => { logs.push(m) },
  }
  return {
    deps, alerts, logs,
    at: (ms: number) => { t = T0 + ms },
    show: (s: string | null) => { screen = s },
    runs: (v: string | undefined) => { version = v },
    check: () => checkNoInputBox(deps),
  }
}

describe('held for no input box: the owner is told once, after a few still minutes', () => {
  test('nothing noted: nothing read, nothing told', async () => {
    const w = watch(mkdtempSync('/tmp/no-box-'))
    let read = 0
    w.deps.screen = async () => { read++; return REDRAWN }
    expect(await w.check()).toBe('none')
    expect(read).toBe(0)
  })

  test('told after five still minutes, with the version and the last lines; once', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    noteNoBox(dir, 'schedules', T0)
    noteNoBox(dir, 'idle-clear', T0 + MIN)
    noteNoBox(dir, 'schedules', T0 + 2 * MIN) // already noted: unchanged
    expect(readNoBox(dir)).toEqual({ since: T0, held: ['schedules', 'idle-clear'] })
    expect(await w.check()).toBe('moving') // first look: the screen is remembered
    w.at(NO_BOX_ALERT_MS - MIN)
    expect(await w.check()).toBe('waiting')
    expect(w.alerts).toEqual([])
    w.at(NO_BOX_ALERT_MS)
    expect(await w.check()).toBe('told')
    expect(w.alerts).toHaveLength(1)
    expect(w.alerts[0]!.key).toBe('no_input_box_helperbot_9.9.1')
    expect(w.alerts[0]!.message).toContain('helperbot: its schedules and idle-clear have been held for 5 min')
    expect(w.alerts[0]!.message).toContain('Claude Code 9.9.1')
    expect(w.alerts[0]!.message).toContain(lastLines(REDRAWN))
    expect(w.alerts[0]!.message).not.toContain('\x1b[')
    expect(readNoBox(dir)).toMatchObject({ toldAt: T0 + NO_BOX_ALERT_MS, version: '9.9.1' })
    w.at(NO_BOX_ALERT_MS + 30 * MIN)
    expect(await w.check()).toBe('told-before')
    expect(w.alerts).toHaveLength(1)
  })

  test('a screen that changes, or a turn, is not stuck: the still clock starts again', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    noteNoBox(dir, 'schedules', T0)
    await w.check()
    w.at(4 * MIN)
    w.show(`${REDRAWN}\n more output`)
    expect(await w.check()).toBe('moving')
    w.at(8 * MIN) // held 8 minutes, but still for only 4
    expect(await w.check()).toBe('waiting')
    w.show(BUSY_NO_BOX)
    w.at(9 * MIN)
    expect(await w.check()).toBe('moving')
    w.at(20 * MIN)
    expect(await w.check()).toBe('moving') // on a turn, however long the screen stays
    w.show(`${REDRAWN}\n more output`)
    w.at(21 * MIN)
    expect(await w.check()).toBe('moving')
    w.at(26 * MIN)
    expect(await w.check()).toBe('told')
  })

  test('a question seeyourai knows is not this (it waits for a person, and says so elsewhere)', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    noteNoBox(dir, 'schedules', T0)
    w.show(KNOWN_QUESTION)
    for (const m of [0, 10, 60]) { w.at(m * MIN); expect(await w.check()).toBe('known-question') }
    expect(w.alerts).toEqual([])
  })

  test('an unreadable screen tells nothing', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    noteNoBox(dir, 'schedules', T0)
    w.show(null)
    w.at(60 * MIN)
    expect(await w.check()).toBe('waiting')
    expect(w.alerts).toEqual([])
  })

  test('the box back ends the hold; a later hold on the same version is told again (once per hold), and a still-held one is not told twice', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    noteNoBox(dir, 'schedules', T0)
    await w.check()
    w.at(5 * MIN)
    expect(await w.check()).toBe('told')
    w.show(IDLE)
    w.at(6 * MIN)
    expect(await w.check()).toBe('box-back')
    expect(readNoBox(dir)).toBeNull()

    // Held again, on the same Claude Code: the box was found in between, so it is told again, once.
    w.show(REDRAWN)
    noteNoBox(dir, 'idle-clear', T0 + 10 * MIN)
    w.at(10 * MIN); await w.check()
    w.at(15 * MIN)
    expect(await w.check()).toBe('told')
    w.at(16 * MIN)
    expect(await w.check()).toBe('told-before')
    expect(readNoBox(dir)).toMatchObject({ toldAt: T0 + 15 * MIN })
    expect(w.alerts).toHaveLength(2)

    // An update later: a new version is told again.
    w.show(IDLE); w.at(16 * MIN); await w.check()
    w.show(REDRAWN); w.runs('9.10.0')
    noteNoBox(dir, 'schedules', T0 + 20 * MIN)
    w.at(20 * MIN); await w.check()
    w.at(25 * MIN)
    expect(await w.check()).toBe('told')
    expect(w.alerts.map(a => a.key)).toEqual(['no_input_box_helperbot_9.9.1', 'no_input_box_helperbot_9.9.1', 'no_input_box_helperbot_9.10.0'])
  })

  test('an unknown version is said as unknown, and still told once', async () => {
    const dir = mkdtempSync('/tmp/no-box-')
    const w = watch(dir)
    w.runs(undefined)
    noteNoBox(dir, 'schedules', T0)
    await w.check()
    w.at(5 * MIN)
    expect(await w.check()).toBe('told')
    expect(w.alerts[0]).toMatchObject({ key: 'no_input_box_helperbot_unknown', message: expect.stringContaining('Claude Code version unknown') })
  })
})

describe('the dashboard says it on the agent page', () => {
  const NOW_READY: BotNow = { state: 'ready', detail: '', session: 'helperbot', ageSec: 60, channels: [] } as never
  const setup = () => {
    const root = mkdtempSync('/tmp/no-box-trouble-')
    const home = join(root, '.seeyourai')
    const dir = join(root, 'helperbot')
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    mkdirSync(join(home, 'mail', 'helperbot', 'inbox'), { recursive: true })
    const bot: DeclaredBot = { name: 'helperbot', envPath: join(home, 'bots', 'helperbot.env'), dir, session: 'helperbot', botCmd: 'claude', raw: {}, provisioned: false }
    return { home, dir, bot }
  }

  test('ready and fine: nothing; held but not yet told: nothing; told: the reason, until the box is back', async () => {
    const { home, dir, bot } = setup()
    const stateDir = join(dir, '.watchdog')
    expect(botTrouble(bot, NOW_READY, { seeyouraiHome: home })).toBeNull()
    noteNoBox(stateDir, 'schedules', T0)
    expect(botTrouble(bot, NOW_READY, { seeyouraiHome: home })).toBeNull()
    const w = watch(stateDir)
    await w.check()
    w.at(5 * MIN)
    await w.check()
    const t = botTrouble(bot, NOW_READY, { seeyouraiHome: home })!
    expect(t).toMatchObject({ kind: 'input-box', since: new Date(T0).toISOString(), action: 'restart' })
    expect(t.detail).toContain('Its schedules are held')
    expect(t.detail).toContain('Claude Code 9.9.1')
    const words = troubleWords('helperbot', t, iso => iso)
    expect(words.title).toBe('Nothing is typed into it: its input box is not found')
    expect(words.lines[0]).toBe(t.detail!)
    w.show(IDLE)
    w.at(6 * MIN)
    await w.check()
    expect(botTrouble(bot, NOW_READY, { seeyouraiHome: home })).toBeNull()
  })
})

describe('a dropped schedule is told to the owner, not only logged', () => {
  test('waited over an hour: dropped, logged and told (injected clock)', async () => {
    const home = mkdtempSync('/tmp/no-box-drop-')
    const botDir = join(home, 'helperbot')
    const ctx = { botName: 'helperbot', botDir, stateDir: join(botDir, '.watchdog'), schedulesDir: join(botDir, 'schedules'), seeyouraiHome: home, tmuxSession: 'helperbot', raw: {}, childEnv: {}, botCmd: 'claude' } as never as Parameters<typeof runWaitingSchedules>[0]
    const waiting = join(home, 'providers', 'helperbot', 'waiting')
    mkdirSync(waiting, { recursive: true })
    writeFileSync(join(waiting, 'morning'), String(T0))
    writeFileSync(join(waiting, 'evening'), String(T0 + 30 * MIN))
    const logs: string[] = []
    const told: string[] = []
    const ran: string[] = []
    const run = (async (_c: unknown, name: string) => { ran.push(name); return false }) as never
    await runWaitingSchedules(ctx, async m => { logs.push(m) }, T0 + 61 * MIN, run, async m => { told.push(m) })
    expect(logs).toEqual(['schedule morning NOT delivered: the agent was busy, not running, or not at its input box, for an hour'])
    expect(told).toEqual([`⚠️ seeyourai: helperbot: ${logs[0]}`])
    expect(existsSync(join(waiting, 'morning'))).toBe(false)
    expect(ran).toEqual(['evening']) // still within its hour: tried, and waits on
    expect(existsSync(join(waiting, 'evening'))).toBe(true)
  })

  test('it says what held it back when it came due; a dropped memory pass is not the last pass, and the list says so', async () => {
    const home = mkdtempSync('/tmp/no-box-drop-')
    const botDir = join(home, 'helperbot')
    const ctx = { botName: 'helperbot', botDir, stateDir: join(botDir, '.watchdog'), schedulesDir: join(botDir, 'schedules'), seeyouraiHome: home, tmuxSession: 'helperbot', raw: {}, childEnv: {}, botCmd: 'claude' } as never as Parameters<typeof runWaitingSchedules>[0]
    const waiting = join(home, 'providers', 'helperbot', 'waiting')
    mkdirSync(waiting, { recursive: true })
    const why = 'there is unsent text in its input box'
    writeFileSync(join(waiting, 'built-in-dreaming'), JSON.stringify({ at: T0, why, prompt: 'tidy' }))
    noteDreamingPass(home, 'helperbot', T0)
    const logs: string[] = []
    await runWaitingSchedules(ctx, async m => { logs.push(m) }, T0 + 61 * MIN, (async () => false) as never, async () => {})
    expect(logs).toEqual([`schedule built-in-dreaming NOT delivered: it waited an hour, because when it was due ${why}`])
    expect(lastDreamingPass(home, 'helperbot')).toBeNull()
    const last = latestCheck(readChecks(home, 'helperbot'), 'built-in-dreaming', T0 + 62 * MIN, false)!
    expect(checkWords(last)).toBe(`not delivered: it waited an hour, because when it was due ${why}`)
  })
})

describe('the restart queue restarts a sleeping agent, as before (it has no screen to wait for)', () => {
  test('nextToRestart: asleep goes whatever its screen; awake waits for the box', () => {
    const base = { queue: ['helperbot'], restarting: false, now: 10, notBefore: 0, paneOf: () => 'asleep: waiting for a message\n' }
    expect(nextToRestart(base)).toBeNull()
    expect(nextToRestart({ ...base, asleepOf: () => false })).toBeNull()
    expect(nextToRestart({ ...base, asleepOf: () => true })).toBe('helperbot')
    expect(nextToRestart({ ...base, paneOf: () => null, asleepOf: () => true })).toBe('helperbot')
    expect(nextToRestart({ ...base, asleepOf: () => true, notBefore: 11 })).toBeNull() // the settle gap still holds
  })

  test('RestartQueue (injected clock): a sleeping one goes, an awake one at a question waits', async () => {
    let t = 1_000
    const restarted: string[] = []
    const asleep = new Set(['sleepybot'])
    const q = new RestartQueue({
      now: () => t,
      paneOf: async b => (asleep.has(b) ? null : REDRAWN),
      asleep: async b => asleep.has(b),
      restart: async b => { restarted.push(b) },
      settleMs: 1_000,
    })
    q.add('helperbot')
    q.add('sleepybot')
    expect(await q.tick()).toBe('sleepybot')
    t += 1_000
    expect(await q.tick()).toBeNull()
    expect(q.stateOf('helperbot')).toBe('waiting')
    expect(restarted).toEqual(['sleepybot'])
  })

  test('an asleep check that fails counts as awake: the screen decides, as for any other', async () => {
    const restarted: string[] = []
    const q = new RestartQueue({ now: () => 5_000, paneOf: async () => REDRAWN, asleep: async () => { throw new Error('unreadable') }, restart: async b => { restarted.push(b) } })
    q.add('helperbot')
    expect(await q.tick()).toBeNull()
    expect(restarted).toEqual([])
  })
})

// ---- End to end, against a stand-in tmux: what holds notes it, what types ends it.

let bin = ''
let screenFile = ''
let callsFile = ''
const savedPath = process.env.PATH

beforeAll(() => {
  bin = mkdtempSync('/tmp/no-box-bin-')
  screenFile = join(bin, 'screen')
  callsFile = join(bin, 'calls')
  writeFileSync(join(bin, 'tmux'), `#!/bin/sh
echo "$*" >> "${callsFile}"
case "$1" in
  capture-pane)
    for a in "$@"; do [ "$a" = "-e" ] && { cat "${screenFile}"; exit 0; }; done
    cat "${screenFile}.plain"; exit 0 ;;
  load-buffer) cat > /dev/null; exit 0 ;;
  *) exit 0 ;;
esac
`)
  chmodSync(join(bin, 'tmux'), 0o755)
  process.env.PATH = `${bin}:${savedPath}`
})
afterAll(() => {
  process.env.PATH = savedPath
})

function show(screen: string): void {
  writeFileSync(screenFile, screen)
  writeFileSync(`${screenFile}.plain`, plain(screen))
  writeFileSync(callsFile, '')
}
const typed = () => readFileSync(callsFile, 'utf8').split('\n').filter(l => /^(send-keys|paste-buffer|load-buffer)/.test(l))

function agent(extra: Record<string, string> = {}) {
  const home = mkdtempSync('/tmp/no-box-home-')
  const botDir = join(home, 'helperbot')
  const stateDir = join(botDir, '.watchdog')
  const schedulesDir = join(botDir, 'schedules')
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(schedulesDir, { recursive: true })
  writeFileSync(join(schedulesDir, 'morning.md'), '---\ncron: "0 9 * * *"\n---\nRead the notes.\n')
  return {
    botName: 'helperbot', botDir, stateDir, schedulesDir, seeyouraiHome: home, tmuxSession: 'helperbot', branch: 'main',
    raw: { IDLE_CLEAR_MINUTES: '30', ...extra }, childEnv: {}, botCmd: 'claude',
  } as never as Parameters<typeof idleClear>[0] & { stateDir: string }
}

async function idleFor(ctx: ReturnType<typeof agent>, screen: string) {
  const marker = join(ctx.botDir, '.watchdog', 'last-active')
  writeFileSync(marker, 'x')
  const hourAgo = (Date.now() - 3600_000) / 1000
  utimesSync(marker, hourAgo, hourAgo)
  show(screen)
  return idleClear(ctx, async () => {})
}

describe('who notes a hold for no input box', () => {
  test('idle-clear held at a redrawn box notes it; nothing typed', async () => {
    const ctx = agent()
    expect((await idleFor(ctx, REDRAWN)).reason).toBe('blocked')
    expect(typed()).toEqual([])
    expect(readNoBox(ctx.stateDir)?.held).toEqual(['idle-clear'])
  })

  test('a draft is a person typing, not a missing box: not noted', async () => {
    const ctx = agent()
    expect((await idleFor(ctx, CLAUDE_CODE_SCREENS.draft)).reason).toBe('draft')
    expect(readNoBox(ctx.stateDir)).toBeNull()
  })

  test('another agent tool draws no box: never noted', async () => {
    const ctx = agent({ BOT_HARNESS: 'codex' })
    ;(ctx as { harness?: string }).harness = 'codex'
    await idleFor(ctx, 'codex> ready\n')
    expect(readNoBox(ctx.stateDir)).toBeNull()
  })

  test('a schedule held at a redrawn box notes it; typed at the box, the hold ends', async () => {
    const ctx = agent()
    show(REDRAWN)
    expect(await runSchedule(ctx, 'morning', async () => {})).toBe(true)
    expect(typed()).toEqual([])
    expect(readNoBox(ctx.stateDir)?.held).toEqual(['schedules'])
    show(IDLE)
    expect(await runSchedule(ctx, 'morning', async () => {}, new Date(Date.now() - MIN))).toBe(true)
    expect(typed().at(-1)).toBe('send-keys -t =helperbot: Enter')
    expect(readNoBox(ctx.stateDir)).toBeNull()
  }, 20_000) // types into the pane for real, with its settle waits: over 4 s with nothing else running
})

describe('a schedule held for the input box is kept, not dropped', () => {
  const HOUR3 = 3 * 60 * MIN
  const waitingOf = (ctx: ReturnType<typeof agent>) => join(ctx.seeyouraiHome, 'providers', 'helperbot', 'waiting')

  test('held for hours at a redrawn box: kept, nothing told; the box back, it runs', async () => {
    const ctx = agent()
    const w = waitingOf(ctx)
    mkdirSync(w, { recursive: true })
    writeFileSync(join(w, 'morning'), String(T0))
    noteNoBox(ctx.stateDir, 'schedules', T0)
    show(REDRAWN)
    const told: string[] = []
    // The real runSchedule, a due time of T0: the box is absent, so it waits on.
    await runWaitingSchedules(ctx as never, async () => {}, T0 + HOUR3, undefined, async m => { told.push(m) })
    expect(existsSync(join(w, 'morning'))).toBe(true)
    expect(told).toEqual([])
    expect(typed()).toEqual([])
    show(IDLE)
    await runWaitingSchedules(ctx as never, async () => {}, T0 + HOUR3 + MIN, undefined, async m => { told.push(m) })
    expect(existsSync(join(w, 'morning'))).toBe(false)
    expect(told).toEqual([])
    expect(typed().at(-1)).toBe('send-keys -t =helperbot: Enter') // pasted, then submitted
    expect(readNoBox(ctx.stateDir)).toBeNull()
  }, 20_000) // types into the pane for real, with its settle waits: over 4 s with nothing else running

  test('repeat ticks of the same schedule merge into the one pending run', async () => {
    const ctx = agent()
    show(REDRAWN)
    for (let i = 0; i < 4; i++) expect(await runSchedule(ctx, 'morning', async () => {})).toBe(true)
    expect(readdirSync(waitingOf(ctx))).toEqual(['morning'])
  })

  test('a real reason still drops it: a draft is no input-box hold, so it drops after an hour', async () => {
    const ctx = agent()
    const w = waitingOf(ctx)
    mkdirSync(w, { recursive: true })
    writeFileSync(join(w, 'morning'), String(T0))
    show(CLAUDE_CODE_SCREENS.draft)
    const told: string[] = []
    await runWaitingSchedules(ctx as never, async () => {}, T0 + HOUR3, undefined, async m => { told.push(m) })
    expect(existsSync(join(w, 'morning'))).toBe(false)
    expect(told.length).toBe(1)
  })

  test('removed schedule: gone even while held (runSchedule says so)', async () => {
    const ctx = agent()
    const w = waitingOf(ctx)
    mkdirSync(w, { recursive: true })
    writeFileSync(join(w, 'gone'), String(T0))
    noteNoBox(ctx.stateDir, 'schedules', T0)
    show(REDRAWN)
    await runWaitingSchedules(ctx as never, async () => {}, T0 + MIN, undefined)
    expect(existsSync(join(w, 'gone'))).toBe(false)
  })
})

describe('no box on any agent for ten minutes: one alert', () => {
  function fleet() {
    const root = mkdtempSync('/tmp/no-box-fleet-')
    const agents = ['helperbot', 'otherbot'].map(name => ({ name, stateDir: join(root, name) }))
    let t = T0
    const alerts: { message: string; key: string }[] = []
    const run = () => checkFleetNoBox({
      runtimeDir: join(root, 'runtime'), agents, now: () => t, version: async () => '9.9.1',
      alert: async (message, key) => { alerts.push({ message, key }); return true }, log: () => {},
    })
    const hold = (stillFor: number) => {
      for (const a of agents) {
        mkdirSync(a.stateDir, { recursive: true })
        writeFileSync(join(a.stateDir, 'no-input-box.json'), JSON.stringify({ since: T0, held: ['schedules'], screen: 'x', stillSince: T0 + stillFor }))
      }
    }
    return { agents, alerts, run, hold, at: (ms: number) => { t = T0 + ms } }
  }

  test('told once, after ten still minutes, naming the version; not again; again after a box is seen', async () => {
    const f = fleet()
    f.hold(0)
    f.at(FLEET_ALERT_MS - MIN)
    expect(await f.run()).toBe('waiting')
    f.at(FLEET_ALERT_MS)
    expect(await f.run()).toBe('told')
    f.at(FLEET_ALERT_MS + 5 * MIN)
    expect(await f.run()).toBe('told-before')
    expect(f.alerts.length).toBe(1)
    expect(f.alerts[0]!.message).toContain('9.9.1')
    expect(f.alerts[0]!.message).toContain('screen may have changed')
    rmSync(join(f.agents[0]!.stateDir, 'no-input-box.json'))
    expect(await f.run()).toBe('none')
    f.hold(0)
    expect(await f.run()).toBe('told')
    expect(f.alerts.length).toBe(2)
  })

  test('a moving screen, or one agent that is fine, is not told', async () => {
    const f = fleet()
    f.hold(9 * MIN) // stillSince recent
    f.at(FLEET_ALERT_MS)
    expect(await f.run()).toBe('waiting')
    rmSync(join(f.agents[1]!.stateDir, 'no-input-box.json'))
    f.at(FLEET_ALERT_MS * 3)
    expect(await f.run()).toBe('none')
    expect(f.alerts).toEqual([])
  })
})
