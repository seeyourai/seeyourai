// The Terminal page: helperbot on demo-host, running, with a short pane and the line that says how to open
// the same session at a terminal on that computer.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

export async function serve(ctx: StageCtx): Promise<void> {
  const home = join(ctx.root, '.seeyourai')
  const dir = join(ctx.root, 'bots', 'helperbot')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
  const { sh } = standIns(ctx.root)
  sh('tmux', `args="$*"
case "$args" in
  *capture-pane*) printf '%s\\n' '> What is on the list for this afternoon?' '' '⏺ Water the tomatoes and pick up the parcel before five.' '' '────────────────────────────────────────────' '❯ ' '────────────────────────────────────────────' ;;
  *) exit 1 ;;
esac`)
  sh('ps', 'exit 0')
  hostStandIns(sh, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
