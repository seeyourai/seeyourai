// `agent brain-check` portable-brain checks. Invented agent, temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { homePathLines, portableChecks } from '../src/lib/bot/portable-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function setup(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'syai-portable-')))
  temps.push(root)
  const botDir = join(root, 'helperbot')
  const userHome = join(root, 'demo-home')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  for (const [f, t] of Object.entries(files)) {
    await mkdir(join(botDir, f, '..'), { recursive: true })
    await writeFile(join(botDir, f), t)
  }
  const o = { home: join(root, 'home'), botDir, userHome, builtIn: [], knows: () => true }
  return { o, botDir }
}

describe('portable checks', () => {
  test('a clean brain gives nothing', async () => {
    const { o } = await setup({ 'CLAUDE.md': 'I use ~/garden and memory/notes.md\n' })
    expect(await portableChecks(o)).toEqual([])
  })

  test('absolute home paths are named per file; fenced code, history notes and other files are left alone', async () => {
    const { o } = await setup({
      'CLAUDE.md': 'Work in /Users/demo-user/garden now.\n',
      'memory/seeds.md': '```\ncd /home/demo-user/garden\n```\n',
      'memory/history-index.md': 'old /Users/demo-user/x/\n',
      'schedules/water.md': 'run /home/demo-user/bin/water\nand /home/demo-user/bin/again\n',
      '.claude/skills/log/SKILL.md': 'see /Users/demo-user/log/\n',
    })
    const found = (await portableChecks(o)).filter(f => f.text.includes('absolute home path'))
    expect(found.map(f => f.where).sort()).toEqual(['.claude/skills/log/SKILL.md', 'CLAUDE.md', 'schedules/water.md'])
    expect(found.find(f => f.where === 'schedules/water.md')!.text).toContain('lines 1, 2')
    expect(found.every(f => f.fix.includes('~'))).toBe(true)
  })

  test('homePathLines skips fences', () => {
    expect(homePathLines('a\n```\n/Users/x/y/\n```\n/home/x/z/')).toEqual([5])
  })

  test('memory/MEMORY.md imported from CLAUDE.md gives no finding', async () => {
    const { o } = await setup({ 'CLAUDE.md': '# Helper\n  @memory/MEMORY.md  \n', 'memory/MEMORY.md': '- note\n' })
    expect(await portableChecks(o)).toEqual([])
  })

  test('memory/MEMORY.md not imported is a finding naming the instruction file', async () => {
    const { o } = await setup({ 'CLAUDE.md': 'see @memory/MEMORY.md.\n', 'memory/MEMORY.md': '- note\n' })
    const found = await portableChecks(o)
    expect(found).toHaveLength(1)
    expect(found[0]!.where).toBe('CLAUDE.md')
    expect(found[0]!.text).toContain('does not load memory/MEMORY.md')
    expect(found[0]!.fix).toBe('Add a line `@memory/MEMORY.md` to CLAUDE.md.')
  })

  test('an agent with only AGENTS.md (not Claude Code) is not checked for the import', async () => {
    const { o } = await setup({ 'AGENTS.md': 'hello\n', 'memory/MEMORY.md': '- note\n' })
    expect(await portableChecks(o)).toEqual([])
  })

  test('no memory/MEMORY.md means no import finding', async () => {
    const { o } = await setup({ 'CLAUDE.md': 'hello\n' })
    expect(await portableChecks(o)).toEqual([])
  })

  test('a claude-memory folder is a second memory folder', async () => {
    const { o, botDir } = await setup({})
    await mkdir(join(botDir, 'claude-memory'))
    const found = await portableChecks(o)
    expect(found).toHaveLength(1)
    expect(found[0]!.where).toBe('claude-memory')
  })
})

describe('working data and board folder checks', () => {
  test('big files, data extensions and state folders are flagged; notes are not', async () => {
    const { o, botDir } = await setup({
      'memory/note.md': 'a note\n',
      'schedules/state/last.json': '{}',
      'memory/chart.png': 'x',
      'schedules/export.csv': 'a,b\n',
      'memory/huge.md': 'x'.repeat(1024 * 1024 + 1),
    })
    void botDir
    const found = (await portableChecks(o)).filter(f => f.fix.includes('data/<agent>'))
    expect(found.map(f => f.where).sort()).toEqual(['memory/chart.png', 'memory/huge.md', 'schedules/export.csv', 'schedules/state'])
  })

  test("the agent's own avatar and its still are not working data", async () => {
    const { o } = await setup({ 'avatar.vrm': 'x', 'avatar-still.webp': 'x', 'memory/photo.webp': 'x' })
    const found = (await portableChecks(o)).filter(f => f.fix.includes('data/<agent>'))
    expect(found.map(f => f.where)).toEqual(['memory/photo.webp'])
  })

  test('many data files in one folder are one finding for the folder', async () => {
    const { o } = await setup({ 'design/a.png': 'x', 'design/b.png': 'x', 'design/c.png': 'x', 'design/d.png': 'x' })
    const found = (await portableChecks(o)).filter(f => f.fix.includes('data/<agent>'))
    expect(found.map(f => f.where)).toEqual(['design/'])
  })

  test("the framework's own .watchdog/ files are never working data, git or not", async () => {
    const { o } = await setup({ '.watchdog/harness.log': 'x', '.watchdog/q/a.log': 'x', 'memory/photo.webp': 'x' })
    const found = (await portableChecks(o)).filter(f => f.fix.includes('data/<agent>'))
    expect(found.map(f => f.where)).toEqual(['memory/photo.webp'])
  })

  test('a plain (non-git) brain gets the honest wording, a git brain keeps the sync wording', async () => {
    const plain = await setup({ 'memory/photo.webp': 'x' })
    const p = (await portableChecks(plain.o)).find(f => f.where === 'memory/photo.webp')!
    expect(p.text).toContain('heavy to copy or back up')
    expect(p.text).not.toContain('syncs')
    const git = await setup({ 'memory/photo.webp': 'x' })
    await Bun.$`git init -q`.cwd(git.botDir)
    const g = (await portableChecks(git.o)).find(f => f.where === 'memory/photo.webp')!
    expect(g.text).toContain('syncs it and keeps it in its history forever')
  })

  test('home paths in skills/ and .agents/skills are found', async () => {
    const { o } = await setup({ 'skills/a/SKILL.md': 'see /home/demo-user/x/\n', '.agents/skills/b/SKILL.md': 'see /Users/demo-user/y/\n' })
    const found = (await portableChecks(o)).filter(f => f.text.includes('absolute home path'))
    expect(found.map(f => f.where).sort()).toEqual(['.agents/skills/b/SKILL.md', 'skills/a/SKILL.md'])
  })

  test('a held-back data file is not also called synced; a tracked one still is', async () => {
    const { o, botDir } = await setup({ 'notes.csv': 'a,b\n', 'old.csv': 'c,d\n' })
    const git = (...a: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: botDir })
    git('init', '-q')
    git('add', 'old.csv'); git('commit', '-q', '-m', 'x')
    const found = await portableChecks({ ...o, held: ['notes.csv', 'old.csv'] })
    expect(found.map(f => f.where)).toEqual(['old.csv'])
    expect(found[0]!.text).toContain('keeps it in its history forever')
    const before = await portableChecks(o)
    expect(before.map(f => f.where).sort()).toEqual(['notes.csv', 'old.csv'])
  })

  test('git-crypt: an encrypted data file is not working data; one git holds unencrypted is named, by its bytes', async () => {
    const { o, botDir } = await setup({ 'memory/note.md': 'a note\n' })
    const git = (...a: string[]) => {
      const r = Bun.spawnSync(['git', ...a], { cwd: botDir, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
      if (r.exitCode !== 0) throw new Error(r.stderr.toString())
      return r.stdout.toString().trim()
    }
    git('init', '-q')
    git('config', 'filter.git-crypt.clean', 'cat')
    git('config', 'filter.git-crypt.smudge', 'cat')
    await writeFile(join(botDir, '.gitattributes'), 'vault/** filter=git-crypt diff=git-crypt\nkeys/** filter=git-crypt-work diff=git-crypt-work\n')
    await mkdir(join(botDir, 'vault'))
    await mkdir(join(botDir, 'keys'))
    // A blob as git-crypt stores it, written by hand: NUL GITCRYPT NUL, then the encrypted bytes.
    const stored = async (rel: string, bytes: Buffer) => {
      await writeFile(join(botDir, rel), 'what the owner sees on disk\n')
      const blob = join(botDir, '..', 'blob.bin')
      await writeFile(blob, bytes)
      const sha = git('hash-object', '-w', '--no-filters', blob)
      git('update-index', '--add', '--cacheinfo', `100644,${sha},${rel}`)
    }
    const header = Buffer.from([0x00, 0x47, 0x49, 0x54, 0x43, 0x52, 0x59, 0x50, 0x54, 0x00])
    await stored('vault/bank.csv', Buffer.concat([header, Buffer.alloc(4096, 7)]))
    await stored('keys/photo.png', Buffer.concat([header, Buffer.from('xx')]))
    // The same letters without the NULs are not encrypted: the bytes are compared, not the text.
    await stored('vault/looks-right.csv', Buffer.from('GITCRYPT but plain\n'))
    // Added with the filter set to a plain copy (git-crypt not set up yet): git holds it unencrypted.
    await writeFile(join(botDir, 'keys', 'token.md'), 'plain secret\n')
    git('add', 'keys/token.md')
    // Not tracked: nothing to say about what git holds, and not working data.
    await writeFile(join(botDir, 'vault', 'later.csv'), 'x\n')
    const found = await portableChecks(o)
    const data = found.filter(f => f.fix.includes('data/<agent>')).map(f => f.where)
    expect(data).toEqual([])
    const plain = found.filter(f => f.text.includes('git-crypt'))
    expect(plain.map(f => f.where).sort()).toEqual(['keys/token.md', 'vault/looks-right.csv'])
    expect(plain[0]!.text).toContain('git holds it unencrypted')
    expect(plain[0]!.fix).toContain('`git-crypt status -f`')
    expect(plain[0]!.fix).toContain('re-add')
  })
})
