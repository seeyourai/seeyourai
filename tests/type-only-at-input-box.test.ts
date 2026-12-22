// Every place that types into an agent's pane types only at Claude Code's empty input box, so a
// question in words nobody here knows is never answered by our Enter, and someone's draft is never
// joined. Row 1 of docs/design/claude-code-dependencies.md.
//
// The deciders (idle-clear, restart after an update, the restart queue, the dashboard's slash
// commands) are run over every recorded screen. The places that type for themselves (idle-clear,
// an unfollowed schedule, the git-reconcile prompt) are run end to end against a stand-in `tmux`
// on PATH that shows a recorded screen and writes down every command it gets: no real tmux.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { paneFree, paneTypable } from '../src/screen/pane-free.ts'
import { decideClear, idleClear } from '../src/session/idle-clear.ts'
import { decideRestart, restartPendingStep, askToRestart } from '../src/session/restart-after-update.ts'
import { nextToRestart } from '../src/session/restart-queue.ts'
import { decideSend } from '../src/screen/send-command.ts'
import { runSchedule, runWaitingSchedules } from '../src/schedules/run.ts'
import { providerStateDir } from '../src/screen/session-notes.ts'
import { checkNoInputBox, noteNoBox, NO_BOX_ALERT_MS } from '../src/screen/no-input-box.ts'
import { reconcileCheck } from '../src/session/reconcile-check.ts'
import { CLAUDE_CODE_SCREENS, type ScreenName } from './fixtures/claude-code-screens.ts'
import { mkdtempSync } from './tmp'
import { realInstanceTmux } from '../src/instances/instance-tmux.ts'

const plain = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, '')
const RULE = `\x1b[38;5;244m${'─'.repeat(72)}\x1b[39m`

/** A question in words no reader knows, drawn between two rules like the box itself. */
const MADE_UP = [
  '⏺ Write(notes/plan.md)',
  '',
  RULE,
  ' Replace notes/plan.md with the new plan?',
  '   ▸ Replace it',
  '     Keep the old one',
  RULE,
  ' ↑↓ pick · ⏎ ok',
  '',
].join('\n')

const S: Record<string, string> = { ...CLAUDE_CODE_SCREENS, madeUp: MADE_UP }
type Name = ScreenName | 'madeUp'

/** No input box at all: a question, known or not, or a launch screen. */
const NO_BOX: Name[] = ['toolPermission', 'trust', 'devChannels', 'mcpApproval', 'bypass', 'login', 'theme', 'browserConnect', 'unknownDialog', 'madeUp']
/** Someone's unsent words in the box. */
const DRAFT: Name[] = ['draft', 'pasted']

const HOUR = 3600_000

test('the made-up question is one the known wordings miss: before this change it read as free', () => {
  expect(paneFree(plain(MADE_UP))).toBe('free')
  expect(paneFree(plain(CLAUDE_CODE_SCREENS.unknownDialog))).toBe('free')
  expect(paneTypable(MADE_UP)).toBe('blocked')
})

describe('the deciders say no on every screen without an empty input box', () => {
  for (const name of [...NO_BOX, ...DRAFT]) {
    test(name, () => {
      const pane = S[name]!
      expect(decideClear({ pane, idleMs: 99 * HOUR, thresholdMs: HOUR }).clear).toBe(false)
      expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, pane, 3 * HOUR)).not.toBe('restart')
      expect(nextToRestart({ queue: ['helperbot'], restarting: false, now: 10, notBefore: 0, paneOf: () => pane })).toBe(null)
      expect(decideSend({ raw: '/clear', pane, running: true }).send).toBe(false)
      expect(decideSend({ raw: '/clear', pane, running: true, whenBusy: 'refuse' }).send).toBe(false)
    })
  }

  test('their reasons: a missing box is "blocked", a draft is "draft"', () => {
    expect(decideClear({ pane: MADE_UP, idleMs: 99 * HOUR, thresholdMs: HOUR }).reason).toBe('blocked')
    expect(decideClear({ pane: S.draft!, idleMs: 99 * HOUR, thresholdMs: HOUR }).reason).toBe('draft')
    expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, MADE_UP, 3 * HOUR)).toBe('blocked')
    expect(decideSend({ raw: '/clear', pane: MADE_UP, running: true })).toMatchObject({ send: false, reason: 'blocked' })
    expect(decideSend({ raw: '/clear', pane: S.draft!, running: true })).toMatchObject({ send: false, reason: 'draft' })
  })

  test('a question known by its words still refuses, even with the box on screen (the survey)', () => {
    const pane = S.feedback!
    expect(decideClear({ pane, idleMs: 99 * HOUR, thresholdMs: HOUR }).reason).toBe('blocked')
    expect(decideSend({ raw: '/clear', pane, running: true }).send).toBe(false)
  })

  test('a restart held at a question still gives up after 6 hours, as a busy one does', () => {
    expect(decideRestart({ version: 'v2', askedAt: 0 }, MADE_UP, 6 * HOUR)).toBe('give-up')
  })
})

describe('at the empty input box each decides as before', () => {
  test('idle: clear, restart, restart from the queue, send', () => {
    const pane = S.idle!
    expect(decideClear({ pane, idleMs: 2 * HOUR, thresholdMs: HOUR })).toEqual({ clear: true, reason: 'idle', action: 'clear' })
    expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, pane, 60_000)).toBe('restart')
    expect(decideRestart({ version: 'v2', askedAt: 0 }, pane, 60_000)).toBe('wait-not-ready')
    expect(nextToRestart({ queue: ['helperbot'], restarting: false, now: 10, notBefore: 0, paneOf: () => pane })).toBe('helperbot')
    expect(decideSend({ raw: 'clear', pane, running: true })).toEqual({ send: true, text: '/clear', queued: false })
  })

  test('on a turn: idle-clear and the restarts wait; a slash command is queued, or refused when asked to', () => {
    for (const pane of [S.busy!, S.busyFooter!]) {
      expect(decideClear({ pane, idleMs: 2 * HOUR, thresholdMs: HOUR }).reason).toBe('busy')
      expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, pane, 60_000)).toBe('busy')
      expect(nextToRestart({ queue: ['helperbot'], restarting: false, now: 10, notBefore: 0, paneOf: () => pane })).toBe(null)
      expect(decideSend({ raw: '/compact', pane, running: true })).toEqual({ send: true, text: '/compact', queued: true })
      expect(decideSend({ raw: '/compact', pane, running: true, whenBusy: 'refuse' })).toMatchObject({ send: false, reason: 'busy' })
    }
  })

  test('background work still holds a restart', () => {
    expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, S.background!, 60_000)).toBe('busy')
  })

  test('another agent tool draws no box: its pane is read by the known wordings, as before', () => {
    const other = 'grok> ready\n'
    expect(decideClear({ pane: other, idleMs: 2 * HOUR, thresholdMs: HOUR, claudeCode: false }).clear).toBe(true)
    expect(decideClear({ pane: other, idleMs: 2 * HOUR, thresholdMs: HOUR }).reason).toBe('blocked')
    expect(decideRestart({ version: 'v2', askedAt: 0, readyAt: 1 }, other, 60_000, false, false)).toBe('restart')
    expect(nextToRestart({ queue: ['helperbot'], restarting: false, now: 10, notBefore: 0, paneOf: () => other, claudeCodeOf: () => false })).toBe('helperbot')
    expect(decideSend({ raw: '/clear', pane: other, running: true, claudeCode: false }).send).toBe(true)
  })
})

// ---- End to end, against a stand-in tmux.

let bin = ''
let screenFile = ''
let callsFile = ''
const savedPath = process.env.PATH

beforeAll(() => {
  bin = mkdtempSync('/tmp/type-gate-bin-')
  screenFile = join(bin, 'screen')
  callsFile = join(bin, 'calls')
  // `capture-pane -e` shows the screen with its colours, without -e as plain text.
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
/** What was typed into the pane: keys, a paste, or Enter. */
const typed = () => readFileSync(callsFile, 'utf8').split('\n').filter(l => /^(send-keys|paste-buffer|load-buffer)/.test(l))

function agent(extra: Record<string, string> = {}) {
  const home = mkdtempSync('/tmp/type-gate-home-')
  const botDir = join(home, 'helperbot')
  const stateDir = join(botDir, '.watchdog')
  const schedulesDir = join(botDir, 'schedules')
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(schedulesDir, { recursive: true })
  writeFileSync(join(schedulesDir, 'morning.md'), '---\ncron: "0 9 * * *"\n---\nRead the notes.\n')
  return {
    botName: 'helperbot', botDir, stateDir, schedulesDir, seeyouraiHome: home, tmuxSession: 'helperbot', branch: 'main',
    raw: { IDLE_CLEAR_MINUTES: '30', ...extra }, childEnv: {}, botCmd: 'claude',
  } as never as Parameters<typeof idleClear>[0]
}

/** idle-clear with a marker an hour old: idle long enough to clear. */
async function clearOn(screen: string) {
  const ctx = agent()
  const marker = join(ctx.botDir, '.watchdog', 'last-active')
  writeFileSync(marker, 'x')
  const hourAgo = (Date.now() - HOUR) / 1000
  utimesSync(marker, hourAgo, hourAgo)
  const logs: string[] = []
  show(screen)
  const d = await idleClear(ctx, async m => { logs.push(m) })
  return { d, logs, ctx, typed: typed() }
}

describe('idle-clear types nothing unless the empty box is there', () => {
  for (const name of [...NO_BOX, ...DRAFT, 'feedback' as Name]) {
    test(name, async () => {
      const r = await clearOn(S[name]!)
      expect(r.typed).toEqual([])
      expect(r.d.clear).toBe(false)
    })
  }

  test('a question it does not know is logged once, not every minute', async () => {
    const r = await clearOn(MADE_UP)
    expect(r.logs.filter(l => l.includes('not at its input box'))).toHaveLength(1)
    const again: string[] = []
    await idleClear(r.ctx, async m => { again.push(m) })
    expect(again).toEqual([])
    expect(typed()).toEqual([])
  })

  test('idle at the empty box: /clear and Enter, as before', async () => {
    const r = await clearOn(S.idle!)
    expect(r.d).toMatchObject({ clear: true, action: 'clear' })
    expect(r.typed).toEqual(['send-keys -t =helperbot: -l /clear', 'send-keys -t =helperbot: Enter'])
  })
})

describe('an unfollowed schedule is typed only at the empty box, and waits otherwise', () => {
  // No .env path: its runs are not followed, so it is typed straight in.
  const ctxFor = () => agent()
  for (const name of [...NO_BOX, ...DRAFT]) {
    test(name, async () => {
      const ctx = ctxFor()
      const logs: string[] = []
      show(S[name]!)
      expect(await runSchedule(ctx, 'morning', async m => { logs.push(m) })).toBe(true)
      expect(typed()).toEqual([])
      expect(logs.some(l => l.startsWith('schedule morning waits:'))).toBe(true)
      // It waits to be handed over at a later tick, still not typed while the box is away.
      expect(existsSync(join((ctx as { seeyouraiHome: string }).seeyouraiHome, 'providers', 'helperbot', 'waiting', 'morning'))).toBe(true)
      expect(await runSchedule(ctx, 'morning', async m => { logs.push(m) }, new Date(Date.now() - 60_000))).toBe(false)
      expect(typed()).toEqual([])
    })
  }

  // The stand-in's screen never shows the paste, so each run waits out its real looks at the box (about 2 s).
  for (const [where, screen] of [['at the empty box', S.idle!], ['on a turn (Claude Code queues it)', S.busy!]] as const) {
    test(`${where}: typed as before`, async () => {
      show(screen)
      expect(await runSchedule(ctxFor(), 'morning', async () => {})).toBe(true)
      expect(typed().some(l => l.startsWith('paste-buffer'))).toBe(true)
      expect(typed().at(-1)).toBe('send-keys -t =helperbot: Enter')
    }, 20_000)
  }
})

describe('the git-reconcile prompt is typed only at the empty box', () => {
  const flagged = () => {
    const ctx = agent()
    writeFileSync(join((ctx as { stateDir: string }).stateDir, 'RECONCILE_NEEDED'), 'x')
    return ctx
  }
  const inProgress = (ctx: unknown) => existsSync(join((ctx as { stateDir: string }).stateDir, 'RECONCILE_INPROGRESS'))

  for (const name of [...NO_BOX, ...DRAFT]) {
    test(name, async () => {
      const ctx = flagged()
      show(S[name]!)
      await reconcileCheck(ctx, async () => {})
      expect(typed()).toEqual([])
      expect(inProgress(ctx)).toBe(false) // so the next tick looks again, not 15 minutes later
    })
  }

  test('held: logged once; then typed as before once the box is back', async () => {
    const ctx = flagged()
    const logs: string[] = []
    show(MADE_UP)
    await reconcileCheck(ctx, async m => { logs.push(m) })
    show(MADE_UP)
    await reconcileCheck(ctx, async m => { logs.push(m) })
    expect(logs.filter(l => l.includes('held'))).toHaveLength(1)
    show(S.idle!)
    await reconcileCheck(ctx, async m => { logs.push(m) })
    expect(typed()).toHaveLength(2)
    expect(typed()[0]).toStartWith('send-keys -t =helperbot: -l [git-reconcile]')
    expect(inProgress(ctx)).toBe(true)
  })
})

describe('restart after an update, through its step', () => {
  test('held at a question it does not know: logged once, not restarted; restarted when the box is back', async () => {
    const stateDir = mkdtempSync('/tmp/type-gate-rau-')
    await askToRestart(stateDir, 'v2', 0, async () => true)
    const logs: string[] = []
    const restarts: number[] = []
    let pane = MADE_UP
    const deps = { stateDir, now: () => 3 * HOUR, pane: async () => pane, restart: async () => { restarts.push(1) }, log: (m: string) => { logs.push(m) } }
    expect(await restartPendingStep(deps)).toBe('blocked')
    expect(await restartPendingStep(deps)).toBe('blocked')
    expect(logs.filter(l => l.includes('held'))).toHaveLength(1)
    expect(restarts).toEqual([])
    pane = S.idle!
    expect(await restartPendingStep(deps)).toBe('restart')
    expect(restarts).toEqual([1])
  })
})

describe('a clone is free only at the input box (its kickoff, held queue and typed messages use this)', () => {
  test('an unknown menu is not free, the empty box is, a draft is not', async () => {
    show(MADE_UP)
    expect(await realInstanceTmux.free!('helperbot-clone')).toBe(false)
    show(S.draft!)
    expect(await realInstanceTmux.free!('helperbot-clone')).toBe(false)
    show(S.idle!)
    expect(await realInstanceTmux.free!('helperbot-clone')).toBe(true)
  })
})

describe('schedules dropped after an hour', () => {
  test('several in one pass are one alert that says how many', async () => {
    const ctx = agent()
    const alerts: string[] = []
    const where = join(providerStateDir(ctx.seeyouraiHome, ctx.botName), 'waiting')
    mkdirSync(where, { recursive: true })
    for (const n of ['a', 'b', 'c']) writeFileSync(join(where, n), String(Date.now() - 5 * HOUR))
    await runWaitingSchedules(ctx, async () => {}, Date.now(), (async () => true) as never, async m => { alerts.push(m) })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain('3 schedules NOT delivered')
  })
})

describe('the told marker', () => {
  test('is cleared when the box is found again, so a later hold on the same version tells again', async () => {
    const stateDir = mkdtempSync('/tmp/type-gate-told-')
    let now = 0
    const alerts: string[] = []
    const d = { stateDir, bot: 'helperbot', now: () => now, screen: async () => MADE_UP, version: async () => '9.9.9', alert: async (m: string) => { alerts.push(m); return true }, log: () => {} }
    const hold = async () => {
      noteNoBox(stateDir, 'schedules', now)
      await checkNoInputBox(d)
      now += NO_BOX_ALERT_MS + 1
      await checkNoInputBox(d)
      now += NO_BOX_ALERT_MS + 1
      return checkNoInputBox(d)
    }
    await hold()
    expect(alerts).toHaveLength(1)
    d.screen = async () => S.idle!
    expect(await checkNoInputBox(d)).toBe('box-back')
    d.screen = async () => MADE_UP
    await hold()
    expect(alerts).toHaveLength(2)
  })
})
