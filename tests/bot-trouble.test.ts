// The help banner on a broken bot's page: what is wrong, how often it restarted and since when,
// the last error, and what may not have reached it. Read from what the harness keeps (the
// watchdog's log, its channel give-up latch, the mail folders), with a fixed clock.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastErrorIn, promptWords, restartsIn, shortQuote, troubleOf, troubleWords, type BotTrouble, type TroubleInput } from '../src/session/trouble-words.ts'
import { botTrouble } from '../src/session/trouble.ts'
import { mailboxIn } from '../src/mail/mailbox.ts'
import { botAdminRoutes } from '../src/commands/bot-admin-routes.ts'
import { timestamp } from '../src/lib/core/log.ts'
import type { BotNow } from '../src/session/ready.ts'
import type { DeclaredBot } from '../src/agents/declared.ts'
import { mkdtempSync } from './tmp'

const MIN = 60_000
/** The fixed "now" of every test: a local time, as the watchdog's log is. */
const NOW = new Date(2026, 11, 5, 9, 0, 0).getTime()
const at = (ago: number) => timestamp(new Date(NOW - ago))
const log = (...lines: [number, string][]) => lines.map(([ago, text]) => `[${at(ago)}] ${text}`).join('\n') + '\n'
const iso = (ago: number) => new Date(NOW - ago).toISOString()
/** The times as the page would write them, but fixed. */
const clock = (s: string) => `@${new Date(s).getHours()}:${String(new Date(s).getMinutes()).padStart(2, '0')}`

/** A crash loop: five fast exits, backing off, as runWatchdogLoop writes them. */
const CRASHING = log(
  [40 * MIN, 'launching: claude --channels plugin:telegram@claude-plugins-official'],
  [39 * MIN, 'agent exited with code 0'],
  [32 * MIN, 'launching: claude'],
  [31 * MIN, 'agent exited with code 1'],
  [31 * MIN, 'agent exited after 2.1s (fast exit #1) — backing off 2s before relaunch'],
  [30 * MIN, 'agent exited with code 1'],
  [30 * MIN, 'agent exited after 2.0s (fast exit #2) — backing off 4s before relaunch'],
  [28 * MIN, 'agent exited with code 1'],
  [28 * MIN, 'agent exited after 1.9s (fast exit #3) — backing off 8s before relaunch'],
  [20 * MIN, 'agent exited with code 1'],
  [20 * MIN, 'agent exited after 2.2s (fast exit #4) — backing off 16s before relaunch'],
  [2 * MIN, 'agent exited with code 1'],
  [2 * MIN, 'agent exited after 2.0s (fast exit #5) — backing off 32s before relaunch'],
)

const input = (over: Partial<TroubleInput> = {}): TroubleInput => ({
  verdict: { state: 'stuck', stuck: 'exits', channels: [{ name: 'telegram', health: 'not-connected' }, { name: 'mail', health: 'not-connected' }] },
  log: CRASHING, sessionStartedMs: NOW - 60 * MIN, deadMailMs: [], waitingMail: 0,
  ...over,
})

test('plan limit help keeps the readiness detail and points to Usage', () => {
  const detail = 'Out of its Claude plan until 3:00 PM.'
  const fix = { text: 'This clears on its own. See Usage for plan limits.' }
  const t = troubleOf(input({ verdict: { state: 'stuck', stuck: 'usage-limit', detail, channels: [], fix } }))!
  expect(t.action).toBe('usage')
  expect(troubleWords('helperbot', t, clock)).toEqual({
    title: 'Claude plan limit reached', lines: [detail, fix.text], button: 'View usage',
  })
})

describe('restarts, and since when', () => {
  test('a crash loop counts its fast-exit streak from its first crash, not every exit in the log', () => {
    expect(restartsIn(CRASHING)).toEqual({ count: 5, sinceMs: NOW - 31 * MIN })
  })
  test('a streak an agent then ran past is over: it counts exits instead', () => {
    const over = CRASHING + log([MIN / 2, 'agent exited with code 143'])
    expect(restartsIn(over)).toEqual({ count: 7, sinceMs: NOW - 39 * MIN })
  })
  test('only the newest streak counts, when the log holds two', () => {
    const two = log(
      [50 * MIN, 'agent exited after 1s (fast exit #1) — backing off 2s'],
      [49 * MIN, 'agent exited after 1s (fast exit #2) — backing off 4s'],
      [10 * MIN, 'agent exited with code 1'],
      [10 * MIN, 'agent exited after 1s (fast exit #1) — backing off 2s'],
      [9 * MIN, 'agent exited with code 1'],
      [9 * MIN, 'agent exited after 1s (fast exit #2) — backing off 4s'],
    )
    expect(restartsIn(two)).toEqual({ count: 2, sinceMs: NOW - 10 * MIN })
  })
  test('a log cut short (its tail) starts the streak where the log starts', () => {
    const cut = log([5 * MIN, 'agent exited after 1s (fast exit #7) — backing off 60s'], [4 * MIN, 'agent exited after 1s (fast exit #8) — backing off 60s'])
    expect(restartsIn(cut)).toEqual({ count: 8, sinceMs: NOW - 5 * MIN })
  })
  test("a channel that would not start counts the watchdog's channel restarts", () => {
    const ch = log(
      [47 * MIN, 'channel check: telegram@claude-plugins-official never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.'],
      [46 * MIN, 'agent exited with code 143'],
      [40 * MIN, 'channel check: telegram@claude-plugins-official never spawned (attempt 2) — letting the launch settle for 300s'],
      [39 * MIN, 'agent exited with code 143'],
      [30 * MIN, 'channel check: telegram@claude-plugins-official never spawned (attempt 3) — letting'],
    )
    expect(restartsIn(ch)).toEqual({ count: 3, sinceMs: NOW - 47 * MIN })
  })
  test('nothing restarted: none', () => {
    expect(restartsIn(log([5 * MIN, 'launching: claude']))).toBeNull()
    expect(restartsIn('')).toBeNull()
  })
})

describe('the last error', () => {
  test('what it left on its screen, when the watchdog wrote it after the exit code', () => {
    const said = log([MIN, 'agent exited with code 1 — on its screen: "Error: unknown option \'--chanels\'"'])
    expect(lastErrorIn(said)).toBe("Error: unknown option '--chanels'")
  })
  test("else the newest line that reads as an error, not the harness's own narration", () => {
    const l = log(
      [9 * MIN, 'auto_accept: failed: no pane'],
      [8 * MIN, 'provider ollama: could not reach http://127.0.0.1:11434'],
      [7 * MIN, 'web channel: could not report the stuck message: EACCES: permission denied'],
      [6 * MIN, 'channel check: telegram FAILED TO SPAWN — GIVING UP on channel restarts.'],
      [5 * MIN, 'launching: claude --debug-file /tmp/error.log'],
      [MIN, 'agent exited with code 1'],
    )
    expect(lastErrorIn(l)).toBe('web channel: could not report the stuck message: EACCES: permission denied')
  })
  test('never a piece of the launch command, even wrapped; the real error beside it stays', () => {
    const wrapped = log([MIN, 'agent exited with code 1 — on its screen: "ocompact 500000 (cwd=/work/demo) / claude --resume abc123 --channels x"'])
    expect(lastErrorIn(wrapped)).toBe('exited with code 1')
    const both = log([MIN, 'agent exited with code 1 — on its screen: "Error: unknown option \'--chanels\' / claude --resume abc123"'])
    expect(lastErrorIn(both)).toBe("Error: unknown option '--chanels'")
    const names = log([MIN, 'agent exited with code 1 — on its screen: "error: unknown option \'--model\' / claude --resume abc123"'])
    expect(lastErrorIn(names)).toBe("error: unknown option '--model'") // a real error that names a launch flag
  })
  test('else the exit code', () => {
    expect(lastErrorIn(CRASHING)).toBe('exited with code 1')
    expect(lastErrorIn(log([MIN, 'launching: claude']))).toBeUndefined()
    // Ended by the watchdog, to restart it: no error of its own.
    expect(lastErrorIn(log([MIN, 'agent exited with code 143']))).toBeUndefined()
  })
  test('not its screen when the watchdog ended it: that is only its own launch command', () => {
    const restarted = log([MIN, 'agent exited with code 143 — on its screen: …claude --remote-control --dangerously-load-development-channels server:mail'])
    expect(lastErrorIn(restarted)).toBeUndefined()
  })
  test('short enough for a phone, and nothing secret in it', () => {
    const long = `fatal: ${'x'.repeat(300)}`
    expect(shortQuote(long)).toHaveLength(120)
    expect(shortQuote(long).endsWith('…')).toBe(true)
    expect(shortQuote('Error: bad token 123456789:AAHexampleExampleExampleExample00 at https://u:pw@example.com/x')).toBe('Error: bad token *** at https://***@example.com/x')
    expect(shortQuote('a\n  b\tc')).toBe('a b c')
  })
})

describe('what is wrong', () => {
  test('a ready bot, or one starting for the first time: nothing', () => {
    expect(troubleOf(input({ verdict: { state: 'ready', channels: [] } }))).toBeNull()
    expect(troubleOf(input({ verdict: { state: 'starting', channels: [] }, log: log([MIN, 'launching: claude']) }))).toBeNull()
  })
  test('crash-looping: from the verdict, and between two crashes too, when it reads as starting', () => {
    const t = troubleOf(input())!
    expect(t).toMatchObject({ kind: 'crash-loop', restarts: { count: 5, since: iso(31 * MIN) }, lastError: 'exited with code 1', action: 'restart', since: iso(31 * MIN) })
    expect(troubleOf(input({ verdict: { state: 'starting', channels: [] } }))).toMatchObject({ kind: 'crash-loop' })
  })
  test('only waiting on a question: no last error, even with an old exit in the log', () => {
    const l = log([20 * MIN, 'agent exited with code 1 — on its screen: "Error: boom"'], [5 * MIN, 'launching: claude'])
    const t = troubleOf(input({ verdict: { state: 'stuck', stuck: 'prompt', fix: { text: 'Open its terminal and answer it.' }, channels: [] }, log: l }))!
    expect(t.kind).toBe('stuck')
    expect(t.lastError).toBeUndefined()
    expect(words(t).lines.join(' ')).not.toContain('Last error')
    const slow = troubleOf(input({ verdict: { state: 'stuck', stuck: 'slow', channels: [] }, log: l }))!
    expect(slow.lastError).toBe('Error: boom') // no question here: the error may say why
  })
  test('not signed in: what to do, which a restart does not do', () => {
    const fix = { text: 'Open its terminal, type /login and follow it, then restart the bot.', command: 'seeyourai bot attach helperbot' }
    const t = troubleOf(input({ verdict: { state: 'stuck', stuck: 'login', fix, channels: [{ name: 'telegram', health: 'not-connected' }] }, log: log([50 * MIN, 'launching: claude']) }))!
    expect(t).toMatchObject({ kind: 'login', fix, down: ['telegram'], since: iso(60 * MIN), action: 'restart' })
    expect(t.restarts).toBeUndefined()
    expect(t.lastError).toBeUndefined()
  })
  test("a channel down: since its first channel restart, else since the watchdog gave up on it", () => {
    const l = log(
      [47 * MIN, 'channel check: telegram@x never spawned (attempt 1) — letting the launch settle'],
      [40 * MIN, 'channel check: telegram@x never spawned (attempt 2) — letting the launch settle'],
    )
    const verdict = { state: 'stuck' as const, stuck: 'channels', fix: { text: 'Restart it.' }, channels: [{ name: 'telegram', health: 'not-connected' }, { name: 'web', health: 'connected' }] }
    const t = troubleOf(input({ verdict, log: l, channelGaveUpMs: NOW - 30 * MIN }))!
    expect(t).toMatchObject({ kind: 'channel', down: ['telegram'], restarts: { count: 2, since: iso(47 * MIN) }, since: iso(47 * MIN) })
    // A restart is what fixes it, so the verdict's fix is not passed on.
    expect(t.fix).toBeUndefined()
    // Its restarts gone from the log's end: since the give-up.
    expect(troubleOf(input({ verdict, log: '', channelGaveUpMs: NOW - 30 * MIN }))!.since).toBe(iso(30 * MIN))
  })
  test('stopped: since its last exit, else since the log was last written; the button is Start', () => {
    const verdict = { state: 'stopped' as const, channels: [{ name: 'telegram', health: 'not-connected' }] }
    const l = log([90 * MIN, 'agent exited with code 143'], [89 * MIN, 'watchdog received SIGTERM/SIGINT, exiting'])
    expect(troubleOf(input({ verdict, log: l, sessionStartedMs: null }))).toMatchObject({ kind: 'stopped', since: iso(89 * MIN), action: 'start', down: ['telegram'] })
    expect(troubleOf(input({ verdict, log: '', sessionStartedMs: null, logWrittenMs: NOW - 3 * 60 * MIN }))).toMatchObject({ since: iso(3 * 60 * MIN) })
    expect(troubleOf(input({ verdict, log: l, sessionStartedMs: null }))!.restarts).toBeUndefined()
  })
  test('Claude Code missing, and stuck on a question', () => {
    const fix = { text: 'Install Claude Code, then start the bot again.', command: 'curl -fsSL https://claude.ai/install.sh | bash' }
    expect(troubleOf(input({ verdict: { state: 'stopped', stuck: 'claude-missing', fix, channels: [] }, sessionStartedMs: null }))).toMatchObject({ kind: 'missing', fix, action: 'restart' })
    expect(troubleOf(input({ verdict: { state: 'stuck', stuck: 'trust', fix: { text: 'Open its terminal and choose "Yes".' }, channels: [] }, log: '' }))).toMatchObject({ kind: 'stuck', fix: { text: 'Open its terminal and choose "Yes".' } })
  })
  test('mail: what failed since it went wrong (not before), and what waits', () => {
    const t = troubleOf(input({ deadMailMs: [NOW - 2 * 60 * MIN, NOW - 20 * MIN, NOW - MIN], waitingMail: 3 }))!
    expect(t).toMatchObject({ deadMail: 2, waitingMail: 3 })
  })
})

const words = (t: BotTrouble) => troubleWords('helperbot', t, clock)
const at9 = (ago: number) => clock(iso(ago))

describe('in plain words', () => {
  test('crash-looping', () => {
    expect(words(troubleOf(input({ deadMailMs: [NOW - MIN], waitingMail: 1 }))!)).toEqual({
      title: 'It keeps crashing',
      lines: [
        `It restarted 5 times since ${at9(31 * MIN)} and keeps stopping.`,
        'Last error: “exited with code 1”',
        `Telegram messages sent to it since ${at9(31 * MIN)} may not have reached it.`,
        '1 letter from other agents was not delivered.',
        '1 letter is waiting, and will reach it once it is back.',
      ],
      button: 'Restart helperbot',
    })
  })
  test('not signed in', () => {
    const fix = { text: 'Open its terminal, type /login and follow it, then restart the bot.' }
    const w = words(troubleOf(input({ verdict: { state: 'stuck', stuck: 'login', fix, channels: [] }, log: '' }))!)
    expect(w).toEqual({ title: 'It is not signed in to Claude', lines: [fix.text], button: 'Restart helperbot' })
  })
  test('a channel: its name, still not connected, once', () => {
    const t: BotTrouble = { kind: 'channel', down: ['telegram'], restarts: { count: 1, since: iso(20 * MIN) }, since: iso(20 * MIN), deadMail: 0, waitingMail: 0, action: 'restart' }
    expect(words(t)).toEqual({
      title: 'Telegram is not connected',
      lines: [`It restarted once since ${at9(20 * MIN)} and is still not connected.`, `Telegram messages sent to it since ${at9(20 * MIN)} may not have reached it.`],
      button: 'Restart helperbot',
    })
    // Mail and Chat wait for it, so they are named but not called lost.
    expect(words({ ...t, down: ['mail', 'web'], restarts: undefined }).title).toBe('Mail and Chat are not connected')
    expect(words({ ...t, down: ['mail', 'web'], restarts: undefined }).lines).toEqual([])
  })
  test('stopped', () => {
    const t: BotTrouble = { kind: 'stopped', down: [], since: iso(90 * MIN), deadMail: 0, waitingMail: 2, action: 'start' }
    expect(words(t)).toEqual({ title: 'It is stopped', lines: [`It stopped at ${at9(90 * MIN)}.`, '2 letters are waiting, and will reach it once it is back.'], button: 'Start helperbot' })
  })
})

describe('read from the harness, never whole', () => {
  let root: string
  let home: string
  let dir: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-trouble-')))
    home = join(root, '.seeyourai')
    dir = join(root, 'helperbot')
    for (const d of [join(dir, '.watchdog'), join(home, 'bots'), join(home, 'mail', 'helperbot', 'failed'), join(home, 'mail', 'helperbot', 'inbox')]) mkdirSync(d, { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD='claude --channels plugin:telegram@claude-plugins-official'\n`)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const bot = (): DeclaredBot => ({ name: 'helperbot', envPath: join(home, 'bots', 'helperbot.env'), dir, session: 'helperbot', botCmd: 'claude', raw: {}, provisioned: false })
  const mail = (sub: string, name: string, ago?: number) => {
    const f = join(home, 'mail', 'helperbot', sub, name)
    writeFileSync(f, '{}')
    if (ago !== undefined) utimesSync(f, new Date(NOW - ago), new Date(NOW - ago))
  }

  test('dead letters: the time in the name, else the file\'s; a duplicate is not lost', () => {
    mail('failed', `${NOW - 5 * MIN}-a1b2c3d4.json`)
    mail('failed', 'e5f6a7b8.json', 3 * MIN)
    mail('failed', `${NOW - MIN}-a1b2c3d4.dup.json`)
    mail('failed', '.tmp.json')
    expect(mailboxIn(join(home, 'mail', 'helperbot')).failedAt().sort()).toEqual([NOW - 5 * MIN, Math.floor((NOW - 3 * MIN) / 1000) * 1000].sort())
    expect(mailboxIn(join(root, 'none')).failedAt()).toEqual([])
  })

  test('only the end of a long log is read, and only since its session started', () => {
    // 200 KB of old lines in front: an exit there is before the session and outside the tail.
    writeFileSync(join(dir, '.watchdog', 'harness.log'), log([120 * MIN, 'agent exited with code 9']) + `[${at(119 * MIN)}] ${'old line '.repeat(20)}\n`.repeat(1200) + CRASHING)
    writeFileSync(join(dir, '.watchdog', 'channel_giveup_alerted'), `${iso(25 * MIN)}\n`)
    mail('failed', `${NOW - 10 * MIN}-a1b2c3d4.json`)
    mail('inbox', `${NOW - MIN}-b1.json`)
    mail('inbox', `${NOW - MIN}-b2.json`)
    const now: BotNow = { state: 'stuck', stuck: 'exits', detail: '', session: 'helperbot', ageSec: 45 * 60, channels: [{ name: 'telegram', health: 'not-connected' }] }
    const t = botTrouble(bot(), now, { seeyouraiHome: home, nowMs: NOW })!
    expect(t).toMatchObject({ kind: 'crash-loop', restarts: { count: 5, since: iso(31 * MIN) }, lastError: 'exited with code 1', deadMail: 1, waitingMail: 2, down: ['telegram'] })
    expect(botTrouble(bot(), { ...now, state: 'ready', stuck: undefined }, { seeyouraiHome: home, nowMs: NOW })).toBeNull()
  })

  test("the channel give-up latch dates a channel that is down", () => {
    writeFileSync(join(dir, '.watchdog', 'channel_giveup_alerted'), `${iso(25 * MIN)}\n`)
    const now: BotNow = { state: 'stuck', stuck: 'channels', detail: '', session: 'helperbot', ageSec: 60 * 60, channels: [{ name: 'telegram', health: 'not-connected' }] }
    expect(botTrouble(bot(), now, { seeyouraiHome: home, nowMs: NOW })).toMatchObject({ kind: 'channel', since: iso(25 * MIN) })
  })

  test("the bot's state answer carries it when it is broken, and not when it is fine", async () => {
    writeFileSync(join(dir, '.watchdog', 'harness.log'), CRASHING)
    const o = (screen: string) => ({
      seeyouraiHome: home, harnessDir: root, port: 1, hasSession: async () => true,
      deps: {
        lifecycle: { platform: 'darwin' as const, uid: 501, serviceDir: join(root, 'services'), env: {}, exec: async () => ({ code: 113, stdout: '', stderr: '' }) },
        ready: { which: () => '/usr/bin/claude', path: async () => null, sessionCreated: async () => iso(45 * MIN), capture: async () => screen, channels: async () => [], now: () => NOW },
      },
    })
    const state = async (screen: string) => {
      const url = new URL('http://127.0.0.1/api/bot/helperbot/state')
      return (await (await botAdminRoutes(new Request(url.href), url, {}, o(screen)))!.json()) as { state: string; trouble?: BotTrouble }
    }
    const broken = await state('helperbot exited; relaunching')
    expect(broken.state).toBe('stuck')
    expect(broken.trouble).toMatchObject({ kind: 'crash-loop', restarts: { count: 5 } })
    const fine = await state(['⏺ Done.', '', '─'.repeat(44), '❯ ', '─'.repeat(44)].join('\n'))
    expect(fine.state).toBe('ready')
    expect(fine.trouble).toBeUndefined()
  })
})

describe('on the page', async () => {
  // Imported by a computed name: browser files, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { BotBanner } = (await ui('components/BotAdmin.tsx')) as { BotBanner: (p: { live: object; settings?: string }) => import('react').ReactElement }
  const live = (state: object) => ({ state: { bot: 'helperbot', channels: [], ...state }, gone: false, error: null, reload: async () => null })
  const html = (state: object) => renderToStaticMarkup(createElement(BotBanner, { live: live(state), settings: '/bot/helperbot/settings' }))

  test('broken: one banner with what is wrong and the button', () => {
    const trouble = troubleOf(input())
    const h = html({ state: 'stuck', stuck: 'exits', detail: 'Claude Code keeps exiting.', trouble })
    expect(h).toContain('data-testid="bot-help"')
    expect(h).toContain('It keeps crashing')
    expect(h).toContain('Restart helperbot')
    expect(h).not.toContain('in Settings')
    expect(h.match(/data-slot="card"/g)).toHaveLength(1)
  })
  test('not signed in: the terminal is the way to sign in', () => {
    const trouble = troubleOf(input({ verdict: { state: 'stuck', stuck: 'login', fix: { text: 'Open its terminal, type /login.' }, channels: [] }, log: '' }))
    expect(html({ state: 'stuck', stuck: 'login', detail: '', trouble })).toContain('href="/terminal?bot=helperbot"')
  })
  test('fine: no banner and no line (the status dot by its name says it)', () => {
    const h = html({ state: 'ready', detail: 'It is running and can be reached.' })
    expect(h).not.toContain('bot-help')
    expect(h).not.toContain('data-slot="card"')
    expect(h).not.toContain('It is running and can be reached.')
  })
})

describe('stuck on a permission prompt the chat shows as a card', () => {
  const stuck: BotTrouble = { kind: 'stuck', down: [], deadMail: 0, waitingMail: 0, action: 'restart', fix: { text: 'Open its terminal and answer it.' } }
  test('says it waits for Allow or Deny, and the button goes to the card, not Restart', () => {
    const w = promptWords(stuck, { tool: 'Bash', count: 2 })!
    expect(w.title).toBe('It is waiting for your Allow or Deny')
    expect(w.lines.join(' ')).toContain('It asks to use Bash, and 1 more')
    expect(w.button).toBe('Answer 2 prompts')
    expect(promptWords(stuck, { tool: 'Bash', count: 1 })!.button).toBe('Answer it')
  })
  test('nothing changes with no card, or for any other trouble', () => {
    expect(promptWords(stuck, null)).toBeNull()
    expect(promptWords(stuck, { tool: 'Bash', count: 0 })).toBeNull()
    expect(promptWords({ ...stuck, kind: 'crash-loop' }, { tool: 'Bash', count: 1 })).toBeNull()
  })
})
