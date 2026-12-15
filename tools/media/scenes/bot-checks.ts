// The Memory tab's "Checks" section: an agent's own skills that clash with a built-in skill, and notes, skills and
// schedules that name a file or command that is gone, each with one step to fix it. Made-up findings for helperbot.

import { shot, type Scene } from '../scene-kit.ts'

const findings = [
  { check: 'shadow', where: '.agents/skills/bounce', text: "your skill 'bounce' says it does the same job as the built-in 'seeyourai': restarting or reloading the agent.", fix: "Remove .agents/skills/bounce and use the built-in 'seeyourai' skill, or narrow its description so the two do not both match." },
  { check: 'overlap', where: '.agents/skills/shop-setup', text: "the description of 'shop-setup' contains 'seeyourai', which the built-in skills use to trigger, so both may load for the same request.", fix: "Reword the description in .agents/skills/shop-setup/SKILL.md without 'seeyourai', or drop the skill if the built-in already does the job." },
  { check: 'dead-ref', where: 'AGENTS.md', text: "names something that is gone: 'memory/old-orders.md' (no such file or folder), 'seeyourai agent frobnicate' (seeyourai has no such command).", fix: 'Edit AGENTS.md: update or delete each line that names something that is gone.' },
  { check: 'schedule', where: 'schedules/weekly-report.md', text: "has no cron: line, so it never runs on its own, and it names something that is gone: '~/demo/reports/template.md' (no such file or folder).", fix: 'Delete schedules/weekly-report.md, or fix what it names and add a cron: line.' },
]

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/memory', clip: '[data-testid="bot-checks"]', pad: [8, 12, 0] as [number, number, number],
  answer: { '**/api/bot/helperbot/checks': { agent: 'helperbot', findings } },
  ready: `document.querySelectorAll('[data-testid="check-item"]').length === 4`,
}

export const scenes: Scene[] = [
  shot('bot-checks-phone', 'The Checks section on an agent Memory tab (phone): four findings, a skill that restarts the agent like the built-in one, a description that triggers like a built-in skill, instructions naming a missing file and a missing command, and a schedule with no cron line, each with a Fix line', 'skills', { ...common, size: [390, 2000] }),
]
