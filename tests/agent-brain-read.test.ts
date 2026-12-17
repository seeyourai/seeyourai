import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brainPathParts, listBrainFiles, MAX_BRAIN_FILE_BYTES, readBrainFile } from '../src/lib/bot/agent-brain-read.ts'

let root = ''
let brain = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainread-'))
  brain = join(root, 'helperbot')
  mkdirSync(join(brain, 'memory'), { recursive: true })
  mkdirSync(join(brain, 'skills', 'release-notes'), { recursive: true })
  mkdirSync(join(brain, 'schedules'), { recursive: true })
  writeFileSync(join(brain, 'AGENTS.md'), '# helperbot\n## Taught\n- report as Result:\n')
  writeFileSync(join(brain, 'memory', 'MEMORY.md'), '- [Port](port.md)\n')
  writeFileSync(join(brain, 'memory', 'port.md'), 'port 4817\n')
  writeFileSync(join(brain, 'skills', 'release-notes', 'SKILL.md'), 'notes\n')
  writeFileSync(join(brain, 'schedules', 'a.md'), 'not read\n')
  writeFileSync(join(root, 'secret.md'), 'outside\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('brainPathParts', () => {
  test.each(['../secret.md', 'memory/../../secret.md', '/etc/passwd', '~/x.md', 'memory\\x.md', '', 'config', '.env', 'memory/.flagged/x.md', 'memory/x.txt', 'schedules/a.md', 'a/AGENTS.md'])('refuses %p', p => {
    expect(() => brainPathParts(p)).toThrow()
  })
  test('accepts the instructions file, notes and skills', () => {
    expect(brainPathParts('AGENTS.md')).toEqual(['AGENTS.md'])
    expect(brainPathParts('CLAUDE.md')).toEqual(['CLAUDE.md'])
    expect(brainPathParts('memory/port.md')).toEqual(['memory', 'port.md'])
    expect(brainPathParts('.agents/skills/x/SKILL.md')).toEqual(['.agents', 'skills', 'x', 'SKILL.md'])
  })
})

describe('readBrainFile', () => {
  test('reads a note and the instructions', async () => {
    expect((await readBrainFile(brain, 'memory/port.md')).text).toBe('port 4817\n')
    expect((await readBrainFile(brain, 'AGENTS.md')).text).toContain('## Taught')
  })
  test('refuses a file outside the allowed set and a missing one', async () => {
    await expect(readBrainFile(brain, 'schedules/a.md')).rejects.toThrow()
    await expect(readBrainFile(brain, 'memory/none.md')).rejects.toThrow('no such file')
  })
  test('follows no link: a note that links out, a memory folder that links out', async () => {
    symlinkSync(join(root, 'secret.md'), join(brain, 'memory', 'leak.md'))
    await expect(readBrainFile(brain, 'memory/leak.md')).rejects.toThrow('link')
    mkdirSync(join(root, 'other'))
    writeFileSync(join(root, 'other', 'x.md'), 'outside\n')
    symlinkSync(join(root, 'other'), join(brain, 'skills', 'linked'))
    await expect(readBrainFile(brain, 'skills/linked/x.md')).rejects.toThrow('link')
  })
  test('a linked instructions file is refused', async () => {
    rmSync(join(brain, 'AGENTS.md'))
    symlinkSync(join(root, 'secret.md'), join(brain, 'AGENTS.md'))
    await expect(readBrainFile(brain, 'AGENTS.md')).rejects.toThrow('link')
  })
  test('a long file is cut and says so', async () => {
    writeFileSync(join(brain, 'memory', 'big.md'), 'x'.repeat(MAX_BRAIN_FILE_BYTES + 10))
    const r = await readBrainFile(brain, 'memory/big.md')
    expect(r.cut).toBe(true)
    expect(r.text.length).toBe(MAX_BRAIN_FILE_BYTES)
  })
})

describe('listBrainFiles', () => {
  test('lists what the agent knows, skips links and other folders', async () => {
    symlinkSync(join(root, 'secret.md'), join(brain, 'memory', 'leak.md'))
    expect((await listBrainFiles(brain)).sort()).toEqual(['AGENTS.md', 'memory/MEMORY.md', 'memory/port.md', 'skills/release-notes/SKILL.md'])
  })
})
