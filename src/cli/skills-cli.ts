// `seeyourai skills`: the skills library in your brain, switched on per bot. Rules: commands/skills-cli.ts.

import { runSkills } from '../commands/skills-cli.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const skills: Command = {
  name: 'skills',
  startsDaemon: false,
  help: [
    '  seeyourai skills list               the skills in your brain (<brain>/skills/<name>/SKILL.md) and which bots have each on',
    '  seeyourai skills on <skill> <bot>   switch a library skill on for a bot (BOT_SKILLS); applies when the bot next starts',
    '  seeyourai skills off <skill> <bot>  switch it off again',
  ],
  run: async args => {
    const r = await runSkills(args, { home: SEEYOURAI_HOME, env: process.env })
    process.stdout.write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
  },
}

export const skillsCommands: readonly Command[] = [skills]
