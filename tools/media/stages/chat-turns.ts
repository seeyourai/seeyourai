// One block per turn (src/ui/chat-turns.ts): helperbot and a made-up request about a garden plan.
// The thread and its receipts file are written as the web channel would, so the real daemon folds
// them. arg:
//   (none)     done: the turn took six minutes and made a picture, a file and a pull request
//   working    the agent picked up your message three minutes ago and is still on it (the scene
//              answers the bot list with `working`)
//   stopped    the turn ended without an answer: the harness's line says the model failed
//   stopped-elsewhere  Stop was pressed on another device: the computer noted the turn stopped
//              (receipts "ended", how stopped), and this browser has no press of its own
//   lost       the computer noted the agent's session ended mid-turn (how lost)
//   open       the computer notes the turn still runs, the agent's live word is idle and its last
//              answer was five minutes ago: "Last active", never Done

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'
import { gradientPng } from '../lib/placeholder-media.ts'
import { endedLine, receiptLine, sinceLine } from '../../../src/lib/channels/chat-receipts.ts'

const BOT = 'helperbot'
const MIN = 60_000

function exampleMachine(root: string, host: string, now: number, arg: string): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const web = join(home, 'channels', BOT, 'web')
  const threads = join(web, 'threads')
  const attachments = join(web, 'attachments')
  mkdirSync(threads, { recursive: true })
  mkdirSync(attachments, { recursive: true })
  const when = (ago: number) => new Date(now - ago * MIN).toISOString()
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) => JSON.stringify({ id, direction, text, ts: when(ago) })
  // An earlier quick question and answer: a plain bubble, no header.
  const lines = [
    say('t0001', 'in', 'Is it too late to sow peas?', 30),
    say('t0002', 'out', 'Not yet. Sow them this week along the fence.', 30),
  ]
  const noted = arg === 'stopped-elsewhere' || arg === 'lost' || arg === 'open'
  const receipts = [sinceLine(when(120), noted), receiptLine('voice', 't0001', 'reached', when(30)), receiptLine('voice', 't0001', 'started', when(30))]
  lines.push(say('t0003', 'in', 'Can you draw a planting plan for the two raised beds and open a pull request with the watering schedule?', 9))
  receipts.push(receiptLine('voice', 't0003', 'reached', when(9)))
  if (noted) {
    receipts.push(receiptLine('voice', 't0003', 'started', when(8)))
    lines.push(say('t0004', 'out', 'On it: sketching the beds first, then the schedule.', 7))
    if (arg === 'open') lines.push(say('t0006', 'out', 'The plan is drawn. Writing the watering schedule now.', 5))
    else receipts.push(endedLine('voice', 't0003', arg === 'lost' ? 'lost' : 'stopped', when(4)))
  } else if (arg === 'working') {
    receipts.push(receiptLine('voice', 't0003', 'started', when(3)))
  } else {
    receipts.push(receiptLine('voice', 't0003', 'started', when(8)))
    if (arg === 'stopped') {
      lines.push(say('t0004', 'out', '[See Your AI] The model failed on this. Please send it again.', 4))
    } else {
      const plan = join(attachments, 'turn-bed-plan.png')
      writeFileSync(plan, gradientPng(960, 300, [56, 93, 65], [222, 192, 98]))
      const sheet = join(attachments, 'turn-watering.csv')
      writeFileSync(sheet, 'bed,day,litres\nnorth,Mon,12\nsouth,Thu,10\n')
      lines.push(say('t0005', 'out', [
        'Peas go along the fence, lettuce and spinach in front. The watering schedule is in a pull request: https://github.com/example-org/garden-notes/pull/18',
        `[attached image: ${plan} | Planting plan.png]`,
        `[attached file: ${sheet} | Watering schedule.csv | 52 bytes]`,
      ].join('\n'), 2))
    }
  }
  writeFileSync(join(threads, 'voice.jsonl'), lines.join('\n') + '\n')
  writeFileSync(join(web, 'receipts.jsonl'), receipts.join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now, ctx.arg ?? '')
  await startExample({ ctx, hasSession: () => true })
}
