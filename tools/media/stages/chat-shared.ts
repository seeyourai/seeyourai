// Example chat with photos, a video, files, and links for the Shared view scenes.

import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { markerLine } from '../../../src/lib/channels/chat-markers.ts'
import { colourVideo, examplePdf, gradientPng, type Rgb } from '../lib/placeholder-media.ts'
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
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)

  const att = join(home, 'channels', BOT, 'web', 'attachments')
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(att, { recursive: true })
  mkdirSync(threads, { recursive: true })

  const marker = (kind: 'image' | 'file', id: string, name: string) =>
    markerLine(kind, join(att, id), name, statSync(join(att, id)).size)
  const pics = PICTURES.map(([name, a, b], i) => {
    const id = `voice-0000000${i + 1}.png`
    writeFileSync(join(att, id), gradientPng(480, 360, a, b))
    return marker('image', id, name)
  })
  colourVideo(join(att, 'voice-00000010.webm'))
  examplePdf(join(att, 'voice-00000011.pdf'))
  writeFileSync(join(att, 'voice-00000012.txt'), 'Raincoat\nThermos\nTrail map\nSpare socks\n')

  const video = marker('file', 'voice-00000010.webm', 'harbour-clip.webm')
  const pdf = marker('file', 'voice-00000011.pdf', 'Ferry timetable.pdf')
  const txt = marker('file', 'voice-00000012.txt', 'packing-list.txt')

  const t0 = now - 3 * 24 * 60 * MIN
  const line = (id: string, direction: 'in' | 'out', text: string, min: number) =>
    JSON.stringify({ id, direction, text, ts: new Date(t0 + min * 60_000).toISOString() })
  const rows = [
    line('m1', 'in', 'Can you find the ferry times and coastal forecast for Saturday? https://ferries.example.com/summer-times', 0),
    line('m2', 'out', `Here is the timetable and the weekend forecast at https://weather.example.org/coast/weekend.\n${pdf}`, 3),
    line('m3', 'in', `Here are the harbour photos from last trip.\n${pics.join('\n')}`, 200),
    line('m4', 'out', `Put together a packing list for the walk too.\n${txt}`, 2800),
    line('m5', 'out', `And here is a short harbour clip.\n${video}`, 4300),
  ]
  writeFileSync(join(threads, 'voice.jsonl'), rows.join('\n') + '\n')

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
