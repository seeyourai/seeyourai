// The lead bot: three bots on demo-host, all running. gardenbot is the lead (LEAD_BOT in the install's
// config), helperbot has the display name "Garden helper" and wears its letters (GH), tripbot is plain.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = [
  { name: 'gardenbot', extra: [] as string[], line: 'Peas go in along the fence this week.' },
  { name: 'helperbot', extra: ["BOT_DISPLAY_NAME='Garden helper'"], line: 'The compost reminder is set for Friday.' },
  { name: 'tripbot', extra: [], line: 'Two ferry times fit your Saturday.' },
]

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  writeFileSync(join(home, 'config'), 'LEAD_BOT=gardenbot\n')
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
