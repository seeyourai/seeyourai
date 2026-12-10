// The brain folder card (stages.ts `brain-folder`, `brain-folder-missing`): one bot, helperbot, on demo-host.
// Set up: BRAIN_ROOT=~/demo-brain, a git repo whose origin is https://github.com/example/demo-brain, two bots,
// one board and two skills in it. arg 'missing': nothing is set, so the default folder is used, and it is not there.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

function exampleMachine(root: string, host: string, missing: boolean): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'demo-brain', 'bots', 'helperbot')
  if (!missing) {
    const brain = join(root, 'demo-brain')
    writeFileSync(join(home, 'config'), `BRAIN_ROOT=${brain}\n`)
    mkdirSync(join(brain, '.git'), { recursive: true })
    writeFileSync(join(brain, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example/demo-brain\n')
    mkdirSync(join(brain, 'bots', 'gardenbot'), { recursive: true })
    mkdirSync(join(brain, 'boards', 'default'), { recursive: true })
    for (const s of ['tidy-notes', 'weekly-summary']) {
      mkdirSync(join(brain, 'skills', s), { recursive: true })
      writeFileSync(join(brain, 'skills', s, 'SKILL.md'), `# ${s}\n`)
    }
  } else mkdirSync(join(root, 'bots', 'helperbot'), { recursive: true })
  const botDir = missing ? join(root, 'bots', 'helperbot') : dir
  mkdirSync(botDir, { recursive: true })
  writeFileSync(join(botDir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(botsDir, 'helperbot.env'), [`BOT_DIR=${botDir}`, "BOT_CMD='claude'"].join('\n') + '\n')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.arg === 'missing')
  // The Computers page also carries the macOS-only "agents answer for themselves" switch (arg `own-resp`: turned on).
  if (ctx.arg === 'own-resp') writeFileSync(join(ctx.root, '.seeyourai', 'computer-settings.json'), JSON.stringify({ agentsOwnResponsibility: true }))
  await startExample({ ctx, hasSession: () => true, botAdmin: { ownResponsibilityPlatform: 'darwin' } })
}
