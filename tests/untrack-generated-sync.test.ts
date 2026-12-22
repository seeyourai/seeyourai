// A generated AGENTS.md that launch untracks must stay untracked through the sync's own commits. Invented agents, temp repos.
import { test, expect, describe } from 'bun:test'
import { appendFile, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { addAllExcluding, commitScoped } from '../src/lib/core/git.ts'
import { autosync, watchdogSyncRepo } from '../src/brain/sync.ts'
import { provisionAssembledInstructions, untrackGenerated } from '../src/harness/shared/assemble-instructions.ts'
import { GENERATED_HEADER } from '../src/lib/core/agent-files.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp'
import { syncContext } from '../src/commands/sync-context.ts'

const git = (dir: string, args: string[]) => execCapture(['git', '-C', dir, ...args])
const log = async () => {}
const NOW = 1_800_000_000_000
const GENERATED = `${GENERATED_HEADER}\n\nold copy\n`

async function brain(agents: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'syai-untrack-'))
  const repo = join(root, 'brain')
  await mkdir(repo, { recursive: true })
  await git(repo, ['init', '--initial-branch=main'])
  // Written straight into the config: three `git config` processes otherwise.
  await appendFile(join(repo, '.git', 'config'), '[user]\n\temail = test@example.com\n\tname = Test\n[commit]\n\tgpgsign = false\n')
  await mkdir(join(repo, 'shared'), { recursive: true })
  await writeFile(join(repo, 'shared', 's.md'), 's')
  for (const a of agents) {
    const d = join(repo, 'agents', a)
    await mkdir(join(d, '.watchdog'), { recursive: true })
    await mkdir(join(d, 'memory'), { recursive: true })
    await writeFile(join(d, 'CLAUDE.md'), '# helperbot\n@memory/MEMORY.md\n')
    await writeFile(join(d, 'memory', 'MEMORY.md'), 'fact one\n')
    await writeFile(join(d, 'AGENTS.md'), GENERATED)
    await writeFile(join(d, 'note.md'), 'x')
  }
  await writeFile(join(repo, '.gitignore'), '.watchdog/\n')
  await git(repo, ['add', '-A'])
  await git(repo, ['commit', '-m', 'initial', '--quiet'])
  const dirOf = (a: string) => join(repo, 'agents', a)
  const ctxOf = (name: string) => makeTestCtx(name, { botDir: dirOf(name), gitSync: 'auto', stateDir: join(dirOf(name), '.watchdog') })
  return { root, repo, dirOf, ctxOf }
}
const inHead = async (repo: string, path: string) => (await git(repo, ['cat-file', '-e', `HEAD:${path}`])).code === 0

describe('a generated AGENTS.md stays untracked after launch', () => {
  test('launch untracks it, then a sync that also commits another file leaves it out of HEAD', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha'])
    try {
      const d = dirOf('alpha')
      await provisionAssembledInstructions(d, 'agents', log)
      await writeFile(join(d, 'note.md'), 'changed')
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(false)
      expect(await inHead(repo, 'agents/alpha/note.md')).toBe(true)
      expect((await readFile(join(d, 'AGENTS.md'), 'utf8')).startsWith(GENERATED_HEADER)).toBe(true)
      for (const n of ['b', 'c']) {
        await writeFile(join(d, 'note.md'), n)
        await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
        expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(false)
      }
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  }, 20_000) // three whole syncs, dozens of git processes each

  test('launch untracks it and nothing else changes: the next sync still commits the removal', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha'])
    try {
      await provisionAssembledInstructions(dirOf('alpha'), 'agents', log)
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(false)
      expect((await git(repo, ['status', '--porcelain'])).stdout).toBe('')
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })

  test('two agents in one repo: the other agent syncing first does not bring it back', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha', 'beta'])
    try {
      await provisionAssembledInstructions(dirOf('alpha'), 'agents', log)
      await writeFile(join(dirOf('beta'), 'note.md'), 'changed')
      await autosync(syncContext(ctxOf('beta')), log, () => NOW)
      await writeFile(join(dirOf('alpha'), 'note.md'), 'changed')
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      await autosync(syncContext(ctxOf('beta')), log, () => NOW)
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(false)
      expect(await inHead(repo, 'agents/beta/AGENTS.md')).toBe(true) // beta has not launched: its file is still tracked
      expect((await readFile(join(dirOf('alpha'), 'AGENTS.md'), 'utf8')).startsWith(GENERATED_HEADER)).toBe(true)
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })

  test('the restart sync (watchdogSyncRepo) after launch keeps it out too', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha'])
    try {
      await provisionAssembledInstructions(dirOf('alpha'), 'agents', log)
      await writeFile(join(dirOf('alpha'), 'note.md'), 'changed')
      await watchdogSyncRepo(syncContext(ctxOf('alpha')), log, () => NOW)
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(false)
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })

  test('a file without the generated header is never untracked', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha'])
    try {
      await writeFile(join(dirOf('alpha'), 'AGENTS.md'), 'my own words\n')
      await git(repo, ['commit', '-qam', 'own'])
      await provisionAssembledInstructions(dirOf('alpha'), 'agents', log)
      await writeFile(join(dirOf('alpha'), 'note.md'), 'changed')
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(true)
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })
})

describe('launch and sync overlapping', () => {
  test('two agents both just launched: each one syncing in turn ends with both files out of HEAD', async () => {
    const { root, repo, dirOf, ctxOf } = await brain(['alpha', 'beta'])
    try {
      for (const a of ['alpha', 'beta']) {
        await provisionAssembledInstructions(dirOf(a), 'agents', log)
        await writeFile(join(dirOf(a), 'note.md'), 'changed')
      }
      for (const a of ['alpha', 'beta', 'alpha', 'beta']) await autosync(syncContext(ctxOf(a)), log, () => NOW)
      for (const a of ['alpha', 'beta']) {
        expect(await inHead(repo, `agents/${a}/AGENTS.md`)).toBe(false)
        expect(await inHead(repo, `agents/${a}/note.md`)).toBe(true)
        expect((await readFile(join(dirOf(a), 'AGENTS.md'), 'utf8')).startsWith(GENERATED_HEADER)).toBe(true)
      }
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })

  test('a sync holding the git index at launch: the untrack waits for the next launch, nothing is lost', async () => {
    const { root, repo, dirOf } = await brain(['alpha'])
    try {
      const lock = join(repo, '.git', 'index.lock')
      await writeFile(lock, '')
      expect(await untrackGenerated(dirOf('alpha'), log)).toEqual([])
      await Bun.$`rm -f ${lock}`.quiet()
      expect(await inHead(repo, 'agents/alpha/AGENTS.md')).toBe(true)
      expect(await untrackGenerated(dirOf('alpha'), log)).toEqual(['AGENTS.md'])
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })
})

describe('the generated file follows its imports', () => {
  test('when only an imported file changes, the next launch rewrites it', async () => {
    const { root, dirOf } = await brain(['alpha'])
    try {
      const d = dirOf('alpha')
      await provisionAssembledInstructions(d, 'agents', log)
      expect(await readFile(join(d, 'AGENTS.md'), 'utf8')).toContain('fact one')
      await writeFile(join(d, 'memory', 'MEMORY.md'), 'fact two\n')
      const written = await provisionAssembledInstructions(d, 'agents', log)
      expect(written).toBe('AGENTS.md')
      const text = await readFile(join(d, 'AGENTS.md'), 'utf8')
      expect(text).toContain('fact two')
      expect(text).not.toContain('fact one')
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })
})

describe('a sync never commits in the middle of someone else\'s merge', () => {
  for (const others of [false, true]) test(`a merge waiting to be committed stays as it is${others ? ', with another agent\'s file staged too' : ''}`, async () => {
    const { root, repo, dirOf } = await brain(['alpha', 'beta'])
    try {
      await git(repo, ['checkout', '-q', '-b', 'side'])
      await writeFile(join(repo, 'shared', 'side.md'), 'side')
      await git(repo, ['add', '-A']); await git(repo, ['commit', '-qm', 'side'])
      await git(repo, ['checkout', '-q', 'main'])
      await writeFile(join(repo, 'shared', 'main.md'), 'main')
      await git(repo, ['add', '-A']); await git(repo, ['commit', '-qm', 'main'])
      expect((await git(repo, ['merge', '--no-commit', '--no-ff', 'side'])).code).toBe(0)
      const before = (await git(repo, ['rev-parse', 'HEAD'])).stdout
      await writeFile(join(dirOf('alpha'), 'note.md'), 'mine')
      if (others) { await writeFile(join(dirOf('beta'), 'note.md'), 'theirs'); await addAllExcluding(dirOf('beta'), ['.'], []) }
      await addAllExcluding(dirOf('alpha'), ['.'], [])
      expect(await commitScoped(dirOf('alpha'), 'alpha: autosync', ['.'])).toBe(false)
      expect((await git(repo, ['rev-parse', 'HEAD'])).stdout).toBe(before)
      expect((await git(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code).toBe(0)
      // Once the merge is committed by whoever began it, the next sync works again.
      await git(repo, ['commit', '-qm', 'merged'])
      await writeFile(join(dirOf('alpha'), 'note.md'), 'mine again'); await addAllExcluding(dirOf('alpha'), ['.'], [])
      expect(await commitScoped(dirOf('alpha'), 'alpha: autosync', ['.'])).toBe(true)
    } finally { await Bun.$`rm -rf ${root}`.quiet() }
  })
})
