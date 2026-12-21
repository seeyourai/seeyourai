// The skills piece through its door (src/skills): the brain's library, and what one agent has switched on.

import { expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { skillLibrary } from '../src/skills/index.ts'
import { mkdtempSync } from './tmp'

function library() {
  const home = mkdtempSync('skills-door-')
  const brain = join(home, 'brain')
  const skill = join(brain, 'skills', 'garden-log')
  mkdirSync(skill, { recursive: true })
  mkdirSync(join(brain, 'skills', 'not-a-skill'))
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: garden-log\ndescription: Keep a garden log\n---\n')
  const bots = join(home, 'bots')
  mkdirSync(bots)
  writeFileSync(join(bots, 'helperbot.env'), 'BOT_DIR=/tmp/helperbot\n')
  return { bots, lib: skillLibrary(home, { SEEYOURAI_BRAIN_ROOT: brain }), env: join(bots, 'helperbot.env') }
}

test('on() takes commas or spaces, each name once, and drops what is no skill name', () => {
  const { lib } = library()
  expect(lib.on({})).toEqual([])
  expect(lib.on({ BOT_SKILLS: 'garden-log, release-notes garden-log ../etc' })).toEqual(['garden-log', 'release-notes'])
})

test('set() changes the one line in the declaration, and off takes it out again', async () => {
  const { lib, bots, env } = library()
  expect(await lib.set(bots, 'helperbot', 'garden-log', true)).toEqual(['garden-log'])
  expect(readFileSync(env, 'utf8')).toContain('BOT_SKILLS=garden-log')
  expect(await lib.set(bots, 'helperbot', 'garden-log', false)).toEqual([])
  expect(readFileSync(env, 'utf8')).toBe('BOT_DIR=/tmp/helperbot\n')
})

test('set() refuses a name that is no skill name and an agent that is not there', async () => {
  const { lib, bots } = library()
  await expect(lib.set(bots, 'helperbot', '../x', true)).rejects.toThrow('not a skill name')
  await expect(lib.set(bots, 'nosuchbot', 'garden-log', true)).rejects.toThrow('no such agent')
})
