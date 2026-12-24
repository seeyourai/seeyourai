// The safety and owner-profile rules reach tools that do not read .claude/rules, as one marked block in AGENTS.md.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionAssembledInstructions, removeRulesBlocks } from '../src/harness/shared/assemble-instructions.ts'
import { harnessRulesBlocks, LEARNING_RULE_TEXT, SAFETY_RULE_TEXT, withRulesBlock } from '../src/lib/bot/managed-rules.ts'
import { RULES_BEGIN, RULES_END } from '../src/lib/core/agent-files.ts'
import { provisionAgyFolder } from '../src/harness/antigravity/run.ts'
import { provisionCodexFolder } from '../src/harness/codex/run.ts'
import { provisionGrokFolder } from '../src/harness/grok/run.ts'
import { aboutYouPath } from '../src/lib/bot/about-you.ts'
import { provisionLearningRule, provisionSafetyRule } from '../src/commands/bot-folder.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-rules-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
const put = (rel: string, text: string) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text) }
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8')
const log = async () => {}
const ctx = (over = {}) => makeTestCtx('helperbot', { botDir: dir, seeyouraiHome: join(dir, 'home'), ...over })

describe('the block', () => {
  test('holds the same safety text the .claude/rules file has, and the about-you rule', async () => {
    const block = (await harnessRulesBlocks(ctx())).generated
    expect(block.startsWith(RULES_BEGIN)).toBe(true)
    expect(block.trimEnd().endsWith(RULES_END)).toBe(true)
    expect(block).toContain("Never change applications without the owner's yes")
    expect(block).toContain('About your owner')
    await provisionSafetyRule(ctx())
    expect(read('.claude/rules/seeyourai-safety.md')).toBe(SAFETY_RULE_TEXT)
    expect(SAFETY_RULE_TEXT).toContain(block.split('\n').find(l => l.startsWith('Never write, move'))!)
  })
  test('the learning rule is a .claude/rules file, kept in sync, and in the block; a foreign file is left alone', async () => {
    const file = '.claude/rules/seeyourai-learning.md'
    await provisionLearningRule(ctx())
    expect(read(file)).toBe(LEARNING_RULE_TEXT)
    expect(read(file)).toContain('seeyourai learn "')
    expect(read(file)).toContain('--said')
    expect(read(file)).toContain('--why')
    expect(read(file)).toContain('with the link it prints')
    expect(read('.claude/.gitignore')).toContain('/rules/seeyourai-learning.md')
    put(file, '<!-- Managed by seeyourai -->\nold text\n')
    await provisionLearningRule(ctx())
    expect(read(file)).toBe(LEARNING_RULE_TEXT)
    put(file, 'the owner wrote this\n')
    await provisionLearningRule(ctx())
    expect(read(file)).toBe('the owner wrote this\n')
    expect((await harnessRulesBlocks(ctx())).generated).toContain('Learn what your owner teaches you')
    expect((await harnessRulesBlocks(ctx())).own).toContain('Learn what your owner teaches you')
  })
  test('a local-model or locked-down agent gets no learning rule, and a stale file is taken out', async () => {
    await provisionLearningRule(ctx())
    await provisionLearningRule(ctx({ restricted: true }))
    expect(existsSync(join(dir, '.claude/rules/seeyourai-learning.md'))).toBe(false)
    expect((await harnessRulesBlocks(ctx({ restricted: true }))).generated).not.toContain('Learn what your owner')
  })
  test('a locked-down agent with ABOUT_YOU off still gets safety only; a local-model agent gets nothing', async () => {
    const b = (await harnessRulesBlocks(ctx({ restricted: true }))).generated
    expect(b).toContain('Never change applications')
    expect(b).not.toContain('About your owner')
    expect(await harnessRulesBlocks(ctx({ provider: { name: 'x' } as never }))).toEqual({ generated: '', own: '' })
  })
  test('withRulesBlock replaces in place, appends, removes, and leaves the rest alone', () => {
    const block = `${RULES_BEGIN}\n\nA\n\n${RULES_END}\n`
    const once = withRulesBlock('my words\n', block)
    expect(once).toBe(`my words\n\n${block}`)
    expect(withRulesBlock(once, block)).toBe(once)
    expect(withRulesBlock(once, block.replace('A', 'B'))).toContain('B')
    expect(withRulesBlock(once, '')).toBe('my words\n')
    expect(withRulesBlock('my words\n', '')).toBe('my words\n')
    expect(withRulesBlock(`top\n\n${block}\nbottom\n`, '')).toBe('top\n\nbottom\n')
  })
})

describe('each tool reads it from where it looks', () => {
  const rules = () => harnessRulesBlocks(ctx())
  const none = { generated: '', own: '' }

  test('agy: the AGENTS.md link becomes a generated file with CLAUDE.md and the block; CLAUDE.md is untouched', async () => {
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    symlinkSync('CLAUDE.md', join(dir, 'AGENTS.md'))
    expect(await provisionAssembledInstructions(dir, 'agents', log, await rules())).toBe('AGENTS.md')
    expect(lstatSync(join(dir, 'AGENTS.md')).isSymbolicLink()).toBe(false)
    expect(read('AGENTS.md')).toContain('be kind')
    expect(read('AGENTS.md')).toContain("Never change applications")
    expect(read('CLAUDE.md')).toBe('# helperbot\nbe kind\n')
    expect(await provisionAssembledInstructions(dir, 'agents', log, await rules())).toBeNull() // idempotent
  })

  test('a hand-written AGENTS.md keeps every word; the block is added, updated and removed between its markers', async () => {
    put('AGENTS.md', '# mine\nkeep this\n')
    expect(await provisionAssembledInstructions(dir, 'agents', log, await rules())).toBe('AGENTS.md')
    const withBlock = read('AGENTS.md')
    expect(withBlock.startsWith('# mine\nkeep this\n')).toBe(true)
    expect(withBlock).toContain(RULES_BEGIN)
    expect(await provisionAssembledInstructions(dir, 'agents', log, await rules())).toBeNull()
    expect(read('AGENTS.md')).toBe(withBlock)
    expect(await provisionAssembledInstructions(dir, 'agents', log, none)).toBeNull()
    expect(read('AGENTS.md')).toBe('# mine\nkeep this\n')
  })

  test('the owner profile goes into the generated, git-ignored file only: a hand-written AGENTS.md gets its path, never its contents', async () => {
    const profile = aboutYouPath(join(dir, 'home'))
    mkdirSync(join(profile, '..'), { recursive: true })
    writeFileSync(profile, '# About the owner\n\nLikes oat milk and grows tomatoes.\n')
    const blocks = await rules()
    expect(blocks.generated).toContain('oat milk')
    put('AGENTS.md', '# mine\n')
    await provisionAssembledInstructions(dir, 'agents', log, blocks)
    expect(read('AGENTS.md')).toContain(profile)
    expect(read('AGENTS.md')).not.toContain('oat milk')
    rmSync(join(dir, 'AGENTS.md'))
    put('CLAUDE.md', '# helperbot\n')
    await provisionAssembledInstructions(dir, 'agents', log, blocks)
    expect(read('AGENTS.md')).toContain('oat milk')
    expect(read('.gitignore')).toContain('AGENTS.md')
  })

  test('codex: rules alone go in AGENTS.md, never an override that would hide a hand-written file', async () => {
    put('CLAUDE.md', '# helperbot\n')
    put('AGENTS.md', 'my own\n')
    await provisionAssembledInstructions(dir, 'agents-override', log, await rules())
    expect(existsSync(join(dir, 'AGENTS.override.md'))).toBe(false)
    expect(read('AGENTS.md')).toContain(RULES_BEGIN)
  })

  test('codex: with imports to fill in, the override carries the block', async () => {
    put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n')
    put('memory/MEMORY.md', '- the demo-host backup runs at night\n')
    expect(await provisionAssembledInstructions(dir, 'agents-override', log, await rules())).toBe('AGENTS.override.md')
    expect(read('AGENTS.override.md')).toContain('demo-host backup')
    expect(read('AGENTS.override.md')).toContain(RULES_BEGIN)
  })

  test('grok reads CLAUDE.md itself: AGENTS.md holds only the block, so nothing is read twice', async () => {
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    await provisionAssembledInstructions(dir, 'agents-imports-only', log, await rules())
    expect(read('AGENTS.md')).toContain(RULES_BEGIN)
    expect(read('AGENTS.md')).not.toContain('be kind')
  })

  test('turning the rules off removes the block from a generated file too', async () => {
    put('CLAUDE.md', '# helperbot\nbe kind\n')
    await provisionAssembledInstructions(dir, 'agents', log, await rules())
    await provisionAssembledInstructions(dir, 'agents', log, none)
    expect(read('AGENTS.md')).not.toContain(RULES_BEGIN)
    expect(read('AGENTS.md')).toContain('be kind')
  })

  test('a Claude Code agent: the block left by another tool is taken out, the owner words stay', async () => {
    put('AGENTS.md', '# mine\n')
    await provisionAssembledInstructions(dir, 'agents', log, await rules())
    await removeRulesBlocks(dir, log)
    expect(read('AGENTS.md')).toBe('# mine\n')
  })
})

describe('the launch of each tool writes it', () => {
  const folder = () => { put('CLAUDE.md', '# helperbot\nbe kind\n'); return ctx({ harnessDir: process.cwd(), stateDir: join(dir, '.watchdog') }) }
  test('antigravity, codex and grok folders all end up with the safety rule', async () => {
    await provisionAgyFolder(folder(), log, '/bin/seeyourai')
    expect(read('AGENTS.md')).toContain("Never change applications without the owner's yes")
    rmSync(join(dir, 'AGENTS.md'))
    await provisionCodexFolder(folder(), log, { launcher: '/bin/seeyourai' })
    expect(read('AGENTS.md')).toContain("Never change applications without the owner's yes")
    rmSync(join(dir, 'AGENTS.md'))
    await provisionGrokFolder(folder(), log, { launcher: '/bin/seeyourai', home: join(dir, 'home') })
    expect(read('AGENTS.md')).toContain("Never change applications without the owner's yes")
  })
})
