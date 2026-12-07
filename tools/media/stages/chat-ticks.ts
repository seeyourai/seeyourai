// A short chat for the ticks on your messages and the working row: helperbot and Alex, a few lines
// about a garden. The receipts file is written as the web channel would, so the real daemon folds
// them (lib/channels/chat-receipts.ts): two ticks, one tick, and a message still waiting.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'
import { receiptLine, sinceLine } from '../../../src/lib/channels/chat-receipts.ts'

const BOT = 'helperbot'
const MIN = 60_000

/** arg 'offline': the bot is down, so the last two messages were saved and not delivered. */
function exampleMachine(root: string, host: string, now: number, offline: boolean): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const web = join(home, 'channels', BOT, 'web')
  const threads = join(web, 'threads')
  mkdirSync(threads, { recursive: true })
  const when = (ago: number) => new Date(now - ago * MIN).toISOString()
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) => JSON.stringify({ id, direction, text, ts: when(ago) })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'What should I plant in the raised bed this week?', 14),
    say('m0002', 'out', 'Lettuce and spinach do well now. Peas can go in along the fence.', 13),
    say('m0003', 'in', 'Can you work out how much compost two beds need?', 3),
    say('m0004', 'in', 'And remind me to water the tomatoes tonight.', 2),
    say('m0005', 'in', 'Also, is it going to rain tomorrow?', 1),
  ].join('\n') + '\n')
  // m0001: delivered and picked up. m0003: picked up, no answer yet. m0004: delivered (the bot is busy on m0003). m0005: delivered too,
  // or, offline, saved and waiting.
  writeFileSync(join(web, 'receipts.jsonl'), [
    sinceLine(when(60)),
    receiptLine('voice', 'm0001', 'reached', when(14)), receiptLine('voice', 'm0001', 'started', when(14)),
    receiptLine('voice', 'm0003', 'reached', when(3)), receiptLine('voice', 'm0003', 'started', when(3)),
    ...(offline ? [] : [receiptLine('voice', 'm0004', 'reached', when(2)), receiptLine('voice', 'm0005', 'reached', when(1))]),
  ].join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now, ctx.arg === 'offline')
  await startExample({ ctx, hasSession: () => true })
}
