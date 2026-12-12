// The Schedules page with the built-in nightly memory pass (lib/bot/built-in-dreaming.ts). Four
// made-up agents, each with a memory/ folder:
//   helperbot   built-in on; last night's pass hit "Login expired" and did not finish
//   alpha       built-in on; last night's pass finished
//   notesbot    has a schedule of its own that consolidates memory, so the built-in one is skipped
//   scoutbot    locked down, so the built-in one is off until the owner turns it on

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runsBetween } from '../../../src/lib/bot/cron.ts'
import { DREAMING_NAME, DREAMING_PROMPT, dreamingSlots } from '../../../src/lib/bot/built-in-dreaming.ts'
import { buildSchedulePrompt } from '../../../src/commands/run-schedule.ts'
import { tickStamp } from '../../../src/lib/bot/schedule-file.ts'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const DAY = 86_400_000
const BOTS = ['alpha', 'helperbot', 'notesbot', 'scoutbot']

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const slots = dreamingSlots(BOTS)
  const iso = (t: number) => new Date(t).toISOString()
  const lastSlot = (cron: string) => runsBetween(cron, new Date(now - DAY), new Date(now), 2000).at(-1)!.getTime()

  for (const name of BOTS) {
    const dir = join(root, 'bots', name)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), '- [Release routine](release-routine.md): how a release goes out\n')
    const restricted = name === 'scoutbot'
    writeFileSync(join(botsDir, `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude${restricted ? ' --restricted' : ''}'\n`)
    if (name === 'notesbot') {
      writeFileSync(join(dir, 'schedules', 'nightly-brain.md'), '---\ncron: "30 2 * * *"\n---\nRun memory consolidation in nightly mode on the notes folder.\n')
    }
    if (name !== 'alpha' && name !== 'helperbot') continue
    // The built-in run has been on for a few days, so yesterday's and last night's slots count.
    mkdirSync(join(home, 'scheduler', name), { recursive: true })
    writeFileSync(join(home, 'scheduler', name, 'dreaming-since'), String(now - 4 * DAY))
    const due = lastSlot(slots.get(name)!.cron)
    const prompt = buildSchedulePrompt(DREAMING_NAME, DREAMING_PROMPT, tickStamp(new Date(due)))
    const typed = { type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${prompt}\n</pasted_content>` }, timestamp: iso(due + 2000) }
    const says = (t: number, stop: string) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', stop_reason: stop, content: [{ type: 'text', text: 'Done.' }] }, timestamp: iso(t) })
    const loggedOut = { type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: iso(due + 3000) }
    const records = name === 'helperbot' ? [typed, loggedOut] : [typed, says(due + 40_000, 'tool_use'), says(due + 90_000, 'end_turn')]
    const projects = join(root, '.claude', 'projects', escapeCwd(dir))
    mkdirSync(projects, { recursive: true })
    writeFileSync(join(projects, 'example.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))
  }

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
