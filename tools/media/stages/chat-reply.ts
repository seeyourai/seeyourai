// A short chat with replies in it (the quote header in a bubble, and the "Replying to" strip):
// helperbot and Alex, a few lines about a garden. One reply from each side. The scenes start the
// next reply themselves (scenes/chat-reply.ts).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
const MIN = 60_000

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number, replyTo?: string) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString(), ...(replyTo ? { replyTo } : {}) })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'What should I plant in the raised bed this week?', 30),
    say('m0002', 'out', 'Lettuce and spinach do well now. Peas can go in along the fence.', 29),
    say('m0003', 'in', 'Is it going to rain tomorrow?', 20),
    say('m0004', 'out', 'Light rain after 15:00, about 2 mm. Mornings are dry.', 19),
    // Alex answers the bot's first message, a while later.
    say('m0005', 'in', 'Then I will put the peas in tomorrow morning.', 8, 'm0002'),
    // The bot answers that one with a quote of it.
    say('m0006', 'out', 'Good plan. I will remind you at 08:00 and bring a string for the fence.', 7, 'm0005'),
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
