// `seeyourai skills`: the skills library in your brain, switched on per bot. Rules: commands/skills-cli.ts.

import { runSkills } from '../commands/skills-cli.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const skills: Command = {
  name: 'skills',
  startsDaemon: false,
  help: [
    '  seeyourai skills list --bot <agent> [--json] [whole computer] every skill that agent will load and where each comes from (built in, its brain, shared, your user folder, synced from claude.ai, plugins)',
    '  seeyourai skills archive --bot <agent> <skill> [this agent\'s folder] moves one of the agent\'s OWN skills (.agents/skills/<skill>) to .agents/skills-archived; never deletes, refuses links',
    '  seeyourai skills restore --bot <agent> <skill> [this agent\'s folder] moves it back',
    '  seeyourai skills tidy --bot <agent> [--dry-run] [this agent\'s folder] archives the agent\'s own skills unused for 30 days, only once 30 days of use have been counted; --dry-run only lists them',
    '  seeyourai skills new --bot <agent> <skill> --description <line> [--file <path>] [this agent\'s folder] writes a NEW skill (text from the file or stdin) into the agent\'s own .agents/skills, stamped origin: agent; refuses a name that exists',
    '  seeyourai skills patch --bot <agent> <skill> [--file <path>] [this agent\'s folder] replaces one of its OWN skills\' text; the old version is kept under .agents/skills-archived/.history',
    '  seeyourai skills history --bot <agent> <skill> [this agent\'s folder] lists the saved older versions',
    '  seeyourai skills list               [whole computer] the skills in your brain (<brain>/skills/<name>/SKILL.md) and which agents have each on',
    '  seeyourai skills on <skill> <agent> [this agent\'s config] rewrites BOT_SKILLS in <agent>.env outside its folder; applies when the agent next starts',
    '  seeyourai skills off <skill> <agent> [this agent\'s config] rewrites BOT_SKILLS in <agent>.env outside its folder; switch it off again (applies on next start)',
  ],
  run: async args => {
    const r = await runSkills(args, { home: SEEYOURAI_HOME, env: process.env })
    process.stdout.write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
  },
}

export const skillsCommands: readonly Command[] = [skills]
