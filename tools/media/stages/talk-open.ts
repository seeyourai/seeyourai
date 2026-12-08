// Talk opens at once, and a bot's Chat timeline. On demo-host: helperbot and gardenbot running,
// notesbot stopped; one other computer, demo-mac, with buildbot, "discovered" and answered
// in-process. helperbot has a voice thread and a transcript holding the operator's own Telegram
// chat (Alex, whose id is the home's admin id), another person's Telegram, mail and schedule
// traffic around it. (The scenes that picture the bot list still coming hold it in the browser.)
// demo-mac answers for buildbot too: its web chat and what it did on Telegram, mail and schedules,
// read through this dashboard (the remote bot page, /bot/buildbot@demo-mac).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { timestamp } from '../../../src/lib/core/log.ts'
import { HOUR, hostStandIns, MIN, psStandIn, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const PEER = 'demo-mac'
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
  // The operator: the Telegram chat of this id is "us" in the chat, as the home's config says.
  writeFileSync(join(home, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=5550001\n')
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
    line('m4', 'out', 'Done. I will ping you at 4:00.', 2.5),
  ].join('\n') + '\n')
  // helperbot's transcript: what it did on its other channels around that thread. Alex (5550001)
  // is the operator, so his Telegram chat is drawn as chat; Jordan (5550002) writes in too, and a
  // reply to a chat nobody has written in (5550003) is "Telegram user", never its number.
  const projects = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', BOT)))
  mkdirSync(projects, { recursive: true })
  const when = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: when(min) })
  const call = (id: string, name: string, input: object, min: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'example', content: [{ type: 'tool_use', id, name, input }] }, timestamp: when(min) })
  const reply = (id: string, chat: string, text: string, min: number) => call(id, 'mcp__plugin_telegram_telegram__reply', { chat_id: chat, text }, min)
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="scheduler" schedule="plant-check" id="r1" attempt="1" ts="${when(-3)}">\n[scheduled-tick ${timestamp(new Date(t0 - 3 * MIN)).slice(0, 16)}, run r1] Time to run the "plant-check" schedule — its full instructions follow (also saved in schedules/plant-check.md). Execute them now.\n\nLook at the soil sensor and say if anything needs water.\n</channel>`, -3),
    reply('tu1', '5550001', 'The tomatoes are dry: 18% soil moisture.', -2),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="Alex" ts="${when(-1.5)}">\nThanks, I will water them after lunch.\n</channel>`, -1.5),
    prompt(`<channel source="mail" from="gardenbot" to="${BOT}" subject="Parcel locker code" id="m1" ts="${when(1.5)}" hops="1" conversation_id="c1">\n✉️  Parcel locker code\n\nThe locker code for the parcel is on the delivery note photo.\n</channel>`, 1.5),
    call('tu2', 'mcp__mail__send_mail', { to: 'gardenbot', subject: 'Re: Parcel locker code', body: 'Got it, thanks. I will add it to the 4:00 reminder.' }, 1.6),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550002" message_id="7" user="Jordan" ts="${when(1.8)}">\nIs the van still free on Friday?\n</channel>`, 1.8),
    reply('tu4', '5550003', 'Yes, the van is free all day Friday.', 1.9),
    // One answer, sent on both channels: the web and Alex's Telegram.
    reply('tu5', '5550001', 'Done. I will ping you at 4:00.', 2.6),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="42" user="Alex" image_path="/tmp/example/inbox/delivery-note.jpg" ts="${when(3)}">\nHere is the delivery note.\n</channel>`, 3),
    reply('tu3', '5550001', 'Saved. The locker code goes in your 4:00 reminder.', 3.2),
    prompt(`<channel source="scheduler" schedule="bin-day" id="r2" attempt="1" ts="${when(4)}">\n[scheduled-tick ${timestamp(new Date(t0 + 4 * MIN)).slice(0, 16)}, run r2] Time to run the "bin-day" schedule — its full instructions follow (also saved in schedules/bin-day.md). Execute them now.\n\nRemind the household which bins go out tonight.\n</channel>`, 4),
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
    // Each pane shows Claude Code at its input box.
    capture: () => ['> What is on the list for this afternoon?', '', '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────'].join('\n'),
    remotePeers: async () => [peer],
    // demo-mac's own answers (only ever asked here, in-process).
    remoteFetch: async (u: string, init?: RequestInit) => peerAnswer(new URL(u).pathname, init?.method ?? 'GET', ctx.now),
  })
}

/** demo-mac: its fleet, and buildbot's voice thread and other channels. */
function peerAnswer(path: string, method: string, now: number): Response {
  const at = (min: number) => new Date(now - 40 * MIN + min * 60_000).toISOString()
  if (path === '/api/fleet') return Response.json({ bots: [{ bot: 'buildbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] }] })
  if (path === '/api/chat/buildbot/threads') {
    return method === 'POST' ? Response.json({ id: 'voice', title: 'voice', lastTs: at(6), count: 2 }) : Response.json({ bot: 'buildbot', threads: [{ id: 'voice', title: 'voice', lastTs: at(6), count: 2 }] })
  }
  if (path === '/api/chat/buildbot/threads/voice') {
    return Response.json({ bot: 'buildbot', thread: 'voice', messages: [
      { id: 'b1', direction: 'in', text: 'Did the nightly build pass?', ts: at(0) },
      { id: 'b2', direction: 'out', text: 'Yes, all 412 tests passed. The app bundle is 3% smaller than yesterday.', ts: at(1) },
    ] })
  }
  if (path === '/api/bot/buildbot/activity') {
    return Response.json({ bot: 'buildbot', items: [
      { key: 'x1', ts: at(-6), source: 'schedule', direction: 'in', from: 'nightly-build', text: 'Run the nightly build and report.' },
      { key: 'x4', ts: at(2), source: 'mail', direction: 'in', from: 'helperbot@demo-host', subject: 'Beta notes', text: 'Please add the parcel reminder fix to the beta notes.' },
      { key: 'x2', ts: at(3), source: 'telegram', direction: 'in', from: 'Alex', operator: true, text: 'Can you ship the beta to the test phones?' },
      { key: 'x3', ts: at(4), source: 'telegram', direction: 'out', to: 'Alex', operator: true, text: 'Sent. Two test phones have it, the third is offline.' },
    ] })
  }
  return new Response('not here', { status: 404 })
}
