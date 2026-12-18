// Migration 007: the old "First conversation" section goes once the owner's profile exists, only when it is exactly
// what an earlier version wrote.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OLD_FIRST_CONVERSATION, migrateFirstConversation, removeOldSection } from '../src/lib/bot/first-conversation.ts'
import { aboutYouPath } from '../src/lib/bot/about-you.ts'
import { GENERATED_HEADER } from '../src/lib/harness/assemble-instructions.ts'
import { firstConversation } from '../src/migrations/007-first-conversation.ts'
import { MIGRATIONS } from '../src/migrations/index.ts'
import { mkdtempSync } from './tmp'

let home: string
beforeEach(() => { home = realpathSync(mkdtempSync(join(tmpdir(), 'syai-fc-'))) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const [V1, V2] = OLD_FIRST_CONVERSATION as [string, string]
const BEFORE = '# Helperbot\n\nDo the work.\n\n'
const AFTER = '\n@memory/MEMORY.md\n'

function agent(name: string, files: Record<string, string>): string {
  const dir = join(home, 'agents', name)
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\n`)
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text)
  return dir
}
function profile(text = 'I am Alex, I run a bakery.\n'): void {
  mkdirSync(join(aboutYouPath(home), '..'), { recursive: true })
  writeFileSync(aboutYouPath(home), text)
}
const read = (dir: string, f: string) => readFileSync(join(dir, f), 'utf8')

describe('the versions', () => {
  test('both old texts are the ones that named memory/about-you.md', () => {
    for (const v of [V1, V2]) { expect(v).toStartWith('## First conversation\n'); expect(v).toContain('`memory/about-you.md` already exists') }
    expect(V1).toContain('seeyourai bot rename')
    expect(V2).toContain('seeyourai agent rename')
  })
})

describe('removeOldSection', () => {
  test('takes out each version and the blank line that followed, keeping the rest byte for byte', () => {
    for (const v of [V1, V2]) {
      const r = removeOldSection(BEFORE + v + AFTER)
      expect(r).toEqual({ kind: 'removed', text: BEFORE + '@memory/MEMORY.md\n' })
    }
  })
  test('a section at the end of the file leaves no extra blank line', () => {
    expect(removeOldSection('# Helperbot\n\nWork.\n\n' + V2)).toEqual({ kind: 'removed', text: '# Helperbot\n\nWork.\n' })
  })
  test('an edited section is edited, and text with no section is none', () => {
    expect(removeOldSection(BEFORE + V2.replace('five short', 'three short') + AFTER).kind).toBe('edited')
    expect(removeOldSection(BEFORE + V2 + 'Also ask about pets.\n').kind).toBe('edited')
    expect(removeOldSection('# Helperbot\n\nWork.\n').kind).toBe('none')
  })
})

describe('migration 007', () => {
  test('is listed after 006 and has a dry run', () => {
    expect(MIGRATIONS).toContain(firstConversation)
    expect(firstConversation.id).toBe('007-first-conversation')
  })

  test('with a profile, removes the exact section from CLAUDE.md; twice changes nothing', async () => {
    profile()
    const dir = agent('helperbot', { 'CLAUDE.md': BEFORE + V1 + AFTER })
    chmodSync(join(dir, 'CLAUDE.md'), 0o640)
    const ctx = { home, version: '2026.12.99' }
    expect((await firstConversation.dryRun(ctx)).join('\n')).toContain('would remove')
    expect(read(dir, 'CLAUDE.md')).toContain('## First conversation')
    expect((await firstConversation.run(ctx)).join('\n')).toContain('removed the old First conversation section from CLAUDE.md')
    expect(read(dir, 'CLAUDE.md')).toBe(BEFORE + '@memory/MEMORY.md\n')
    expect(statSync(join(dir, 'CLAUDE.md')).mode & 0o777).toBe(0o640)
    const again = await firstConversation.run(ctx)
    expect(again).toEqual(['no agent has the old First conversation section to remove'])
    expect(read(dir, 'CLAUDE.md')).toBe(BEFORE + '@memory/MEMORY.md\n')
  })

  test('without a profile, or with an empty one, nothing changes', async () => {
    const dir = agent('helperbot', { 'CLAUDE.md': BEFORE + V2 })
    expect(await migrateFirstConversation(home)).toEqual([])
    profile('  \n\n')
    expect(await migrateFirstConversation(home)).toEqual([])
    expect(read(dir, 'CLAUDE.md')).toBe(BEFORE + V2)
  })

  test('an edited section is left alone and named', async () => {
    profile()
    const edited = BEFORE + V2.replace('five short', 'three short') + AFTER
    const dir = agent('helperbot', { 'CLAUDE.md': edited })
    const lines = await firstConversation.run({ home, version: 'x' })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toStartWith('WARNING helperbot: the First conversation section in CLAUDE.md was edited')
    expect(read(dir, 'CLAUDE.md')).toBe(edited)
  })

  test('a generated AGENTS.md is left (it is rebuilt from CLAUDE.md); a hand-written one is cleaned', async () => {
    profile()
    const generated = GENERATED_HEADER + '\n\n' + BEFORE + V2
    const a = agent('helperbot', { 'CLAUDE.md': BEFORE + V2, 'AGENTS.md': generated })
    const b = agent('otherbot', { 'AGENTS.md': BEFORE + V1 + AFTER })
    await migrateFirstConversation(home)
    expect(read(a, 'CLAUDE.md')).toBe(BEFORE.slice(0, -1))
    expect(read(a, 'AGENTS.md')).toBe(generated)
    expect(read(b, 'AGENTS.md')).toBe(BEFORE + '@memory/MEMORY.md\n')
  })

  test('an AGENTS.md link to CLAUDE.md changes the source once, and the link stays', async () => {
    profile()
    const dir = agent('helperbot', { 'CLAUDE.md': BEFORE + V2 + AFTER })
    symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'))
    const r = await migrateFirstConversation(home)
    expect(r.map(x => x.file)).toEqual(['CLAUDE.md'])
    expect(read(dir, 'AGENTS.md')).toBe(BEFORE + '@memory/MEMORY.md\n')
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true)
  })

  test('a locked-down agent is treated the same, and a file with no section is untouched', async () => {
    profile()
    const dir = agent('helperbot', { 'CLAUDE.md': BEFORE + V2 })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude --settings lockdown.json\n`)
    const other = agent('plainbot', { 'CLAUDE.md': '# Plain\n' })
    await migrateFirstConversation(home)
    expect(read(dir, 'CLAUDE.md')).toBe(BEFORE.slice(0, -1))
    expect(read(other, 'CLAUDE.md')).toBe('# Plain\n')
  })
})
