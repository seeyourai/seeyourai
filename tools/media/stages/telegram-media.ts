// Telegram pictures in a bot's Chat. helperbot's transcript holds the operator's own Telegram chat
// (Alex, the home's admin id): a picture he sent, and helperbot's replies with two pictures and a
// PDF from a scratch folder, and with one file that was cleared since. The pictures are gradients
// made here (lib/placeholder-media.ts). The Chat copies the files into helperbot's chat store as it
// reads the transcript, so they show like web attachments.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { examplePdf, gradientPng } from '../lib/placeholder-media.ts'
import { MIN, hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  writeFileSync(join(home, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=5550001\n')
  mkdirSync(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })

  // Files in a scratch folder, as a bot leaves them (one is gone by now: never written).
  const scratch = join(root, 'scratch')
  mkdirSync(scratch, { recursive: true })
  writeFileSync(join(scratch, 'harbour-at-dawn.png'), gradientPng(480, 360, [32, 80, 130], [240, 160, 110]))
  writeFileSync(join(scratch, 'market-stall.png'), gradientPng(480, 360, [150, 60, 60], [250, 200, 90]))
  writeFileSync(join(scratch, 'delivery-note.png'), gradientPng(360, 480, [60, 90, 70], [220, 220, 170]))
  examplePdf(join(scratch, 'ferry-timetable.pdf'))

  const t0 = now - 20 * MIN
  const when = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: when(min) })
  const reply = (id: string, text: string, files: string[], min: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'example', content: [{ type: 'tool_use', id, name: 'mcp__plugin_telegram_telegram__reply', input: { chat_id: '5550001', text, files } }] }, timestamp: when(min) })
  const projects = join(root, '.claude', 'projects', escapeCwd(dir))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="Alex" image_path="${join(scratch, 'delivery-note.png')}" ts="${when(0)}">\nHere is the delivery note.\n</channel>`, 0),
    reply('tu1', 'Got it. And here are the two pictures from the harbour, with the ferry times.', [join(scratch, 'harbour-at-dawn.png'), join(scratch, 'market-stall.png'), join(scratch, 'ferry-timetable.pdf')], 2),
    reply('tu2', 'I also made a chart, but I cleared it before you could see it.', [join(scratch, 'old-chart.png')], 4),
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
