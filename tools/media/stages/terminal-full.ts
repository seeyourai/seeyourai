// The Terminal page's full terminal: helperbot on demo-host, stopped at a question with a picker,
// the kind only real keys can answer. tmux is a stand-in: `attach-session` draws that screen and
// then reads what is typed, as a tmux client would.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const SCREEN = [
  '\\033[2J\\033[H',
  '\\033[38;5;245m> Tidy the planting notes into plan.md\\033[0m\\r\\n\\r\\n',
  '\\033[38;5;214m⏺\\033[0m Notes ready. Saving needs your yes.\\r\\n\\r\\n',
  '\\033[38;5;39m╭────────────────────────────────────╮\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m \\033[1mCreate file\\033[0m  notes/plan.md         \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m                                    \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m Do you want to create plan.md?     \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m \\033[38;5;214m❯ 1. Yes\\033[0m                           \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m   2. Yes, and do not ask again     \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m│\\033[0m   3. No, and say what to do        \\033[38;5;39m│\\033[0m\\r\\n',
  '\\033[38;5;39m╰────────────────────────────────────╯\\033[0m\\r\\n',
  '\\033[38;5;245m  ↑↓ choose · Enter confirm · Esc cancel\\033[0m',
].join('')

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
  *attach-session*) printf '${SCREEN}'; while read -r _; do :; done ;;
  *capture-pane*) printf '%s\\n' '> Tidy the planting notes and save them as plan.md' '' '⏺ Notes ready. Saving needs your yes.' '' ' Do you want to create plan.md?' ' ❯ 1. Yes' '   2. No' ;;
  *) exit 1 ;;
esac`)
  sh('ps', 'exit 0')
  hostStandIns(sh, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
