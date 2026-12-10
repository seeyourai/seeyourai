// Schedule runs on the timeline: helperbot and gardenbot, each with schedules that fired this
// afternoon. The tick log (one file for the machine) has the fires, which Activity lists; helperbot's
// transcript has the prompts that reached its session, which its chat shows as small centred lines
// (a sprinkler check every five minutes folds into "ran N times").

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeCwd } from '../../../src/lib/claude/transcript.ts'
import { hostStandIns, MIN, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOTS = ['helperbot', 'gardenbot']

/** The tick log's bracket stamp: local time, which on a stage is UTC. */
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

function exampleMachine(root: string, host: string, now: number): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  for (const name of BOTS) {
    const dir = join(root, 'bots', name)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(botsDir, `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude --dangerously-load-development-channels server:mail server:web'\n`)
  }
  const sched = (bot: string, name: string, cron: string, body: string) =>
    writeFileSync(join(root, 'bots', bot, 'schedules', `${name}.md`), `---\ncron: "${cron}"\n---\n${body}\n`)
  sched('helperbot', 'sprinkler-check', '*/5 * * * *', 'Check that the sprinklers are off while it rains. Say nothing if they are.')
  sched('helperbot', 'morning-brief', '0 8 * * *', 'Write the morning brief: the weather, the list for today, and anything waiting for Alex.')
  sched('gardenbot', 'compost-turn', '30 13 * * *', 'Remind Alex to turn the compost.')

  // The tick log: fires, and what became of each.
  const at = (min: number) => stamp(now - min * MIN)
  const log: string[] = []
  const fire = (min: number, bot: string, name: string, cron: string, rest: string[]) => {
    log.push(`[${at(min)}] firing: ${name} (${cron}) for ${bot}`, ...rest.map(r => `[${at(min)}] ${r}`))
  }
  fire(300, 'helperbot', 'morning-brief', '0 8 * * *', ['injecting schedule: morning-brief (84b body inline) → tmux(helperbot)'])
  for (const m of [40, 35, 30, 25, 20, 15, 10, 5]) fire(m, 'helperbot', 'sprinkler-check', '*/5 * * * *', ['injecting schedule: sprinkler-check (71b body inline) → tmux(helperbot)'])
  fire(70, 'gardenbot', 'compost-turn', '30 13 * * *', ["tmux session 'gardenbot' not running — skipping compost-turn"])
  fire(45, 'gardenbot', 'compost-turn', '30 13 * * *', ['schedule compost-turn NOT delivered: the agent was busy, or not running, for an hour'])
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(join(home, '.watchdog', 'tick.log'), log.sort().join('\n') + '\n')

  // helperbot's chat, with the schedule prompts that reached its session set into it.
  const threads = join(home, 'channels', 'helperbot', 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const say = (id: string, direction: 'in' | 'out', text: string, ago: number) =>
    JSON.stringify({ id, direction, text, ts: new Date(now - ago * MIN).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    say('m1', 'in', 'Good morning. What is on for today?', 296),
    say('m2', 'out', 'Dry until evening. Water the tomatoes, and the parcel arrives before five.', 295),
    say('m3', 'in', 'Thanks. Tell me if it starts to rain.', 50),
    say('m4', 'out', 'Will do. The sprinklers are off for now.', 49),
  ].join('\n') + '\n')
  const tdir = join(root, '.claude', 'projects', escapeCwd(join(root, 'bots', 'helperbot')))
  mkdirSync(tdir, { recursive: true })
  const prompt = (name: string, body: string, min: number) => JSON.stringify({
    type: 'user', isMeta: true, origin: { kind: 'channel' }, timestamp: new Date(now - min * MIN).toISOString(),
    message: { role: 'user', content: `<channel source="scheduler" schedule="${name}" id="r${min}" ts="${new Date(now - min * MIN).toISOString()}">\n[scheduled-tick ${at(min).slice(0, 16)}] Time to run the "${name}" schedule — its full instructions follow (also saved in schedules/${name}.md). Execute them now.\n\n${body}\n</channel>` },
  })
  const brief = 'Write the morning brief: the weather, the list for today, and anything waiting for Alex.'
  const check = 'Check that the sprinklers are off while it rains. Say nothing if they are.'
  writeFileSync(join(tdir, 'example-session.jsonl'), [
    prompt('morning-brief', brief, 300),
    ...[40, 35, 30, 25, 20, 15, 10, 5].map(m => prompt('sprinkler-check', check, m)),
  ].join('\n') + '\n')

  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  await startExample({ ctx, hasSession: s => s === 'helperbot' })
}
