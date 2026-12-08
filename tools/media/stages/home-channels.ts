// Home's last line on every channel (stages/home-channels.ts). On demo-host: helperbot's last word
// was a Telegram message, gardenbot's a mail, notesbot's a web chat. One other computer,
// demo-mac, with buildbot (its host sends its last line, a Telegram reply) and oldbot (an older
// build that sends none: Home keeps "Tap to chat"), "discovered" and answered in-process.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const PEER = 'demo-mac'
const PEER_IP = '100.64.0.2'
const BOTS = [
  { name: 'helperbot', pane: 1000, running: true },
  { name: 'gardenbot', pane: 2000, running: true },
  { name: 'notesbot', pane: 3000, running: true },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const ago = (min: number) => new Date(now - min * MIN).toISOString()
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  // Each bot's voice thread: when its web chat last spoke.
  const thread = (bot: string, rows: [string, 'in' | 'out', string, number][]) => {
    const dir = join(home, 'channels', bot, 'web', 'threads')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'voice.jsonl'), rows.map(([id, direction, text, min]) => JSON.stringify({ id, direction, text, ts: ago(min) })).join('\n') + '\n')
  }
  thread('helperbot', [['a1', 'in', 'What is on the list for this afternoon?', 190], ['a2', 'out', 'Water the tomatoes and pick up the parcel before five.', 189]])
  thread('gardenbot', [['b1', 'in', 'Is the greenhouse door shut?', 1500], ['b2', 'out', 'Yes, it was closed at 9:10.', 1499]])
  thread('notesbot', [['c1', 'out', 'Anything to add to the shopping list?', 12], ['c2', 'in', 'Add oat milk and lemons.', 4]])
  // Which bots notify (Notifications): gardenbot only when urgent, notesbot not at all, helperbot on.
  writeFileSync(join(home, 'notify-settings.json'), JSON.stringify({ bots: { gardenbot: 'urgent', notesbot: 'off' } }))
  // Transcripts: what helperbot and gardenbot did on their other channels, after those threads.
  const transcript = (bot: string, lines: string[]) => {
    const dir = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', bot)))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'example-session.jsonl'), lines.join('\n') + '\n')
  }
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: ago(min) })
  transcript('helperbot', [
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="alex" ts="${ago(41)}">\nAre we out of milk?\n</channel>`, 41),
  ])
  transcript('gardenbot', [
    prompt(`<channel source="mail" from="helperbot" to="gardenbot" subject="Parcel locker code" id="m1" ts="${ago(26)}" hops="1" conversation_id="c1">\n\u2709\ufe0f  Parcel locker code\n\nThe locker code is on the delivery note photo.\n</channel>`, 26),
  ])

  const { sh } = standIns(root)
  sh('tmux', `args="$*"
case "$args" in
${BOTS.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((now - 7 * HOUR) / 1000)} ;;`).join('\n')}
  *capture-pane*) printf '%s\\n' '> What is on the list for this afternoon?' '' '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.' '' '────────────────────────────────────────────' '❯ ' '────────────────────────────────────────────' ;;
  *) exit 1 ;;
esac`)
  psStandIn(sh, BOTS.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ] as const), now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const peer = { name: PEER, ip: PEER_IP, port: ctx.port, reachable: true, self: false, version: 'example', bots: [{ name: 'buildbot', status: 'RUNNING' }, { name: 'oldbot', status: 'RUNNING' }] }
  const running = new Set(BOTS.map(b => b.name))
  const web = { channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] }
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    capture: () => ['> What is on the list for this afternoon?', '', '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────'].join('\n'),
    remotePeers: async () => [peer],
    // demo-mac's own fleet (only ever asked here, in-process): buildbot's host sends its last
    // line on any channel, oldbot's is an older build that does not.
    remoteFetch: async (u: string) => new URL(u).pathname === '/api/fleet'
      ? Response.json({ bots: [
        { bot: 'buildbot', running: true, ...web, lastActivity: { source: 'telegram', direction: 'out', text: 'The nightly build passed, 212 tests.', ts: new Date(ctx.now - 7 * MIN).toISOString() } },
        { bot: 'oldbot', running: true, ...web },
      ] })
      : new Response('not here', { status: 404 }),
  })
}
