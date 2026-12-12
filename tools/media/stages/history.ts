// The History tab: helperbot, a made-up agent. The page's own timeline is answered by the shot
// (scenes/history.ts), so this machine is only the agent. All invented.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'

export async function serve(ctx: StageCtx): Promise<void> {
  const home = join(ctx.root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(ctx.root, 'bots', BOT)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${BOT}\n`)
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const { sh } = standIns(ctx.root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
