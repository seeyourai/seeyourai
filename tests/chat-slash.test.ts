// Typing "/" in the chat box: the list of the agent's skills (lib/bot/chat-commands.ts) and its filter (ui/chat-slash.ts).
// Temp folders only.

import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatCommandsOf } from '../src/lib/bot/chat-commands.ts'
import { skillSourcesOf } from '../src/lib/bot/skill-sources.ts'
import { applySlash, filterSlashCommands, resolveSlashKey, slashQueryAt } from '../src/ui/chat-slash.ts'
import { mkdtemp } from './tmp'

async function skill(dir: string, name: string, description: string): Promise<void> {
  await mkdir(join(dir, name), { recursive: true })
  await writeFile(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`)
}

describe('chat commands list', () => {
  test('a fixture agent folder with two skills lists both, by name, with their one line', async () => {
    const root = await mkdtemp(join(tmpdir(), 'syai-slash-'))
    const bot = join(root, 'brain', 'agents', 'helperbot')
    const user = join(root, 'user')
    await mkdir(join(root, 'home'), { recursive: true }); await mkdir(user, { recursive: true })
    await skill(join(bot, '.claude', 'skills'), 'weekly-plan', 'Draft the plan for the week')
    await skill(join(bot, '.claude', 'skills'), 'garden-log', 'Keep a garden log')
    const report = await skillSourcesOf({ bot: 'helperbot', botDir: bot, userHome: user, seeyouraiHome: join(root, 'home'), harness: 'claude-code', env: { SEEYOURAI_BRAIN_ROOT: join(root, 'brain') } })
    expect(chatCommandsOf(report)).toEqual([
      { name: 'garden-log', description: 'Keep a garden log' },
      { name: 'weekly-plan', description: 'Draft the plan for the week' },
    ])
  })
  test('a shadowed copy is left out, a plugin skill is plugin:name, nothing is an empty list', () => {
    const s = (name: string, source: string, wins: boolean, via?: string) => ({ name, source, path: '', description: `${name}\nsecond line`, wins, ...(via ? { via } : {}) }) as never
    const list = chatCommandsOf({ skills: [s('plan', 'brain', true), s('plan', 'synced', false), s('review', 'plugin', true, 'review-tools@example-market')] })
    expect(list.map(c => c.name)).toEqual(['plan', 'review-tools:review'])
    expect(list[0]!.description).toBe('plan')
    expect(chatCommandsOf(null)).toEqual([])
  })
})

describe('slash filter', () => {
  const cmds = [
    { name: 'garden-log', description: 'Keep a garden log' },
    { name: 'weekly-plan', description: 'Draft the plan for the week' },
    { name: 'plan-trip', description: 'Plan a trip' },
  ]
  test('opens only for "/" as the first character, before any space', () => {
    expect(slashQueryAt('/', 1)).toEqual({ query: '', start: 0, end: 1 })
    expect(slashQueryAt('/gar', 4)).toEqual({ query: 'gar', start: 0, end: 4 })
    expect(slashQueryAt('/garden-log now', 15)).toBeNull()
    expect(slashQueryAt('', 0)).toBeNull()
  })
  test('opens at the start, after a space, and on a later line', () => {
    expect(slashQueryAt('hi /gar', 7)).toEqual({ query: 'gar', start: 3, end: 7 })
    expect(slashQueryAt('hi\n/gar', 7)).toEqual({ query: 'gar', start: 3, end: 7 })
    expect(slashQueryAt('a\tb /', 5)).toEqual({ query: '', start: 4, end: 5 })
    expect(slashQueryAt('hi /gar there', 7)).toEqual({ query: 'gar', start: 3, end: 7 })
  })
  test('does not open in URLs, paths, //, inline code or a fence', () => {
    for (const t of ['http://x', 'a/b', '~/x', 'see //x', 'hi /a/b', 'a `b /x', '```\nfoo /x', '~~~\n/x']) expect(slashQueryAt(t, t.length)).toBeNull()
    expect(slashQueryAt('a `b` /x', 8)).toEqual({ query: 'x', start: 6, end: 8 })
    expect(slashQueryAt('```\ncode\n```\n/x', 15)).toEqual({ query: 'x', start: 13, end: 15 })
  })
  test('picking replaces only the typed word, mid-message', () => {
    expect(applySlash('hi /gar there', { start: 3, end: 7 }, 'garden-log')).toEqual({ text: 'hi /garden-log there', cursor: 14 })
  })
  test('prefix first, then contains, then description', () => {
    expect(filterSlashCommands('', cmds).map(c => c.name)).toEqual(['garden-log', 'weekly-plan', 'plan-trip'])
    expect(filterSlashCommands('plan', cmds).map(c => c.name)).toEqual(['plan-trip', 'weekly-plan'])
    expect(filterSlashCommands('keep', cmds).map(c => c.name)).toEqual(['garden-log'])
    expect(filterSlashCommands('zzz', cmds)).toEqual([])
  })
  test('picking inserts "/name " and does not send; keys', () => {
    expect(applySlash('/gar', { end: 4 }, 'garden-log')).toEqual({ text: '/garden-log ', cursor: 12 })
    const o = { open: true, query: 'p', candidates: cmds, activeIdx: 0 }
    expect(resolveSlashKey('ArrowUp', o)).toEqual({ action: 'move', nextIdx: 2 })
    expect(resolveSlashKey('Tab', o)).toEqual({ action: 'pick', name: 'garden-log' })
    expect(resolveSlashKey('Enter', o)).toEqual({ action: 'pick', name: 'garden-log' })
    expect(resolveSlashKey('Enter', { ...o, query: 'garden-log' })).toBeNull()
    expect(resolveSlashKey('Escape', o)).toEqual({ action: 'dismiss' })
    expect(resolveSlashKey('Enter', { ...o, candidates: [] })).toBeNull()
  })
})
