// A decision card in the conversation (lib/channels/chat-decision.ts): helperbot wrote a piece for the
// garden club newsletter and asks, with its `ask` tool, whether to post it. The scenes tap a choice
// themselves (scenes/chat-decision.ts), through the real answer route.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkDecision, decisionText, type Decision } from '../../../src/lib/channels/chat-decision.ts'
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
  const card = checkDecision({
    question: 'Post this to the garden club newsletter now?',
    context: 'It goes out to the 140 members on the club list.',
    choices: ['Yes, post it', 'Make changes first'],
    recommended: 'A',
  }) as { ok: true; decision: Decision }
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number, extra: object = {}) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString(), ...extra })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m0001', 'in', 'Can you write up Saturday\'s plant swap for the newsletter?', 12),
    say('m0002', 'out', 'Done. "Plant swap this Saturday, 10:00 at the community garden. Bring cuttings, seedlings or seeds in labelled pots; take home something new. Tea and cake by the shed."', 10),
    say('m0003', 'out', decisionText(card.decision), 10, { decision: card.decision }),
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
