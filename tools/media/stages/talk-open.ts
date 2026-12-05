// Talk opens at once, and Chat's "All channels". On demo-host: helperbot and gardenbot running,
// notesbot stopped; one other computer, demo-m1, with buildbot, "discovered" and answered
// in-process. helperbot has a voice thread and a transcript holding Telegram, mail and schedule
// traffic around it. (The scenes that picture the bot list still coming hold it in the browser.)

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { timestamp } from '../../../src/lib/core/log.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const PEER = 'demo-m1'
const PEER_IP = '100.64.0.2'
const BOTS = [
  { name: 'helperbot', pane: 1000, running: true },
  { name: 'gardenbot', pane: 2000, running: true },
  { name: 'notesbot', pane: 0, running: false },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  for (const b of BOTS) {
    const dir = join(root, 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  // helperbot's voice thread.
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  // The thread began at 14:00, 53 minutes before the pictures' moment.
  const t0 = now - 53 * MIN
  const line = (id: string, direction: 'in' | 'out', text: string, min: number) => JSON.stringify({ id, direction, text, ts: new Date(t0 + min * 60_000).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    line('m1', 'in', 'What is on the list for this afternoon?', 0),
    line('m2', 'out', 'Three things: water the tomatoes, reply to the plumber, and pick up the parcel before five.', 1),
    line('m3', 'in', 'Remind me about the parcel at four.', 2),
    line('m4', 'out', 'Done. I will ping you at 4:00.', 2),
  ].join('\n') + '\n')
  // helperbot's transcript: what it did on its other channels around that thread.
  const projects = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', BOT)))
  mkdirSync(projects, { recursive: true })
  const when = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: when(min) })
  const call = (id: string, name: string, input: object, min: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'example', content: [{ type: 'tool_use', id, name, input }] }, timestamp: when(min) })
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="scheduler" schedule="plant-check" id="r1" attempt="1" ts="${when(-3)}">\n[scheduled-tick ${timestamp(new Date(t0 - 3 * MIN)).slice(0, 16)}, run r1] Time to run the "plant-check" schedule — its full instructions follow (also saved in schedules/plant-check.md). Execute them now.\n\nLook at the soil sensor and say if anything needs water.\n</channel>`, -3),
    call('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'The tomatoes are dry: 18% soil moisture.' }, -2),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="alex" ts="${when(-1.5)}">\nThanks, I will water them after lunch.\n</channel>`, -1.5),
    prompt(`<channel source="mail" from="gardenbot" to="${BOT}" subject="Parcel locker code" id="m1" ts="${when(1.5)}" hops="1" conversation_id="c1">\n✉️  Parcel locker code\n\nThe locker code for the parcel is on the delivery note photo.\n</channel>`, 1.5),
    call('tu2', 'mcp__mail__send_mail', { to: 'gardenbot', subject: 'Re: Parcel locker code', body: 'Got it, thanks. I will add it to the 4:00 reminder.' }, 1.6),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="42" user="alex" image_path="/tmp/example/inbox/delivery-note.jpg" ts="${when(3)}">\nHere is the delivery note.\n</channel>`, 3),
    call('tu3', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'Saved. The locker code goes in your 4:00 reminder.' }, 3.2),
  ].join('\n') + '\n')

  const { sh } = standIns(root)
  const running = BOTS.filter(b => b.running)
  // tmux: the pane of each running bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
${running.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${Math.floor((now - 7 * HOUR) / 1000)} ;;`).join('\n')}
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  psStandIn(sh, running.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ] as const), now - 7 * HOUR)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const peer = { name: PEER, ip: PEER_IP, port: ctx.port, reachable: true, self: false, version: 'example', bots: [{ name: 'buildbot', status: 'RUNNING' }] }
  const running = new Set(BOTS.filter(b => b.running).map(b => b.name))
  await startExample({
    ctx,
    hasSession: s => running.has(s),
    remotePeers: async () => [peer],
    // demo-m1's own fleet (only ever asked here, in-process).
    remoteFetch: async (u: string) => new URL(u).pathname === '/api/fleet'
      ? Response.json({ bots: [{ bot: 'buildbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] }] })
      : new Response('not here', { status: 404 }),
  })
}
