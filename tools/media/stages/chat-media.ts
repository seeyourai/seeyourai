// Pictures, a video and files in a bot's Chat. helperbot's voice thread has Alex sending four
// pictures in one message, helperbot answering with a short clip, and a PDF going each way. The
// pictures are gradients and the clip a colour field, made here (lib/placeholder-media.ts).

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

  // The files, stored the way an upload is: an id as the name, the original name in the marker.
  const marker = (kind: 'image' | 'file', id: string, name: string) => markerLine(kind, join(att, id), name, statSync(join(att, id)).size)
  const pics = PICTURES.map(([name, a, b], i) => {
    const id = `voice-0000000${i + 1}.png`
    writeFileSync(join(att, id), gradientPng(480, 360, a, b))
    return marker('image', id, name)
  })
  colourVideo(join(att, 'voice-00000010.webm'))
  examplePdf(join(att, 'voice-00000011.pdf'))
  const video = marker('file', 'voice-00000010.webm', 'harbour-clip.webm')
  const pdf = marker('file', 'voice-00000011.pdf', 'Ferry timetable.pdf')

  const t0 = now - 20 * MIN
  const line = (id: string, direction: 'in' | 'out', text: string, min: number) => JSON.stringify({ id, direction, text, ts: new Date(t0 + min * 60_000).toISOString() })
  const rows = [
    line('m1', 'in', 'Can you find the ferry times for Saturday?', 0),
    line('m2', 'out', `The summer timetable is attached: the first boat leaves at 08:15.\n${pdf}`, 1),
    line('m3', 'in', `Here are the pictures from the harbour.\n${pics.join('\n')}`, 5),
    line('m4', 'out', `Lovely. Here is a short clip.\n${video}`, 7),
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
