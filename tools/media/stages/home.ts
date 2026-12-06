// Home, a bot's tabs, More and Activity. On demo-host: helperbot (Telegram, mail and web; two
// schedules; a voice thread and a transcript with Telegram, mail and schedule traffic),
// researchbot (mail and web; it crashed once, last night) and homebot (Telegram declared but not
// running: it "needs you", and its watchdog log shows the relaunches that did not bring Telegram
// back). They mail each other. Two other computers are discovered: demo-m1, which answers and has
// codebot, and demo-linux, which answered once (buildbot) and then stopped.
//
// arg 'empty': a computer with no bot yet and every required machine check passing, for the welcome.
// arg 'board': the same machine, with a to-do list on helperbot's Board, two things on it for you.
// arg 'canvas-a2ui' / 'canvas-view': the same, with helperbot's canvas set: a small A2UI surface (two
// numbers and three things to tap), or a page of this dashboard (its Board).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { newTaskFile } from '../../../src/lib/bot/board.ts'
import { timestamp } from '../../../src/lib/core/log.ts'
import { applyShow, emptyCanvas, CANVAS_FILE } from '../../../src/lib/channels/canvas.ts'
import { fence, HOUR, hostStandIns, loopbackFetch, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const PEER_IP = '100.64.0.2'
const OFF_IP = '100.64.0.3'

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

function exampleMachine(root: string, host: string, now: number, bots: BotSpec[]): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  const iso = (ago: number) => new Date(now - ago).toISOString()

  // The dashboard's tick: the machine check reads when it last ran.
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(join(home, '.watchdog', 'last_tick'), '')
  for (const b of bots) {
    const dir = join(root, 'bots', b.name)
    for (const d of ['memory', 'schedules', '.watchdog']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n\nAn example bot.\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `- [Reminders](reminders.md) — reminders go out 30 minutes before\n`)
    writeFileSync(join(dir, 'memory', 'reminders.md'), `---\nname: reminders\n---\nReminders go out 30 minutes before.\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, `BOT_CMD='${b.cmd}'`, `BOT_EMOJI=${b.emoji}`, ...(b.token ? [`TELEGRAM_BOT_TOKEN=${b.token}`] : [])].join('\n') + '\n')
  }
  if (!bots.length) {
    // No bot, no other computer: the welcome's machine.
    hostStandIns(sh, host)
    sh('tmux', 'exit 1')
    return
  }
  const sched = (bot: string, name: string, cron: string, body: string) =>
    writeFileSync(join(root, 'bots', bot, 'schedules', `${name}.md`), `---\ncron: "${cron}"\n---\n${body}\n`)
  sched('helperbot', 'morning-brief', '30 7 * * 1-5', 'Send the morning brief: calendar, weather, open tasks.')
  sched('helperbot', 'plant-check', '0 15 * * *', 'Look at the soil sensor and say if anything needs water.')
  sched('researchbot', 'weekly-digest', '0 9 * * 1', 'Write the weekly reading digest.')
  sched('homebot', 'plant-watering', '0 18 * * *', 'Remind about the plants.')

  // The operator's own Telegram chat (alex, in helperbot's transcript) is chat in the Chat tab.
  writeFileSync(join(home, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=5550001\n')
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
    writeFileSync(join(root, 'bots', bot, '.watchdog', 'harness.log'), lines.map(([ago, l]) => `[${timestamp(new Date(now - ago))}] ${l}`).join('\n') + '\n')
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
  const projects = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', 'helperbot')))
  mkdirSync(projects, { recursive: true })
  const prompt = (content: string, ago: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: iso(ago) })
  const call = (id: string, name: string, input: object, ago: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', content: [{ type: 'tool_use', id, name, input }] }, timestamp: iso(ago) })
  const tick = timestamp(new Date(now - 43 * MIN)).slice(0, 16)
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="scheduler" schedule="plant-check" id="r1" attempt="1" ts="${iso(43 * MIN)}">\n[scheduled-tick ${tick}, run r1] Time to run the "plant-check" schedule — its full instructions follow (also saved in schedules/plant-check.md). Execute them now.\n\nLook at the soil sensor and say if anything needs water.\n</channel>`, 43 * MIN),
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
  const proc = {
    telegram: `bun ${root}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`,
    mail: 'seeyourai internal channel mail',
    web: 'seeyourai internal channel web',
  }
  psStandIn(sh, bots.flatMap(b => [
    [b.pane, 1, '-zsh'] as const, [b.pane + 1, b.pane, 'claude'] as const,
    ...b.procs.map((c, i) => [b.pane + 2 + i, b.pane + 1, proc[c]] as const),
  ]), now - 7 * HOUR)
  hostStandIns(sh, host, {
    a: { HostName: 'demo-m1', DNSName: 'demo-m1.example.', TailscaleIPs: [PEER_IP], OS: 'macOS', Online: true },
    b: { HostName: 'demo-linux', DNSName: 'demo-linux.example.', TailscaleIPs: [OFF_IP], OS: 'linux', Online: false },
  })
}

/** A machine whose every required check passes: Claude Code (logged in), tmux, the tick, the
 *  dashboard service. Stand-ins all; nothing is run. */
function readyMachine(root: string) {
  const unit = join(root, 'seeyourai-dashboard.plist')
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
    unitPath: () => unit, env: {}, home: root,
  }
}

/** helperbot's backlog/ (Backlog.md's files): two tasks for the person, one for the bot, one done. */
function exampleBoard(root: string, now: number): void {
  const dir = join(root, 'bots', 'helperbot', 'backlog')
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), 'statuses:\n  - To Do\n  - In Progress\n  - Done\ndefault_status: To Do\ntask_prefix: task\n')
  const task = (n: number, title: string, status: string, assignee: string[], description: string, ordinal: number) =>
    writeFileSync(join(dir, 'tasks', `task-${n} - ${title}.md`), newTaskFile({ id: `task-${n}`, title, status, assignee, labels: [], ordinal, description }, new Date(now - n * HOUR)))
  task(1, 'Water the tomatoes', 'Done', ['@helperbot'], 'Watered at 15:00.', 1000)
  task(2, 'Order new soil sensor batteries', 'In Progress', ['@helperbot'], 'Two AA, from the usual shop.', 1000)
  task(3, 'Pick the plumber', 'To Do', ['@human'], 'Two quotes came in for the kitchen tap.\n\nThe first is 90 for the visit and 40 an hour; the second is 150 flat, with a week of warranty on the work.\n\nWhich one should I book? Reply on this card and I will make the call.', 1000)
  task(4, 'Confirm the dentist on Friday', 'To Do', ['@human'], 'The dentist asked for a yes or a no by Thursday.', 2000)
}

/** What helperbot put on its canvas four minutes before the pictures' moment (channels/web/canvas.ts writes the same file). */
function exampleCanvas(root: string, now: number, kind: 'a2ui' | 'view'): void {
  const V = '1.0'
  const item = (n: number, label: string, id: string) => [
    { id: `b${n}`, component: 'Button', child: `t${n}`, action: { event: { name: 'open', context: { item: id } } } },
    { id: `t${n}`, component: 'Text', text: label },
  ]
  const a2ui = [
    { version: V, createSurface: { surfaceId: 'today' } },
    { version: V, updateComponents: { surfaceId: 'today', components: [
      { id: 'root', component: 'Column', children: ['numbers', 'b1', 'b2', 'b3'] },
      { id: 'numbers', component: 'Row', children: ['open', 'done'] },
      { id: 'open', component: 'Metric', label: 'Still to do', value: '3', note: 'two need you' },
      { id: 'done', component: 'Metric', label: 'Done today', value: '5' },
      ...item(1, 'Pick the plumber', 'plumber'), ...item(2, 'Confirm the dentist', 'dentist'), ...item(3, 'Collect the parcel before five', 'parcel'),
    ] } },
  ]
  const input = kind === 'a2ui' ? { title: 'This afternoon', a2ui } : { title: "Today's board", view: '/bot/helperbot/board' }
  const set = applyShow(emptyCanvas('helperbot'), input, new Date(now - 4 * MIN))
  if (!set.ok) throw new Error(set.error)
  const web = join(root, '.seeyourai', 'channels', 'helperbot', 'web')
  mkdirSync(web, { recursive: true })
  writeFileSync(join(web, CANVAS_FILE), JSON.stringify(set.state))
}

export async function serve(ctx: StageCtx): Promise<void> {
  const empty = ctx.arg === 'empty'
  const bots = empty ? [] : BOTS
  exampleMachine(ctx.root, ctx.host, ctx.now, bots)
  if (ctx.arg === 'board' || ctx.arg === 'canvas-view') exampleBoard(ctx.root, ctx.now)
  if (ctx.arg === 'canvas-a2ui' || ctx.arg === 'canvas-view') exampleCanvas(ctx.root, ctx.now, ctx.arg === 'canvas-a2ui' ? 'a2ui' : 'view')
  const port = ctx.port
  // Two other computers: demo-m1 answers (codebot); demo-linux answers once (buildbot), at the
  // start, then stops, so it is listed from what it said last.
  let linuxUp = !empty
  const peerBots: Record<string, { name: string; status: string }[]> = { 'demo-m1': [{ name: 'codebot', status: 'RUNNING' }], 'demo-linux': [{ name: 'buildbot', status: 'RUNNING' }] }
  const peerOf = (ip: string) => (ip === PEER_IP ? 'demo-m1' : ip === OFF_IP && linuxUp ? 'demo-linux' : null)
  const peers = () => empty ? [] : [
    { name: 'demo-m1', ip: PEER_IP, port, hostname: 'demo-m1', reachable: true, self: false, version: 'example', os: 'macOS', bots: peerBots['demo-m1'] },
    { name: 'demo-linux', ip: OFF_IP, port, hostname: 'demo-linux', reachable: linuxUp, self: false, version: linuxUp ? 'example' : '', os: 'linux', bots: linuxUp ? peerBots['demo-linux'] : [] },
  ]
  // What another computer's dashboard answers (only ever asked here, in-process).
  const fromPeer = (host: string, path: string): Response => path === '/healthz' ? Response.json({ service: 'seeyourai', version: 'example' })
    : path === '/api/identity' ? Response.json({ service: 'seeyourai', version: 'example', os: host === 'demo-m1' ? 'darwin' : 'linux', hostname: host, port, bots: peerBots[host] })
    : path === '/api/fleet' ? Response.json({ bots: peerBots[host]!.map(b => ({ bot: b.name, running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] })) })
    : new Response('not here', { status: 404 })
  fence(url => (url.hostname === PEER_IP ? fromPeer('demo-m1', url.pathname) : undefined))
  await startExample({
    ctx,
    hasSession: s => bots.some(b => b.name === s),
    capture: () => SCREEN.join('\n'),
    remotePeers: async () => peers(),
    remoteFetch: async (u: string) => {
      const url = new URL(u)
      const host = peerOf(url.hostname)
      if (!host) throw new Error(`example dashboard: ${url.host} is not answering`)
      return fromPeer(host, url.pathname)
    },
    machine: empty ? readyMachine(ctx.root) : undefined,
  })
  if (linuxUp) {
    // demo-linux's one answer, then it goes quiet.
    await loopbackFetch('/api/fleet', port)
    linuxUp = false
  }
}
