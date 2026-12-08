// Covers the command list the dashboard's slash-command autocomplete renders.
// The interesting cases are all about NOT lying to the operator: a plugin skill
// must appear under the name that actually works, and a local skill must not be
// shadowed by a built-in of the same name.

import { test, expect } from 'bun:test'
import { commandsFromSkills, BUILTIN_COMMANDS, type SkillInfo } from '../src/lib/bot/inspect.ts'

const skill = (over: Partial<SkillInfo> & { name: string }): SkillInfo => ({
  description: '',
  source: 'project',
  path: `/tmp/${over.name}/SKILL.md`,
  ...over,
})

test('plugin skills are namespaced <plugin>:<skill>, as a session resolves them', () => {
  const cmds = commandsFromSkills([
    skill({ name: 'access', source: 'plugin', via: 'telegram@claude-plugins-official' }),
  ])
  expect(cmds.find(c => c.name === 'telegram:access')).toBeTruthy()
  expect(cmds.find(c => c.name === 'access')).toBeUndefined()
})

test('a plugin skill does not collide with a project skill of the same name', () => {
  const cmds = commandsFromSkills([
    skill({ name: 'configure' }),
    skill({ name: 'configure', source: 'plugin', via: 'telegram@claude-plugins-official' }),
  ])
  const names = cmds.map(c => c.name)
  expect(names).toContain('configure')
  expect(names).toContain('telegram:configure')
  expect(new Set(names).size).toBe(names.length) // no duplicate entries
})

test('a local skill shadows a built-in of the same name (the local one is what runs)', () => {
  const cmds = commandsFromSkills([skill({ name: 'config', description: 'harness config' })])
  const config = cmds.filter(c => c.name === 'config')
  expect(config).toHaveLength(1)
  expect(config[0]!.source).toBe('project')
  expect(config[0]!.description).toBe('harness config')
})

test('built-ins are present when nothing shadows them, and /clear survives', () => {
  const cmds = commandsFromSkills([])
  expect(cmds.map(c => c.name)).toEqual(BUILTIN_COMMANDS.map(b => b.name).sort())
  expect(cmds.find(c => c.name === 'clear')?.source).toBe('builtin')
})

test('output is sorted by name', () => {
  const cmds = commandsFromSkills([skill({ name: 'zebra' }), skill({ name: 'alpha' })])
  expect(cmds.map(c => c.name)).toEqual([...cmds.map(c => c.name)].sort())
})

test('inventory follows .claude/skills -> ../.agents/skills, and still reads a real .claude/skills', async () => {
  const { mkdir, writeFile, symlink, rm } = await import('node:fs/promises')
  const { mkdtemp } = await import('./tmp.ts')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { inventoryBot } = await import('../src/lib/bot/inspect.ts')
  const root = await mkdtemp(join(tmpdir(), 'syai-inspect-'))
  try {
    const home = join(root, 'home')
    await mkdir(home)
    const linked = join(root, 'linked')
    await mkdir(join(linked, '.agents', 'skills', 'packing-list'), { recursive: true })
    await writeFile(join(linked, '.agents', 'skills', 'packing-list', 'SKILL.md'), '---\nname: packing-list\ndescription: packs\n---\n')
    await mkdir(join(linked, '.claude'))
    await symlink('../.agents/skills', join(linked, '.claude', 'skills'))
    const old = join(root, 'old')
    await mkdir(join(old, '.claude', 'skills', 'legacy'), { recursive: true })
    await writeFile(join(old, '.claude', 'skills', 'legacy', 'SKILL.md'), '---\nname: legacy\ndescription: old\n---\n')

    const a = await inventoryBot('linked', linked, home, join(root, 'bh'))
    expect(a.skills.map(s => s.name)).toEqual(['packing-list'])
    const b = await inventoryBot('old', old, home, join(root, 'bh'))
    expect(b.skills.map(s => s.name)).toEqual(['legacy'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
