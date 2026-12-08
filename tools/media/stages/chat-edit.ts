// A short chat with an edited message and Alex's own messages ready for the message menu
// (Edit / Delete): helperbot and Alex on demo-host. The scenes open the menu on phone
// and show the edited bubble on phone and desktop (scenes/chat-edit.ts).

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
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString() })
  const edit = (target: string, text: string, previousText: string, ago: number) =>
    JSON.stringify({ kind: 'edit', target, text, previousText, ts: new Date(now - ago * MIN).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'What should I plant in the raised bed this week?', 25),
    say('m0002', 'out', 'Lettuce and spinach do well now. Peas can go in along the fence.', 24),
    say('m0003', 'in', 'Got it, I will plant basil and peas tomorrow morning.', 12),
    edit('m0003', 'Got it, I will plant spinach and peas tomorrow morning.', 'Got it, I will plant basil and peas tomorrow morning.', 10),
    say('m0004', 'out', 'Sounds good! Spinach prefers the cooler corner of the bed.', 9),
    say('m0005', 'in', 'Can you remind me at 08:00?', 4),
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
