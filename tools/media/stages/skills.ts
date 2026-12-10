// Settings > Skills: helperbot with a skills library in the brain (made up): garden-log is on for
// it, release-notes is off, and it has a skill of its own (weekly-plan). All invented.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'

function skill(dir: string, name: string, description: string): void {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`)
}

function exampleMachine(root: string, host: string): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\nBOT_SKILLS=garden-log\n`)
  const lib = join(home, 'brain', 'skills')
  skill(lib, 'garden-log', 'Keep a short log of what was planted and watered.')
  skill(lib, 'release-notes', 'Draft release notes from the merged pull requests.')
  skill(lib, 'meeting-minutes', 'Turn a call transcript into minutes and follow-ups.')
  skill(join(dir, '.claude', 'skills'), 'weekly-plan', "This agent's own: plan the week on Monday morning.")
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
