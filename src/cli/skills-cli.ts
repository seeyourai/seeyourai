// `seeyourai skills`: the skills library in your brain, switched on per bot. Rules: skills/app.ts.

import { runSkills } from '../skills/app.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

/** What `skills` does (its words and help: ./table/skills-cli.ts). */
export const skills: Command['run'] = async args => {
  const r = await runSkills(args, { home: SEEYOURAI_HOME, env: process.env })
  process.stdout.write(`${r.text}\n`)
  if (r.code) process.exitCode = r.code
}
