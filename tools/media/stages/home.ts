// Home, a bot's tabs, Notifications and Activity. On demo-host: helperbot (Telegram, mail and web; two
// schedules; a voice thread and a transcript with Telegram, mail and schedule traffic),
// researchbot (mail and web; it crashed once, last night; on a turn right now) and homebot (Telegram declared but not
// running: it "needs you", and its watchdog log shows the relaunches that did not bring Telegram
// back). They mail each other. Two other computers are discovered: demo-mac, which answers and has
// codebot (on a task right now, as its host says), and demo-linux, which answered once (buildbot) and then stopped.
//
// arg 'empty': a computer with no bot yet and every required machine check passing, for the welcome.
// arg 'board': the same machine, with a to-do list on helperbot's Board, two things on it for you,
// a short one on researchbot's, and demo-mac's codebot answering with its own (Home's work queue); and
// their logs of card changes (the Timeline), homebot's empty.
// arg 'canvas-work' / 'canvas-throughput': the two documented examples (lib/canvas-examples.ts).
// arg 'canvas-decision': one decision card (a question, two numbers, what the tap does, a link, two Buttons).
// arg 'canvas-questions': three questions with two Buttons each (answered one after another in the pictures).
// arg 'canvas-stale': the a2ui canvas, set two hours before the pictures' moment (the stale mark).
// arg 'canvas-a2ui' / 'canvas-view': the board example, with helperbot's canvas set: a small A2UI surface, or a page of this dashboard (its Board).
// arg 'commitments': helperbot's Board with three commitments (one due soon, one overdue, one helperbot owes) among a few other cards.
// arg 'commitments-home': the same, with three more of the owner's and one ordinary card for the owner: Home's "You said you'd…" line.
// arg 'long-caption': helperbot's last web reply is a long summary of a sample run, so a call on the chat can show the whole of it.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { aboutMessage } from '../../../src/lib/channels/task-about.ts'
import { newTaskFile, patchTaskFile, stamp } from '../../../src/lib/bot/board.ts'
import { commitmentBody, withCommitmentKeys } from '../../../src/lib/bot/board-commit.ts'
import { COMMITMENT_LABEL, nudgeEntry, sourceLine } from '../../../src/lib/bot/commitment-model.ts'
import { toEvent, type FeedBy, type FeedKind } from '../../../src/lib/bot/board-feed.ts'
import { timestamp } from '../../../src/lib/core/log.ts'
import { applyShow, emptyCanvas, CANVAS_FILE } from '../../../src/lib/channels/canvas.ts'
import { decisionInput, throughputInput, workInput } from '../lib/canvas-examples.ts'
import { LONG_CALL_REPLY } from '../lib/long-reply.ts'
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

/** researchbot's screen mid-turn: Claude Code says so under its answer (the Home list's "Working"). */
const WORKING_SCREEN = [
  '> Summarise the three papers I sent',
  '',
  '✻ Reading… (14s · ↓ 2.1k tokens)',
  '',
  '────────────────────────────────────────────',
  '❯ ',
  '────────────────────────────────────────────',
  '  esc to interrupt',
]

const TELEGRAM = 'plugin:telegram@claude-plugins-official'
interface BotSpec { name: string; pane: number; emoji: string; picture?: string; displayName?: string; cmd: string; procs: ('telegram' | 'mail' | 'web')[]; token?: string }
// One of each way a bot is drawn (lib/bot/picture.ts); codebot, on demo-mac, has chosen nothing and wears its letters.
const BOTS: BotSpec[] = [
  { name: 'helperbot', pane: 1000, emoji: '🧭', picture: 'avatar', cmd: `claude --permission-mode auto --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`, procs: ['telegram', 'mail', 'web'], token: '123456789:AAHexampleExampleExampleExample00' },
  { name: 'researchbot', pane: 2000, emoji: '🔎', picture: 'emoji:🔎:sky', displayName: 'Research', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: ['mail', 'web'] },
  // Telegram declared, but its plugin is not running: the bot that needs you.
  { name: 'homebot', pane: 3000, emoji: '🏠', picture: 'text:HB:amber', cmd: `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`, procs: ['mail', 'web'], token: '987654321:AAHexampleExampleExampleExample11' },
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
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n\nAn example agent.\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `- [Reminders](reminders.md) — reminders go out 30 minutes before\n`)
    writeFileSync(join(dir, 'memory', 'reminders.md'), `---\nname: reminders\n---\nReminders go out 30 minutes before.\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, `BOT_CMD='${b.cmd}'`, `BOT_EMOJI=${b.emoji}`, ...(b.picture ? [`BOT_PICTURE=${b.picture}`] : []), ...(b.displayName ? [`BOT_DISPLAY_NAME=${b.displayName}`] : []), ...(b.token ? [`TELEGRAM_BOT_TOKEN=${b.token}`] : [])].join('\n') + '\n')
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
    [9 * HOUR - 240_000, `channel check: ${tg} STILL absent after a settled relaunch — the agent is UP but unreachable there. Continuing to retry, backed off (up to 30m).`],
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
  *capture-pane*=researchbot:*) printf '%s\\n' ${WORKING_SCREEN.map(l => `'${l}'`).join(' ')} ;;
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
    a: { HostName: 'demo-mac', DNSName: 'demo-mac.example.', TailscaleIPs: [PEER_IP], OS: 'macOS', Online: true },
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

/**
 * helperbot's backlog/ (Backlog.md's files): a to-do list with two things for the person, two ideas (drafts), mixed
 * priorities and ages, a task in progress, and a Done lane of 13 (more than the 10 it shows).
 * The To Do positions are the queue, and are not the Priority order (the plumber, for you, is second
 * behind a smoke alarm check), so the Queue and the other sorts look different.
 */
function exampleBoard(root: string, now: number): void {
  const dir = join(root, 'bots', 'helperbot', 'backlog')
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), 'statuses:\n  - To Do\n  - In Progress\n  - Done\ndefault_status: To Do\ntask_prefix: task\n')
  /** `made` and `touched`: how long before `now` it was created and last changed (touched = made: never changed since). */
  const task = (n: number, title: string, status: string, assignee: string[], description: string, ordinal: number, o: { priority?: string; made?: number; touched?: number } = {}) => {
    const made = new Date(now - (o.made ?? n * HOUR))
    let raw = newTaskFile({ id: `task-${n}`, title, status, assignee, labels: [], ordinal, description }, made)
    if (o.priority || o.touched !== undefined) raw = patchTaskFile(raw, { title, ...(o.priority ? { priority: o.priority } : {}) }, new Date(now - (o.touched ?? o.made ?? n * HOUR)))
    writeFileSync(join(dir, 'tasks', `task-${n} - ${title}.md`), raw)
  }
  const DAY = 24 * HOUR
  task(1, 'Water the tomatoes', 'Done', ['@helperbot'], 'Watered at 15:00.', 1000)
  task(2, 'Order new soil sensor batteries', 'In Progress', ['@helperbot'], 'Two AA, from the usual shop.', 1000, { priority: 'medium', made: 2 * DAY, touched: 2 * HOUR })
  task(3, 'Pick the plumber', 'To Do', ['@human'], 'Two quotes came in for the kitchen tap.\n\nThe first is 90 for the visit and 40 an hour; the second is 150 flat, with a week of warranty on the work.\n\nWhich one should I book? Reply on this card and I will make the call.', 2000, { priority: 'high', made: 3 * HOUR })
  // Task 3 is the one the task page is pictured on: a Markdown description, acceptance criteria (one ticked), labels.
  {
    const file = join(dir, 'tasks', 'task-3 - Pick the plumber.md')
    let raw = readFileSync(file, 'utf8')
    raw = raw.replace('labels: []', 'labels:\n  - house\n  - quotes')
    raw = raw.replace(/\n*$/, '\n') + '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [x] #1 Both quotes are in writing\n- [ ] #2 One plumber is booked for the week of the 14th\n- [ ] #3 The other is told thank you\n<!-- AC:END -->\n'
    raw = raw.replace('Two quotes came in for the kitchen tap.\n\nThe first is 90 for the visit and 40 an hour; the second is 150 flat, with a week of warranty on the work.', 'Two quotes came in for the **kitchen tap**.\n\n- The first is 90 for the visit and 40 an hour.\n- The second is 150 flat, with a week of *warranty* on the work.')
    writeFileSync(file, raw)
  }
  // Task 2 carries two links, for the picture of the Links box: a pull request on an example repository and a plain page.
  {
    const file = join(dir, 'tasks', 'task-2 - Order new soil sensor batteries.md')
    const raw = patchTaskFile(readFileSync(file, 'utf8'), { links: [{ url: 'https://github.com/example-org/example-repo/pull/92' }, { url: 'https://example.com/docs/battery-sizes', label: 'Battery sizes' }] }, new Date(now - 2 * HOUR))
    writeFileSync(file, raw)
  }
  task(4, 'Confirm the dentist on Friday', 'To Do', ['@human'], 'The dentist asked for a yes or a no by Thursday.', 3000, { priority: 'medium', made: 4 * HOUR + 20 * 60_000, touched: 90 * 60_000 })
  task(5, 'Renew the library books', 'To Do', ['@helperbot'], 'Three are due on Monday.', 7000, { priority: 'low', made: 3 * DAY, touched: 2 * DAY })
  task(6, 'Order a new watering can', 'To Do', ['@helperbot'], 'The green one cracked.', 4000, { priority: 'medium', made: 2 * DAY, touched: 5 * HOUR })
  task(7, 'Check the smoke alarms', 'To Do', ['@helperbot'], 'Test each one and note which need a battery.', 1000, { priority: 'high', made: 6 * DAY, touched: DAY + 2 * HOUR })
  task(8, 'Sort the seed packets', 'To Do', ['@helperbot'], 'By month to sow.', 9000, { priority: 'low', made: 9 * DAY })
  task(9, 'Plan the weekend trip', 'To Do', ['@helperbot'], 'Three places in mind.', 6000, { made: 5 * DAY, touched: 4 * DAY })
  task(10, 'Back up the photos', 'To Do', ['@helperbot'], 'Last backup was in November.', 5000, { priority: 'medium', made: 12 * DAY, touched: 10 * DAY })
  task(11, 'Book the car service', 'To Do', ['@helperbot'], 'Before the end of the month.', 8000, { priority: 'low', made: 14 * DAY, touched: 13 * DAY })
  task(12, 'Repot the basil', 'In Progress', ['@helperbot'], 'Waiting for the bigger pot.', 2000, { made: DAY, touched: 6 * HOUR })
  // Two ideas: drafts, noted but not accepted into the queue yet (backlog/drafts/).
  mkdirSync(join(dir, 'drafts'), { recursive: true })
  const idea = (n: number, title: string, description: string, made: number) =>
    writeFileSync(join(dir, 'drafts', `draft-${n} - ${title}.md`), newTaskFile({ id: `DRAFT-${n}`, title, status: 'Draft', assignee: [], labels: [], description }, new Date(now - made)))
  idea(1, 'Put a rain sensor on the greenhouse', 'It would let me close the vents before the storm, not after.', 20 * HOUR)
  idea(2, 'Keep a seed catalogue', 'One page per packet: when to sow, and how many are left.', 30 * HOUR)
  const finished = ['Return the drill', 'Pay the water bill', 'Update the router', 'Label the freezer', 'Mend the gate latch', 'Clean the gutters',
    'Write the packing list', 'Book the vet', 'Reset the thermostat', 'Order the compost', 'Fix the squeaky door', 'Renew the parking permit']
  finished.forEach((title, i) => task(13 + i, title, 'Done', ['@helperbot'], '', 2000 + i * 1000, { priority: i % 3 === 0 ? 'high' : i % 3 === 1 ? 'low' : undefined, made: (3 + i) * DAY, touched: (2 + i) * DAY }))
}

/**
 * arg 'commitments': helperbot's Board with three commitment cards (lib/bot/commitment-model.ts), made as `board commit`
 * makes them, from the owner's chat on the stage's own day (2 December 2026, a Wednesday): one the owner said they would
 * do that is due Friday, one three days overdue, and one helperbot promised, due Monday. Two ordinary cards beside them.
 */
/**
 * arg 'commitments-home': the 'commitments' board, and three more things the owner said they would do, so Home's
 * "You said you'd…" shows three (the overdue renewal first, asked on Sunday) and "and 2 more"; and one ordinary card for
 * the owner, which stays under "Waiting on you".
 */
function exampleCommitmentsHome(root: string, now: number): void {
  exampleCommitments(root, now)
  const dir = join(root, 'bots', 'helperbot', 'backlog')
  const club = join(dir, 'tasks', 'help-2 - Renew the garden club membership.md')
  const askedAt = new Date(now - 3 * 24 * HOUR) // the Sunday before the stage's Wednesday
  askedAt.setHours(9, 30, 0, 0)
  writeFileSync(club, readFileSync(club, 'utf8').replace(/^nudges: \[\]$/m, `nudges:\n  - '${nudgeEntry({ at: askedAt, due: '2026-11-29', kind: 'first' })}'`))
  const more: [string, string, string, string][] = [
    ['Call the roofer back', '2026-12-03', 'I need to call the roofer back tomorrow.', 'msg-roof'],
    ['Pay the water bill', '2026-12-09', 'The water bill came, I will pay it next week.', 'msg-water'],
    ['Pick up the bike from the shop', '2026-12-15', 'The bike is ready mid month, I have to pick it up.', 'msg-bike'],
  ]
  more.forEach(([title, due, said, msg], i) => {
    const made = new Date(now - (i + 1) * HOUR)
    let raw = newTaskFile({ id: `HELP-${6 + i}`, title, status: 'To Do', assignee: ['@human'], labels: [COMMITMENT_LABEL], ordinal: (6 + i) * 1000, description: commitmentBody({ thread: 'main', id: msg, ts: made.toISOString(), text: said }, 'you') }, made)
    raw = withCommitmentKeys(raw, due, sourceLine({ thread: 'main', id: msg, ts: made }))
    writeFileSync(join(dir, 'tasks', `help-${6 + i} - ${title}.md`), raw)
  })
  writeFileSync(join(dir, 'tasks', 'help-9 - Choose the paint colour for the shed.md'),
    newTaskFile({ id: 'HELP-9', title: 'Choose the paint colour for the shed', status: 'To Do', assignee: ['@human'], labels: [], ordinal: 9000, description: 'Two samples are on the porch: sage or slate?' }, new Date(now - 5 * HOUR)))
}

function exampleCommitments(root: string, now: number): void {
  const dir = join(root, 'bots', 'helperbot', 'backlog')
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), 'statuses:\n  - To Do\n  - In Progress\n  - Done\ndefault_status: To Do\ntask_prefix: help\n')
  const DAY = 24 * HOUR
  const rows: [string, string[], string, string | null, string, number][] = [
    ['Book the electrician for the shed', ['@human'], '2026-12-04', 'The shed is built. Next I have to book the electrician.', 'msg-shed', 2 * HOUR],
    ['Renew the garden club membership', ['@human'], '2026-11-29', 'Remind me, I still have to renew the garden club.', 'msg-club', 6 * DAY],
    ['Find the permit form for the shed', ['@helperbot'], '2026-12-07', 'Can you find the permit form for the shed by Monday?', 'msg-form', 3 * HOUR],
    ['Order new soil sensor batteries', ['@helperbot'], '', null, '', DAY],
    ['Sort the seed packets', ['@helperbot'], '', null, '', 2 * DAY],
  ]
  rows.forEach(([title, assignee, due, said, msg, ago], i) => {
    const made = new Date(now - ago)
    const description = said ? commitmentBody({ thread: 'main', id: msg, ts: made.toISOString(), text: said }, assignee[0] === '@human' ? 'you' : 'agent') : 'Two AA, from the usual shop.'
    let raw = newTaskFile({ id: `HELP-${i + 1}`, title, status: 'To Do', assignee, labels: said ? [COMMITMENT_LABEL] : [], ordinal: (i + 1) * 1000, description }, made)
    if (said) raw = withCommitmentKeys(raw, due, sourceLine({ thread: 'main', id: msg, ts: made }))
    writeFileSync(join(dir, 'tasks', `help-${i + 1} - ${title}.md`), raw)
  })
}

/** researchbot's own, shorter board: one thing in hand and two queued, for Home's Working on now and Queue. */
function exampleResearchBoard(root: string, now: number): void {
  const dir = join(root, 'bots', 'researchbot', 'backlog')
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), 'statuses:\n  - To Do\n  - In Progress\n  - Done\ndefault_status: To Do\ntask_prefix: task\n')
  const rows: [string, string, number, string[]?, string?][] = [['Summarise the energy tariffs', 'In Progress', 1000], ['Compare two heat pump quotes', 'To Do', 1000], ['Find the boiler manual', 'To Do', 2000],
    // Two for you: Home's Waiting on you then has researchbot beside helperbot, with a high and a low one.
    ['Choose which tariff to switch to', 'To Do', 3000, ['@human'], 'high'], ['Approve the survey budget', 'To Do', 4000, ['@human'], 'low']]
  rows.forEach(([title, status, ordinal, assignee, priority], i) => {
    let raw = newTaskFile({ id: `task-${i + 1}`, title, status, assignee: assignee ?? ['@researchbot'], labels: [], ordinal, description: '' }, new Date(now - (i + 1) * HOUR))
    if (priority) raw = patchTaskFile(raw, { title, priority }, new Date(now - (i + 1) * HOUR))
    writeFileSync(join(dir, 'tasks', `task-${i + 1} - ${title}.md`), raw)
  })
}

/** researchbot's chat holds a message the person sent from a card's page (the marker line of lib/channels/task-about.ts), and its answer. */
function exampleCardChat(root: string, now: number): void {
  const dir = join(root, '.seeyourai', 'channels', 'researchbot', 'web', 'threads')
  mkdirSync(dir, { recursive: true })
  const rows: [string, string, number][] = [
    ['in', aboutMessage('task-4', 'Choose which tariff to switch to', 'Which of the two is cheaper over two years?')!, 20 * MIN],
    ['out', 'The fixed one, by about 90 pounds, if prices stay where they are. I put both side by side in the card description.', 19 * MIN],
  ]
  appendFileSync(join(dir, 'voice.jsonl'), rows.map(([direction, text, ago], i) => JSON.stringify({ id: `card-${i}`, direction, text, ts: new Date(now - ago).toISOString() })).join('\n') + '\n')
}

/** arg 'card-preview': helperbot's chat names two of its cards, and one of them has notes, for the pane's card preview. */
function exampleCardLinksChat(root: string, now: number): void {
  const board = join(root, 'bots', 'helperbot', 'backlog', 'tasks')
  const file = join(board, 'task-2 - Order new soil sensor batteries.md')
  let raw = readFileSync(file, 'utf8')
  raw = patchTaskFile(raw, { comment: { author: '@helperbot', created: stamp(new Date(now - 3 * HOUR)), body: 'Found the right size: two AA, alkaline.' } }, new Date(now - 3 * HOUR))
  raw = patchTaskFile(raw, { comment: { author: '@human', created: stamp(new Date(now - 100 * MIN)), body: 'Get the rechargeable ones if they are close in price.' } }, new Date(now - 100 * MIN))
  raw = patchTaskFile(raw, { comment: { author: '@helperbot', created: stamp(new Date(now - 2 * HOUR)), body: 'Rechargeable pack is 4 pounds more. Adding it to the order.' } }, new Date(now - 2 * HOUR))
  writeFileSync(file, raw)
  const dir = join(root, '.seeyourai', 'channels', 'helperbot', 'web', 'threads')
  mkdirSync(dir, { recursive: true })
  const rows: [string, string, number][] = [
    ['in', 'What is going on with the batteries?', 6 * MIN],
    ['out', 'I am on it as TASK-2: the order is ready to place. TASK-3 is waiting on you, the plumber quotes are in.', 5 * MIN],
  ]
  appendFileSync(join(dir, 'voice.jsonl'), rows.map(([direction, text, ago], i) => JSON.stringify({ id: `links-${i}`, direction, text, ts: new Date(now - ago).toISOString() })).join('\n') + '\n')
}

/** researchbot with a long queue: fourteen more To Do cards after its first two, to show the page stays usable when the queue is long. */
function exampleLongQueue(root: string, now: number): void {
  const dir = join(root, 'bots', 'researchbot', 'backlog', 'tasks')
  const titles = ['Read the insulation guide', 'List the loft hatch sizes', 'Price a smart thermostat', 'Check the grant rules', 'Compare window quotes', 'Find the meter reading',
    'Summarise the solar report', 'Look up the bin days', 'Collect the warranty cards', 'Draft the survey questions', 'Check the boiler service date', 'Map the radiator sizes',
    'Note the water supplier terms', 'Tidy the research folder']
  titles.forEach((title, i) => {
    const n = 20 + i
    writeFileSync(join(dir, `task-${n} - ${title}.md`), newTaskFile({ id: `task-${n}`, title, status: 'To Do', assignee: ['@researchbot'], labels: [], ordinal: 10_000 + i * 1000, description: '' }, new Date(now - (n + 1) * HOUR)))
  })
}

/**
 * The log of card changes (the Board's Timeline, Activity's Tasks view) for helperbot and researchbot:
 * a mix of kinds over three days, some with a reason and some without, made by the bots and from the
 * dashboard. Ids and titles are the example boards' own, so every
 * link opens a card that is there; the ideas and the removed card are the ones that are not cards.
 */
function exampleFeed(root: string, now: number): void {
  type Line = [ago: number, kind: FeedKind, id: string, title: string, o: { from?: string; to?: string; text?: string; why?: string; by?: FeedBy }]
  const DAY = 24 * HOUR
  const write = (bot: string, lines: Line[]) => {
    const text = lines.map(([ago, kind, id, title, o]) => JSON.stringify(toEvent({ id, title, kind, from: o.from, to: o.to, text: o.text, why: o.why }, bot, o.by ?? 'bot', new Date(now - ago)))).reverse().join('\n')
    writeFileSync(join(root, 'bots', bot, '.watchdog', 'board-feed.jsonl'), `${text}\n`)
  }
  write('helperbot', [
    [12 * MIN, 'status', 'task-2', 'Order new soil sensor batteries', { from: 'To Do', to: 'In Progress', why: 'The soil sensors reported low batteries tonight.' }],
    [35 * MIN, 'note', 'task-2', 'Order new soil sensor batteries', { text: 'An 8 pack is cheaper than two singles. Ordering that.' }],
    [40 * MIN, 'note', 'task-3', 'Pick the plumber', { text: 'The second quote includes the new washer. The first does not.' }],
    [70 * MIN, 'assignee', 'task-3', 'Pick the plumber', { from: '@helperbot', to: '@human', why: 'I cannot choose between two prices for you.' }],
    [100 * MIN, 'labels', 'task-3', 'Pick the plumber', { from: 'house', to: 'house, quotes' }],
    [3 * HOUR + 40 * MIN, 'added', 'task-3', 'Pick the plumber', { to: 'To Do' }],
    [2 * HOUR, 'status', 'task-1', 'Water the tomatoes', { from: 'In Progress', to: 'Done', why: 'Watered at noon, as planned.' }],
    [3 * HOUR, 'reorder', 'task-7', 'Check the smoke alarms', { from: '3', to: '1', by: 'person' }],
    [3 * HOUR + 20 * MIN, 'priority', 'task-7', 'Check the smoke alarms', { from: 'medium', to: 'high', by: 'person' }],
    [5 * HOUR, 'added', 'task-12', 'Repot the basil', { to: 'To Do' }],
    [22 * HOUR, 'status', 'task-12', 'Repot the basil', { from: 'To Do', to: 'In Progress' }],
    [24 * HOUR, 'idea', 'draft-1', 'Put a rain sensor on the greenhouse', {}],
    [26 * HOUR, 'accepted', 'task-6', 'Order a new watering can', { from: 'draft-3', to: 'task-6', by: 'person' }],
    [28 * HOUR, 'status', 'task-13', 'Return the drill', { from: 'In Progress', to: 'Done', why: 'Dropped it back on the way to the shop.' }],
    [30 * HOUR, 'removed', 'task-40', 'Buy a second hose', { from: 'To Do' }],
    [DAY + 8 * HOUR, 'description', 'task-9', 'Plan the weekend trip', { text: 'description changed', by: 'unknown' }],
    [2 * DAY + 3 * HOUR, 'title', 'task-5', 'Renew the library books', { from: 'Library books', to: 'Renew the library books' }],
    [2 * DAY + 5 * HOUR, 'status', 'task-14', 'Pay the water bill', { from: 'To Do', to: 'Done' }],
  ])
  write('researchbot', [
    [25 * MIN, 'status', 'task-1', 'Summarise the energy tariffs', { from: 'To Do', to: 'In Progress', why: 'You asked for it this morning.' }],
    [4 * HOUR, 'added', 'task-2', 'Compare two heat pump quotes', { to: 'To Do', why: 'Both quotes arrived by mail.' }],
    [6 * HOUR, 'assignee', 'task-3', 'Find the boiler manual', { from: 'nobody', to: '@researchbot' }],
    [25 * HOUR, 'labels', 'task-3', 'Find the boiler manual', { from: 'none', to: 'house' }],
    [DAY + 6 * HOUR, 'status', 'task-3', 'Find the boiler manual', { from: 'In Progress', to: 'To Do', why: 'Waiting for the model number from you.' }],
  ])
}

/** What helperbot put on its canvas four minutes before the pictures' moment (channels/web/canvas.ts writes the same file). */
function exampleCanvas(root: string, now: number, kind: 'a2ui' | 'view' | 'work' | 'throughput' | 'stale' | 'questions' | 'decision'): void {
  const V = '1.0'
  // Three questions, a Row of two Buttons under each: answering one must not hold up the others.
  const question = (n: number, text: string, yes: string, no: string) => [
    { id: `q${n}`, component: 'Text', text },
    { id: `r${n}`, component: 'Row', children: [`y${n}`, `n${n}`] },
    { id: `y${n}`, component: 'Button', child: `ty${n}`, action: { event: { name: 'answer', context: { question: n, answer: 'yes' } } } },
    { id: `ty${n}`, component: 'Text', text: yes },
    { id: `n${n}`, component: 'Button', child: `tn${n}`, action: { event: { name: 'answer', context: { question: n, answer: 'no' } } } },
    { id: `tn${n}`, component: 'Text', text: no },
  ]
  const questions = [
    { version: V, createSurface: { surfaceId: 'quick' } },
    { version: V, updateComponents: { surfaceId: 'quick', components: [
      { id: 'root', component: 'Column', children: ['q1', 'r1', 'q2', 'r2', 'q3', 'r3'] },
      ...question(1, 'Water the herb garden tonight?', 'Yes, water it', 'Not tonight'),
      ...question(2, 'Order more coffee filters?', 'Yes, order', 'Later'),
      ...question(3, 'Move the plumber to Friday?', 'Yes, Friday', 'Keep Thursday'),
    ] } },
  ]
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
  const input = kind === 'questions' ? { title: 'Three quick questions', a2ui: questions } : kind === 'a2ui' || kind === 'stale' ? { title: 'This afternoon', a2ui }
    : kind === 'work' ? workInput() : kind === 'decision' ? decisionInput() : kind === 'throughput' ? throughputInput()
    : { title: "Today's board", view: '/bot/helperbot/board' }
  const set = applyShow(emptyCanvas('helperbot'), input, new Date(now - (kind === 'stale' ? 2 * 60 : 4) * MIN))
  if (!set.ok) throw new Error(set.error)
  const web = join(root, '.seeyourai', 'channels', 'helperbot', 'web')
  mkdirSync(web, { recursive: true })
  writeFileSync(join(web, CANVAS_FILE), JSON.stringify(set.state))
}

/**
 * What demo-mac answers for codebot's read-only tabs on this computer (arg 'remote-tabs'): its own
 * board, the calendar and run history for codebot alone, as that computer's own routes would.
 */
const REMOTE_READS: Record<string, (now: number) => unknown> = {
  '/api/bot/codebot/board': now => {
    const at = (h: number) => new Date(now - h * 3600_000).toISOString().slice(0, 10)
    const t = (id: string, title: string, status: string, o: Record<string, unknown> = {}) => ({ id, title, status, assignee: ['@codebot'], labels: [], dependencies: [], created: at(30), updated: at(2), description: '', notes: '', comments: [], ...o })
    return {
      bot: 'codebot', exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done',
      tasks: [
        t('task-1', 'Fix the flaky login test', 'In Progress', { priority: 'high', ordinal: 1 }),
        t('task-2', 'Update the build image', 'To Do', { ordinal: 1, labels: ['build'] }),
        t('task-3', 'Write the release notes', 'To Do', { ordinal: 2, assignee: ['@human'], priority: 'medium' }),
        t('task-4', 'Check the nightly test report', 'To Do', { ordinal: 3 }),
        t('task-5', 'Rename the demo project', 'Done', { ordinal: 1 }),
      ],
      ideas: [t('task-6', 'Cache the test fixtures between runs', 'To Do')],
    }
  },
  '/api/bot/codebot/board/feed': () => ({ bot: 'codebot', events: [] }),
  '/api/calendar': now => {
    const day = new Date(now)
    const iso = (h: number, m = 0) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString() }
    const rec = (schedule: string, cron: string, human: string, perDay: number, intervalMin: number | null) =>
      ({ bot: 'codebot', schedule, cron, human, next: iso(23), perDay, sampleDay: 'today', sampleIsToday: true, firstAt: '00:00', lastAt: '23:30', intervalMin, times: [], daysActive: [] })
    return {
      days: [{ key: 'today', label: 'Today', weekday: day.toLocaleDateString('en-US', { weekday: 'short' }), day: day.getDate(), month: day.toLocaleDateString('en-US', { month: 'short' }), events: [
        { iso: iso(9), bot: 'codebot', schedule: 'nightly-tests', cron: '0 9 * * *', human: 'every day at 09:00', body: '' },
        { iso: iso(17, 30), bot: 'codebot', schedule: 'release-check', cron: '30 17 * * 1-5', human: 'weekdays at 17:30', body: '' },
      ] }],
      recurring: [rec('ci-watch', '*/30 * * * *', 'every 30 minutes', 48, 30)],
      unfinished: [],
      generatedAt: new Date(now).toISOString(),
    }
  },
  '/api/schedules/runs': now => {
    const ago = (h: number) => new Date(now - h * 3600_000).toISOString()
    const counts = (ran: number, noReply = 0) => ({ ran, running: 0, noReply, error: 0, missed: 0 })
    return {
      generatedAt: new Date(now).toISOString(), days: 7, lastDay: counts(49, 1),
      bots: [{ bot: 'codebot', running: true, schedules: [
        { name: 'ci-watch', cron: '*/30 * * * *', human: 'every 30 minutes', last: { outcome: 'ran', at: ago(0.3), durationMs: 41_000 }, counts: counts(330), lastDay: counts(47), recent: [] },
        { name: 'nightly-tests', cron: '0 9 * * *', human: 'every day at 09:00', last: { outcome: 'ran', at: ago(5), durationMs: 380_000 }, counts: counts(7), lastDay: counts(1), recent: [] },
        { name: 'release-check', cron: '30 17 * * 1-5', human: 'weekdays at 17:30', last: { outcome: 'no-reply', at: ago(20) }, counts: counts(4, 1), lastDay: counts(1, 1), recent: [] },
      ] }],
    }
  },
}

export async function serve(ctx: StageCtx): Promise<void> {
  const empty = ctx.arg === 'empty'
  const bots = empty ? [] : BOTS
  exampleMachine(ctx.root, ctx.host, ctx.now, bots)
  if (ctx.arg === 'long-caption') {
    appendFileSync(join(ctx.root, '.seeyourai', 'channels', 'helperbot', 'web', 'threads', 'voice.jsonl'),
      JSON.stringify({ id: 'voice-long', direction: 'out', text: LONG_CALL_REPLY, ts: new Date(ctx.now - 30 * MIN).toISOString() }) + '\n')
  }
  if (ctx.arg === 'long-queue') { exampleResearchBoard(ctx.root, ctx.now); exampleLongQueue(ctx.root, ctx.now) }
  if (ctx.arg === 'board' || ctx.arg === 'card-preview') { exampleBoard(ctx.root, ctx.now); exampleResearchBoard(ctx.root, ctx.now); exampleFeed(ctx.root, ctx.now); exampleCardChat(ctx.root, ctx.now) }
  if (ctx.arg === 'card-preview') { exampleCardLinksChat(ctx.root, ctx.now); appendFileSync(join(ctx.root, '.seeyourai', 'config'), 'LEAD_BOT=helperbot\n') }
  if (ctx.arg === 'canvas-view') exampleBoard(ctx.root, ctx.now)
  if (ctx.arg === 'commitments') exampleCommitments(ctx.root, ctx.now)
  if (ctx.arg === 'commitments-home') exampleCommitmentsHome(ctx.root, ctx.now)
  if (ctx.arg === 'canvas-full-chat') {
    exampleBoard(ctx.root, ctx.now)
    exampleCanvas(ctx.root, ctx.now, 'a2ui')
  }
  if (ctx.arg === 'canvas-a2ui' || ctx.arg === 'canvas-view' || ctx.arg === 'canvas-work' || ctx.arg === 'canvas-throughput' || ctx.arg === 'canvas-stale' || ctx.arg === 'canvas-questions' || ctx.arg === 'canvas-decision') exampleCanvas(ctx.root, ctx.now, ctx.arg.slice('canvas-'.length) as 'a2ui' | 'view' | 'work' | 'throughput' | 'stale' | 'questions' | 'decision')
  const port = ctx.port
  // Two other computers: demo-mac answers (codebot); demo-linux answers once (buildbot), at the
  // start, then stops, so it is listed from what it said last.
  let linuxUp = !empty
  const peerBots: Record<string, { name: string; status: string }[]> = { 'demo-mac': [{ name: 'codebot', status: 'RUNNING' }], 'demo-linux': [{ name: 'buildbot', status: 'RUNNING' }] }
  const peerOf = (ip: string) => (ip === PEER_IP ? 'demo-mac' : ip === OFF_IP && linuxUp ? 'demo-linux' : null)
  const peers = () => empty ? [] : [
    { name: 'demo-mac', ip: PEER_IP, port, hostname: 'demo-mac', reachable: true, self: false, version: 'example', os: 'macOS', bots: peerBots['demo-mac'] },
    { name: 'demo-linux', ip: OFF_IP, port, hostname: 'demo-linux', reachable: linuxUp, self: false, version: linuxUp ? 'example' : '', os: 'linux', bots: linuxUp ? peerBots['demo-linux'] : [] },
  ]
  // What another computer's dashboard answers (only ever asked here, in-process).
  const fromPeer = (host: string, path: string): Response => path === '/healthz' ? Response.json({ service: 'seeyourai', version: 'example' })
    : path === '/api/identity' ? Response.json({ service: 'seeyourai', version: 'example', os: host === 'demo-mac' ? 'darwin' : 'linux', hostname: host, port, bots: peerBots[host] })
    : path === '/api/fleet' ? Response.json({ bots: peerBots[host]!.map(b => ({ bot: b.name, running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], ...(b.name === 'codebot' ? { working: true } : {}) })) })
    : ctx.arg === 'remote-tabs' && host === 'demo-mac' && REMOTE_READS[path] ? Response.json(REMOTE_READS[path]!(ctx.now))
    : path === '/api/board/work' && ctx.arg === 'board' && host === 'demo-mac' ? Response.json({ bots: [{ bot: 'codebot', now: [{ id: 'task-1', title: 'Fix the flaky login test', priority: 'high' }], queue: [{ id: 'task-2', title: 'Update the build image' }, { id: 'task-3', title: 'Choose the release date', priority: 'medium', waiting: true }, { id: 'task-4', title: 'Write the release notes' }], done: [{ id: 'task-5', title: 'Pin the base image', updated: new Date(ctx.now - 3 * HOUR).toISOString() }, { id: 'task-6', title: 'Speed up the build cache', updated: new Date(ctx.now - 30 * HOUR).toISOString() }], counts: { now: 1, queue: 3, done: 2 } }] })
    : new Response('not here', { status: 404 })
  fence(url => (url.hostname === PEER_IP ? fromPeer('demo-mac', url.pathname) : undefined))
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
    // That read also touched each bot's "working" look (a screen read in the background): let it finish, so the first draw has it.
    await new Promise(r => setTimeout(r, 400))
    linuxUp = false
  }
}
