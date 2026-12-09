// A week of calendar events on helperbot: a weekday window, a monthly meeting, and a
// two-week rotation. The pictures are taken at 2026-12-02 14:53 UTC (a Wednesday).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

function exampleMachine(root: string, host: string): void {
  const home = join(root, '.seeyourai')
  const dir = join(root, 'bots', 'helperbot')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\n`)
  const file = (name: string, front: string, body: string) =>
    writeFileSync(join(dir, 'schedules', `${name}.md`), `---\n${front}\n---\n${body}\n`)
  file('desk-hours', 'cron: "0 9 * * 1-5"\nuntil: "17:00"', 'Work the desk until 5.')
  file('club-meeting', 'repeat: "FREQ=MONTHLY;BYDAY=1WE;BYHOUR=11;BYMINUTE=00"\nstarts: "2026-12-02"\nuntil: "12:00"', 'Hold the club meeting.')
  file('bin-rotation', 'repeat: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;BYHOUR=16;BYMINUTE=00"\nstarts: "2026-11-30"', 'Take the bins out.')
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host)
  await startExample({ ctx, hasSession: s => s === 'helperbot' })
}
