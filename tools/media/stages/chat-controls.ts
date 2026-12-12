// A chat with every small control in it: an album of pictures, a quoted reply, reactions on two
// messages, and background lines (a mail, and a folded run of them). helperbot and Alex, a few
// lines about a harbour trip. The pictures are gradients (lib/placeholder-media.ts).

import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { markerLine } from '../../../src/lib/channels/chat-markers.ts'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { timestamp } from '../../../src/lib/core/log.ts'
import { gradientPng, type Rgb } from '../lib/placeholder-media.ts'
import { MIN, hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const PICTURES: [string, Rgb, Rgb][] = [
  ['harbour at dawn.png', [32, 80, 130], [240, 160, 110]],
  ['market stall.png', [150, 60, 60], [250, 200, 90]],
  ['hill path.png', [40, 110, 70], [190, 220, 150]],
  ['evening bay.png', [60, 40, 110], [230, 120, 150]],
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude --dangerously-load-development-channels server:mail server:web'\n`)
  const att = join(home, 'channels', BOT, 'web', 'attachments')
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(att, { recursive: true })
  mkdirSync(threads, { recursive: true })
  const pics = PICTURES.map(([name, a, b], i) => {
    const id = `voice-0000000${i + 1}.png`
    writeFileSync(join(att, id), gradientPng(480, 360, a, b))
    return markerLine('image', join(att, id), name, statSync(join(att, id)).size)
  })
  const t0 = now - 40 * MIN
  const at = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const say = (id: string, direction: 'in' | 'out', text: string, min: number, replyTo?: string) =>
    JSON.stringify({ id, direction, text, ts: at(min), ...(replyTo ? { replyTo } : {}) })
  const react = (target: string, emoji: string, by: 'human' | 'bot', min: number) =>
    JSON.stringify({ kind: 'reaction', target, emoji, by, ts: at(min), text: '' })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('msg1', 'in', 'Can you find the ferry times for Saturday?', 0),
    say('msg2', 'out', 'The first boat leaves at 08:15 and the last one back is at 18:40.', 1),
    react('msg2', '👍', 'human', 1.5),
    react('msg2', '👍', 'bot', 1.6),
    react('msg2', '❤️', 'human', 1.7),
    say('msg3', 'in', `Here are the pictures from the harbour.\n${pics.join('\n')}`, 5),
    say('msg4', 'out', 'Lovely light in the first one. I will keep them for the trip notes.', 6),
    react('msg4', '🙏', 'human', 6.5),
    say('msg5', 'in', 'Then I will take the 08:15 boat.', 8, 'msg2'),
    say('msg6', 'out', 'Good plan. I will remind you at 07:00.', 9, 'msg5'),
  ].join('\n') + '\n')
  // Background lines between the messages: mail and schedule traffic, the run of them folded.
  const projects = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', BOT)))
  mkdirSync(projects, { recursive: true })
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: at(min) })
  const mail = (id: string, subject: string, body: string, min: number) =>
    prompt(`<channel source="mail" from="gardenbot" to="${BOT}" subject="${subject}" id="${id}" ts="${at(min)}" hops="1" conversation_id="c-${id}">\n✉️  ${subject}\n\n${body}\n</channel>`, min)
  const tick = (run: string, name: string, min: number) =>
    prompt(`<channel source="scheduler" schedule="${name}" id="${run}" attempt="1" ts="${at(min)}">\n[scheduled-tick ${timestamp(new Date(t0 + min * 60_000)).slice(0, 16)}, run ${run}] Time to run the "${name}" schedule — its full instructions follow (also saved in schedules/${name}.md). Execute them now.\n\nCheck the tide table.\n</channel>`, min)
  writeFileSync(join(projects, 'example-session.jsonl'), [
    mail('x1', 'Ferry booking', 'The booking for Saturday is confirmed.', 3),
    tick('r1', 'tide-check', 11),
    mail('x2', 'Packing list', 'I added a rain jacket to the list.', 12),
    tick('r2', 'tide-check', 13),
  ].join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
