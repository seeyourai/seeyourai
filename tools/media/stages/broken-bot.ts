// A bot page's help banner (components/BotHelp.tsx), one bot per case: loopbot keeps crashing,
// signinbot is not signed in to Claude, homebot's Telegram is not connected, sleepbot is stopped,
// and helperbot is healthy (no banner). What the banner reads is what the harness keeps, written
// here as examples: each bot's watchdog log (.watchdog/harness.log), the channel give-up latch,
// and its mail folders (failed/ and inbox/). The crash-looping bot's log carries what Claude Code
// left on its screen after the exit code, as the watchdog writes it once it can read its screen.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { timestamp } from '../../../src/lib/core/log.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'


/** Claude Code at its input box. */
const READY = [
  '> What is on the list for this afternoon?',
  '',
  '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.',
  '',
  '────────────────────────────────────────────',
  '❯ ',
  '────────────────────────────────────────────',
]
/** Signed out: Claude Code answers every message with the same line. */
const SIGNED_OUT = ['> Good morning', '', '  ⎿  Not logged in · Please run /login', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
/** Between two crashes: what the agent left, and no input box. */
const CRASHED = ['Error: Invalid settings file .claude/settings.json: Expected "," or "}" at line 4', '']

const TELEGRAM = 'plugin:telegram@claude-plugins-official'
const ALL = `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`
interface BotSpec {
  name: string; pane: number; emoji: string; cmd: string; procs: ('telegram' | 'mail' | 'web')[]; token?: string
  screen: string[]
  /** Not running at all. */
  stopped?: boolean
  /** Its watchdog log: [minutes ago, line]. */
  log: [number, string][]
  /** Mail not delivered (failed/), and waiting (inbox/): minutes ago. */
  failed?: number[]
  waiting?: number[]
  /** The watchdog gave up restarting its channel, minutes ago. */
  gaveUp?: number
}
const launch = (ago: number): [number, string][] => [[ago, 'delivery: channels (BOT_DELIVERY=auto)'], [ago, `launching: ${ALL}  (cwd=/srv/bots/example)`]]
/** Each fast exit as runWatchdogLoop writes it, with the words on its screen. */
const crash = (ago: number, n: number): [number, string][] => [
  ...launch(ago + 0.05),
  [ago, `agent exited with code 1 — on its screen: Error: Invalid settings file .claude/settings.json: Expected "," or "}" at line 4`],
  [ago, `agent exited after 2.1s (fast exit #${n}) — backing off ${Math.min(2 * 2 ** (n - 1), 60)}s before relaunch`],
]
const BOTS: BotSpec[] = [
  { name: 'helperbot', pane: 1000, emoji: '🧭', cmd: ALL, procs: ['telegram', 'mail', 'web'], token: '123456789:AAHexampleExampleExampleExample00', screen: READY,
    log: [[9 * 60, "started session 'helperbot'"], ...launch(9 * 60), [9 * 60 - 0.1, 'delivery: channels work (Claude Code registered their messages)']] },
  { name: 'loopbot', pane: 2000, emoji: '🔁', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: [], screen: CRASHED,
    log: [[9 * 60, "started session 'loopbot'"], ...launch(9 * 60), [47, 'agent exited with code 0'], ...[46, 45, 43, 39, 31, 15, 1].flatMap((ago, i) => crash(ago, i + 1))],
    failed: [30], waiting: [12, 4] },
  { name: 'signinbot', pane: 3000, emoji: '🔑', cmd: ALL, procs: ['mail', 'web'], token: '987654321:AAHexampleExampleExampleExample11', screen: SIGNED_OUT,
    log: [[9 * 60, "started session 'signinbot'"], ...launch(9 * 60)] },
  { name: 'homebot', pane: 4000, emoji: '🏠', cmd: ALL, procs: ['mail', 'web'], token: '555555555:AAHexampleExampleExampleExample22', screen: READY,
    log: [[9 * 60, "started session 'homebot'"], ...launch(9 * 60),
      [8 * 60 + 55, `channel check: telegram@claude-plugins-official never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.`], [8 * 60 + 51, 'agent exited with code 143'], ...launch(8 * 60 + 51),
      [8 * 60 + 50, `channel check: telegram@claude-plugins-official never spawned (attempt 2) — letting the launch settle for 300s, THEN relaunching once.`], [8 * 60 + 45, 'agent exited with code 143'], ...launch(8 * 60 + 45),
      [8 * 60 + 44, `channel check: telegram@claude-plugins-official never spawned (attempt 3) — letting the launch settle for 300s, THEN relaunching once.`], [8 * 60 + 39, 'agent exited with code 143'], ...launch(8 * 60 + 39),
      [8 * 60 + 38, `channel check: telegram@claude-plugins-official FAILED TO SPAWN — GIVING UP on channel restarts. The agent is LEFT RUNNING.`]],
    gaveUp: 8 * 60 + 38 },
  { name: 'sleepbot', pane: 5000, emoji: '😴', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: [], screen: [], stopped: true,
    log: [[26 * 60, "started session 'sleepbot'"], ...launch(26 * 60), [3 * 60 + 12, 'agent exited with code 143'], [3 * 60 + 12, 'watchdog received SIGTERM/SIGINT, exiting']],
    waiting: [90, 20] },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  const iso = (ago: number) => new Date(now - ago).toISOString()

  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    for (const d of ['memory', 'schedules', '.watchdog']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n\nAn example agent.\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `- [Reminders](reminders.md) — reminders go out 30 minutes before\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, `BOT_CMD='${b.cmd}'`, `BOT_EMOJI=${b.emoji}`, ...(b.token ? [`TELEGRAM_BOT_TOKEN=${b.token}`] : [])].join('\n') + '\n')
    // What the watchdog keeps: its log (local time, as it writes it), the channel latch, the mail folders.
    writeFileSync(join(dir, '.watchdog', 'harness.log'), b.log.map(([ago, line]) => `[${timestamp(new Date(now - ago * MIN))}] ${line}`).join('\n') + '\n')
    if (b.gaveUp !== undefined) writeFileSync(join(dir, '.watchdog', 'channel_giveup_alerted'), `${iso(b.gaveUp * MIN)}\n`)
    const mail = (sub: string, agos: number[] = []) => {
      const d = join(home, 'mail', b.name, sub)
      mkdirSync(d, { recursive: true })
      agos.forEach((ago, i) => writeFileSync(join(d, `${now - ago * MIN}-example${i}.json`), JSON.stringify({ from: 'helperbot', to: b.name, subject: 'Example', body: 'An example letter.', id: `example${i}`, ts: iso(ago * MIN) })))
    }
    mail('failed', b.failed)
    mail('inbox', b.waiting)
  }

  // helperbot's chat thread.
  const d = join(home, 'channels', 'helperbot', 'web', 'threads')
  mkdirSync(d, { recursive: true })
  const msgs: ['in' | 'out', string, number][] = [
    ['in', 'What is on the list for this afternoon?', 40 * MIN],
    ['out', 'Three things: water the tomatoes, reply to the plumber, and pick up the parcel before five.', 39 * MIN],
  ]
  writeFileSync(join(d, 'voice.jsonl'), msgs.map(([direction, text, ago], i) => JSON.stringify({ id: `voice-${i}`, direction, text, ts: iso(ago) })).join('\n') + '\n')

  const started = Math.floor((now - 9 * HOUR) / 1000)
  const running = BOTS.filter(b => !b.stopped)
  // tmux: each running bot's pane and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
${running.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${started} ;;`).join('\n')}
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and the channels that really run.
  const proc = {
    telegram: `bun ${root}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`,
    mail: 'seeyourai internal channel mail',
    web: 'seeyourai internal channel web',
  }
  psStandIn(sh, running.flatMap(b => [
    [b.pane, 1, '-zsh'] as const, ...(b.procs.length ? [[b.pane + 1, b.pane, 'claude'] as const] : []),
    ...b.procs.map((c, i) => [b.pane + 2 + i, b.pane + 1, proc[c]] as const),
  ]), now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({
    ctx,
    hasSession: s => BOTS.some(b => b.name === s && !b.stopped),
    capture: session => (BOTS.find(b => b.name === session)?.screen ?? READY).join('\n'),
  })
}
