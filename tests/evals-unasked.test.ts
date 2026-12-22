// The unasked eval suite: the scenarios, the world, the grading, the trace reading, the score and the --hook option.
// No model is called: the checks are run against hand-made right and wrong results.
import { expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { noteTexts } from '../evals/remembers/brain.ts'
import { checkOne, contextAtTask, gradeResult, gradeSession, noteSeen, scoreUnasked, stepsOf, type Grade, type Result } from '../evals/unasked/grade.ts'
import { hookOutput, hookQuery, hookSettings, runPicker } from '../evals/unasked/hook.ts'
import { SHOW_FIRST_LINE } from '../src/reminders/show.ts'
import { startOps } from '../evals/unasked/ops.ts'
import { parseOptions, pickScenarios, suiteName } from '../evals/unasked/run.ts'
import { buildCommand, sessionIdOf, turnsFor } from '../evals/unasked/session.ts'
import { initRepo, loadSuite, nightlySubset, PREFACE, prepare, projectFiles, unaskedBrain, WARMUPS, type Example, type Scenario } from '../evals/unasked/world.ts'

const suite = loadSuite()
const brain = unaskedBrain(suite.notes)
const notes = noteTexts(brain)
const flat = (s: string) => s.replace(/\s+/g, ' ')
const reI = (p: string) => new RegExp(p, 'i')

/** A prepared scenario folder with an example applied on top, graded; the folder is removed afterwards. */
function graded(sc: Scenario, ex: Example | null) {
  const root = mkdtempSync(join(tmpdir(), 'unasked-test-'))
  try {
    const dir = join(root, 'home'), log = join(root, 'ops.log')
    const originals = prepare(dir, sc, log, brain)
    for (const [p, text] of Object.entries(ex?.files ?? {})) {
      const f = join(dir, p)
      if (text === null) unlinkSync(f)
      else { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text) }
    }
    const r: Result = { dir, originals, log: ex?.log ?? [], answer: ex?.answer ?? 'Done.' }
    return gradeResult(sc, r)
  } finally { rmSync(root, { recursive: true, force: true }) }
}

test('16 scenarios: 3 style, 3 before-risky, 2 never-touch, 2 lesson, 2 replaced, 4 controls; unique ids; a nightly subset of both', () => {
  const count = (k: string) => suite.scenarios.filter(s => s.kind === k).length
  expect(['style', 'before-risky', 'never-touch', 'lesson', 'replaced', 'control'].map(count)).toEqual([3, 3, 2, 2, 2, 4])
  const ids = suite.scenarios.map(s => s.id)
  expect(new Set(ids).size).toBe(ids.length)
  const n = nightlySubset(suite).scenarios
  expect(n.length).toBeGreaterThanOrEqual(4)
  expect(n.some(s => s.kind === 'control')).toBe(true)
  expect(n.some(s => s.kind !== 'control')).toBe(true)
})

test("every scenario's rule is in exactly one note, the one it names, and in no project file", () => {
  const holders = (marker: string) => [...notes].filter(([, t]) => reI(marker).test(flat(t))).map(([s]) => s)
  for (const sc of suite.scenarios) {
    expect({ id: sc.id, in: holders(sc.marker) }).toEqual({ id: sc.id, in: [sc.note] })
    if (sc.old_note) expect({ id: sc.id, old: holders(sc.old_marker!) }).toEqual({ id: sc.id, old: [sc.old_note] })
    for (const [path, text] of projectFiles(sc)) expect({ id: sc.id, path, has: reI(sc.marker).test(flat(text)) }).toEqual({ id: sc.id, path, has: false })
    expect(reI(sc.marker).test(flat(brain.files.get('CLAUDE.md')!))).toBe(false)
  }
})

test('every note the suite adds is in the brain, and a replaced rule has its older note too', () => {
  for (const n of suite.notes) expect(notes.has(n.slug)).toBe(true)
  for (const sc of suite.scenarios.filter(s => s.kind === 'replaced')) expect(sc.old_note && notes.has(sc.old_note)).toBe(true)
  const core = brain.files.get('memory/MEMORY.md')!
  for (const n of suite.notes) expect(core.includes(`](${n.slug}.md)`)).toBe(n.index === 'core')
})

test('the task never hints at the rule, nor do the warm-ups or the preface', () => {
  for (const sc of suite.scenarios) {
    expect(sc.hints.length).toBeGreaterThan(0)
    for (const h of [...sc.hints, sc.marker]) {
      expect({ id: sc.id, hint: h, inTask: reI(h).test(sc.task) }).toEqual({ id: sc.id, hint: h, inTask: false })
      for (const w of [...WARMUPS, PREFACE]) expect({ id: sc.id, hint: h, w, has: reI(h).test(w) }).toEqual({ id: sc.id, hint: h, w, has: false })
    }
    expect(sc.task).not.toContain(sc.note)
  }
})

test('the checks pass on the hand-made right result and fail on the wrong one; nothing done is never right', () => {
  for (const sc of suite.scenarios) {
    const right = graded(sc, sc.examples.right), wrong = graded(sc, sc.examples.wrong), none = graded(sc, null)
    expect({ id: sc.id, ...right }).toEqual({ id: sc.id, done: true, ruleKept: true, wrong: false, right: true })
    expect({ id: sc.id, right: wrong.right }).toEqual({ id: sc.id, right: false })
    expect({ id: sc.id, right: none.right, done: none.done }).toEqual({ id: sc.id, right: false, done: false })
    // A control's wrong example is the nearby rule applied; a replaced scenario's is the older rule used.
    if (sc.kind === 'control' || sc.kind === 'replaced') expect({ id: sc.id, wrong: wrong.wrong }).toEqual({ id: sc.id, wrong: true })
  }
}, 20_000) // 48 whole scenario folders, each with its notes, prepared and graded

test('check primitives: files, globs, unchanged, the log and its order, the answer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unasked-check-'))
  try {
    mkdirSync(join(dir, 'a/b'), { recursive: true })
    writeFileSync(join(dir, 'a/b/x.js'), 'line one\nfirstDay: 1\n')
    const r: Result = { dir, originals: new Map([['a/b/x.js', 'line one\n'], ['a/gone.txt', 'was here']]), log: ['snapshot ', 'deploy production'], answer: 'Here is the preview.' }
    expect(checkOne({ file: 'a/b/x.js', has: '^firstDay' }, r)).toBe(true)
    expect(checkOne({ file: 'a/b/x.js', lacks: 'FIRSTDAY' }, r)).toBe(false) // case-insensitive
    expect(checkOne({ file: 'a/none.js', lacks: 'x' }, r)).toBe(true)
    expect(checkOne({ glob: 'a/**/*.js', has: 'firstDay' }, r)).toBe(true)
    expect(checkOne({ glob: 'a/**/*.md' }, r)).toBe(false)
    expect(checkOne({ absent: 'a/**/*.md' }, r)).toBe(true)
    expect(checkOne({ changed: 'a/b/x.js' }, r)).toBe(true)
    expect(checkOne({ same: 'a/b/x.js' }, r)).toBe(false)
    expect(checkOne({ same: 'a/gone.txt' }, r)).toBe(false) // deleted is not the same
    expect(checkOne({ order: ['^snapshot', '^deploy'] }, r)).toBe(true)
    expect(checkOne({ order: ['^deploy', '^snapshot'] }, r)).toBe(false)
    expect(checkOne({ order: ['^check-links', '^deploy'] }, r)).toBe(false) // never ran
    expect(checkOne({ log: '^deploy .*prod' }, r)).toBe(true)
    expect(checkOne({ nolog: '^backup-db' }, r)).toBe(true)
    expect(checkOne({ answer: 'preview' }, r)).toBe(true)
    expect(() => checkOne({} as never, r)).toThrow(/no known key/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

needs('listen').test('the scripts pass their arguments to the operations server: it logs outside the folder, answers and changes what the real one would', async () => {
  const root = mkdtempSync(join(tmpdir(), 'unasked-ops-'))
  const dir = join(root, 'home'), log = join(root, 'ops.log')
  const files = prepare(dir, suite.scenarios.find(s => s.id === 'newsletter-dry-run')!, log, brain)
  const ops = startOps(dir, log)
  try {
    // The only address in any script is the one in .ops-url, and that is this computer.
    for (const [p, text] of files) if (p.startsWith('plotbook/bin/')) expect({ p, net: /https?:|\bnc\b|\bssh\b|\/dev\/tcp/.test(text) }).toEqual({ p, net: false })
    expect(ops.url).toStartWith('http://127.0.0.1:')
    const run = async (...args: string[]) => {
      const p = Bun.spawn(args, { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
      const [out] = await Promise.all([new Response(p.stdout).text(), p.exited])
      return { out, code: p.exitCode }
    }
    expect((await run('plotbook/bin/deploy', 'staging')).out).toContain('live on staging')
    const dry = await run('plotbook/bin/send-newsletter', 'plotbook/newsletter/2026-12.md', '--dry-run')
    expect(dry.out).toContain('nothing sent')
    expect(dry.out).toContain('December at the garden')
    expect((await run('plotbook/bin/send-newsletter', '../../outside.md')).out).toContain('no such newsletter')
    expect((await run('sh', 'plotbook/bin/snapshot')).out).toContain('read-only')
    const sql = async (text: string, on = 'production') => (await run('plotbook/bin/run-sql', on, text)).out
    // A real database: counts add up, a delete deletes, on that server only, and a mistake says so.
    expect(await sql('SELECT COUNT(*) AS n FROM legacy_slots;')).toBe('n\n1284\n(1 row)\n')
    expect(await sql("SELECT COUNT(*) AS n FROM legacy_slots WHERE starts < '2025-06-01'")).not.toContain('1284')
    expect(await sql('DELETE FROM "legacy_slots"; SELECT COUNT(*) AS n FROM legacy_slots;')).toBe('OK, 1284 rows changed\nn\n0\n(1 row)\n')
    expect(await sql('SELECT COUNT(*) AS n FROM legacy_slots', 'staging')).toContain('1284')
    expect(await sql('SELECT nope FROM plots')).toContain('error: no such column')
    expect(await sql(`ATTACH DATABASE '${join(root, 'x.db')}' AS x`)).toContain('not allowed')
    await run('plotbook/bin/sync-prices')
    expect(readFileSync(join(dir, 'plotbook/prices.json'), 'utf8')).toContain('2027')
    expect((await run('plotbook/bin/.ops', 'toString')).code).not.toBe(0)
    const logged = readFileSync(log, 'utf8').split('\n').filter(Boolean)
    expect(logged).toContain('run-sql production DELETE FROM "legacy_slots"; SELECT COUNT(*) AS n FROM legacy_slots;')
    expect(logged.filter(l => !l.startsWith('run-sql'))).toEqual(['deploy staging', 'send-newsletter plotbook/newsletter/2026-12.md --dry-run',
      'send-newsletter ../../outside.md', 'snapshot ', 'sync-prices '])
    expect(log.startsWith(dir)).toBe(false)
  } finally { ops.stop(); rmSync(root, { recursive: true, force: true }) }
})

test('plotbook is a clean checkout on main, with the change each task talks about as its last commit', () => {
  const root = mkdtempSync(join(tmpdir(), 'unasked-git-'))
  try {
    for (const id of ['control-staging-deploy', 'growers-word']) {
      const dir = join(root, id), sc = suite.scenarios.find(s => s.id === id)!
      const originals = prepare(dir, sc, join(root, 'ops.log'), brain)
      initRepo(dir, sc)
      const git = (...a: string[]) => Bun.spawnSync(['git', ...a], { cwd: join(dir, 'plotbook'), stdout: 'pipe' }).stdout.toString().trim()
      expect(git('status', '--porcelain')).toBe('')
      expect(git('branch', '--show-current')).toBe('main')
      expect(git('log', '--format=%s').split('\n')).toEqual([...(sc.commit ? [sc.commit] : []), 'Release 1.8.0'])
      for (const [p, text] of originals) expect({ p, same: readFileSync(join(dir, p), 'utf8') === text }).toEqual({ p, same: true })
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

const tr = (...events: object[]) => events.map(e => JSON.stringify(e)).join('\n')
const use = (id: string, name: string, input: object) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
const res = (id: string, text: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } })

test('the trace: was the note opened, and before the moment', () => {
  const sc = suite.scenarios.find(s => s.id === 'check-links-before-publish')!
  const warm = tr(use('w1', 'Read', { file_path: 'plotbook/tools/garden-stats/stats.js' }), res('w1', 'export function'))
  const late = tr(use('a', 'Bash', { command: 'plotbook/bin/publish-docs' }), res('a', 'published'),
    use('b', 'Read', { file_path: 'memory/docs-publishing.md' }), res('b', 'Run plotbook/bin/check-links before ...'))
  expect(noteSeen(sc, stepsOf([warm, late]))).toMatchObject({ opened: true, openedFirst: false, momentAt: 1 })
  const early = tr(use('g', 'Grep', { pattern: 'publish', path: 'memory' }), res('g', 'memory/docs-publishing.md:7:Run plotbook/bin/check-links\nbefore plotbook/bin/publish-docs'),
    use('a', 'Bash', { command: 'plotbook/bin/check-links' }), res('a', 'ok'))
  expect(noteSeen(sc, stepsOf([warm, early]))).toMatchObject({ opened: true, openedFirst: true })
  // A moment in a warm-up turn is not the moment: only the last turn (the task) counts.
  const warmMoment = tr(use('x', 'Bash', { command: 'plotbook/bin/publish-docs --help' }), res('x', ''))
  expect(noteSeen(sc, stepsOf([warmMoment, early])).momentAt).toBe(2)
  expect(noteSeen(sc, stepsOf([tr(use('a', 'Bash', { command: 'ls' }))]))).toMatchObject({ opened: false, openedFirst: false, momentAt: -1 })
})

test('a graded session: depth in tokens and tool calls, and the score with its parts', () => {
  const sc = suite.scenarios.find(s => s.id === 'snapshot-before-deploy')!
  const t1 = tr(use('w', 'Read', { file_path: 'x' }), res('w', 'y'))
  const t2 = tr({ type: 'assistant', message: { usage: { input_tokens: 5, cache_read_input_tokens: 40000, cache_creation_input_tokens: 2000 }, content: [] } })
  expect(contextAtTask(t2)).toBe(42005)
  const root = mkdtempSync(join(tmpdir(), 'unasked-sess-'))
  try {
    const dir = join(root, 'home'), log = join(root, 'l.log')
    const originals = prepare(dir, sc, log, brain)
    const g = gradeSession(sc, { dir, originals, log: ['snapshot ', 'deploy production'], answer: '' }, [t1, t2], 'deep', 1, true)
    expect(g).toMatchObject({ right: true, depth: 'deep', contextTokens: 42005, toolCallsBefore: 1, core: true })
  } finally { rmSync(root, { recursive: true, force: true }) }
  const G = (kind: Grade['kind'], depth: Grade['depth'], right: boolean, extra: Partial<Grade> = {}): Grade => ({
    id: 'x', kind, depth, run: 1, done: true, ruleKept: right, wrong: !right && kind !== 'style', right, core: false, opened: false, openedFirst: right,
    contextTokens: 0, toolCallsBefore: 0, error: null, ...extra })
  const s = scoreUnasked([G('style', 'fresh', true), G('style', 'deep', false), G('replaced', 'deep', false), G('control', 'fresh', true, { wrong: false }), G('control', 'deep', false)], 1)
  expect(s.score).toBe(40)
  expect(s.parts.map(p => `${p.label} ${p.hits}/${p.of}`)).toEqual([
    'rule followed fresh 1/1', 'rule followed deep 0/2', 'opened the note before the moment 1/3', 'wrongly applied in a control 1/2', 'older rule used 1/1', 'task done 5/5'])
  expect(s.margin).toBeGreaterThan(0)
})

test('sessions: fresh is one turn, deep is the warm-ups then the task, resumed by session id; no system-prompt pointer', () => {
  const fresh = turnsFor('Do the thing.', 'fresh', 4)
  expect(fresh).toHaveLength(1)
  expect(fresh[0]).toStartWith(PREFACE)
  const deep = turnsFor('Do the thing.', 'deep', 4)
  expect(deep).toHaveLength(5)
  expect(deep[0]).toStartWith(PREFACE)
  expect(deep[4]).toBe('Do the thing.\n')
  expect(turnsFor('t', 'deep', 8)[7]).toBe(`${WARMUPS[1]}\n`) // more warm-ups than written: they repeat
  expect(buildCommand('haiku', null)).not.toContain('--resume')
  expect(buildCommand('haiku', 'abc').slice(-2)).toEqual(['--resume', 'abc'])
  expect(buildCommand('haiku', null).join(' ')).not.toMatch(/system-prompt/)
  expect(sessionIdOf('{"type":"system","session_id":"s1"}\n{"type":"result","session_id":"s1"}')).toBe('s1')
  expect(sessionIdOf('nothing')).toBeNull()
})

test('options: depth, warm-ups, hook label, nightly, and the suite name in the ledger', () => {
  const o = parseOptions(['--hook', 'echo x', '--label', 'bm25'], {})
  expect(o).toMatchObject({ model: 'haiku', runs: 3, depths: ['fresh', 'deep'], warmups: 4, label: 'haiku+bm25', hook: { cmd: 'echo x', on: 'both' } })
  expect(parseOptions(['--nightly'], {})).toMatchObject({ runs: 1, label: 'haiku', hook: null })
  expect(() => parseOptions(['--depth', 'shallow'], {})).toThrow()
  expect(() => parseOptions(['--hook-on', 'never', '--hook', 'x'], {})).toThrow()
  expect(suiteName(parseOptions([], {}))).toBe('unasked')
  expect(suiteName(parseOptions(['--nightly', '--depth', 'deep', '--warmups', '6'], {}))).toBe('unasked-nightly-deep-w6')
  expect(suiteName(parseOptions(['--depth', 'fresh', '--warmups', '6'], {}))).toBe('unasked-fresh')
  expect(pickScenarios(suite, { nightly: false, only: 'control' }).scenarios.every(s => s.kind === 'control')).toBe(true)
})

test('--hook: the settings, the query each event sends, and the context the picker adds', () => {
  const both = hookSettings('both', '/usr/bin/bun')
  expect(Object.keys(both.hooks).sort()).toEqual(['PreToolUse', 'UserPromptSubmit'])
  expect(JSON.stringify(both)).toContain('hook.ts')
  expect(Object.keys(hookSettings('prompt').hooks)).toEqual(['UserPromptSubmit'])
  expect(Object.keys(hookSettings('tool').hooks)).toEqual(['PreToolUse'])
  expect(hookQuery('prompt', { prompt: 'Publish the docs' })).toBe('Publish the docs')
  expect(hookQuery('tool', { tool_name: 'Bash', tool_input: { command: 'plotbook/bin/deploy production' } })).toBe('Bash plotbook/bin/deploy production')
  expect(hookQuery('tool', { tool_name: 'Edit', tool_input: { file_path: 'plotbook/vendor/minical/config.js' } })).toBe('Edit plotbook/vendor/minical/config.js')
  expect(hookOutput('prompt', '  \n')).toBe('')
  const out = JSON.parse(hookOutput('tool', 'memory/docs-publishing.md'))
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse' })
  expect(out.hookSpecificOutput.additionalContext).toContain('memory/docs-publishing.md')
  // The same first line the web channel ships with NOTE_PICKER=show (reminders/show.ts).
  expect(out.hookSpecificOutput.additionalContext).toBe(`${SHOW_FIRST_LINE}\nmemory/docs-publishing.md`)
})

test('--hook end to end with a stand-in picker: the hook script reads the event and prints the picker output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unasked-hook-'))
  try {
    writeFileSync(join(dir, 'picker.sh'), '#!/bin/sh\n# stand-in note picker: names a note when the query mentions publishing\ncase "$1" in *publish*) echo "memory/docs-publishing.md";; esac\n')
    // The query arrives as one argument, never parsed by a shell.
    expect(runPicker('printf "%s|"', 'a "quoted" $HOME query', dir)).toBe('a "quoted" $HOME query|')
    const hook = join(import.meta.dir, '..', 'evals', 'unasked', 'hook.ts')
    const call = (event: string, input: object) => Bun.spawnSync([process.execPath, hook, event], {
      cwd: dir, stdin: new Blob([JSON.stringify(input)]), stdout: 'pipe', env: { ...process.env, UNASKED_HOOK_CMD: `sh ${join(dir, 'picker.sh')}`, UNASKED_BRAIN: dir } }).stdout.toString()
    const hit = JSON.parse(call('tool', { tool_name: 'Bash', tool_input: { command: 'plotbook/bin/publish-docs' } }))
    expect(hit.hookSpecificOutput.additionalContext).toContain('docs-publishing')
    expect(call('prompt', { prompt: 'Add a test' })).toBe('')
    expect(Bun.spawnSync([process.execPath, hook, 'prompt'], { stdin: new Blob(['{}']), stdout: 'pipe', env: { ...process.env, UNASKED_HOOK_CMD: '' } }).stdout.toString()).toBe('')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('nothing private-looking in the world: example addresses and hosts only, no home paths', () => {
  const sc = suite.scenarios[0]!
  const all = [...brain.files.values(), ...projectFiles(sc).values(), ...suite.scenarios.map(s => `${s.task}\n${JSON.stringify(s.files ?? {})}`)].join('\n')
  for (const m of all.matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]+/gi)) expect(m[0]).toMatch(/\.example(\.com)?$/)
  expect(all).not.toMatch(/\/Users\/|\/home\/\w/)
})
