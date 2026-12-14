// Sleeping agents (docs/design/sleeping-agents.md): temp folders and fakes only, no tmux, no real clock.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp.ts'
import type { BotContext } from '../src/lib/bot/config.ts'
import { SLEEP_KEY, SleepRefusedError, sleepMinutes, sleepNote, sleepRefusal } from '../src/lib/bot/sleep-rules.ts'
import { decideSleep, readSleepRecord, requestWake, sleepStateOf, writeSleepState, hasWakeRequest } from '../src/lib/bot/sleep-state.ts'
import { backgroundWork, idleSleep, readSleepWhy, wakeForAttach, markAwakeWhenReady, newsSince, noteSleepActive, pendingWake, settleExit, unstickSleeping, waitForWake, watchForSleep, SLEEPING_STALE_MS } from '../src/commands/idle-sleep.ts'
import { exitOutcome, stopLaunch } from '../src/commands/watchdog.ts'
import { classifyRoute } from '../src/lib/access/scope-policy.ts'
import { asleepRefusal } from '../src/commands/terminal-routes.ts'
import { paneShowsBackground } from '../src/lib/bot/pane-free.ts'
import { runSchedule, runWaitingSchedules, waitingCount } from '../src/commands/run-schedule.ts'
import { configSet } from '../src/commands/bots.ts'
import { wakeBot } from '../src/commands/bot-lifecycle.ts'
import { threadsDir } from '../src/commands/chat.ts'
import { goingToSleep } from '../channels/delivery-gate.ts'

const IDLE_PANE = '⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents'
const BUSY_PANE = '✻ Crunched for 2m 43s\n⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ← for ag…'
const PROMPT_PANE = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm'
const MIN = 60_000
const T0 = Date.parse('2026-01-01T12:00:00Z')
const TELEGRAM_CMD = 'claude --channels plugin:telegram@claude-plugins-official'
const quiet = async () => {}
const noWait = async () => {}

function fakeBot(raw: Record<string, string> = { [SLEEP_KEY]: '30' }, botCmd = 'claude'): BotContext {
  const home = mkdtempSync(join(tmpdir(), 'sleep-home-'))
  const botDir = join(home, 'helperbot')
  mkdirSync(join(botDir, '.watchdog'), { recursive: true })
  const schedulesDir = join(botDir, 'schedules')
  mkdirSync(schedulesDir, { recursive: true })
  const botMailDir = join(home, 'mail')
  mkdirSync(join(botMailDir, 'helperbot', 'inbox'), { recursive: true })
  return {
    seeyouraiHome: home, botDir, harnessDir: home, botName: 'helperbot', tmuxSession: 'helperbot-test-no-such-session', branch: 'main',
    botCmd, schedulesDir, memoryDir: join(botDir, 'memory'), stateDir: join(botDir, '.watchdog'), logFile: join(home, 'log'),
    telegramStateDir: join(home, 'tg'), botMailDir, gitSync: 'off', harnessAutoUpdate: 'off', restricted: false, raw, childEnv: {},
  } as BotContext
}

/** idleSleep with an idle pane, a watchdog that can sleep it, and no transcript activity. */
const idleDeps = (now: number, pane: string | null = IDLE_PANE) => ({
  now: () => now, pane: async () => pane, newestTurnMs: () => null, newestInboundMs: () => null, watcher: () => true,
  subagents: async () => 0, subagentMs: async (): Promise<number | null> => null, background: async (): Promise<string | null> => null, terminalOpen: async () => false,
})

describe('off by default', () => {
  test('no setting = off', () => {
    expect(sleepMinutes(undefined)).toBe(0)
    expect(sleepMinutes('')).toBe(0)
    expect(sleepMinutes('0')).toBe(0)
    expect(sleepMinutes('30')).toBe(30)
  })
  test('an agent with no SLEEP_AFTER_MINUTES never sleeps, however idle', async () => {
    const ctx = fakeBot({})
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0 + 99 * 60 * MIN))).toEqual({ sleep: false, reason: 'disabled' })
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
})

describe('sleeps after idle', () => {
  test('idle past the setting, pane free, nothing waiting: sleeping', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    const d = await idleSleep(ctx, quiet, {}, idleDeps(T0 + 31 * MIN))
    expect(d).toEqual({ sleep: true, activeUntil: T0 })
    expect(readSleepRecord(ctx.botDir)).toMatchObject({ state: 'sleeping', activeUntil: T0 })
    // The channel servers hold deliveries from here until the process is gone.
    expect(goingToSleep(ctx.botDir)).toBe(true)
  })
  test('not before the setting', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + 29 * MIN))).sleep).toBe(false)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
  test('the first look only starts the clock', async () => {
    const ctx = fakeBot()
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0))).toEqual({ sleep: false, reason: 'not-idle-yet' })
  })
  test('a newer turn or message counts as activity', () => {
    const base = { thresholdMs: 30 * MIN, refused: false, state: 'awake' as const, pane: IDLE_PANE, now: T0 + 40 * MIN, workWaiting: false, watcher: true }
    expect(decideSleep({ ...base, activity: [T0] }).sleep).toBe(true)
    expect(decideSleep({ ...base, activity: [T0, T0 + 20 * MIN] }).sleep).toBe(false)
  })
  test('not while mail or a schedule waits for it', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    writeFileSync(join(ctx.botMailDir, 'helperbot', 'inbox', 'mail-1.json'), '{}')
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0 + 60 * MIN))).toEqual({ sleep: false, reason: 'work-waiting' })
  })
  test('a wake asked for just as it went to sleep is used up once it is awake, and counts as activity', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    requestWake(ctx.botDir, 'woken by its owner')
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + 60 * MIN))).sleep).toBe(false)
    expect(hasWakeRequest(ctx.botDir)).toBe(false)
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + 91 * MIN))).sleep).toBe(true)
  })
  test('not with a watchdog that cannot stop it (older code)', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, {}, { ...idleDeps(T0 + 60 * MIN), watcher: () => false })).toEqual({ sleep: false, reason: 'no-watcher' })
  })
})

describe('does not sleep while busy', () => {
  test('a turn running', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0 + 60 * MIN, BUSY_PANE))).toEqual({ sleep: false, reason: 'busy' })
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
  test('a prompt open', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0 + 60 * MIN, PROMPT_PANE))).toEqual({ sleep: false, reason: 'blocked' })
  })
  test('a pane that cannot be read', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + 60 * MIN, null))).sleep).toBe(false)
  })
  test('a schedule fired this minute: busy, and the clock starts again', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, { busyNow: true }, idleDeps(T0 + 60 * MIN))).toEqual({ sleep: false, reason: 'busy' })
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + 61 * MIN))).sleep).toBe(false)
  })
  test('the watchdog calls the sleep off if work started after the tick decided', async () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0, activeUntil: T0 })
    let stopped = 0
    let alive = 3
    const r = await watchForSleep({ botDir: ctx.botDir, alive: () => alive-- > 0, pane: async () => BUSY_PANE, stop: async () => { stopped++ }, log: quiet, sleep: noWait, now: () => T0 })
    expect(r).toBe('gone')
    expect(stopped).toBe(0)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
  test('and stops it when the pane is still free', async () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0, activeUntil: T0 })
    let stopped = 0
    expect(await watchForSleep({ botDir: ctx.botDir, alive: () => true, pane: async () => IDLE_PANE, stop: async () => { stopped++ }, log: quiet, sleep: noWait })).toBe('stopped')
    expect(stopped).toBe(1)
  })
})

describe('never while it works in the background', () => {
  const idle = async (deps: Partial<ReturnType<typeof idleDeps>>, pane = IDLE_PANE) => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    return idleSleep(ctx, quiet, {}, { ...idleDeps(T0 + 60 * MIN, pane), ...deps })
  }
  test('a sub-agent running', async () => {
    expect(await idle({ subagents: async () => 1 })).toEqual({ sleep: false, reason: 'subagents' })
  })
  test('a sub-agent wrote lately: not idle yet', async () => {
    expect(await idle({ subagentMs: async () => T0 + 50 * MIN })).toEqual({ sleep: false, reason: 'not-idle-yet' })
  })
  test('a shell left running under the agent', async () => {
    expect(await idle({ background: async () => '1 background command still running (pid 12)' })).toEqual({ sleep: false, reason: 'background' })
  })
  test('the footer shows a background task', async () => {
    const pane = '⏵⏵ bypass permissions on (shift+tab to cycle) · 1 background task · ← for agents'
    expect(paneShowsBackground(pane)).toBe(true)
    expect(paneShowsBackground(IDLE_PANE)).toBe(false)
    expect(await idle({}, pane)).toEqual({ sleep: false, reason: 'background' })
  })
  test('a terminal open on its session keeps it awake', async () => {
    expect(await idle({ terminalOpen: async () => true })).toEqual({ sleep: false, reason: 'terminal-open' })
  })
  test('backgroundWork: a shell under the agent counts; its channel and MCP servers do not', () => {
    const rows = [
      { pid: 10, ppid: 1, command: 'bun seeyourai internal watchdog helperbot' },
      { pid: 11, ppid: 10, command: 'sh -c claude --channels server:web' },
      { pid: 12, ppid: 11, command: 'claude --channels server:web' },
      { pid: 13, ppid: 12, command: 'seeyourai internal channel web' },
      { pid: 14, ppid: 12, command: 'node mcp-server.js' },
    ]
    const tree = new Set(rows.map(r => r.pid))
    expect(backgroundWork(tree, rows)).toBeNull()
    const busy = [...rows, { pid: 15, ppid: 12, command: '/bin/zsh -c sleep 600' }]
    expect(backgroundWork(new Set([...tree, 15]), busy)).toContain('pid 15')
    // Not under this agent: ignored.
    expect(backgroundWork(tree, busy)).toBeNull()
  })
})

describe('the stop waits out a message that raced it', () => {
  test('anything newer than activeUntil calls the sleep off, after one poll', async () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0, activeUntil: T0 })
    let polls = 0
    let stopped = 0
    let seen = -1
    const r = await watchForSleep({
      botDir: ctx.botDir, alive: () => polls < 3, pane: async () => IDLE_PANE, stop: async () => { stopped++ }, log: quiet,
      sleep: async () => { polls++ }, news: since => { seen = since; return polls >= 1 ? 'a web chat message came in' : null },
    })
    expect(r).toBe('gone')
    expect(stopped).toBe(0)
    expect(seen).toBe(T0)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
  test('newsSince: a web line, delivered mail or waiting mail after activeUntil', () => {
    const ctx = fakeBot()
    const quietRoot = { ...ctx, provider: undefined }
    expect(newsSince(quietRoot, Date.now() - MIN)).toBeNull()
    const seenDir = join(ctx.botMailDir, 'helperbot', 'seen')
    mkdirSync(seenDir, { recursive: true })
    writeFileSync(join(seenDir, 'mail-1.json'), '{}')
    expect(newsSince(quietRoot, Date.now() - MIN)).toBe('mail came in')
    const dir = threadsDir(ctx.seeyouraiHome, 'helperbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'hi', ts: new Date().toISOString(), id: 'a' }) + '\n')
    expect(newsSince(quietRoot, Date.now() - MIN)).toBe('a web chat message came in')
  })
  test('stopLaunch ends every process of the launch before it returns', async () => {
    const live = new Set([12, 13, 14])
    const sent: string[] = []
    const table = async () => [12, 13, 14].map(pid => ({ pid, ppid: pid === 12 ? 11 : 12, pgid: 1, stat: 'S', start: 0, command: 'x' }))
    let exit!: () => void
    const exited = new Promise<void>(r => { exit = r })
    await stopLaunch({ pid: 11, exited }, quiet, {
      table,
      kill: (pid, sig) => { sent.push(`${sig}:${pid}`); if (pid === 11) exit(); if (sig === 'SIGKILL' || pid === 12 || pid === 13) live.delete(pid) },
      alive: pid => live.has(pid),
      wait: async () => {},
    })
    expect(sent.filter(x => x.startsWith('SIGTERM'))).toEqual(['SIGTERM:14', 'SIGTERM:13', 'SIGTERM:12', 'SIGTERM:11'])
    expect(sent).toContain('SIGKILL:14') // ignored SIGTERM: killed before asleep is written
    expect(live.size).toBe(0)
  })
})

describe('refused with Telegram', () => {
  test('the rule', () => {
    // Automatic (idle) sleep skips Remote Control; an explicit sleep by a person is allowed, with a note.
    expect(sleepRefusal('claude --remote-control')).toContain('Remote Control')
    expect(sleepRefusal('claude --remote-control', 'claude-code', { explicit: true })).toBeNull()
    expect(sleepNote('claude --remote-control')).toBe("The Claude app can't reach it while asleep")
    expect(sleepNote('claude')).toBeNull()
    expect(sleepRefusal(TELEGRAM_CMD, 'claude-code', { explicit: true })).toContain('Telegram')
    expect(sleepRefusal(TELEGRAM_CMD)).toContain('Telegram')
    // The built-in channel may sleep: the service polls Telegram while it does (telegram-sleep-watch).
    expect(sleepRefusal('claude --dangerously-load-development-channels server:telegram')).toBeNull()
    expect(sleepRefusal(TELEGRAM_CMD)).toContain('built-in Telegram channel')
    expect(sleepRefusal('claude')).toBeNull()
  })
  test('an agent with Telegram does not sleep, even with the setting', async () => {
    const ctx = fakeBot({ [SLEEP_KEY]: '30' }, TELEGRAM_CMD)
    noteSleepActive(ctx.botDir, T0)
    expect(await idleSleep(ctx, quiet, {}, idleDeps(T0 + 99 * MIN))).toEqual({ sleep: false, reason: 'refused' })
  })
  test('setting it is refused, for the CLI and the dashboard alike (configSet)', async () => {
    const botsDir = mkdtempSync(join(tmpdir(), 'sleep-bots-'))
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_CMD="${TELEGRAM_CMD}"\n`)
    await expect(configSet(botsDir, 'helperbot', SLEEP_KEY, '30')).rejects.toBeInstanceOf(SleepRefusedError)
    expect(readFileSync(join(botsDir, 'helperbot.env'), 'utf8')).not.toContain(SLEEP_KEY)
    // Off is always allowed.
    await configSet(botsDir, 'helperbot', SLEEP_KEY, '0')
    writeFileSync(join(botsDir, 'researchbot.env'), 'BOT_CMD="claude"\n')
    await configSet(botsDir, 'researchbot', SLEEP_KEY, '30')
    expect(readFileSync(join(botsDir, 'researchbot.env'), 'utf8')).toContain(`${SLEEP_KEY}=30`)
  })
})

describe('no crash alert on sleep', () => {
  test('an exit after being put to sleep is asleep, not a crash, however short the run', () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0, activeUntil: T0 })
    expect(exitOutcome({ botDir: ctx.botDir, ran: true, ranForMs: 1_000, fastExits: 3, crashes: 2, now: T0 })).toEqual({ asleep: true, fastExits: 0, crashes: 0 })
    expect(sleepStateOf(ctx.botDir)).toBe('asleep')
  })
  test('an exit while awake is still a crash', () => {
    const ctx = fakeBot()
    const d = exitOutcome({ botDir: ctx.botDir, ran: true, ranForMs: 1_000, fastExits: 0, crashes: 0 })
    expect(d.asleep).toBe(false)
    if (!d.asleep) expect(d.tellCrash).toBe(true)
    expect(settleExit(ctx.botDir)).toBe('exited')
  })
  test('a sleeping the watchdog never acted on goes back to awake, and its idle clock restarts', async () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0 })
    expect(await unstickSleeping(ctx, quiet, T0 + SLEEPING_STALE_MS - 1)).toBe(false)
    expect(await unstickSleeping(ctx, quiet, T0 + SLEEPING_STALE_MS)).toBe(true)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
    expect((await idleSleep(ctx, quiet, {}, idleDeps(T0 + SLEEPING_STALE_MS + 29 * MIN))).sleep).toBe(false)
  })
  test('a woken agent that exits leaves waking, and its crash is told', () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'waking', at: T0 })
    const d = exitOutcome({ botDir: ctx.botDir, ran: true, ranForMs: 1_000, fastExits: 0, crashes: 0, now: T0 })
    expect(d.asleep).toBe(false)
    if (!d.asleep) expect(d.tellCrash).toBe(true)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
})

/** Asleep since T0, nothing waiting. */
function asleepBot(): BotContext {
  const ctx = fakeBot()
  writeSleepState(ctx.botDir, { state: 'asleep', at: T0, activeUntil: T0 })
  return ctx
}

describe('each wake trigger wakes once', () => {
  test('nothing came: no reason', () => {
    expect(pendingWake(asleepBot())).toBeNull()
  })
  test('a wake request (Wake, terminal opened) is used up', () => {
    const ctx = asleepBot()
    requestWake(ctx.botDir, 'woken by its owner')
    expect(pendingWake(ctx)).toBe('woken by its owner')
    expect(pendingWake(ctx)).toBeNull()
  })
  test('mail in its inbox', () => {
    const ctx = asleepBot()
    writeFileSync(join(ctx.botMailDir, 'helperbot', 'inbox', 'mail-1.json'), '{}')
    expect(pendingWake(ctx)).toBe('1 mail came in')
  })
  test('a web chat message newer than when it went to sleep', () => {
    const ctx = asleepBot()
    const dir = threadsDir(ctx.seeyouraiHome, 'helperbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'hi', ts: new Date(T0 - MIN).toISOString(), id: 'a' }) + '\n')
    expect(pendingWake(ctx)).toBeNull() // seen before it slept
    writeFileSync(join(dir, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'hello', ts: new Date(T0 + MIN).toISOString(), id: 'b' }) + '\n', { flag: 'a' })
    expect(pendingWake(ctx)).toBe('a web chat message came in')
  })
  test('a schedule firing: parked, and a wake asked for', async () => {
    const ctx = asleepBot()
    writeFileSync(join(ctx.schedulesDir, 'daily.md'), '---\ncron: "0 9 * * *"\n---\nSay good morning.\n')
    expect(await runSchedule(ctx, 'daily', quiet)).toBe(true)
    expect(waitingCount(ctx)).toBe(1)
    expect(pendingWake(ctx)).toBe('schedule daily is due')
  })
  test('the owner pressing Wake (wakeBot)', async () => {
    const ctx = asleepBot()
    const botsDir = mkdtempSync(join(tmpdir(), 'sleep-bots-'))
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${ctx.botDir}\nBOT_CMD="claude"\n`)
    const deps = { seeyouraiHome: ctx.seeyouraiHome, botsDir, harnessDir: ctx.seeyouraiHome, hasSession: async () => true }
    expect((await wakeBot('helperbot', deps))[0]).toContain('waking')
    expect(hasWakeRequest(ctx.botDir)).toBe(true)
    writeSleepState(ctx.botDir, { state: 'awake', at: T0 })
    expect((await wakeBot('helperbot', deps))[0]).toContain('awake')
  })
  test('waitForWake returns once, with waking written', async () => {
    const ctx = asleepBot()
    let polls = 0
    const sleep = async () => { if (++polls === 3) requestWake(ctx.botDir, 'woken by its owner') }
    expect(await waitForWake(ctx, quiet, { sleep, now: () => T0 + 5 * MIN })).toBe('woken by its owner')
    expect(polls).toBe(3)
    expect(readSleepRecord(ctx.botDir)).toMatchObject({ state: 'waking', why: 'woken by its owner' })
    expect(pendingWake(ctx)).toBeNull()
  })
  test('awake once the input box is up', async () => {
    const ctx = fakeBot()
    writeSleepState(ctx.botDir, { state: 'waking', at: T0 })
    const panes = ['', '────\n❯ \n────\n  ⏵⏵ bypass permissions on']
    let i = 0
    const t = { n: T0 }
    expect(await markAwakeWhenReady({ botDir: ctx.botDir, alive: () => true, pane: async () => panes[Math.min(i++, 1)]!, sleep: noWait, now: () => (t.n += 1000), maxMs: 60_000 })).toBe(true)
    expect(sleepStateOf(ctx.botDir)).toBe('awake')
  })
})

describe('a message during sleep is delivered after wake', () => {
  test('a schedule waits while asleep and goes in once awake', async () => {
    const ctx = asleepBot()
    writeFileSync(join(ctx.schedulesDir, 'daily.md'), '---\ncron: "0 9 * * *"\n---\nSay good morning.\n')
    await runSchedule(ctx, 'daily', quiet)
    const ran: string[] = []
    const run = async (_c: BotContext, name: string) => { ran.push(name); return sleepStateOf(ctx.botDir) === 'awake' }
    // The tick does not hand waiting schedules to an asleep agent; if it did, the run says not yet.
    await runWaitingSchedules(ctx, quiet, Date.now(), run)
    expect(waitingCount(ctx)).toBe(1)
    writeSleepState(ctx.botDir, { state: 'awake', at: Date.now() })
    await runWaitingSchedules(ctx, quiet, Date.now(), run)
    expect(ran.at(-1)).toBe('daily')
    expect(waitingCount(ctx)).toBe(0)
  })
  test('mail stays in the inbox until the next launch takes it', () => {
    const ctx = asleepBot()
    const inbox = join(ctx.botMailDir, 'helperbot', 'inbox')
    writeFileSync(join(inbox, 'mail-1.json'), '{}')
    pendingWake(ctx)
    expect(readdirSync(inbox)).toEqual(['mail-1.json'])
  })
  test('channel servers hold deliveries only while going to sleep', () => {
    const ctx = fakeBot()
    expect(goingToSleep(ctx.botDir)).toBe(false)
    writeSleepState(ctx.botDir, { state: 'sleeping', at: T0 })
    expect(goingToSleep(ctx.botDir)).toBe(true)
    writeSleepState(ctx.botDir, { state: 'awake', at: T0 })
    expect(goingToSleep(ctx.botDir)).toBe(false)
    expect(existsSync(join(ctx.botDir, '.watchdog', 'idle-state.json'))).toBe(false)
  })
})

describe('owner actions while asleep', () => {
  test('Wake is a no-terminal mutation, like Start', () => {
    expect(classifyRoute('POST', '/api/bot/helperbot/wake')).toBe('no-terminal')
    expect(classifyRoute('POST', '/api/bot/helperbot/start')).toBe('no-terminal')
  })
  test('a send to an asleep agent answers 409 waking, try again', async () => {
    const r = asleepRefusal('helperbot')
    expect(r.status).toBe(409)
    expect(((await r.json()) as { reason: string }).reason).toBe('waking')
  })
})

describe('why it is not sleeping', () => {
  test('recorded for its page, logged once per change, cleared when it sleeps', async () => {
    const ctx = fakeBot()
    noteSleepActive(ctx.botDir, T0)
    const lines: string[] = []
    const log = async (l: string) => { lines.push(l) }
    const open = { ...idleDeps(T0 + 60 * MIN), terminalOpen: async () => true }
    await idleSleep(ctx, log, {}, open)
    await idleSleep(ctx, log, {}, open)
    expect(readSleepWhy(ctx.botDir)).toBe('a terminal is open on it')
    expect(lines.filter(l => l.includes('not sleeping'))).toEqual(['sleep: not sleeping, because a terminal is open on it'])
    const footer = '⏵⏵ bypass permissions on (shift+tab to cycle) · 1 background task · ← for agents'
    await idleSleep(ctx, log, {}, idleDeps(T0 + 61 * MIN, footer))
    await idleSleep(ctx, log, {}, idleDeps(T0 + 62 * MIN, footer))
    expect(lines.filter(l => l.includes('background task'))).toHaveLength(1)
    // Busy counted as activity just now, so: idle again first, then asleep, and nothing left to explain.
    expect((await idleSleep(ctx, log, {}, idleDeps(T0 + 200 * MIN))).sleep).toBe(true)
    expect(readSleepWhy(ctx.botDir)).toBeNull()
  })
})

describe('the stop never kills a reused pid', () => {
  test('a pid that is someone else\'s by the final kill is left alone', async () => {
    const live = new Set([12, 14])
    const sent: string[] = []
    let calls = 0
    const table = async () => {
      calls++
      // First look: 14 is the launch's MCP server. Second: 14 is a new, unrelated process.
      return [
        { pid: 12, ppid: 11, pgid: 1, stat: 'S', start: 1000, command: 'claude' },
        calls === 1 ? { pid: 14, ppid: 12, pgid: 1, stat: 'S', start: 1000, command: 'node mcp-server.js' } : { pid: 14, ppid: 1, pgid: 9, stat: 'S', start: 9000, command: 'something-else' },
      ]
    }
    let exit!: () => void
    const exited = new Promise<void>(r => { exit = r })
    await stopLaunch({ pid: 11, exited }, quiet, {
      table,
      kill: (pid, sig) => { sent.push(`${sig}:${pid}`); if (pid === 11) exit(); if (pid === 12) live.delete(12) },
      alive: pid => live.has(pid),
      wait: async () => {},
    })
    expect(calls).toBe(2)
    expect(sent).not.toContain('SIGKILL:14')
  })
})

describe('attach on an asleep agent', () => {
  test('asks for a wake and waits until it is awake', async () => {
    const ctx = asleepBot()
    let waits = 0
    const ok = await wakeForAttach(ctx.botDir, { wait: async () => { if (++waits === 2) writeSleepState(ctx.botDir, { state: 'awake', at: T0 }) } })
    expect(ok).toBe(true)
    expect(hasWakeRequest(ctx.botDir)).toBe(true)
  })
  test('gives up when it does not wake', async () => {
    const ctx = asleepBot()
    expect(await wakeForAttach(ctx.botDir, { maxMs: 3000, wait: async () => {} })).toBe(false)
  })
})
