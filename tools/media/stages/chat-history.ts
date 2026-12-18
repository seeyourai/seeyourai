// A long conversation over five days, for the chat's older history, day lines, the jump button and
// the "New messages" line. helperbot's voice thread has 148 made-up messages (Alex and a helper
// bot talking about a garden, a ferry trip and the shopping), the newest at 14:xx on the stage's day.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT, lines } from '../lib/chat-history-data.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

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
  writeFileSync(join(threads, 'voice.jsonl'), lines(now).join('\n') + '\n')
  // A second, older thread, so a search across threads has a hit that is not in the main one.
  const early = now - 9 * 86_400_000
  writeFileSync(join(threads, 'weekend-trip.jsonl'), [
    { id: 'w0001', direction: 'in', text: 'Which ferry should we book for the weekend trip?', ts: new Date(early).toISOString() },
    { id: 'w0002', direction: 'out', text: 'The 08:15 ferry has space for the car and arrives before lunch.', ts: new Date(early + 120_000).toISOString() },
  ].map(m => JSON.stringify(m)).join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
