import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brainPathParts, listBrainFiles, MAX_BRAIN_FILE_BYTES, readBrainFile } from '../src/brain/agent-brain-read.ts'
import { brainReadRefusal } from '../src/cli/maintainer-cli.ts'
import { MAINTAINER_ALLOW } from '../src/host/role.ts'

let root = ''
let brain = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainread-'))
  brain = join(root, 'helperbot')
  mkdirSync(join(brain, 'memory'), { recursive: true })
  mkdirSync(join(brain, 'skills', 'release-notes'), { recursive: true })
  mkdirSync(join(brain, 'schedules'), { recursive: true })
  mkdirSync(join(brain, '.claude'), { recursive: true })
  mkdirSync(join(brain, 'history'), { recursive: true })
  writeFileSync(join(brain, 'AGENTS.md'), '# helperbot\n@SOUL.md\n## Taught\n- report as Result:\n')
  writeFileSync(join(brain, 'SOUL.md'), 'calm and brief\n')
  writeFileSync(join(brain, 'memory', 'MEMORY.md'), '- [Port](port.md)\n')
  writeFileSync(join(brain, 'memory', 'port.md'), 'port 4817\n')
  writeFileSync(join(brain, 'skills', 'release-notes', 'SKILL.md'), 'notes\n')
  writeFileSync(join(brain, 'schedules', 'a.md'), 'not read\n')
  writeFileSync(join(brain, '.env'), 'HELPER_TOKEN=not-read\n')
  writeFileSync(join(brain, '.claude', 'settings.json'), '{}\n')
  writeFileSync(join(brain, 'history', 'chat.md'), 'a chat\n')
  writeFileSync(join(root, 'secret.md'), 'outside\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('brainPathParts', () => {
  test.each([
    '../secret.md', 'memory/../../secret.md', '/etc/passwd', '~/x.md', 'memory\\x.md', '', 'C:/x.md', 'memory/x\0.md',
    'config', '.env', 'helperbot.env', '.claude/settings.json', '.claude/settings.local.json', '.mcp.json', 'history/chat.md',
    'schedules/a.md', 'backlog/tasks.md', 'mail/inbox/a.md', 'a/AGENTS.md', 'memory/.flagged/x.md', 'memory/.hidden.md',
    'skills/x/.env.md', '.agents/skills/.x/SKILL.md', 'memory/x.txt', 'memory/x.env', 'skills/x/run.sh', 'memory',
  ])('refuses %p', p => {
    expect(() => brainPathParts(p)).toThrow()
  })
  test('accepts the instructions file, SOUL.md, notes and skills', () => {
    expect(brainPathParts('AGENTS.md')).toEqual(['AGENTS.md'])
    expect(brainPathParts('CLAUDE.md')).toEqual(['CLAUDE.md'])
    expect(brainPathParts('SOUL.md')).toEqual(['SOUL.md'])
    expect(brainPathParts('memory/port.md')).toEqual(['memory', 'port.md'])
    expect(brainPathParts('./memory//port.md')).toEqual(['memory', 'port.md'])
    expect(brainPathParts('.agents/skills/x/SKILL.md')).toEqual(['.agents', 'skills', 'x', 'SKILL.md'])
    expect(brainPathParts('.claude/skills/x/SKILL.md')).toEqual(['.claude', 'skills', 'x', 'SKILL.md'])
  })
})

describe('readBrainFile', () => {
  test('reads a note, the instructions and the soul', async () => {
    expect((await readBrainFile(brain, 'memory/port.md')).text).toBe('port 4817\n')
    expect((await readBrainFile(brain, 'AGENTS.md')).text).toContain('## Taught')
    expect((await readBrainFile(brain, 'SOUL.md')).text).toBe('calm and brief\n')
  })
  test('refuses each thing it must not read: schedules, env, settings, chats, a missing file', async () => {
    await expect(readBrainFile(brain, 'schedules/a.md')).rejects.toThrow('only the instructions file')
    await expect(readBrainFile(brain, '.env')).rejects.toThrow()
    await expect(readBrainFile(brain, '.claude/settings.json')).rejects.toThrow()
    await expect(readBrainFile(brain, 'history/chat.md')).rejects.toThrow()
    await expect(readBrainFile(brain, '../secret.md')).rejects.toThrow('not a path inside')
    await expect(readBrainFile(brain, 'memory/none.md')).rejects.toThrow('no such file')
  })
  test('follows no link: a note that links out, a skill folder that links out, a linked memory folder', async () => {
    symlinkSync(join(root, 'secret.md'), join(brain, 'memory', 'leak.md'))
    await expect(readBrainFile(brain, 'memory/leak.md')).rejects.toThrow('link')
    mkdirSync(join(root, 'other'))
    writeFileSync(join(root, 'other', 'x.md'), 'outside\n')
    symlinkSync(join(root, 'other'), join(brain, 'skills', 'linked'))
    await expect(readBrainFile(brain, 'skills/linked/x.md')).rejects.toThrow('link')
    rmSync(join(brain, 'memory'), { recursive: true })
    symlinkSync(join(root, 'other'), join(brain, 'memory'))
    await expect(readBrainFile(brain, 'memory/x.md')).rejects.toThrow('link')
    expect(await listBrainFiles(brain)).not.toContain('memory/x.md')
  })
  test('a linked instructions file is refused', async () => {
    rmSync(join(brain, 'AGENTS.md'))
    symlinkSync(join(root, 'secret.md'), join(brain, 'AGENTS.md'))
    await expect(readBrainFile(brain, 'AGENTS.md')).rejects.toThrow('link')
  })
  test('a note marked private, and a restart handoff, are never read', async () => {
    writeFileSync(join(brain, 'memory', 'family.md'), '---\nname: family\nprivate: true\n---\nnot for reading\n')
    writeFileSync(join(brain, 'memory', 'restart-handoff-1.md'), 'mid-task notes\n')
    await expect(readBrainFile(brain, 'memory/family.md')).rejects.toThrow('private')
    await expect(readBrainFile(brain, 'memory/restart-handoff-1.md')).rejects.toThrow('handoff')
  })
  test('a private mark in another spelling, or frontmatter that never closes, is not read or listed', async () => {
    writeFileSync(join(brain, 'memory', 'kids.md'), '\uFEFF---\nname: kids\nPrivate : true # family\n---\nnot for reading\n')
    writeFileSync(join(brain, 'memory', 'tagged.md'), '---\nname: tagged\nmetadata: {type: user, private: on}\n---\nnot for reading\n')
    writeFileSync(join(brain, 'memory', 'open.md'), '---\nname: open\nnot for reading\n')
    writeFileSync(join(brain, 'memory', 'howto.md'), '---\nname: howto\n---\nWrite private: true in a note to keep it home.\n')
    for (const n of ['kids', 'tagged']) await expect(readBrainFile(brain, `memory/${n}.md`)).rejects.toThrow('marked private')
    await expect(readBrainFile(brain, 'memory/open.md')).rejects.toThrow('does not close')
    expect((await readBrainFile(brain, 'memory/howto.md')).text).toContain('private: true')
    const listed = await listBrainFiles(brain)
    for (const n of ['kids', 'tagged', 'open']) expect(listed).not.toContain(`memory/${n}.md`)
    expect(listed).toContain('memory/howto.md')
  })
  test('a secret in a note is masked, and says so', async () => {
    writeFileSync(join(brain, 'memory', 'api.md'), 'the key is sk-ant-abcdefghijklmnopqrstuvwxyz0123\n')
    const r = await readBrainFile(brain, 'memory/api.md')
    expect(r.masked).toBe(true)
    expect(r.text).not.toContain('abcdefghijklmnop')
    expect((await readBrainFile(brain, 'memory/port.md')).masked).toBe(false)
  })
  test('a long file is cut and says so', async () => {
    writeFileSync(join(brain, 'memory', 'big.md'), 'x'.repeat(MAX_BRAIN_FILE_BYTES + 10))
    const r = await readBrainFile(brain, 'memory/big.md')
    expect(r.cut).toBe(true)
    expect(r.text.length).toBe(MAX_BRAIN_FILE_BYTES)
  })
})

describe('listBrainFiles', () => {
  test('lists what the agent knows, skips links, private notes and other folders', async () => {
    symlinkSync(join(root, 'secret.md'), join(brain, 'memory', 'leak.md'))
    writeFileSync(join(brain, 'memory', 'family.md'), '---\nprivate: yes\n---\nx\n')
    mkdirSync(join(brain, 'memory', '.flagged'))
    writeFileSync(join(brain, 'memory', '.flagged', 'x.md'), 'held\n')
    mkdirSync(join(brain, '.claude', 'skills', 'deploy'), { recursive: true })
    writeFileSync(join(brain, '.claude', 'skills', 'deploy', 'SKILL.md'), 'deploy\n')
    expect((await listBrainFiles(brain)).sort()).toEqual(['.claude/skills/deploy/SKILL.md', 'AGENTS.md', 'SOUL.md', 'memory/MEMORY.md', 'memory/port.md', 'skills/release-notes/SKILL.md'])
  })
})

describe('who may read another agent\'s brain', () => {
  test('the Steward\'s own session, and the owner at their own terminal', () => {
    expect(brainReadRefusal({ BOT_NAME: 'host', SEEYOURAI_AGENT_SESSION: 'host' }, true)).toBeNull()
    expect(brainReadRefusal({}, false)).toBeNull()
  })
  test('another agent\'s session, or any agent tool without a name, is refused', () => {
    expect(brainReadRefusal({ BOT_NAME: 'helperbot', SEEYOURAI_AGENT_SESSION: 'helperbot' }, false)).toContain('Only the Steward')
    expect(brainReadRefusal({ CLAUDECODE: '1' }, false)).toContain('Only the Steward')
    expect(brainReadRefusal({ CODEX_SANDBOX: 'seatbelt' }, false)).toContain('Only the Steward')
  })
  test('the Steward may run it without asking; it reads and proposes, nothing more', () => {
    for (const a of ['Bash(seeyourai internal steward brain:*)', 'Bash(seeyourai learn history:*)', 'Bash(seeyourai learn:*)']) expect(MAINTAINER_ALLOW).toContain(a)
  })
})
