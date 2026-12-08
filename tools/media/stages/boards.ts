// Boards: three bots on demo-host and the install's boards in the brain: the shared default board (prefix TASK,
// helperbot and tripbot work on it) and a board "garden" (prefix GARD) that gardenbot was given.
// bot-spaces.json is the real file (lib/bot/board-spaces.ts); the cards are Backlog.md files made the way the board makes them.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newTaskFile } from '../../../src/lib/bot/board.ts'
import { hostStandIns, standIns, startExample, HOUR, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = ['gardenbot', 'helperbot', 'tripbot']

function space(boards: string, name: string, prefix: string, now: number, cards: [string, string][]): void {
  const dir = join(boards, name)
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  mkdirSync(join(dir, 'drafts'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n`)
  cards.forEach(([title, status], i) => {
    const id = `${prefix.toUpperCase()}-${i + 1}`
    writeFileSync(join(dir, 'tasks', `${id.toLowerCase()} - ${title}.md`), newTaskFile({ id, title, status, assignee: [], labels: [], ordinal: (i + 1) * 1000, description: '' }, new Date(now - (i + 1) * HOUR)))
  })
}

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  BOTS.forEach((b, i) => {
    const dir = join(root, 'bots', b)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b}\n`)
    writeFileSync(join(botsDir, `${b}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
    const threads = join(home, 'channels', b, 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'voice.jsonl'), JSON.stringify({ id: 'm0001', direction: 'out', text: 'Ready when you are.', ts: new Date(now - (i + 1) * 7 * MIN).toISOString() }) + '\n')
  })
  const boards = join(home, 'brain', 'boards')
  space(boards, 'default', 'task', now, [['Order soil sensor batteries', 'In Progress'], ['Pick the plumber', 'To Do'], ['Book the ferry', 'To Do'], ['Water the tomatoes', 'Done'], ['Renew the licence', 'Done']])
  space(boards, 'garden', 'gard', now, [['Plant the peas along the fence', 'In Progress'], ['Order compost', 'To Do']])
  writeFileSync(join(boards, 'bot-spaces.json'), JSON.stringify({ bots: { gardenbot: 'garden' } }, null, 2) + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
