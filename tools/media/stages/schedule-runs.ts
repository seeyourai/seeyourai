// The "Did they run?" card of the Schedules page. helperbot has four schedules and one example
// transcript: yesterday every one ran; today one ran this morning, one was sent and never
// answered, one got an error answer (logged out), and one never reached it.

import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { runsBetween } from '../../../src/lib/bot/cron.ts'
import { tickStamp } from '../../../src/lib/bot/schedule-file.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const DAY = 86_400_000

/** A daily cron `hoursAgo` hours before `now`, on the minute `minute`. */
const daily = (now: number, hoursAgo: number, minute = 0) => `${minute} ${new Date(now - hoursAgo * 3600_000).getHours()} * * *`
/** Its latest slot before `now`. */
const lastSlot = (cron: string, now: number) => runsBetween(cron, new Date(now - DAY), new Date(now), 2000).at(-1)!.getTime()


function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const dir = join(root, 'bots', 'helperbot')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)

  const crons = {
    'morning-brief': daily(now, 4, 0),
    'inbox-digest': daily(now, 2, 30),
    'tidy-notes': daily(now, 1, 15),
    'nightly-backup': daily(now, 7, 0),
  }
  for (const [name, cron] of Object.entries(crons)) {
    const file = join(dir, 'schedules', `${name}.md`)
    writeFileSync(file, `---\ncron: "${cron}"\n---\nDo the ${name.replace('-', ' ')}.\n`)
    // Made a while ago (macOS moves the birth time back with it), so yesterday's slots count too.
    const ago = new Date(now - 40 * 3600_000)
    utimesSync(file, ago, ago)
  }

  const iso = (t: number) => new Date(t).toISOString()
  const header = (name: string, due: number) => `[scheduled-tick ${tickStamp(new Date(due))}] Time to run the "${name}" schedule — its full instructions follow (also saved in schedules/${name}.md). Execute them now.\n\nDo the ${name.replace('-', ' ')}.`
  const typed = (name: string, due: number) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${header(name, due)}\n</pasted_content>` }, timestamp: iso(due + 2000) })
  const says = (t: number, stop = 'end_turn') => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', stop_reason: stop, content: [{ type: 'text', text: 'Done.' }] }, timestamp: iso(t) })
  const loggedOut = (t: number) => ({ type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: iso(t) })

  const records: object[] = []
  // Yesterday every one ran; today: ran, no reply, error, and the backup never came.
  for (const [name, cron] of Object.entries(crons)) {
    const y = lastSlot(cron, now) - DAY
    records.push(typed(name, y), says(y + 60_000, 'tool_use'), says(y + 2000 + 98_000))
  }
  const brief = lastSlot(crons['morning-brief'], now)
  records.push(typed('morning-brief', brief), says(brief + 40_000, 'tool_use'), says(brief + 2000 + 134_000))
  const digest = lastSlot(crons['inbox-digest'], now)
  records.push(typed('inbox-digest', digest))
  const tidy = lastSlot(crons['tidy-notes'], now)
  records.push(typed('tidy-notes', tidy), loggedOut(tidy + 3000))
  records.sort((a, b) => String((a as { timestamp: string }).timestamp).localeCompare((b as { timestamp: string }).timestamp))

  const projects = join(root, '.claude', 'projects', escapeCwd(dir))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: () => true })
}
