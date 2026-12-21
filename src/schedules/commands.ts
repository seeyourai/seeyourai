// `seeyourai schedule|schedules`: what runs on its own (a schedule is a file in an agent's schedules/ folder).
// `seeyourai heartbeat`: an agent owns its heartbeat like a calendar (schedules/heartbeat-cli.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../cli/command.ts'

const scheduleCode = () => import('./cli.ts')
const heartbeatCode = () => import('./heartbeat-command.ts')

const schedule: Command = {
  name: 'schedule',
  help: [
    '  seeyourai schedule <agent> <name>               [this agent\'s folder] run one schedule now',
    '  seeyourai schedule approve <agent> <name> [--yes]   [whole computer] approve a schedule\'s when: check command',
    '  seeyourai schedule checks [--bots-dir DIR] [--json]   [whole computer] list pending and approved when: checks',
  ],
  run: (args, daemon) => scheduleCode().then(m => m.schedule(args, daemon)),
}

const schedules: Command = {
  name: 'schedules',
  help: [
    "  seeyourai schedules [--bots-dir DIR] [--json]   [whole computer] list every agent's cron schedules, and the last run of those that are followed",
    '  seeyourai schedules add <agent> (<name> | --title T) (--cron "M H D Mo W" [--starts D] [--ends D|"D HH:MM"] [--count N] | --at "YYYY-MM-DD HH:MM" | --repeat "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00" [--starts D] [--ends D|"D HH:MM"] [--count N]) [--until HH:MM | --duration 2h] --prompt P   [this agent\'s folder] make a schedule (a file in the agent\'s schedules/); refuses a taken name',
    '  seeyourai schedules remove <agent> <name>   [this agent\'s folder] move a schedule to schedules/.trash/ (kept, not erased)',
    '  seeyourai schedules tracked <agent> on|off   [this agent\'s config] rewrites <agent>.env outside its folder; follow its typed schedules in its transcript (no restart needed)',
    '  seeyourai schedules channel <agent> on|off   [this agent\'s config] rewrites <agent>.env outside its folder and .mcp.json; send schedules by channel when idle and follow them; needs a restart',
    '     How schedules work: each schedule is schedules/<name>.md in the agent\'s folder with YAML frontmatter (name:,',
    '     cron: 5-field local wall-clock, optional enabled: false to pause, optional ack: required) and prompt body (<15 KB).',
    '     One machine-wide tick (seeyourai tick, every minute) injects due prompts into the running session (skipped if stopped).',
    '     Delivery modes (SCHEDULE_DELIVERY in <agent>.env): type (typed at once), tracked (typed when idle, followed; the default for an agent with a heartbeat),',
    '     channel (via scheduler MCP channel when idle, followed; needs a restart).',
  ],
  run: (args, daemon) => scheduleCode().then(m => m.schedules(args, daemon)),
}

const heartbeat: Command = {
  name: 'heartbeat',
  startsDaemon: false,
  help: [
    '  seeyourai heartbeat show [--bot NAME]       [this agent\'s folder] the heartbeat setting, why, your agenda and the next beats',
    '  seeyourai heartbeat agenda add "HH:MM[-HH:MM]" [--days weekdays|weekends|mon,tue,...] "text"   [this agent\'s folder] a line on your heartbeat calendar; a beat fires at that time and the line is put in front of you',
    '  seeyourai heartbeat agenda remove <n>       [this agent\'s folder] take entry n (as show numbers them) off the calendar',
    '  seeyourai heartbeat every off|1h|2h|4h|6h|auto   [this agent\'s folder] change your own heartbeat setting (never another agent\'s)',
  ],
  run: (args, daemon) => heartbeatCode().then(m => m.heartbeat(args, daemon)),
}

export const scheduleCommands: Command[] = [schedule, schedules]

export const heartbeatCommands: readonly Command[] = [heartbeat]
