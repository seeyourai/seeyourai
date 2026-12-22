// A full week: twelve made-up agents, each with a heartbeat, the nightly memory pass and the weekly insight that every agent gets,
// and ten schedules with work of their own. Two runs went wrong: one of a heartbeat, one of a schedule.
// The pictures are taken at 2026-12-02 14:53 UTC (a Wednesday).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tickStamp } from '../../../src/lib/core/dates.ts'
import { escapeCwd } from '../../../src/lib/core/transcript.ts'
import { heartbeatCron, heartbeatMinute, heartbeatText, type HeartbeatCadence } from '../../../src/schedules/heartbeat.ts'
import { buildSchedulePrompt } from '../../../src/schedules/run.ts'
import { weeklyInsightCron, weeklyInsightText } from '../../../src/schedules/weekly-insight.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const AGENTS = ['helperbot', 'gardenbot', 'recipebot', 'newsbot', 'bookbot', 'musicbot', 'tripbot', 'shopbot', 'petbot', 'weatherbot', 'clubbot', 'buildbot']
const CADENCES: HeartbeatCadence[] = ['1h', '4h', '6h']

/** Each: the agents that have it, its front matter, and what it asks. */
const OWN: [string[], string, string, string][] = [
  [['newsbot', 'weatherbot', 'helperbot'], 'morning-brief', 'cron: "0 8 * * *"', 'Write the morning brief.'],
  [['shopbot'], 'grocery-list', 'cron: "15 8 * * 1,3,6"', 'Make the grocery list.'],
  [['petbot'], 'vet-reminders', 'cron: "5 8 * * 1-5"', 'Check for a vet visit.'],
  [['helperbot'], 'desk-hours', 'cron: "0 9 * * 1-5"\nuntil: "17:00"', 'Work the desk until 5.'],
  [['clubbot'], 'club-meeting', 'cron: "0 11 * * 3"\nuntil: "12:00"', 'Hold the club meeting.'],
  [['gardenbot'], 'greenhouse-check', 'cron: "30 7,18 * * *"', 'Check the greenhouse.'],
  [['recipebot'], 'dinner-ideas', 'cron: "0 16 * * *"', 'Three ideas for dinner.'],
  [['bookbot'], 'reading-club-notes', 'cron: "0 19 * * 2,4"', 'Write up the reading club.'],
  [['buildbot'], 'release-notes', 'cron: "0 16 * * 1,3,5"', 'Draft the release notes.'],
  [['tripbot'], 'fare-watch', 'cron: "*/30 * * * *"', 'Look for a cheaper fare.'],
]

function exampleMachine(root: string, host: string): void {
  const home = join(root, '.seeyourai')
  mkdirSync(join(home, 'bots'), { recursive: true })
  const dirOf = (name: string) => join(root, 'bots', name)
  AGENTS.forEach((name, i) => {
    const dir = dirOf(name)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), '- [House rules](house-rules.md): what goes where\n')
    writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD=claude\n`)
    writeFileSync(join(dir, 'schedules', 'heartbeat.md'), heartbeatText(heartbeatCron(CADENCES[i % CADENCES.length]!, heartbeatMinute(name))))
    writeFileSync(join(dir, 'schedules', 'weekly-insight.md'), weeklyInsightText(weeklyInsightCron(name)))
  })
  for (const [agents, name, front, body] of OWN) {
    for (const a of agents) writeFileSync(join(dirOf(a), 'schedules', `${name}.md`), `---\n${front}\n---\n${body}\n`)
  }
  const failedRun = (agent: string, schedule: string, due: Date) => {
    const at = (sec: number) => new Date(due.getTime() + sec * 1000).toISOString()
    const records = [
      { type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: buildSchedulePrompt(schedule, 'Go on.', tickStamp(due)) }, timestamp: at(2) },
      { type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: at(3) },
    ]
    const projects = join(root, '.claude', 'projects', escapeCwd(dirOf(agent)))
    mkdirSync(projects, { recursive: true })
    writeFileSync(join(projects, 'example.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))
  }
  failedRun('helperbot', 'heartbeat', new Date(2026, 10, 30, 10, heartbeatMinute('helperbot')))
  failedRun('recipebot', 'dinner-ideas', new Date(2026, 11, 1, 16, 0))

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host)
  await startExample({ ctx, hasSession: () => true })
}
