// Makes the dashboard's pictures in docs/media from made-up data: Home (your bots as a list of
// chats, with "Needs you" above), the welcome on a computer with no bot yet, Talk (what tapping a
// bot opens: as is, with Live on, and with no microphone), a bot's page on each of its tabs
// (Chat, Activity, Schedules, Memory, Settings), More, and the Activity page, all of it and
// Problems only. Every picture shows the navigation: the sidebar on a desktop, the tab bar on a
// phone.
//
//   bun scripts/dashboard-chat-media.ts                    all of them, desktop and phone
//   bun scripts/dashboard-chat-media.ts home tab-chat      some, by scene name
//   bun scripts/dashboard-chat-media.ts --out DIR home     somewhere else (a before/after set)
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-dashboard-chat with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME
// are inside it, and the test sandbox is on. PATH is a folder holding stand-ins for the tools the
// dashboard asks about the machine: `tmux` (each bot's pane, its screen, when its session
// started), `ps` (the processes under it, so its channels read connected or not), and
// `tailscale`, `hostname` and `ifconfig` (this host is `demo-host`). In that process
// os.hostname() answers `demo-host` too, so nothing on a page names the real machine.
//
// Example bots on demo-host: helperbot (Telegram, mail and web; two schedules; a voice thread and
// a transcript with Telegram, mail and schedule traffic), researchbot (mail and web; it crashed
// once, last night) and homebot (Telegram declared but not running: it "needs you", and its
// watchdog log shows the relaunches that did not bring Telegram back). They mail each other.
// Two other computers are "discovered": demo-m1, which answers and has codebot, and
// demo-linux, which answered once (buildbot) and then stopped. No network call leaves the
// machine.
//
// The welcome is pictured on a second example machine (/tmp/example-dashboard-chat-empty, port
// 4398): no bots, and every required machine check passing, from stand-ins.
//
// The dashboards listen on 127.0.0.1:4396 and 4398 only, and probe their own port for peers, so
// they can never reach a real dashboard (4300-4302). Headless Chrome is driven over its DevTools protocol:
// SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are encoded with `cwebp -q 88`. The page is
// checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { timestamp } from '../src/lib/core/log.ts'

/** The example machine with bots, and the one with none (for the welcome). */
const ROOTS = { bots: '/tmp/example-dashboard-chat', empty: '/tmp/example-dashboard-chat-empty' } as const
type Machine = keyof typeof ROOTS
/** This process's: the serve child's machine, or (for shots) the one with bots. */
const MACHINE: Machine = process.argv.includes('--empty') ? 'empty' : 'bots'
const ROOT = ROOTS[MACHINE]
const REPO = join(import.meta.dir, '..')
const HOST = 'demo-host'
/** Example addresses in the tailnet range. This host's is this dashboard (over loopback). */
const TAILNET_IP = '100.64.0.1'
const PEER_IP = '100.64.0.2'
const OFF_IP = '100.64.0.3'
/** Fixed and not a real dashboard's: discovery probes it and nothing else. */
const PORTS: Record<Machine, number> = { bots: 4396, empty: 4398 }

const VIEWPORTS = {
  desktop: { width: 1280, height: 800, mobile: false },
  phone: { width: 390, height: 844, mobile: true },
} as const
type Viewport = keyof typeof VIEWPORTS

/** What a scene shows. Each is pictured on a desktop and on a phone: `<file>-desktop.webp`, `<file>-phone.webp`. */
interface Scene {
  file: string
  path: string
  /** Which example machine (default: the one with bots). */
  machine?: Machine
  /** Opened as http://demo-host (not loopback), so the page has no microphone. */
  onDemoHost?: boolean
  /** What the device remembers (localStorage). */
  prefs?: Record<string, string>
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** Run before the picture (then `after` is waited for). */
  act?: string
  after?: string
}

/** The page has drawn its data. */
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** A bot page has drawn, on that tab. */
const onTab = (label: string) => `${drawn} && document.querySelector('.bot-tab.on')?.textContent === ${JSON.stringify(label)} && !!document.querySelector('[data-testid="bot-banner"] .tag')`

const SCENES: Record<string, Scene> = {
  // Home: every bot as a chat, by computer; "Needs you" above (homebot is deaf, demo-linux is
  // offline). This device saw helperbot's chat before its last reply: one unread.
  home: {
    file: 'home', path: '/',
    prefs: { 'sya:chat-seen': JSON.stringify({ helperbot: '2026-01-01T00:00:00.000Z' }) },
    ready: `${drawn} && !!document.querySelector('[data-testid="needs-you"]') && document.body.innerText.includes("homebot can't hear Telegram")
      && document.body.innerText.includes('demo-linux is offline') && document.body.innerText.includes('codebot') && !!document.querySelector('.unread')`,
  },
  // A computer with no bot yet: the welcome, its steps from the machine checks, and the phone card.
  welcome: {
    file: 'home-first-run', path: '/', machine: 'empty',
    ready: `${drawn} && !!document.querySelector('[data-testid="first-run"]') && !document.querySelector('[data-state="checking"]') && !!document.querySelector('.qr')`,
  },
  // A bot's page, on each of its tabs: the status above them, then the tab.
  'tab-chat': {
    file: 'bot-tabs-chat', path: '/bot/helperbot',
    // All channels on: Telegram, mail and schedules among the chat.
    prefs: { 'sya:talk-all-channels': '1' },
    ready: `${onTab('Chat')} && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-other')`,
  },
  // A bot that needs you: what is wrong stays above the tabs, with the button that helps.
  'tab-needs-you': {
    file: 'bot-tabs-needs-you', path: '/bot/homebot',
    ready: `${onTab('Chat')} && !!document.querySelector('[data-testid="bot-help"] button')`,
  },
  // The Activity page's list, filtered to helperbot, with its Telegram folded in.
  'tab-activity': {
    file: 'bot-tabs-activity', path: '/bot/helperbot/activity',
    ready: `${onTab('Activity')} && !!document.querySelector('.act-row[data-kind="telegram"]') && !!document.querySelector('.act-row[data-kind="mail"]')`,
  },
  'tab-schedules': {
    file: 'bot-tabs-schedules', path: '/bot/helperbot/schedules',
    ready: `${onTab('Schedules')} && document.body.innerText.includes('morning-brief') && !document.body.innerText.includes('weekly-digest')`,
  },
  'tab-memory': {
    file: 'bot-tabs-memory', path: '/bot/helperbot/memory',
    ready: `${onTab('Memory')} && /memories/i.test(document.body.innerText) && !!document.querySelector('.frow')`,
  },
  'tab-settings': {
    file: 'bot-tabs-settings', path: '/bot/helperbot/settings',
    ready: `${onTab('Settings')} && !!document.querySelector('[data-testid="bot-admin"] button') && /launch command/i.test(document.body.innerText)`,
  },
  // More: the pages that are not one of the four places (Bots, Activity, Schedules, More), each
  // with a line on what it is for. More is lit in the sidebar and the tab bar.
  more: {
    file: 'nav-more', path: '/more',
    ready: `${drawn} && document.querySelectorAll('[data-testid="more"] .more-row').length === 8
      && [...document.querySelectorAll('.nav-i.on, .tab-i.on')].every(e => e.textContent?.includes('More'))`,
  },
  // Every bot, one list: chat, mail between the bots, and homebot's failed Telegram marked as a
  // problem; the restarts that came up fine are folded and hidden behind "Show routine".
  activity: {
    file: 'activity', path: '/activity',
    ready: `${drawn} && !!document.querySelector('.act-row.is-problem') && document.body.innerText.includes('Parcel locker code')`,
  },
  // Show routine on, the hour of helperbot's restart picked in the chart (2 hours ago: the
  // 22nd of 24 bars), and that restart opened: the watchdog lines it was folded from.
  'activity-open': {
    file: 'activity-open', path: '/activity',
    ready: `${drawn} && !!document.querySelector('[data-testid="show-routine"]')`,
    act: `(async () => {
      const tick = () => new Promise(r => setTimeout(r, 200))
      document.querySelector('[data-testid="show-routine"]').click()
      await tick()
      document.querySelectorAll('.act-bar')[21].dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await tick()
      ;[...document.querySelectorAll('.act-row .act-text')].find(e => e.textContent.includes('restarted · all channels connected')).click()
    })()`,
    after: `!!document.querySelector('[data-testid="act-lines"]') && !!document.querySelector('[data-testid="hour-filter"]')`,
  },
  // The same, Problems only.
  'activity-problems': {
    file: 'activity-problems', path: '/activity',
    ready: `${drawn} && !!document.querySelector('.act-row.is-problem')`,
    act: `document.querySelector('[data-testid="problems-only"]').click()`,
    after: `[...document.querySelectorAll('.act-row')].length > 0 && [...document.querySelectorAll('.act-row')].every(r => r.classList.contains('is-problem'))`,
  },
  // What tapping a bot opens: Talk, the conversation with its buddy small, on helperbot, although
  // this device last talked to researchbot.
  link: {
    file: 'chat-first-link', path: '/talk?bot=helperbot',
    prefs: { 'sya:talk-bot': 'researchbot' },
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelector('.talk-picker-name')?.textContent === 'helperbot'
      && !!document.querySelector('.is-thread .talk-mini')`,
  },
  // Live talk started from the composer: the buddy big, the conversation as captions under it.
  'talk-live': {
    file: 'talk-live', path: '/talk?bot=helperbot',
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .psdk-live:not([disabled])')`,
    act: `document.querySelector('.chat-composer .psdk-live').click()`,
    after: `!!document.querySelector('.is-expanded .talk-card') && !!document.querySelector('.talk-captions .psdk-line') && !!document.querySelector('.psdk-sign')`,
  },
  // The same page over plain http: no microphone, so its buttons are off, with one line on why.
  'talk-no-mic': {
    file: 'talk-no-mic', path: '/talk?bot=helperbot', onDemoHost: true,
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-micnote') && !!document.querySelector('.is-thread .talk-mini')`,
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/dashboard-chat-media.ts --serve`) ----

const MIN = 60_000
const HOUR = 60 * MIN

/** What each bot's pane shows: Claude Code at its input box. */
const SCREEN = [
  '> What is on the list for this afternoon?',
  '',
  '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.',
  '',
  '────────────────────────────────────────────',
  '❯ ',
  '────────────────────────────────────────────',
]

const TELEGRAM = 'plugin:telegram@claude-plugins-official'
interface BotSpec { name: string; pane: number; emoji: string; cmd: string; procs: ('telegram' | 'mail' | 'web')[]; token?: string }
const BOTS: BotSpec[] = [
  { name: 'helperbot', pane: 1000, emoji: '🧭', cmd: `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`, procs: ['telegram', 'mail', 'web'], token: '123456789:AAHexampleExampleExampleExample00' },
  { name: 'researchbot', pane: 2000, emoji: '🔎', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: ['mail', 'web'] },
  // Telegram declared, but its plugin is not running: the bot that needs you.
  { name: 'homebot', pane: 3000, emoji: '🏠', cmd: `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`, procs: ['mail', 'web'], token: '987654321:AAHexampleExampleExampleExample11' },
]

function exampleMachine(now: number, bots: BotSpec[]): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  const iso = (ago: number) => new Date(now - ago).toISOString()

  // The dashboard's tick: the machine check reads when it last ran.
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(join(home, '.watchdog', 'last_tick'), '')
  for (const b of bots) {
    const dir = join(ROOT, 'bots', b.name)
    for (const d of ['memory', 'schedules', '.watchdog']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n\nAn example bot.\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `- [Reminders](reminders.md) — reminders go out 30 minutes before\n`)
    writeFileSync(join(dir, 'memory', 'reminders.md'), `---\nname: reminders\n---\nReminders go out 30 minutes before.\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, `BOT_CMD='${b.cmd}'`, `BOT_EMOJI=${b.emoji}`, ...(b.token ? [`TELEGRAM_BOT_TOKEN=${b.token}`] : [])].join('\n') + '\n')
  }
  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${TAILNET_IP} netmask 0xffffffff\\n'`)
  const self = { HostName: HOST, DNSName: `${HOST}.example.`, TailscaleIPs: [TAILNET_IP], OS: 'macOS', Online: true }
  if (!bots.length) {
    // No bot, no other computer: the welcome's machine.
    sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${JSON.stringify({ Self: self, Peer: {} })}' ;; *) exit 1 ;; esac`)
    sh('tmux', 'exit 1')
    return
  }
  const sched = (bot: string, name: string, cron: string, body: string) =>
    writeFileSync(join(ROOT, 'bots', bot, 'schedules', `${name}.md`), `---\ncron: "${cron}"\n---\n${body}\n`)
  sched('helperbot', 'morning-brief', '30 7 * * 1-5', 'Send the morning brief: calendar, weather, open tasks.')
  sched('helperbot', 'plant-check', '0 15 * * *', 'Look at the soil sensor and say if anything needs water.')
  sched('researchbot', 'weekly-digest', '0 9 * * 1', 'Write the weekly reading digest.')
  sched('homebot', 'plant-watering', '0 18 * * *', 'Remind about the plants.')

  // helperbot's voice thread.
  const thread = (bot: string, id: string, msgs: ['in' | 'out', string, number][]) => {
    const d = join(home, 'channels', bot, 'web', 'threads')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, `${id}.jsonl`), msgs.map(([direction, text, ago], i) => JSON.stringify({ id: `${id}-${i}`, direction, text, ts: iso(ago) })).join('\n') + '\n')
  }
  thread('helperbot', 'voice', [
    ['in', 'What is on the list for this afternoon?', 40 * MIN],
    ['out', 'Three things: water the tomatoes, reply to the plumber, and pick up the parcel before five.', 39 * MIN],
    ['in', 'Remind me about the parcel at four.', 38 * MIN],
    ['out', 'Done. I will ping you at 4:00.', 38 * MIN],
  ])
  thread('researchbot', 'voice', [
    ['in', 'Summarise the three papers I sent', 3 * HOUR],
    ['out', 'Here are the three summaries, one paragraph each.', 2 * HOUR],
  ])
  thread('homebot', 'voice', [
    ['in', 'Remind me to water the plants at six', 26 * HOUR],
    ['out', 'I will remind you at 6:00 every evening.', 26 * HOUR],
  ])

  // Each bot's watchdog log (local time, which is UTC here): its launches, researchbot's crash
  // last night, and homebot's Telegram never coming up across two relaunches.
  const watchdog = (bot: string, lines: [number, string][]) =>
    writeFileSync(join(ROOT, 'bots', bot, '.watchdog', 'harness.log'), lines.map(([ago, l]) => `[${timestamp(new Date(now - ago))}] ${l}`).join('\n') + '\n')
  const tg = 'telegram@claude-plugins-official'
  // A start or restart writes a burst of lines; the Activity page folds each into one event.
  const upLines = (bot: string, ago: number, how: 'start' | 'restart'): [number, string][] => [
    ...(how === 'restart' ? [[ago + 1000, `restarting its service 'bot.${bot}'…`] as [number, string]] : []),
    [ago, `started session '${bot}'`],
    [ago - 500, `session '${bot}' is back up. attach with: tmux attach -t ${bot}`],
    [ago - 900, 'rebased onto origin/main (1a2b3c4)'],
    [ago - 1200, 'push ok'],
    [ago - 1500, 'launching: claude'],
    [ago - 6000, 'auto-accepted the development-channels prompt'],
    [ago - 9000, 'delivery: channels work (Claude Code registered their messages)'],
  ]
  watchdog('helperbot', [...upLines('helperbot', 9 * HOUR, 'start'), ...upLines('helperbot', 2 * HOUR, 'restart')])
  watchdog('researchbot', [
    [14 * HOUR, 'launching: claude'],
    [11 * HOUR, 'agent exited with code 1'],
    [11 * HOUR - 2000, 'launching: claude'],
    [5 * HOUR, 'agent exited with code 143'],
    ...upLines('researchbot', 5 * HOUR - 3000, 'start'),
  ])
  watchdog('homebot', [
    [9 * HOUR, 'launching: claude'],
    [9 * HOUR - 50_000, `channel check: ${tg} never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.`],
    [9 * HOUR - 290_000, 'agent exited with code 143'],
    [9 * HOUR - 288_000, 'launching: claude'],
    [9 * HOUR - 240_000, `channel check: ${tg} STILL absent after a settled relaunch — the bot is UP but unreachable there. Continuing to retry, backed off (up to 30m).`],
    [8 * HOUR, `channel check: ${tg} FAILED TO SPAWN — expected a process matching telegram within 45s of launch, found none, across 2 restart(s). GIVING UP on channel restarts. The agent is LEFT RUNNING; it can neither send nor receive on ${tg} until this is fixed.`],
  ])

  // Mail between the bots, as the mail log keeps it.
  const mail = (id: string, from: string, to: string, subject: string, body: string, ago: number) => {
    const d = join(home, 'mail', to, 'seen')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, `${id}.json`), JSON.stringify({ id, from, to, subject, body, text: body, ts: iso(ago), hops: 1, conversation_id: `c-${id}` }))
  }
  mail('m1', 'researchbot', 'helperbot', 'Parcel locker code', 'The locker code for the parcel is on the delivery note photo.', 37 * MIN)
  mail('m2', 'helperbot', 'researchbot', 'Re: Parcel locker code', 'Got it, thanks. I will add it to the 4:00 reminder.', 36 * MIN)
  mail('m3', 'homebot', 'helperbot', 'Telegram is down here', 'My Telegram did not come back after two relaunches. Can you tell the owner?', 7 * HOUR)

  // helperbot's transcript: what it did on its other channels around that thread.
  const projects = join(ROOT, '.claude', 'projects', escapeCwd(join(ROOT, 'bots', 'helperbot')))
  mkdirSync(projects, { recursive: true })
  const prompt = (content: string, ago: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: iso(ago) })
  const call = (id: string, name: string, input: object, ago: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', content: [{ type: 'tool_use', id, name, input }] }, timestamp: iso(ago) })
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="scheduler" schedule="plant-check" id="r1" attempt="1" ts="${iso(43 * MIN)}">\n[scheduled-tick 2026-12-04 14:57, run r1] Time to run the "plant-check" schedule — its full instructions follow (also saved in schedules/plant-check.md). Execute them now.\n\nLook at the soil sensor and say if anything needs water.\n</channel>`, 43 * MIN),
    call('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'The tomatoes are dry: 18% soil moisture.' }, 42 * MIN),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="alex" ts="${iso(41 * MIN)}">\nThanks, I will water them after lunch.\n</channel>`, 41 * MIN),
    prompt(`<channel source="mail" from="researchbot" to="helperbot" subject="Parcel locker code" id="m1" ts="${iso(37 * MIN)}" hops="1" conversation_id="c1">\n✉️  Parcel locker code\n\nThe locker code for the parcel is on the delivery note photo.\n</channel>`, 37 * MIN),
    call('tu2', 'mcp__mail__send_mail', { to: 'researchbot', subject: 'Re: Parcel locker code', body: 'Got it, thanks. I will add it to the 4:00 reminder.' }, 36 * MIN),
    call('tu3', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'Saved. The locker code goes in your 4:00 reminder.' }, 35 * MIN),
  ].join('\n') + '\n')

  const started = Math.floor((now - 9 * HOUR) / 1000)
  // tmux: each bot's pane, its screen and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
${bots.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${started} ;;`).join('\n')}
  *capture-pane*) printf '%s\\n' ${SCREEN.map(l => `'${l}'`).join(' ')} ;;
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and the channels that really run.
  const at = 'Fri Dec  4 08:00:00 2026'
  const proc = {
    telegram: `bun ${ROOT}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`,
    mail: 'seeyourai internal channel mail',
    web: 'seeyourai internal channel web',
  }
  const rows = bots.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    ...b.procs.map((c, i) => [b.pane + 2 + i, b.pane + 1, proc[c]]),
  ]).map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', `printf '%s\\n' ${rows.map(r => `'${r}'`).join(' ')}`)
  // tailscale, hostname, ifconfig: this host is demo-host, at an example tailnet address.
  const status = JSON.stringify({ Self: self, Peer: {
    a: { HostName: 'demo-m1', DNSName: 'demo-m1.example.', TailscaleIPs: [PEER_IP], OS: 'macOS', Online: true },
    b: { HostName: 'demo-linux', DNSName: 'demo-linux.example.', TailscaleIPs: [OFF_IP], OS: 'linux', Online: false },
  } })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
}

async function serve(port: number): Promise<void> {
  const now = Date.now()
  const bots = MACHINE === 'empty' ? [] : BOTS
  exampleMachine(now, bots)
  // Two other computers: demo-m1 answers (codebot); demo-linux answers once (buildbot), at the
  // start, then stops, so it is listed from what it said last.
  let linuxUp = MACHINE === 'bots'
  const peerBots: Record<string, { name: string; status: string }[]> = { 'demo-m1': [{ name: 'codebot', status: 'RUNNING' }], 'demo-linux': [{ name: 'buildbot', status: 'RUNNING' }] }
  const peerOf = (ip: string) => (ip === PEER_IP ? 'demo-m1' : ip === OFF_IP && linuxUp ? 'demo-linux' : null)
  const peers = () => MACHINE === 'empty' ? [] : [
    { name: 'demo-m1', ip: PEER_IP, port, hostname: 'demo-m1', reachable: true, self: false, version: 'example', os: 'macOS', bots: peerBots['demo-m1'] },
    { name: 'demo-linux', ip: OFF_IP, port, hostname: 'demo-linux', reachable: linuxUp, self: false, version: linuxUp ? 'example' : '', os: 'linux', bots: linuxUp ? peerBots['demo-linux'] : [] },
  ]
  // What another computer's dashboard answers (only ever asked here, in-process).
  const fromPeer = (host: string, path: string): Response => path === '/healthz' ? Response.json({ service: 'seeyourai', version: 'example' })
    : path === '/api/identity' ? Response.json({ service: 'seeyourai', version: 'example', os: host === 'demo-m1' ? 'darwin' : 'linux', hostname: host, port, bots: peerBots[host] })
    : path === '/api/fleet' ? Response.json({ bots: peerBots[host]!.map(b => ({ bot: b.name, running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] })) })
    : new Response('not here', { status: 404 })
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    // This host's tailnet address is this dashboard; demo-m1 is answered here; nothing else leaves.
    if (url.hostname === TAILNET_IP && typeof u !== 'object') { url.hostname = '127.0.0.1'; return realFetch(url.href, o) }
    if (url.hostname === PEER_IP) return Promise.resolve(fromPeer('demo-m1', url.pathname))
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch
  const remoteFetch = async (u: string) => {
    const url = new URL(u)
    const host = peerOf(url.hostname)
    if (!host) throw new Error(`example dashboard: ${url.host} is not answering`)
    return fromPeer(host, url.pathname)
  }
  // Pages that name this machine from os.hostname(): the example host.
  const os = await import('node:os')
  ;(os.default as { hostname: () => string }).hostname = () => HOST

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const home = join(ROOT, '.seeyourai')
  const voice = {
    config: {},
    availability: () => ({ transcribe: { ok: true, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
  }
  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  const server = await startDaemon({
    port,
    // Peer discovery probes this port, so it finds this example dashboard, never a real one.
    peerPort: port,
    hostname: '127.0.0.1',
    botsDir: join(home, 'bots'),
    seeyouraiHome: home,
    harnessDir: REPO,
    hasSession: async (s: string) => bots.some(b => b.name === s),
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice,
    remotePeers: async () => peers(),
    remoteFetch,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
    peerAccess: {},
    verifyHost: async () => null,
    botAdmin: {
      ready: { ...claude, capture: async () => SCREEN.join('\n') },
      lifecycle: { platform: 'darwin', uid: 501, ready: claude, env: {}, watchdogCommand: ['watchdog'], exec: async () => ({ code: 1, stdout: '', stderr: '' }), sleep: async () => {} },
      machine: MACHINE === 'empty' ? readyMachine() : { which: () => null, exec: async () => ({ code: 1, stdout: '', stderr: '' }), newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, env: {}, home: ROOT },
    },
  } as unknown as Parameters<typeof startDaemon>[0])
  if (linuxUp) {
    // demo-linux's one answer, then it goes quiet.
    await realFetch(`http://127.0.0.1:${server.port}/api/fleet`)
    linuxUp = false
  }
  console.log(`READY ${server.port}`)
}

/** A machine whose every required check passes: Claude Code (logged in), tmux, the tick, the
 *  dashboard service. Stand-ins all; nothing is run. */
function readyMachine() {
  const unit = join(ROOT, 'seeyourai-dashboard.plist')
  writeFileSync(unit, '')
  const answer = (cmd: string[]): string | null => {
    const [bin, ...args] = cmd
    const a = args.join(' ')
    if (bin?.endsWith('claude')) return a === '--version' ? '2.1.340 (Claude Code)' : a === 'auth status' ? '{"loggedIn":true}' : ''
    if (bin?.endsWith('tmux')) return 'tmux 3.5'
    if (bin?.endsWith('bun')) return '1.4.5'
    if (bin === 'launchctl') return ''
    return null
  }
  return {
    which: (b: string) => (['claude', 'tmux', 'bun'].includes(b) ? `/usr/local/bin/${b}` : null),
    exec: async (cmd: string[]) => { const out = answer(cmd); return out === null ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: out, stderr: '' } },
    newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'ours', tmuxPath: async () => '/usr/local/bin:/usr/bin:/bin',
    unitPath: () => unit, env: {}, home: ROOT,
  }
}

// ---- Chrome over its DevTools protocol ----

class Cdp {
  private id = 0
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>()
  private constructor(private ws: WebSocket) {
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data))
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined
      if (!w) return
      this.waiting.delete(m.id)
      if (m.error) w.fail(new Error(m.error.message)); else w.ok(m.result)
    }
  }
  static open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url)
    return new Promise((ok, fail) => { ws.onopen = () => ok(new Cdp(ws)); ws.onerror = () => fail(new Error(`cannot reach Chrome at ${url}`)) })
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }))
  }
  close() { this.ws.close() }
}

function chromePath(): string {
  const c = [process.env.SEEYOURAI_MEDIA_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  const hit = c.find(p => p && existsSync(p))
  if (!hit) throw new Error('no Chrome: set SEEYOURAI_MEDIA_CHROME')
  return hit
}

/** Until `f` is truthy, or `ms` passes. */
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** Anything on the page that is not example data: a home path, this user, this machine's name, a real address. */
function privateBits(text: string): string[] {
  const user = process.env.USER ?? ''
  const host = hostname().split('.')[0] ?? ''
  const bits = [/\/Users\/[^/\s]+/, /\/home\/[^/\s]+/, /\b(?!127\.|100\.64\.0\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /\.ts\.net\b/]
  const out = bits.flatMap(r => text.match(r) ?? [])
  if (user && text.includes(user)) out.push(user)
  // As a word: a host named "mac" is not in "macOS".
  if (host && host !== HOST && new RegExp(`\\b${host.replace(/[^\w-]/g, '\\$&')}\\b`, 'i').test(text)) out.push(host)
  return out
}

async function shoot(name: string, vp: Viewport, cdp: Cdp, out: string): Promise<string> {
  const sc = SCENES[name]!
  const { width, height, mobile } = VIEWPORTS[vp]
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
  const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  const label = `${name} (${vp})`
  try {
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    // What the device remembers, before the page's own script runs.
    await s('Page.enable')
    await s('Page.addScriptToEvaluateOnNewDocument', { source: Object.entries(sc.prefs ?? {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';') })
    await s('Page.navigate', { url: `http://${sc.onDemoHost ? HOST : '127.0.0.1'}:${PORTS[sc.machine ?? 'bots']}${sc.path}` })
    await until(`${label} to be ready`, () => evaluate(sc.ready)).catch(async e => {
      throw new Error(`${e.message}; the page reads:\n${await evaluate('document.body.innerText')}`)
    })
    if (sc.act) await evaluate(sc.act)
    if (sc.after) await until(`${label} after its action`, () => evaluate(sc.after!))
    // Pictures and the avatar draw a frame or two after they appear.
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    const leaks = privateBits(`${await evaluate('document.title')}\n${await evaluate('document.body.innerText')}`)
    if (leaks.length) throw new Error(`${label}: not example data on the page: ${leaks.join(', ')}`)
    const shot = await s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } })
    const png = join(`${ROOT}-shots`, `${sc.file}-${vp}.png`)
    writeFileSync(png, Buffer.from(shot.data, 'base64'))
    const webp = join(out, `${sc.file}-${vp}.webp`)
    const enc = Bun.spawnSync(['cwebp', '-quiet', '-q', '88', png, '-o', webp])
    if (enc.exitCode !== 0) throw new Error(`cwebp failed: ${enc.stderr.toString()}`)
    return webp
  } finally {
    await cdp.send('Target.closeTarget', { targetId })
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const at = args.indexOf('--out')
  const out = at >= 0 ? args.splice(at, 2)[1]! : join(REPO, 'docs', 'media')
  for (const n of args) if (!SCENES[n]) throw new Error(`no scene "${n}": ${Object.keys(SCENES).join(', ')}`)
  const names = args.length ? args : Object.keys(SCENES)
  mkdirSync(`${ROOT}-shots`, { recursive: true })
  mkdirSync(out, { recursive: true })
  const machines = [...new Set(names.map(n => SCENES[n]!.machine ?? 'bots'))]
  for (const m of machines) if (await fetch(`http://127.0.0.1:${PORTS[m]}/healthz`).then(() => true, () => false)) throw new Error(`port ${PORTS[m]} is taken: stop what is on it`)
  const children = machines.map(m => startExample(m))
  const profile = mkdtempSync('/tmp/example-dashboard-chat-chrome-')
  // demo-host is this dashboard (an address with no microphone); the microphone is a fake one.
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
  try {
    await Promise.all(children.map(c => c.ready))
    const active = join(profile, 'DevToolsActivePort')
    const [cport, path] = await until('Chrome', async () => existsSync(active) && readFileSync(active, 'utf8').trim().split('\n').length >= 2 && readFileSync(active, 'utf8').trim().split('\n'))
    const cdp = await Cdp.open(`ws://127.0.0.1:${cport}${path}`)
    for (const n of names) for (const vp of Object.keys(VIEWPORTS) as Viewport[]) console.log(`${n} ${vp}: ${await shoot(n, vp, cdp, out)}`)
    cdp.close()
  } finally {
    browser.kill()
    for (const c of children) c.proc.kill()
    await Promise.all([browser.exited, ...children.map(c => c.proc.exited)])
    rmSync(profile, { recursive: true, force: true })
  }
}

/** One example machine's dashboard, in a process of its own with a clean environment. */
function startExample(m: Machine): { proc: Subprocess<'ignore', 'pipe', 'inherit'>; ready: Promise<unknown> } {
  const root = ROOTS[m]
  const port = PORTS[m]
  const env = {
    HOME: root, PATH: join(root, 'bin'), CLAUDE_CONFIG_DIR: join(root, '.claude'), SEEYOURAI_HOME: join(root, '.seeyourai'),
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(root, '.seeyourai'), SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off',
    SEEYOURAI_TLS_PORT: String(port + 1), TMUX_TMPDIR: join(root, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  const proc: Subprocess<'ignore', 'pipe', 'inherit'> = spawn([process.execPath, import.meta.path, '--serve', String(port), ...(m === 'empty' ? ['--empty'] : [])],
    { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const reader = proc.stdout.getReader()
  let buf = ''
  const ready = until(`the example dashboard (${m})`, async () => {
    const { value, done } = await reader.read()
    if (done) throw new Error(`the example dashboard (${m}) exited`)
    buf += new TextDecoder().decode(value)
    return /READY (\d+)/.exec(buf)?.[1] === String(port)
  })
  return { proc, ready }
}

if (process.argv[2] === '--serve') await serve(Number(process.argv[3]))
else await main()
