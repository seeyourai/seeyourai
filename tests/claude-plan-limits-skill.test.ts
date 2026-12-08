// The `claude-plan-limits` skill is how a bot asks for the plan meter on demand, and
// its one piece of real logic is path resolution: the skill dir is SYMLINKED
// into the bot, `seeyourai` is not on a bot session's PATH, and SEEYOURAI_DIR is
// not exported into the session. If that resolution breaks, the failure mode is
// a bot that silently cannot answer "how much plan is left" — so it gets a test
// that exercises the symlinked layout for real rather than trusting the shell.

import { test, expect, describe } from 'bun:test'
import { rm, mkdir, writeFile, readFile, symlink, chmod, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/system/proc.ts'
import { mkdtemp } from './tmp'

const REAL_SKILL = join(import.meta.dir, '..', '.claude', 'skills', 'claude-plan-limits')

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'plan-skill-'))
}

/** A harness checkout whose `bin/seeyourai` records how it was called instead
 *  of hitting the network, plus a bot dir that reaches it only by symlink. */
async function layout(root: string): Promise<{ botDir: string; argsFile: string }> {
  const harnessDir = join(root, 'harness')
  const botDir = join(root, 'bot')
  const argsFile = join(root, 'called-with.txt')

  await mkdir(join(harnessDir, 'bin'), { recursive: true })
  await writeFile(join(harnessDir, 'bin', 'seeyourai'), `#!/bin/sh\necho "$@" > ${JSON.stringify(argsFile)}\n`)
  await chmod(join(harnessDir, 'bin', 'seeyourai'), 0o755)

  const skillDir = join(harnessDir, '.claude', 'skills', 'claude-plan-limits')
  await mkdir(skillDir, { recursive: true })
  await copyFile(join(REAL_SKILL, 'limits.sh'), join(skillDir, 'limits.sh'))
  await chmod(join(skillDir, 'limits.sh'), 0o755)

  await mkdir(join(botDir, '.claude', 'skills'), { recursive: true })
  await symlink(skillDir, join(botDir, '.claude', 'skills', 'claude-plan-limits'))

  return { botDir, argsFile }
}

describe('claude-plan-limits skill', () => {
  test('a binary install: the skill is under <home>/runtime/<version>, the CLI in <home>/bin', async () => {
    const root = await tempDir()
    try {
      const home = join(root, 'home')
      const argsFile = join(root, 'called-with.txt')
      await mkdir(join(home, 'bin'), { recursive: true })
      await writeFile(join(home, 'bin', 'seeyourai'), `#!/bin/sh\necho "$@" > ${JSON.stringify(argsFile)}\n`)
      await chmod(join(home, 'bin', 'seeyourai'), 0o755)
      const skillDir = join(home, 'runtime', '2026.12.5-abc', '.agents', 'skills', 'claude-plan-limits')
      await mkdir(skillDir, { recursive: true })
      await copyFile(join(REAL_SKILL, 'limits.sh'), join(skillDir, 'limits.sh'))
      await chmod(join(skillDir, 'limits.sh'), 0o755)
      const botDir = join(root, 'bot')
      await mkdir(join(botDir, '.claude', 'skills'), { recursive: true })
      await symlink(skillDir, join(botDir, '.claude', 'skills', 'claude-plan-limits'))
      const r = await execCapture(['./.claude/skills/claude-plan-limits/limits.sh', '--json'], { cwd: botDir })
      expect(r.code).toBe(0)
      expect((await readFile(argsFile, 'utf8')).trim()).toBe('limits --advice --json')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('resolves its own harness through the symlink and asks for the advice form', async () => {
    const root = await tempDir()
    try {
      const { botDir, argsFile } = await layout(root)
      // Exactly how SKILL.md tells the model to run it: relative to the bot dir,
      // which is a session's cwd.
      const r = await execCapture(['./.claude/skills/claude-plan-limits/limits.sh'], { cwd: botDir })
      expect(r.code).toBe(0)
      expect((await readFile(argsFile, 'utf8')).trim()).toBe('limits --advice')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('passes extra flags through (--fresh, --json)', async () => {
    const root = await tempDir()
    try {
      const { botDir, argsFile } = await layout(root)
      const r = await execCapture(['./.claude/skills/claude-plan-limits/limits.sh', '--fresh', '--json'], { cwd: botDir })
      expect(r.code).toBe(0)
      expect((await readFile(argsFile, 'utf8')).trim()).toBe('limits --advice --fresh --json')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('works from any cwd when called by absolute path', async () => {
    const root = await tempDir()
    try {
      const { botDir, argsFile } = await layout(root)
      const r = await execCapture([join(botDir, '.claude', 'skills', 'claude-plan-limits', 'limits.sh')], { cwd: tmpdir() })
      expect(r.code).toBe(0)
      expect((await readFile(argsFile, 'utf8')).trim()).toBe('limits --advice')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('SKILL.md carries the frontmatter a session needs to discover it', async () => {
    const md = await readFile(join(REAL_SKILL, 'SKILL.md'), 'utf8')
    expect(md.startsWith('---\n')).toBe(true)
    const front = md.slice(4, md.indexOf('\n---', 4))
    expect(front).toContain('name: claude-plan-limits')
    // The description is what a model matches on; without the trigger words it
    // is present but never invoked.
    expect(front.toLowerCase()).toContain('description:')
    expect(front.toLowerCase()).toContain('limit')
    // And the body must name the runnable path, or the model has a doc, not a tool.
    expect(md).toContain('.claude/skills/claude-plan-limits/limits.sh')
  })
})
