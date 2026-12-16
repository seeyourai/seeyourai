// Bot groups: four bots on demo-host, all running. gardenbot is the lead (listed like any other; the owner put it in a "Lead agent" group at the top), the
// owner's groups are "Lead agent" (gardenbot), "Home" (helperbot) and "Projects" (tripbot), and kitebot is in none, so it shows
// under "Other bots". bot-groups.json is the real file (lib/bot/bot-groups.ts).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = [
  { name: 'gardenbot', extra: [] as string[], line: 'Peas go in along the fence this week.' },
  { name: 'helperbot', extra: [] as string[], line: 'The compost reminder is set for Friday.' },
  { name: 'tripbot', extra: [], line: 'Two ferry times fit your Saturday.' },
  { name: 'kitebot', extra: [], line: 'The wind picks up after lunch.' },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  writeFileSync(join(home, 'config'), 'LEAD_BOT=gardenbot\n')
  writeFileSync(join(home, 'bot-groups.json'), JSON.stringify({ groups: [
    { id: 'lead', name: 'Lead agent', collapsed: false, bots: ['gardenbot'] },
    { id: 'home', name: 'Home', collapsed: false, bots: ['helperbot'] },
    { id: 'projects', name: 'Projects', collapsed: false, bots: ['tripbot'] },
  ] }))
  BOTS.forEach((b, i) => {
    const dir = join(root, 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude'", ...b.extra].join('\n') + '\n')
    const threads = join(home, 'channels', b.name, 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'voice.jsonl'), JSON.stringify({ id: 'm0001', direction: 'out', text: b.line, ts: new Date(now - (i + 1) * 7 * MIN).toISOString() }) + '\n')
  })
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
