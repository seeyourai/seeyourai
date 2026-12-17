// What a person can run from the chat box by typing `/`: the skills the agent will load, as `/name`.
// Pure (no file reading): the list comes from the skills-by-source report (skill-sources.ts), so it is read-only
// and has the same reach as that report. A copy of a name that another source shadows is left out (the session
// uses the other one), and a plugin's skill is `/<plugin>:<name>`, which is how a session resolves it.
// The built-in commands of the tool are left out: chat sends the text as it is typed and only skills are
// known to run from it.

import type { SkillSourcesReport } from './skill-source-types.ts'

export interface ChatCommand {
  /** Without the leading slash. */
  name: string
  /** One line. */
  description: string
}

export function chatCommandsOf(report: Pick<SkillSourcesReport, 'skills'> | null | undefined): ChatCommand[] {
  const seen = new Set<string>()
  const out: ChatCommand[] = []
  for (const s of report?.skills ?? []) {
    if (!s.wins) continue
    const name = s.source === 'plugin' && s.via ? `${s.via.split('@')[0]}:${s.name}` : s.name
    if (!name || /\s/.test(name) || seen.has(name)) continue
    seen.add(name)
    out.push({ name, description: (s.description ?? '').split('\n')[0]!.trim() })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
