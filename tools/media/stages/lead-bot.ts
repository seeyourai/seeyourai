// The lead bot: three bots on demo-host, all running. gardenbot is the lead (LEAD_BOT in the install's
// config), helperbot has the display name "Garden helper" and wears its letters (GH), tripbot is plain.
// arg 'scope': gardenbot also has full scope (LEAD_BOT_FULL_SCOPE), and has asked to change the model of
// Garden helper and tripbot to sonnet: a request waiting for the owner's OK (commands/fleet-change.ts).
// arg 'maintainer': this computer's Host is there too, shown as maintainer@demo-host.
// arg 'check': Garden helper has a low-disk schedule whose when: check waits for the owner's OK (it does not run).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const MIN = 60_000
const BOTS = [
  { name: 'gardenbot', extra: [] as string[], line: 'Peas go in along the fence this week.' },
  { name: 'helperbot', extra: ["BOT_DISPLAY_NAME='Garden helper'"], line: 'The compost reminder is set for Friday.' },
  { name: 'tripbot', extra: [], line: 'Two ferry times fit your Saturday.' },
]

/** The low-disk schedule of arg 'check': the command is what Home shows in full (the same text as scenes/lead-bot.ts). */
const LOW_DISK_CHECK = `test "$(df -k / | awk 'NR==2 {print $4}')" -lt 10485760 && df -h /`

function exampleMachine(root: string, host: string, now: number, scope: boolean, maintainer: boolean, check = false): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  writeFileSync(join(home, 'config'), `LEAD_BOT=gardenbot\n${scope ? 'LEAD_BOT_FULL_SCOPE=gardenbot\n' : ''}`)
  if (scope) {
    mkdirSync(join(home, 'fleet-requests'), { recursive: true })
    const id = 'fr-20261207145200-a1b2c3'
    writeFileSync(join(home, 'fleet-requests', `${id}.json`), JSON.stringify({
      id, createdAt: new Date(now - 3 * MIN).toISOString(), askedBy: 'gardenbot', action: 'set-model', value: 'sonnet', restart: true, bots: ['helperbot', 'tripbot'], status: 'pending',
    }))
  }
  const bots = maintainer ? [...BOTS, { name: 'maintainer', extra: ['BOT_ROLE=maintainer'], line: 'This computer is up to date, with 210 GB free.' }] : BOTS
  bots.forEach((b, i) => {
    const dir = join(root, 'demo', 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    if (check && b.name === 'helperbot') {
      mkdirSync(join(dir, 'schedules'), { recursive: true })
      writeFileSync(join(dir, 'schedules', 'low-disk.md'), `---\ncron: "*/30 * * * *"\nwhen: ${LOW_DISK_CHECK}\n---\nTell me when the disk is nearly full, and what is taking the space.\n`)
    }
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
  exampleMachine(ctx.root, ctx.host, ctx.now, ctx.arg === 'scope', ctx.arg === 'maintainer', ctx.arg === 'check')
  await startExample({ ctx, hasSession: () => true })
}
