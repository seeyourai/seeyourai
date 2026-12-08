// A chat whose bot reply is Markdown: heading, bold, lists, a table, a quote, inline code and a
// code block: helperbot and Alex, made-up garden notes (scenes/chat-markdown.ts).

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
  const reply = [
    '## Garden plan for May',
    '',
    'Here is what I would do, **in this order**:',
    '',
    '1. Sow the *peas* and radishes first.',
    '2. Water the beds, then check the [frost forecast](https://example.com/frost).',
    '3. Plant the tomatoes only after the last frost.',
    '',
    '- [x] Compost spread',
    '- [ ] Order seed potatoes',
    '',
    '| Crop | Sow by | Row gap |',
    '| --- | --- | --- |',
    '| Peas | Apr 10 | 20 cm |',
    '| Radish | Apr 15 | 10 cm |',
    '| Tomato (indoors) | Mar 25 | 60 cm |',
    '',
    '> Rain is due on Friday, so skip the watering that day.',
    '',
    'To log it, run `garden log --bed 2`:',
    '',
    '```sh',
    'garden log --bed 2 --note "sowed peas"',
    '```',
  ].join('\n')
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'What should I plant in May? Keep **it** short (this is my own message, shown plain).', 6),
    say('m0002', 'out', reply, 5),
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
