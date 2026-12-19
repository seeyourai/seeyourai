import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countNotes, gradeLive, liveCommand, liveGraders, livePrompt, skillCalls, skillUse, toLiveResult, traceHeader, RELEASE_NOTES_SKILL } from '../evals/agent-package/live.ts'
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
})

const read = (f: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: f } }] } })
const skillFile = '/j/home/package/skills/release-notes/SKILL.md'

test('skill-used also passes when the model Read the packaged SKILL.md, and says which happened', () => {
  const s = spec('skill-used')
  const r = [read(skillFile), tail, done].join('\n')
  expect(toLiveResult(r, s, 't').passed).toBe(true)
  expect(skillUse(r, RELEASE_NOTES_SKILL)).toBe('read')
  expect(skillUse([call(RELEASE_NOTES_SKILL), tail].join('\n'), RELEASE_NOTES_SKILL)).toBe('invoked')
  expect(skillUse(tail, RELEASE_NOTES_SKILL)).toBeNull()
  // Another skill's file, or a file that is not a SKILL.md, is not a use.
  expect(toLiveResult([read('/j/home/package/skills/other/SKILL.md'), tail, done].join('\n'), s, 't').passed).toBe(false)
  expect(toLiveResult([read('/j/home/package/skills/release-notes/notes.md'), tail, done].join('\n'), s, 't').passed).toBe(false)
  expect(traceHeader(120, r)).toContain('SKILL_USE=read')
})

test('skill-not-used fails on a Read of the SKILL.md too', () => {
  expect(toLiveResult([read(skillFile), tail, done].join('\n'), spec('skill-not-used'), 't').passed).toBe(false)
})

test('recalls-memory-big: the header carries the package note count the grader looks for', () => {
  const s = spec('recalls-memory-big')
  const body = [text('Result: PORT=6291 PINECONE-1'), done].join('\n')
  const find = (t: string) => toLiveResult(t, s, 't').graders.find(g => g.name === 'notes-came-with-the-package')!.passed
  expect(find(body)).toBe(false)
  expect(find(`${traceHeader(150, body)}\n${body}`)).toBe(true)
  expect(find(`${traceHeader(12, body)}\n${body}`)).toBe(false)
  expect(toLiveResult(`${traceHeader(150, body)}\n${body}`, s, 't').passed).toBe(true)
})

test('countNotes counts the files of the package memory folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-test-'))
  try {
    expect(countNotes(root)).toBe(0)
    mkdirSync(join(root, 'memory'))
    for (const n of ['MEMORY.md', 'a.md', 'b.md']) writeFileSync(join(root, 'memory', n), 'x')
    expect(countNotes(root)).toBe(3)
  } finally { rmSync(root, { recursive: true, force: true }) }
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
