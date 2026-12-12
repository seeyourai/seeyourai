// The plain words on the Package page (src/ui/package-plain.ts): pure text in, text out. All invented.

import { describe, expect, test } from 'bun:test'
import { CLAUDE_MD_POINTER } from '../src/lib/jobs/agent-package.ts'
import { count, instructionsLine, instructionsSummary, plainLeftOut, plainSkillNote, plainWarning } from '../src/ui/package-plain.ts'

describe('instructionsSummary', () => {
  test('prefers the first line of prose over a bare title', () => {
    expect(instructionsSummary('# helperbot\n\nI help with the demo garden.\nMore.')).toBe('I help with the demo garden.')
  })
  test('falls back to the heading, and skips front matter', () => {
    expect(instructionsSummary('---\nname: x\n---\n# The garden helper\n- a list')).toBe('The garden helper')
  })
  test('empty or missing is empty, and a long line is cut', () => {
    expect(instructionsSummary(undefined)).toBe('')
    expect(instructionsSummary('a'.repeat(300)).length).toBe(160)
  })
})

describe('instructionsLine', () => {
  test('the CLAUDE.md pointer the packager writes gets a plain description; a real CLAUDE.md does not', () => {
    expect(instructionsLine('CLAUDE.md', CLAUDE_MD_POINTER)).toBe('A pointer to AGENTS.md, so the worker reads one copy.')
    expect(instructionsLine('CLAUDE.md', '# helperbot\nI help with the demo garden.\n')).toBe('I help with the demo garden.')
    expect(instructionsLine('AGENTS.md', CLAUDE_MD_POINTER)).not.toContain('pointer')
  })
})

describe('plain warnings', () => {
  test('a removed front matter key says what happened and why', () => {
    expect(plainSkillNote("garden-log/SKILL.md: front matter key 'allowed-tools' removed: it changes how the skill runs, and a worker runs only its text")).toBe("The garden-log skill: its 'allowed-tools' setting was taken out, because it changes how the skill runs and workers don't allow that.")
    expect(plainSkillNote("garden-log/SKILL.md: front matter key 'metadata' removed: it is not plain data (a map of text, numbers and lists, 3 levels deep and 4 KB at most)")).toBe("The garden-log skill: its 'metadata' was taken out, because it is not plain data or is too big.")
    expect(plainSkillNote("garden-log/SKILL.md: front matter key 'hooks' removed; front matter key 'x' removed")).toContain("'x' setting")
  })
  test('general warnings are reworded, unknown ones are kept', () => {
    expect(plainWarning('the MCP list was skipped: something in it looks like a secret')).toBe('The tools list was not sent: something in it looks like a secret.')
    expect(plainWarning('3 memory notes left out to fit the memory limit (200 KB, 40 notes): a, b, c; the job can ask for them')).toContain('3 memory notes were too many')
    expect(plainWarning('something new')).toBe('something new')
  })
  test('a skill left out for its front matter says how to fix it', () => {
    expect(plainLeftOut('its front matter is not valid')).toContain('Fix the top of its SKILL.md')
    expect(plainLeftOut('it is a link loop')).toBe('it is a link loop')
  })
  test('count', () => { expect(count(1, 'note')).toBe('1 note'); expect(count(2, 'note')).toBe('2 notes') })
})
