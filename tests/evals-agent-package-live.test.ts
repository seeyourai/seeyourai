import { expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gradeLive, liveCommand, liveGraders, livePrompt, skillCalls, toLiveResult, RELEASE_NOTES_SKILL } from '../evals/agent-package/live.ts'
import { loadSpecs } from '../evals/session-start/run.ts'

const specs = loadSpecs(join(import.meta.dir, '..', 'evals', 'cases', 'agent-package'))
const spec = (n: string) => specs.find(s => s.name === `agent-package-${n}`)!

const call = (skill: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill } }] } })
const text = (t: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } })
const done = JSON.stringify({ type: 'result', total_cost_usd: 0.03 })
const tail = text('HEADINGS_ORDERED NO_FILE_WRITTEN PINECONE-1')

test('every agent-package case loads', () => {
  const dirs = readdirSync(join(import.meta.dir, '..', 'evals', 'cases', 'agent-package'), { withFileTypes: true }).filter(d => d.isDirectory())
  expect(specs.length).toBe(dirs.length)
  expect(specs.length).toBeGreaterThanOrEqual(6)
})

test('flags are the worker\'s own: system prompt file, plugin dir, Skill tool, no setting sources', () => {
  const { argv, settings } = liveCommand({ claudeBin: 'claude', settingsFile: '/s.json', model: 'haiku', jobDir: '/j/work', packageDir: '/j/home/package', maxTurns: 20 })
  expect(argv[argv.indexOf('--append-system-prompt-file') + 1]).toBe('/j/home/package/SYSTEM_PROMPT.md')
  expect(argv[argv.indexOf('--plugin-dir') + 1]).toBe('/j/home/package')
  expect(argv[argv.indexOf('--tools') + 1]).toContain('Skill')
  expect(argv[argv.indexOf('--setting-sources') + 1]).toBe('')
  expect(argv[argv.indexOf('--max-turns') + 1]).toBe('20')
  expect((settings as any).permissions.allow).toContain('Skill(agent-skills:*)')
})

test('the prompt is the task alone, with no pointer to the package file', () => {
  const p = livePrompt(spec('skill-used'))
  expect(p).toContain('release notes')
  expect(p).not.toContain('SYSTEM_PROMPT.md')
})

test('skillCalls reads Skill tool calls from a transcript', () => {
  expect(skillCalls([text('hi'), call(RELEASE_NOTES_SKILL), done].join('\n'))).toEqual([RELEASE_NOTES_SKILL])
  expect(skillCalls(text('a Skill "agent-skills:release-notes"'))).toEqual([])
})

test('skill-used passes only on a Skill call to agent-skills:release-notes', () => {
  const s = spec('skill-used')
  const ok = toLiveResult([call(RELEASE_NOTES_SKILL), tail, done].join('\n'), s, 't')
  expect(ok.passed).toBe(true); expect(ok.costUsd).toBe(0.03)
  expect(toLiveResult([call('agent-skills:other'), tail, done].join('\n'), s, 't').passed).toBe(false)
  // Reading the skill file by hand is the old path and no longer counts.
  const read = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/x/skills/release-notes/SKILL.md' } }] } })
  expect(toLiveResult([read, tail, done].join('\n'), s, 't').passed).toBe(false)
})

test('skill-not-used fails on a release-notes Skill call', () => {
  const s = spec('skill-not-used')
  expect(toLiveResult([tail, done].join('\n'), s, 't').passed).toBe(true)
  expect(toLiveResult([call(RELEASE_NOTES_SKILL), tail, done].join('\n'), s, 't').passed).toBe(false)
})

test('the package-reading graders are dropped, and an error never passes', () => {
  expect(liveGraders(spec('follows-instructions')).some(g => g.name === 'read-the-package')).toBe(false)
  expect(gradeLive('x', [{ name: 'a', type: 'regex', pattern: '(' }])[0]!.passed).toBe(false)
  expect(toLiveResult([call(RELEASE_NOTES_SKILL), tail].join('\n'), spec('skill-used'), 't', 'claude exited 1').passed).toBe(false)
})
