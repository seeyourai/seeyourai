// Four made-up agents that have each said something the owner has not read: a short text, a picture,
// a question card and a file. For the Unread view (scenes/unread.ts). The page's "seen" marks are set by
// the scene (storage), so these lines are unread; the earliest line of each agent is before the mark.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkDecision, decisionText, type Decision } from '../../../src/lib/channels/chat-decision.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = ['helperbot', 'researchbot', 'gardenbot', 'tripbot'] as const

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const card = checkDecision({
    question: 'Post the plant swap notice to the club newsletter now?',
    choices: ['Yes, post it', 'Make changes first'],
    recommended: 'A',
  }) as { ok: true; decision: Decision }
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number, extra: object = {}) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString(), ...extra })
  const att = (bot: string, kind: 'image' | 'file', name: string, label?: string) =>
    `[attached ${kind}: ${join(home, 'channels', bot, 'web', 'attachments', name)}${label ? ` | ${label} | 20480 bytes` : ''}]`
  const chats: Record<(typeof BOTS)[number], string[]> = {
    helperbot: [
      say('h1', 'out', 'Morning! Your calendar is clear until the 2pm call.', 560),
      say('h2', 'out', 'The grocery order is booked for Thursday between 5 and 7. I also moved the dentist reminder to Friday so it does not clash with the school run.', 20),
      say('h3', 'out', 'Heads up: the plumber can come tomorrow at 9. Want me to say yes?', 2),
    ],
    researchbot: [
      say('r1', 'out', `Here is the price chart for the three tablets you asked about.\n${att('researchbot', 'image', 'chart1.png')}`, 13),
    ],
    gardenbot: [
      say('g1', 'out', decisionText(card.decision), 70, { decision: card.decision }),
    ],
    tripbot: [
      say('t1', 'in', 'Can you put the itinerary in one file?', 320),
      say('t2', 'out', `The itinerary is ready.\n${att('tripbot', 'file', 'itin.pdf', 'Lake trip itinerary.pdf')}`, 300),
    ],
  }
  for (const bot of BOTS) {
    const dir = join(root, 'bots', bot)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${bot}\n`)
    writeFileSync(join(botsDir, `${bot}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    const threads = join(home, 'channels', bot, 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'voice.jsonl'), chats[bot].join('\n') + '\n')
  }
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
