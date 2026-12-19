// brain-check, note checks: links in a shared memory folder, commands that no longer exist, replaced notes that
// still hold the old text. Each case both ways: a real problem is found, the nearest innocent case is silent.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { memoryChecks } from '../src/lib/bot/memory-checks.ts'
import { cliKnows } from '../src/cli.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const fact = (name: string, body = 'Body\n') => `---\nname: ${name}\ndescription: d\nmetadata:\n  type: project\n---\n${body}`

/** A repo with `home/`, shared notes and agents. `agents` maps a name to its env text (BOT_DIR is added). */
async function world(files: Record<string, string>, agents: Record<string, string> = {}) {
  const repo = await mkdtemp(join(tmpdir(), 'syai-note-'))
  temps.push(repo)
  const all: Record<string, string> = { '.git/HEAD': 'ref: refs/heads/main\n', ...files }
  for (const [name, env] of Object.entries(agents)) all[`home/bots/${name}.env`] = `BOT_DIR=${join(repo, name)}\n${env}`
  for (const [name, text] of Object.entries(all)) {
    await mkdir(dirname(join(repo, name)), { recursive: true })
    await writeFile(join(repo, name), text)
  }
  return repo
}
const check = (repo: string, agent = 'helperbot', knows = cliKnows) =>
  memoryChecks({ home: join(repo, 'home'), botDir: join(repo, agent), builtIn: [], knows, userHome: repo }, [])

const SHARED_INDEX = '# Shared\n- [rule](rule.md)\n'
const base = (extra: Record<string, string> = {}) => ({
  'helperbot/CLAUDE.md': '@../shared/memory/MEMORY.md\n',
  'helperbot/memory/MEMORY.md': '# Memory\n',
  'shared/memory/MEMORY.md': SHARED_INDEX,
  ...extra,
})
const OPEN = { helperbot: '', otherbot: '' }
const about = <F extends { where: string; text: string }>(found: F[], w: string) => found.filter(f => f.where === w)

// --- 1. shared links ----------------------------------------------------------------------------------------------------

test('a [[link]] whose note is in exactly one agent\'s memory gets the relative link to use', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[deploy-steps]].\n'),
    'otherbot/memory/deploy-steps.md': fact('deploy-steps'),
  }), OPEN)
  const f = about(await check(repo), '../shared/memory/rule.md')
  expect(f).toHaveLength(1)
  expect(f[0]!.text).toContain('[[deploy-steps]]')
  expect(f[0]!.text).toContain('(../../otherbot/memory/deploy-steps.md)')
})

test('a [[link]] whose note is in the shared folder (file name or frontmatter name) is silent', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[other-file]] and [[Pretty Name]].\n'),
    'shared/memory/other-file.md': fact('x'),
    'shared/memory/misc.md': fact('Pretty Name'),
  }), OPEN)
  expect((await check(repo)).filter(f => f.where.includes('shared'))).toEqual([])
})

test('a [[link]] inside a code fence or inline code is not looked at', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'Write `[[a-b]]` like that.\n```\n[[in-fence]]\n```\n'),
    'otherbot/memory/a-b.md': fact('a-b'), 'otherbot/memory/in-fence.md': fact('in-fence'),
  }), OPEN)
  expect((await check(repo)).filter(f => f.where.includes('shared'))).toEqual([])
})

test('a locked-down agent\'s notes are never read or named', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[secret-plan]].\n'),
    'otherbot/memory/secret-plan.md': fact('secret-plan'),
  }), { helperbot: '', otherbot: 'BOT_CMD=claude --restricted\n' })
  const found = await check(repo)
  const text = JSON.stringify(found)
  expect(text).not.toContain('otherbot')
  expect(text).not.toContain('(../../otherbot')
  // nobody readable has it: one summary line, not a relative link
  expect(found.filter(f => /no note by that name/.test(f.text))).toHaveLength(1)
})

test('a provisioned agent counts as locked down, and so does one whose declaration cannot be read', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[one]] and [[two]].\n'),
    'otherbot/memory/one.md': fact('one'),
    'ghostbot/memory/two.md': fact('two'),
  }), { helperbot: '', otherbot: 'PROVISIONED_PROFILE=guest\n' })
  // ghostbot has no declaration at all: it cannot be shown to be open
  const text = JSON.stringify(await check(repo))
  expect(text).not.toContain('otherbot')
  expect(text).not.toContain('ghostbot')
})

const LOCKED = { helperbot: '', otherbot: '', guestbot: 'BOT_CMD=claude --restricted\n' }

test('a link from an open agent\'s memory, or from the shared folder, into a locked-down agent\'s notes is not followed', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[secret-plan]] and [[secret-list]].\n'),
    'otherbot/memory/own.md': fact('own'),
    'guestbot/memory/secret-plan.md': fact('secret-plan', '[gone](very-secret.md)\n'),
    'guestbot/lists/secret-list.md': fact('secret-list'),
  }), LOCKED)
  await symlink(join(repo, 'guestbot', 'memory'), join(repo, 'otherbot', 'memory', 'linked'))
  await symlink(join(repo, 'guestbot', 'lists', 'secret-list.md'), join(repo, 'otherbot', 'memory', 'one.md'))
  await symlink(join(repo, 'guestbot', 'memory'), join(repo, 'shared', 'memory', 'linked'))
  const found = await check(repo)
  expect(JSON.stringify(found)).not.toMatch(/guestbot|very-secret/)
  expect(found.find(f => /no note by that name/.test(f.text))?.text).toContain('secret-plan, secret-list')
})

test('a broken relative link into a locked-down agent\'s folder is not named', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', '[a](../../guestbot/memory/gone.md) [b](gone-here.md)\n'),
    'guestbot/memory/x.md': fact('x'),
  }), LOCKED)
  const found = await check(repo)
  expect(JSON.stringify(found)).not.toContain('guestbot')
  expect(about(found, '../shared/memory/rule.md')[0]!.text).toContain('gone-here.md')
})

test('a locked-down agent that runs the check is told nothing about other agents\' notes', async () => {
  const files = {
    'shared/memory/rule.md': fact('rule', 'See [[deploy-steps]].\n'),
    'shared/memory/MEMORY.md': SHARED_INDEX,
    'guestbot/CLAUDE.md': '@../shared/memory/MEMORY.md\n',
    'guestbot/memory/MEMORY.md': '# Memory\n',
    'otherbot/memory/deploy-steps.md': fact('deploy-steps'),
  }
  expect(JSON.stringify(await check(await world(files, LOCKED), 'guestbot'))).not.toContain('otherbot')
  // nor is one whose own declaration cannot be read: it cannot be shown to be open
  expect(JSON.stringify(await check(await world(files, { otherbot: '' }), 'guestbot'))).not.toContain('otherbot')
})

test('a name two readable agents have is not given a relative link', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', 'See [[twice]].\n'),
    'helperbot/memory/twice.md': fact('twice'), 'otherbot/memory/twice.md': fact('twice'),
  }), OPEN)
  const found = await check(repo)
  expect(about(found, '../shared/memory/rule.md')).toEqual([])
  expect(found.some(f => /no note by that name/.test(f.text) && f.text.includes('twice'))).toBe(true)
})

test('links nobody has are one summary line with the count and the first five', async () => {
  const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']
  const repo = await world(base({ 'shared/memory/rule.md': fact('rule', names.map(n => `[[${n}]]`).join(' ') + '\n') }), OPEN)
  const found = (await check(repo)).filter(f => /no note by that name/.test(f.text))
  expect(found).toHaveLength(1)
  expect(found[0]!.text).toContain('7 [[links]]'.replace('[[links]]', '[[link]]s'))
  expect(found[0]!.text).toContain('a1, a2, a3, a4, a5, and 2 more')
  expect(found[0]!.text).not.toContain('a6,')
})

test('a relative .md link in a shared note that points at nothing is found; URLs, anchors and code are not', async () => {
  const repo = await world(base({
    'shared/memory/rule.md': fact('rule', '[gone](gone.md) [ok](other.md) [web](https://example.com/x.md) [top](#top)\n`[no](code.md)`\n'),
    'shared/memory/other.md': fact('other'),
  }), OPEN)
  const f = about(await check(repo), '../shared/memory/rule.md')
  expect(f).toHaveLength(1)
  expect(f[0]!.text).toContain('gone.md')
  expect(f[0]!.text).not.toMatch(/other\.md|example\.com|code\.md/)
})

test('shared-folder findings stop at ten files and say how many more', async () => {
  const files: Record<string, string> = {}
  for (let i = 0; i < 12; i++) files[`shared/memory/n${String(i).padStart(2, '0')}.md`] = fact('n', `[x](missing${i}.md)\n`)
  const repo = await world(base(files), OPEN)
  const found = (await check(repo)).filter(f => f.where.startsWith('../shared'))
  expect(found).toHaveLength(11)
  expect(found.at(-1)!.text).toContain('and 3 more') // 12 notes and the shared index, whose link to rule.md is dead too
})

test('a folder the agent imports from inside its own folder, or outside any repo, is not a shared folder', async () => {
  const repo = await world({
    'helperbot/CLAUDE.md': '@memory/MEMORY.md\n',
    'helperbot/memory/MEMORY.md': '# Memory\n[a](a.md)\n',
    'helperbot/memory/a.md': fact('a', 'See [[nowhere]] [dead](dead.md)\n'),
  }, OPEN)
  expect((await check(repo)).filter(f => /no note by that name|cannot follow|point at no file/.test(f.text))).toEqual([])
})

test('a symlink out of the repo is not followed for notes', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'syai-out-'))
  temps.push(outside)
  await writeFile(join(outside, 'leak.md'), fact('leak'))
  const repo = await world(base({ 'shared/memory/rule.md': fact('rule', 'See [[leak]].\n') }), OPEN)
  await symlink(outside, join(repo, 'otherbot-link'))
  await mkdir(join(repo, 'otherbot/memory'), { recursive: true })
  await symlink(join(outside, 'leak.md'), join(repo, 'otherbot/memory/leak.md'))
  const found = await check(repo)
  expect(JSON.stringify(found)).not.toContain('otherbot/memory/leak.md')
})

// --- 2. commands that no longer exist -----------------------------------------------------------------------------------

const cmds = (found: { check: string; where: string; text: string }[]) => found.filter(f => /CLI does not have/.test(f.text))

test('a command that is gone is found in a fence and in a How to apply paragraph, as inline code or plain words', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [a](a.md)\n- [b](b.md)\n- [c](c.md)\n',
    'helperbot/memory/a.md': fact('a', '```\nseeyourai oldthing now\n```\n'),
    'helperbot/memory/b.md': fact('b', 'A rule.\n**Why:** x.\n**How to apply:** run `seeyourai retired-cmd` daily.\n'),
    'helperbot/memory/c.md': fact('c', 'Why: x.\n\nHow to apply: run seeyourai vanished to see it.\n'),
  }, OPEN)
  const found = cmds(await check(repo))
  expect(found.map(f => f.where).sort()).toEqual(['memory/a.md', 'memory/b.md', 'memory/c.md'])
  expect(found.find(f => f.where === 'memory/a.md')!.text).toContain("'seeyourai oldthing' [line 8]")
})

test('commands that exist (including hidden ones), placeholders, flags and plain prose are silent', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [a](a.md)\n',
    'helperbot/memory/a.md': fact('a', 'The seeyourai oldthing story.\n```\nseeyourai agent brain-check helperbot\nseeyourai internal watchdog\nseeyourai <command> --help\nseeyourai NAME\nseeyourai --version\nseeyourai …\n```\nUse `seeyourai board list` and `seeyourai agent <verb>`.\n'),
  }, OPEN)
  expect(cmds(await check(repo))).toEqual([])
})

test('an agent verb the CLI does not have is found; a verb that is a command of its own is not', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [a](a.md)\n',
    'helperbot/memory/a.md': fact('a', '```\nseeyourai agent frobnicate x\nseeyourai agent chat\n```\n'),
  }, OPEN)
  const found = cmds(await check(repo))
  expect(found).toHaveLength(1)
  expect(found[0]!.text).toContain('seeyourai agent frobnicate')
  expect(found[0]!.text).not.toContain('agent chat')
})

test('a note marked superseded, closed or history is skipped for commands', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [a](a.md)\n- [b](b.md)\n- [c](c.md)\n',
    'helperbot/memory/a.md': fact('a', '**SUPERSEDED by b.**\n\n`seeyourai oldthing`\n'),
    'helperbot/memory/b.md': fact('b', 'CLOSED 2026-01-01.\n\n`seeyourai oldthing`\n'),
    'helperbot/memory/c.md': '---\nname: c\ndescription: d\nmetadata:\n  type: history\n---\n`seeyourai oldthing`\n',
  }, OPEN)
  expect(cmds(await check(repo))).toEqual([])
})

test('an instruction file is judged in fences only (inline code is the dead-reference check\'s)', async () => {
  const repo = await world({
    'helperbot/CLAUDE.md': 'Run `seeyourai oldthing`.\n```\nseeyourai gonething\n```\n',
    'helperbot/memory/MEMORY.md': '# Memory\n',
  }, OPEN)
  const found = cmds(await check(repo))
  expect(found).toHaveLength(1)
  expect(found[0]!.where).toBe('CLAUDE.md')
  expect(found[0]!.text).toContain('gonething')
  expect(found[0]!.text).not.toContain('oldthing')
})

// --- 3. replaced notes --------------------------------------------------------------------------------------------------

const BIG = 'old text line that goes on and on.\n'.repeat(100)
const replaced = (found: { check: string; where: string; text: string }[]) => found.filter(f => /marked replaced/.test(f.text)).map(f => f.where)

test('a note marked replaced that the index links as current and still holds the old text is found', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [old](old.md) — the old plan\n- [new](new.md) — the plan\n',
    'helperbot/memory/old.md': fact('old', `**SUPERSEDED by [[new]].**\n\n${BIG}`),
    'helperbot/memory/new.md': fact('new'),
  }, OPEN)
  const found = await check(repo)
  expect(replaced(found)).toEqual(['memory/old.md'])
  expect(found.find(f => /marked replaced/.test(f.text))!.text).toMatch(/holds \d+\.\d KB of the old text; an agent can pick up either half/)
})

test('replaced notes that are short, in passing, retired in the index, or only in a history index are silent', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [short](short.md)\n- [pass](pass.md)\n- [gone](gone.md) — SUPERSEDED, kept\n- [hist](history-index.md)\n',
    'helperbot/memory/short.md': fact('short', `SUPERSEDED by x.\n\nA little.\n`),
    'helperbot/memory/pass.md': fact('pass', `The plan was not SUPERSEDED in March, it stays.\n\n${BIG}`),
    'helperbot/memory/gone.md': fact('gone', `RESCOPED\n\n${BIG}`),
    'helperbot/memory/history-index.md': '- [only-hist](only-hist.md)\n',
    'helperbot/memory/only-hist.md': fact('only-hist', `REPLACED BY x\n\n${BIG}`),
  }, OPEN)
  expect(replaced(await check(repo))).toEqual([])
})

test('a marker below the first 10 lines is not a marker', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [late](late.md)\n',
    'helperbot/memory/late.md': fact('late', '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\nSUPERSEDED by x.\n\n' + BIG),
  }, OPEN)
  expect(replaced(await check(repo))).toEqual([])
})

test('an unreadable or odd file never throws', async () => {
  const repo = await world({
    'helperbot/memory/MEMORY.md': '- [bin](bin.md)\n',
    'helperbot/memory/bin.md': '\u0000\uFFFE---\n[[x\n```\n',
    'shared/memory/MEMORY.md': '[[',
  }, OPEN)
  await mkdir(join(repo, 'helperbot/memory/dir.md'), { recursive: true })
  await expect(check(repo)).resolves.toBeDefined()
})

test('a command named in passing (a plan, a quote, an idea) is not a dead command; the same one under "How to apply" is', async () => {
  const idea = 'Later: `seeyourai teleport` prints a code.\nThe owner asked: "should it be `seeyourai teleport`?"\n'
  const quiet = await world(base({ 'helperbot/memory/idea.md': fact('idea', idea) }), OPEN)
  expect(about(await check(quiet), 'memory/idea.md').filter(f => f.check === 'dead-ref')).toEqual([])
  const told = await world(base({ 'helperbot/memory/idea.md': fact('idea', idea + '\n**How to apply:** run `seeyourai teleport` first.\n') }), OPEN)
  expect(about(await check(told), 'memory/idea.md').filter(f => f.check === 'dead-ref')).toHaveLength(1)
})
