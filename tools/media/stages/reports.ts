// Two made-up agents with reports in their folders, one with a table: the Reports list and one open report
// (scenes/reports.ts). The dates are fixed, so the pictures do not change from one day to the next.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const REPORTS: Record<string, Record<string, string>> = {
  gardenbot: {
    '2026-12-01-compost-mix': `# A slow compost heap needs more greens

The heap is slow because it is mostly dry leaves. Adding kitchen scraps and grass should have it warm again within two weeks.

## What I checked

| What went in | Share now | Better share | Why |
|---|---|---|---|
| Dry leaves and card | about 80% | about 65% | Carbon: keeps air in, rots slowly |
| Kitchen scraps and grass | about 15% | about 30% | Nitrogen: feeds what does the work |
| Garden soil | about 5% | about 5% | Brings the microbes |

## What to do

1. Mix in two buckets of scraps.
2. Water it until it feels like a wrung-out sponge.
3. Turn it next weekend.

I am fairly sure about the mix, and less sure about the two weeks: cold nights slow everything down.
`,
    '2026-11-18-frost-dates': '# First frost usually comes in early November\n\nBring the lemon tree in by the last week of October. The beans can stay out until then.\n',
  },
  tripbot: {
    '2026-11-27-night-train': '# The night train beats the early flight\n\nIt costs a little more and saves a hotel night. Book the lower bunks six weeks ahead.\n',
  },
}

function exampleMachine(root: string, host: string): void {
  const botsDir = join(root, '.seeyourai', 'bots')
  mkdirSync(botsDir, { recursive: true })
  for (const [bot, reports] of Object.entries(REPORTS)) {
    const dir = join(root, 'bots', bot)
    mkdirSync(join(dir, 'reports'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${bot}\n`)
    writeFileSync(join(botsDir, `${bot}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    for (const [name, text] of Object.entries(reports)) writeFileSync(join(dir, 'reports', `${name}.md`), text)
  }
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
