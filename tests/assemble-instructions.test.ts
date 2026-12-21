// Filling in a CLAUDE.md's @imports for tools that do not follow them. Invented example agents only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assembleInstructions, expandImports, MAX_IMPORT_DEPTH, provisionAssembledInstructions, trackedGenerated, untrackGenerated } from '../src/harness/shared/assemble-instructions.ts'
import { GENERATED_HEADER } from '../src/lib/core/agent-files.ts'
import { provisionAgyFolder } from '../src/harness/antigravity/run.ts'
import { provisionCodexFolder } from '../src/harness/codex/run.ts'
import { provisionGrokFolder } from '../src/harness/grok/run.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-assemble-')) })
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))
const put = (rel: string, text: string) => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), text)
}

describe('expandImports', () => {
  test('replaces an import line with the file, paths relative to the file that holds it', async () => {
    put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n@../shared/memory/MEMORY.md\nend\n')
    put('memory/MEMORY.md', '- [a](a.md)\n@more.md\n')
    put('memory/more.md', 'nested fact')
    put('../shared/memory/MEMORY.md', 'shared fact')
    const text = await expandImports(join(dir, 'CLAUDE.md'))
    expect(text).toContain('- [a](a.md)')
    expect(text).toContain('nested fact')
    expect(text).toContain('<!-- seeyourai: begin memory/more.md (imported by memory/MEMORY.md) -->')
    expect(text).toContain('shared fact')
    expect(text).not.toMatch(/^@/m)
    expect(text.endsWith('end\n')).toBe(true)
  })

  test('a missing file is a one-line note', async () => {
    put('CLAUDE.md', 'a\n@nope.md\nb')
    expect(await expandImports(join(dir, 'CLAUDE.md'))).toBe('a\n<!-- seeyourai: nope.md skipped (file not found) -->\nb')
  })

  test('a cycle is cut where it comes back', async () => {
    put('CLAUDE.md', '@a.md')
    put('a.md', 'in a\n@b.md')
    put('b.md', 'in b\n@a.md')
    const text = await expandImports(join(dir, 'CLAUDE.md'))
    expect(text).toContain('in a')
    expect(text).toContain('in b')
    expect(text).toContain('a.md skipped (it imports itself)')
  })

  test('depth is capped like Claude Code, and the same file twice (not a cycle) is fine', async () => {
    put('CLAUDE.md', '@f1.md')
    for (let i = 1; i <= 8; i++) put(`f${i}.md`, `level ${i}\n@f${i + 1}.md`)
    const text = await expandImports(join(dir, 'CLAUDE.md'))
    expect(text).toContain(`level ${MAX_IMPORT_DEPTH}`)
    expect(text).not.toContain(`level ${MAX_IMPORT_DEPTH + 1}`)
    expect(text).toContain('skipped (imports go 5 deep at most)')
    put('CLAUDE.md', '@x.md\n@x.md')
    put('x.md', 'twice')
    expect((await expandImports(join(dir, 'CLAUDE.md'))).match(/twice/g)).toHaveLength(2)
  })

  test('code fences, absolute and home paths are left or skipped', async () => {
    put('CLAUDE.md', '```\n@memory/MEMORY.md\n```\n@/etc/hosts\n@~/notes.md')
    const text = await expandImports(join(dir, 'CLAUDE.md'))
    expect(text).toContain('```\n@memory/MEMORY.md\n```')
    expect(text).toContain('/etc/hosts skipped')
    expect(text).toContain('~/notes.md skipped')
  })
})

describe('provisionAssembledInstructions', () => {
  const lines: string[] = []
  const log = (l: string) => { lines.push(l) }
  beforeEach(() => { lines.length = 0 })
  const agent = () => { put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n'); put('memory/MEMORY.md', 'remember the milk') }

  test('codex: AGENTS.override.md is written and ignored; CLAUDE.md and AGENTS.md are untouched', async () => {
    agent()
    symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'))
    expect(await provisionAssembledInstructions(dir, 'agents-override', log)).toBe('AGENTS.override.md')
    const out = readFileSync(join(dir, 'AGENTS.override.md'), 'utf8')
    expect(out.startsWith(GENERATED_HEADER)).toBe(true)
    expect(out).toContain('remember the milk')
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toContain('@memory/MEMORY.md')
    expect(readlinkSync(join(dir, 'AGENTS.md'))).toBe('CLAUDE.md')
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('AGENTS.override.md\n')
    // a second launch changes nothing, and the ignore line is not repeated
    expect(await provisionAssembledInstructions(dir, 'agents-override', log)).toBeNull()
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('AGENTS.override.md\n')
  })

  test('agy/grok: our own link to CLAUDE.md becomes the generated AGENTS.md, then is refreshed', async () => {
    agent()
    symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'))
    expect(await provisionAssembledInstructions(dir, 'agents', log)).toBe('AGENTS.md')
    expect(lstatSync(join(dir, 'AGENTS.md')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('remember the milk')
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('# helperbot\n@memory/MEMORY.md\n')
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('AGENTS.md\n')
    put('memory/MEMORY.md', 'remember the tea')
    expect(await provisionAssembledInstructions(dir, 'agents', log)).toBe('AGENTS.md')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('remember the tea')
  })

  test('a hand-written AGENTS.md is never replaced', async () => {
    agent()
    put('AGENTS.md', 'my own words\n')
    expect(await provisionAssembledInstructions(dir, 'agents', log)).toBeNull()
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('my own words\n')
    expect(lines.join()).toContain("AGENTS.md is the agent's own")
  })

  test('an agent with no CLAUDE.md gets nothing', async () => {
    put('AGENTS.md', '# only agents\n')
    expect(await assembleInstructions(dir)).toBeNull()
    expect(await provisionAssembledInstructions(dir, 'agents-override', log)).toBeNull()
  })

  test('a CLAUDE.md with no imports needs no copy', async () => {
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    expect(await provisionAssembledInstructions(dir, 'agents-override', log)).toBeNull()
    expect(await provisionAssembledInstructions(dir, 'agents', log)).toBeNull()
  })

  test('an existing .gitignore keeps its lines', async () => {
    agent()
    put('.gitignore', 'tmp/')
    await provisionAssembledInstructions(dir, 'agents-override', log)
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('tmp/\nAGENTS.override.md\n')
  })
})

describe('each tool is provisioned with the filled-in instructions', () => {
  const agent = (): string => {
    const botDir = join(dir, 'helperbot')
    mkdirSync(join(botDir, 'memory'), { recursive: true })
    writeFileSync(join(botDir, 'CLAUDE.md'), '# helperbot\n@memory/MEMORY.md\n')
    writeFileSync(join(botDir, 'memory', 'MEMORY.md'), '- the demo-host backup runs at night\n')
    return botDir
  }
  const ctxOf = (botDir: string) => makeTestCtx('helperbot', { botDir, seeyouraiHome: join(dir, 'home'), harnessDir: process.cwd(), stateDir: join(botDir, '.watchdog') })

  test('codex: AGENTS.override.md beside the AGENTS.md link', async () => {
    const botDir = agent()
    const changed = await provisionCodexFolder(ctxOf(botDir), async () => {}, { launcher: '/bin/seeyourai' })
    expect(changed).toContain('AGENTS.override.md')
    expect(readFileSync(join(botDir, 'AGENTS.override.md'), 'utf8')).toContain('demo-host backup')
    expect(readlinkSync(join(botDir, 'AGENTS.md'))).toBe('CLAUDE.md')
  })

  test('antigravity: the AGENTS.md link becomes the generated file', async () => {
    const botDir = agent()
    await provisionAgyFolder(ctxOf(botDir), async () => {}, '/bin/seeyourai')
    expect(lstatSync(join(botDir, 'AGENTS.md')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(botDir, 'AGENTS.md'), 'utf8')).toContain('demo-host backup')
    expect(readFileSync(join(botDir, '.gitignore'), 'utf8')).toBe('AGENTS.md\n')
  })

  test('grok: a generated AGENTS.md; CLAUDE.md is unchanged', async () => {
    const botDir = agent()
    await provisionGrokFolder(ctxOf(botDir), async () => {}, { launcher: '/bin/seeyourai', home: join(dir, 'home') })
    expect(readFileSync(join(botDir, 'AGENTS.md'), 'utf8')).toContain('demo-host backup')
    expect(readFileSync(join(botDir, 'CLAUDE.md'), 'utf8')).toBe('# helperbot\n@memory/MEMORY.md\n')
  })

  test('grok reads CLAUDE.md itself, so its AGENTS.md holds the imported text only: each line of instructions is seen once', async () => {
    const botDir = agent()
    writeFileSync(join(botDir, 'CLAUDE.md'), '# helperbot\nbe kind\n@memory/MEMORY.md\n')
    await provisionGrokFolder(ctxOf(botDir), async () => {}, { launcher: '/bin/seeyourai', home: join(dir, 'home') })
    const agents = readFileSync(join(botDir, 'AGENTS.md'), 'utf8')
    const claude = readFileSync(join(botDir, 'CLAUDE.md'), 'utf8')
    expect(agents).toContain('demo-host backup')
    for (const line of ['# helperbot', 'be kind']) { expect(claude).toContain(line); expect(agents).not.toContain(line) }
    // antigravity keeps the full copy
    expect(await assembleInstructions(botDir)).toContain('be kind')
  })

  test('grok: our own AGENTS.md link to CLAUDE.md (no imports) is removed, a hand-written AGENTS.md stays', async () => {
    const log = async () => {}
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'))
    expect(await provisionAssembledInstructions(dir, 'agents-imports-only', log)).toBeNull()
    expect(lstatSync(join(dir, 'AGENTS.md'), { throwIfNoEntry: false })).toBeUndefined()
    put('AGENTS.md', 'my own words\n')
    expect(await provisionAssembledInstructions(dir, 'agents-imports-only', log)).toBeNull()
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('my own words\n')
  })
})

describe('untracking is committed, with several agents in one repo', () => {
  const lines: string[] = []
  const log = (l: string) => { lines.push(l) }
  const git = (...a: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir })
  const out = (...a: string[]) => new TextDecoder().decode(git(...a).stdout)
  const gen = `${GENERATED_HEADER}\n\nold copy\n`
  beforeEach(() => {
    lines.length = 0; git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com'); git('config', 'commit.gpgsign', 'false')
    put('alpha/CLAUDE.md', '# alpha\n'); put('alpha/AGENTS.md', gen); put('beta/CLAUDE.md', '# beta\n'); put('beta/notes.md', 'one\n')
    git('add', '.'); git('commit', '-q', '-m', 'start')
  })

  test('the removal is in HEAD, survives the other agent staging its own files and committing them, and the file stays on disk', async () => {
    const alpha = join(dir, 'alpha')
    put('beta/notes.md', 'two\n')
    git('add', 'beta/notes.md') // the other agent has a change staged
    expect(await untrackGenerated(alpha, log)).toEqual(['AGENTS.md'])
    expect(out('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('alpha/AGENTS.md')
    expect(out('diff', '--cached', '--name-only').trim()).toBe('beta/notes.md') // still staged, not swept in
    expect(out('show', '--name-only', '--format=', 'HEAD').trim()).toBe('alpha/AGENTS.md')
    // the other agent's sync: reset the index to HEAD and commit its own folder
    git('add', 'beta'); git('commit', '-q', '-m', 'beta sync', '--', 'beta')
    expect(out('ls-files')).not.toContain('alpha/AGENTS.md')
    expect(readFileSync(join(alpha, 'AGENTS.md'), 'utf8')).toBe(gen)
    expect(lines.filter(l => l.includes('stopped git tracking'))).toHaveLength(1)
  })

  test('a rebase in progress: nothing is done and nothing is logged', async () => {
    mkdirSync(join(dir, '.git', 'rebase-merge'))
    expect(await untrackGenerated(join(dir, 'alpha'), log)).toEqual([])
    expect(out('ls-tree', '-r', '--name-only', 'HEAD')).toContain('alpha/AGENTS.md')
    expect(out('ls-files')).toContain('alpha/AGENTS.md')
    expect(out('diff', '--cached', '--name-only').trim()).toBe('')
    expect(lines).toEqual([])
  })

  test('another agent holds the lock: nothing is done, its lock stays, and the next launch does it', async () => {
    const lock = join(dir, '.git', 'seeyourai-sync.lock')
    mkdirSync(lock)
    expect(await untrackGenerated(join(dir, 'alpha'), log, { lockWaitSec: 0 })).toEqual([])
    expect(out('ls-files')).toContain('alpha/AGENTS.md')
    expect(existsSync(lock)).toBe(true)
    rmSync(lock, { recursive: true })
    expect(await untrackGenerated(join(dir, 'alpha'), log)).toEqual(['AGENTS.md'])
  })

  test('a second launch makes no new commit; a hand-written AGENTS.md stays tracked', async () => {
    await untrackGenerated(join(dir, 'alpha'), log)
    const head = out('rev-parse', 'HEAD')
    expect(await untrackGenerated(join(dir, 'alpha'), log)).toEqual([])
    expect(out('rev-parse', 'HEAD')).toBe(head)
    put('beta/AGENTS.md', 'my own words\n'); git('add', '.'); git('commit', '-q', '-m', 'own')
    const head2 = out('rev-parse', 'HEAD')
    expect(await untrackGenerated(join(dir, 'beta'), log)).toEqual([])
    expect(out('rev-parse', 'HEAD')).toBe(head2)
    expect(out('ls-files')).toContain('beta/AGENTS.md')
  })
})

describe('a generated AGENTS.md already committed', () => {
  const lines: string[] = []
  const log = (l: string) => { lines.push(l) }
  const git = (...a: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir })
  const tracked = () => new TextDecoder().decode(git('ls-files').stdout).split('\n')
  beforeEach(() => { lines.length = 0; git('init', '-q') })

  test('is untracked and kept; running again changes nothing', async () => {
    put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n'); put('memory/MEMORY.md', 'remember the milk')
    put('AGENTS.md', `${GENERATED_HEADER}\n\nold copy\n`)
    git('add', '.'); git('commit', '-q', '-m', 'x')
    expect(tracked()).toContain('AGENTS.md')
    expect(await trackedGenerated(dir)).toEqual(['AGENTS.md'])
    await provisionAssembledInstructions(dir, 'agents', log)
    expect(tracked()).not.toContain('AGENTS.md')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('remember the milk')
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('AGENTS.md\n')
    expect(lines.filter(l => l.includes('stopped git tracking'))).toHaveLength(1)
    await provisionAssembledInstructions(dir, 'agents', log)
    expect(lines.filter(l => l.includes('stopped git tracking'))).toHaveLength(1)
    expect(await trackedGenerated(dir)).toEqual([])
  })

  test('a hand-written tracked AGENTS.md is left tracked and untouched', async () => {
    put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n'); put('memory/MEMORY.md', 'x')
    put('AGENTS.md', 'my own words\n')
    git('add', '.'); git('commit', '-q', '-m', 'x')
    await provisionAssembledInstructions(dir, 'agents', log)
    expect(tracked()).toContain('AGENTS.md')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('my own words\n')
    expect(await trackedGenerated(dir)).toEqual([])
  })

  test('an agent that moved back to Claude Code: untracked at launch with no assembling, file kept', async () => {
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    put('AGENTS.md', `${GENERATED_HEADER}\n\nold copy\n`)
    git('add', '.'); git('commit', '-q', '-m', 'x')
    expect(await untrackGenerated(dir, log)).toEqual(['AGENTS.md'])
    git('commit', '-q', '-m', 'untrack')
    expect(new TextDecoder().decode(git('ls-tree', '-r', '--name-only', 'HEAD').stdout)).not.toContain('AGENTS.md')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('old copy')
    expect(await untrackGenerated(dir, log)).toEqual([])
  })

  test('a hand-written AGENTS.md is left alone by the every-launch step', async () => {
    put('AGENTS.md', 'my own words\n')
    git('add', '.'); git('commit', '-q', '-m', 'x')
    expect(await untrackGenerated(dir, log)).toEqual([])
    expect(tracked()).toContain('AGENTS.md')
  })

  test('a folder that is not a git repo: nothing happens, no throw', async () => {
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    writeFileSync(join(plain, 'AGENTS.md'), `${GENERATED_HEADER}\n\nx\n`)
    expect(await untrackGenerated(plain, log)).toEqual([])
  })
})
