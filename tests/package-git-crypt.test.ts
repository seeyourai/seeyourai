// Files an agent keeps encrypted in git (git-crypt) never go into a job package (lib/jobs/agent-package.ts, lib/jobs/git-crypt.ts).
// git-crypt itself is not needed: a .gitattributes in a temporary repository marks the files, the way git-crypt's does.
// Everything is invented (helperbot, demo notes), in temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgentPackage, JOB_TOOL_NAMES, PackageError, packageView, type BuiltPackage } from '../src/lib/jobs/agent-package.ts'
import { encryptedPaths } from '../src/lib/jobs/git-crypt.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const NOW = 1_800_000_000_000
const note = (name: string, extra: string, body: string) => `---\nname: ${name}\ndescription: about ${name}\n${extra}---\n${body}\n`

const git = (cwd: string, ...a: string[]) => {
  const r = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
}

/** A brain repository with helperbot in it, and the files `attrs` marks for git-crypt. */
async function makeBrain(attrs: string): Promise<{ brain: string; dir: string; shared: string }> {
  const brain = await realpath(await mkdtemp(join(tmpdir(), 'syai-crypt-')))
  temps.push(brain)
  git(brain, 'init', '-q')
  git(brain, 'config', 'filter.git-crypt.clean', 'cat')
  git(brain, 'config', 'filter.git-crypt.smudge', 'cat')
  await writeFile(join(brain, '.gitattributes'), attrs)
  const dir = join(brain, 'helperbot')
  const shared = join(brain, 'shared', 'memory')
  for (const d of ['memory', 'docs', 'jobs', '.claude/skills/garden-log/refs', '.claude/skills/locked']) await mkdir(join(dir, d), { recursive: true })
  await mkdir(shared, { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\nI help with the demo garden.\n\n@docs/rules.md\n@docs/vault-rules.md\n')
  await writeFile(join(dir, 'docs', 'rules.md'), 'Rule one: be kind.\n')
  await writeFile(join(dir, 'docs', 'vault-rules.md'), 'VAULT-IMPORT-TEXT\n')
  await writeFile(join(dir, 'jobs', 'WORKER.md'), 'VAULT-WORKER-TEXT\n')
  await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { 'vault-garden-db': { command: 'garden-db' } } }))
  await writeFile(join(dir, 'memory', 'MEMORY.md'), '- [plan](tomato-plan.md)\n- [vault plan](vault-plan.md)\n- [topics](index-vault-topics.md)\n')
  await writeFile(join(dir, 'memory', 'tomato-plan.md'), note('tomato plan', '', 'PLAIN-NOTE-TEXT'))
  await writeFile(join(dir, 'memory', 'vault-plan.md'), note('vault plan', 'package: always\n', 'VAULT-NOTE-TEXT'))
  await writeFile(join(dir, 'memory', 'vault-named.md'), note('vault named', '', 'VAULT-NAMED-TEXT'))
  await writeFile(join(dir, 'memory', 'index-vault-topics.md'), '# Topics\n- [behind the index](behind.md)\n')
  await writeFile(join(dir, 'memory', 'behind.md'), note('behind', '', 'BEHIND-INDEX-TEXT'))
  await writeFile(join(shared, 'vault-shared.md'), note('vault shared', '', 'VAULT-SHARED-TEXT'))
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), '---\nname: garden-log\ndescription: log the garden\n---\nWrite a line.\n')
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'refs', 'plain.md'), 'PLAIN-REF\n')
  await writeFile(join(dir, '.claude', 'skills', 'garden-log', 'refs', 'vault-ref.md'), 'VAULT-REF-TEXT\n')
  await writeFile(join(dir, '.claude', 'skills', 'locked', 'SKILL.md'), '---\nname: locked\ndescription: a locked skill\n---\nVAULT-SKILL-TEXT\n')
  await writeFile(join(dir, '.claude', 'skills', 'locked', 'notes.md'), 'LOCKED-SKILL-NOTES\n')
  return { brain, dir, shared }
}

const ATTRS = [
  'helperbot/docs/vault-*.md filter=git-crypt diff=git-crypt',
  'helperbot/jobs/WORKER.md filter=git-crypt diff=git-crypt',
  'helperbot/.mcp.json filter=git-crypt diff=git-crypt',
  'helperbot/memory/vault-*.md filter=git-crypt diff=git-crypt',
  'helperbot/memory/index-vault-*.md filter=git-crypt-work diff=git-crypt-work',
  'shared/memory/vault-*.md filter=git-crypt diff=git-crypt',
  '**/refs/vault-*.md filter=git-crypt diff=git-crypt',
  'helperbot/.claude/skills/locked/SKILL.md filter=git-crypt diff=git-crypt',
  '',
].join('\n')

const textOf = (b: BuiltPackage) => packageView(b, { content: true }).files.map(f => `${f.path}\n${'content' in f ? f.content : ''}`).join('\n')

describe('a job package leaves out what git-crypt keeps', () => {
  test('notes, topic indexes, shared notes, skill files, imports and WORKER.md are left out and named; a name given by hand does not override', async () => {
    const { brain, dir, shared } = await makeBrain(ATTRS)
    let calls = 0
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, ['vault-named', 'shared:vault-shared'], {
      jobId: 'j-crypt', now: NOW, tools: JOB_TOOL_NAMES, sharedMemoryDir: shared, brainRoot: brain, skipDirs: [], agentDirs: [dir],
      encrypted: async p => { calls++; return encryptedPaths(p) },
    })
    const all = textOf(b)
    for (const secret of ['vault-garden-db', 'VAULT-IMPORT-TEXT', 'VAULT-WORKER-TEXT', 'VAULT-NOTE-TEXT', 'VAULT-NAMED-TEXT', 'VAULT-SHARED-TEXT', 'VAULT-REF-TEXT', 'VAULT-SKILL-TEXT', 'LOCKED-SKILL-NOTES', 'BEHIND-INDEX-TEXT']) expect(all).not.toContain(secret)
    for (const plain of ['Rule one: be kind.', 'PLAIN-NOTE-TEXT', 'PLAIN-REF']) expect(all).toContain(plain)
    expect(b.parts.some(p => p.path === 'WORKER.md')).toBe(false)
    expect(b.parts.some(p => p.path.startsWith('skills/locked/'))).toBe(false)
    const w = b.warnings.join('\n')
    expect(w).toContain("the imported file docs/vault-rules.md was left out: encrypted in this agent's git")
    expect(w).toContain(`jobs/WORKER.md (the standing worker instructions) was left out: encrypted in this agent's git`)
    expect(w).toContain("memory note 'vault-plan' was left out: encrypted in this agent's git")
    expect(w).toContain("memory note 'vault-named' was left out: encrypted in this agent's git")
    expect(w).toContain("memory note 'shared:vault-shared' was left out: encrypted in this agent's git")
    expect(w).toContain("memory/index-vault-topics.md (an index; the notes it links were not followed) was left out: encrypted in this agent's git")
    expect(w).toContain("skills/garden-log/refs/vault-ref.md was left out: encrypted in this agent's git")
    expect(w).toContain("the MCP list (.mcp.json) was left out: encrypted in this agent's git")
    expect(w).toContain("skill 'locked' was left out: encrypted in this agent's git")
    // The instructions say where the import was, without its text.
    expect(all).toContain("(an import was left out: encrypted in this agent's git (git-crypt))")
    // git was asked once for every file read, not once per file.
    expect(calls).toBe(1)
  })

  test('encrypted instructions: no package, and a plain error', async () => {
    const { dir } = await makeBrain('helperbot/CLAUDE.md filter=git-crypt diff=git-crypt\n')
    const err = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-ins', now: NOW, tools: JOB_TOOL_NAMES, skipDirs: [], agentDirs: [dir] }).catch(e => e)
    expect(err).toBeInstanceOf(PackageError)
    expect((err as Error).message).toBe("CLAUDE.md is encrypted in this agent's git (git-crypt), so no package was made: the agent's instructions would leave this computer unencrypted")
  })

  test('a skill that is a link is checked where it really is', async () => {
    const { brain, dir } = await makeBrain('library/**/SKILL.md filter=git-crypt diff=git-crypt\n')
    await mkdir(join(brain, 'library', 'shared-skill'), { recursive: true })
    await writeFile(join(brain, 'library', 'shared-skill', 'SKILL.md'), '---\nname: shared-skill\ndescription: x\n---\nLIBRARY-SKILL-TEXT\n')
    await symlink(join(brain, 'library', 'shared-skill'), join(dir, '.claude', 'skills', 'shared-skill'))
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId: 'j-link', now: NOW, tools: JOB_TOOL_NAMES, brainRoot: brain, skipDirs: [], agentDirs: [dir] })
    expect(textOf(b)).not.toContain('LIBRARY-SKILL-TEXT')
    expect(b.warnings.join('\n')).toContain("skill 'shared-skill' was left out: encrypted in this agent's git")
  })

  test('with nothing marked, nothing is left out', async () => {
    const { dir, shared } = await makeBrain('*.png binary\n')
    const b = await buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, ['vault-named'], { jobId: 'j-none', now: NOW, tools: JOB_TOOL_NAMES, sharedMemoryDir: shared, skipDirs: [], agentDirs: [dir] })
    expect(textOf(b)).toContain('VAULT-NOTE-TEXT')
    expect(textOf(b)).toContain('VAULT-WORKER-TEXT')
    expect(b.mcpServers).toEqual(['vault-garden-db'])
    expect(b.warnings.join('\n')).not.toContain('encrypted')
  })
})

describe('encryptedPaths', () => {
  test('one answer for many paths, git-crypt and git-crypt-<key> both count', async () => {
    const { dir } = await makeBrain(ATTRS)
    const paths = [join(dir, 'memory', 'vault-plan.md'), join(dir, 'memory', 'index-vault-topics.md'), join(dir, 'memory', 'tomato-plan.md'), join(dir, 'docs', 'a file with spaces.md')]
    expect([...await encryptedPaths(paths)].sort()).toEqual(paths.slice(0, 2).sort())
  })

  test('when git cannot answer, only an attributes file that names git-crypt marks the files', async () => {
    const brain = await realpath(await mkdtemp(join(tmpdir(), 'syai-crypt-broken-')))
    temps.push(brain)
    await writeFile(join(brain, '.git'), 'not a git folder\n')
    const p = join(brain, 'notes', 'a.md')
    expect([...await encryptedPaths([p])]).toEqual([])
    await mkdir(join(brain, 'notes'))
    await writeFile(join(brain, 'notes', '.gitattributes'), 'a.md filter=git-crypt\n')
    expect([...await encryptedPaths([p])]).toEqual([p])
  })

  test('a path in no repository is never one', async () => {
    expect([...await encryptedPaths(['/syai-no-such-folder/a.md'])]).toEqual([])
  })
})
