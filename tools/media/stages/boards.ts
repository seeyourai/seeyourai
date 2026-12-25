// Boards: three bots on demo-host and the install's boards in the brain: the shared default board (prefix HOME,
// helperbot works on it), a board "code" (prefix CODE) that codebot was given, and researchbot, still on its own
// old backlog/ folder (prefix RES). The "code" board is restricted to codebot (agents: [codebot] in its config.yml), which the overview shows as a board of its own.
// bot-spaces.json is the real file (board/spaces.ts); the cards are Backlog.md files made the way the board makes them.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newTaskFile } from '../../../src/board/app.ts'
import { hostStandIns, standIns, startExample, HOUR, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = ['codebot', 'helperbot', 'researchbot']

function space(dir: string, prefix: string, now: number, cards: [string, string, string[]?][], agents: string[] = [], statuses = ['To Do', 'In Progress', 'Done']): void {
  mkdirSync(join(dir, 'tasks'), { recursive: true })
  mkdirSync(join(dir, 'drafts'), { recursive: true })
  writeFileSync(join(dir, 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ${JSON.stringify(statuses)}\nlabels: []\ntask_prefix: "${prefix}"\n${agents.length ? `agents: [${agents.map(a => `"${a}"`).join(', ')}]\n` : ''}`)
  cards.forEach(([title, status, assignee], i) => {
    const id = `${prefix.toUpperCase()}-${i + 1}`
    writeFileSync(join(dir, 'tasks', `${id.toLowerCase()} - ${title}.md`), newTaskFile({ id, title, status, assignee: assignee ?? [], labels: [], ordinal: (i + 1) * 1000, description: '' }, new Date(now - (i + 1) * HOUR)))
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
  space(join(boards, 'default'), 'home', now, [
    ['Order soil sensor batteries', 'In Progress', ['@helperbot']], ['Pick a day for the plumber', 'To Do', ['@human']], ['Book the ferry', 'To Do', ['@helperbot']],
    ['Choose a paint colour', 'To Do', ['@human']], ['Water the tomatoes', 'Done'], ['Renew the licence', 'Done'],
  ])
  space(join(boards, 'code'), 'code', now, [['Fix the login redirect', 'In Progress', ['@codebot']], ['Review the release notes', 'To Do', ['@human']], ['Add a retry to the sync', 'To Do', ['@codebot']], ['Update the docs build', 'To Do', ['@codebot']], ['Try a faster test runner', 'Later'], ['Tidy the old scripts', 'Later']], ['codebot'], ['To Do', 'In Progress', 'Later', 'Done'])
  writeFileSync(join(boards, 'bot-spaces.json'), JSON.stringify({ bots: { codebot: 'code' } }, null, 2) + '\n')
  // researchbot is not moved: its own backlog/ folder.
  space(join(root, 'bots', 'researchbot', 'backlog'), 'res', now, [['Compare three label printers', 'In Progress', ['@researchbot']], ['Summarise the warranty terms', 'To Do', ['@researchbot']], ['Find a quieter fan', 'To Do', ['@researchbot']]])
  // Two card files the board cannot show (one is not a card, one is over 256 KB): researchbot's page names them.
  const rtasks = join(root, 'bots', 'researchbot', 'backlog', 'tasks')
  writeFileSync(join(rtasks, 'res-9 - Half written.md'), 'Compare the two quotes, then')
  writeFileSync(join(rtasks, 'res-10 - Pasted log.md'), 'x'.repeat(300 * 1024))
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
