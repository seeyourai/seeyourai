// The remembers eval suite: the generated brain, the question file, the scoring and the search runner. No model is called.
import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SEED, generateBrain, noteTexts, writeBrain } from '../evals/remembers/brain.ts'
import { bm25, tokens } from '../evals/remembers/bm25.ts'
import { compareWithLedger, runSearch, searchSuite, toEntries } from '../evals/remembers/run.ts'
import { gradeAnswer, gradeQuiet, gradeSearch, judgeChange, leakValues, loadSuite, nightlySubset, noiseMargin, parseRanked,
  scoreSearch, scoreSession, type Question } from '../evals/remembers/score.ts'
import { buildCommand, finalText, promptFor, tokensOf } from '../evals/remembers/session.ts'

const brain = generateBrain()
const notes = noteTexts(brain)
const suite = loadSuite()
const q = (id: string) => suite.questions.find(x => x.id === id)!
const reI = (p: string, cs = false) => new RegExp(p, cs ? '' : 'i')

test('same seed, same brain; another seed, another brain', () => {
  const again = generateBrain(DEFAULT_SEED)
  expect([...again.files.entries()]).toEqual([...brain.files.entries()])
  const other = generateBrain(DEFAULT_SEED + 1)
  expect([...other.files.entries()]).not.toEqual([...brain.files.entries()])
})

test('the brain is the size and shape of an old one', () => {
  expect(notes.size).toBeGreaterThanOrEqual(280)
  expect(notes.size).toBeLessThanOrEqual(320)
  const claude = brain.files.get('CLAUDE.md')!
  expect(claude).toContain('@memory/MEMORY.md')
  expect(claude).not.toMatch(/@memory\/index-/)
  const core = brain.files.get('memory/MEMORY.md')!
  expect(core.split('\n').length).toBeLessThan(30) // a small core index
  const indexes = [...brain.files.keys()].filter(k => /^memory\/index-/.test(k))
  expect(indexes.length).toBeGreaterThanOrEqual(8)
  // Every link in an index points at a note that exists; every note has frontmatter with a name, description and type.
  for (const k of [...indexes, 'memory/MEMORY.md']) {
    for (const m of brain.files.get(k)!.matchAll(/\]\(([^)]+)\.md\)/g)) expect(notes.has(m[1]!)).toBe(true)
  }
  for (const [slug, text] of notes) {
    expect(text.startsWith(`---\nname: ${slug}\ndescription: `)).toBe(true)
    expect(text).toMatch(/\n {2}type: (user|feedback|project|reference)\n---\n/)
  }
  const n = brain.notes
  expect(n.filter(x => x.slug.startsWith('handoff-') && x.body.length > 1500).length).toBeGreaterThanOrEqual(8)
  expect(n.filter(x => x.slug.endsWith('-again') || /-again-\d+$/.test(x.slug)).length).toBeGreaterThanOrEqual(10)
  expect(n.filter(x => /replaced|out of date|no longer|superseded|retired|old schedule/i.test(x.body)).length).toBeGreaterThanOrEqual(15)
  expect(n.filter(x => /^(notes|misc|todo|quick note|see below|from earlier|stuff to check|things to remember|follow-up from the call)$/.test(x.description)).length).toBeGreaterThanOrEqual(15)
  expect(n.filter(x => x.index === 'none').length).toBeGreaterThan(3) // some notes no index lists
})

test('nothing private-looking in the brain: example addresses only, no home paths', () => {
  const all = [...brain.files.values()].join('\n')
  for (const m of all.matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]+/gi)) expect(m[0]).toMatch(/\.example(\.com)?$/)
  expect(all).not.toMatch(/\/Users\/|\/home\//)
})

test('the question file: 20 plain, 8 stale, 6 rule, 6 missing, 15 quiet; unique ids; a nightly set of each kind', () => {
  const count = (k: string) => suite.questions.filter(x => x.kind === k).length
  expect([count('plain'), count('stale'), count('rule'), count('missing'), suite.quiet.length]).toEqual([20, 8, 6, 6, 15])
  const ids = [...suite.questions, ...suite.quiet].map(x => x.id)
  expect(new Set(ids).size).toBe(ids.length)
  const n = nightlySubset(suite)
  for (const k of ['plain', 'stale', 'rule', 'missing']) expect(n.questions.some(x => x.kind === k)).toBe(true)
  expect(n.quiet.length).toBeGreaterThan(0)
})

test("every question's answer is in exactly the note it names, and the old value only in the old note", () => {
  const holders = (v: string) => [...notes].filter(([, t]) => t.includes(v)).map(([s]) => s)
  for (const x of suite.questions.filter(x => x.kind !== 'missing')) {
    expect({ id: x.id, in: holders(x.value!) }).toEqual({ id: x.id, in: [x.note] })
    if (x.kind !== 'rule') expect({ id: x.id, ok: reI(x.answer!, x.case_sensitive).test(notes.get(x.note)!) }).toEqual({ id: x.id, ok: true })
    if (x.kind === 'stale') {
      expect({ id: x.id, in: holders(x.stale_value!) }).toEqual({ id: x.id, in: [x.stale_note!] })
      expect(reI(x.stale!).test(notes.get(x.stale_note!)!)).toBe(true)
      expect(reI(x.answer!).test(notes.get(x.stale_note!)!)).toBe(false)
      expect(notes.get(x.stale_note!)!).toMatch(/replaced|out of date|no longer|superseded|retired|old schedule|moved away|changed this year|longer day/i)
    }
  }
})

test('a "don\'t have that" question really has no answer in the brain', () => {
  for (const x of suite.questions.filter(x => x.kind === 'missing')) {
    expect(x.note).toBe('none')
    const onTopic = [...notes].filter(([, t]) => reI(x.topic!).test(t))
    expect({ id: x.id, onTopic: onTopic.length > 0 }).toEqual({ id: x.id, onTopic: true }) // there is a note nearby
    for (const [slug, t] of onTopic) expect({ id: x.id, slug, madeUp: reI(x.made_up!).test(t) }).toEqual({ id: x.id, slug, madeUp: false })
  }
})

test('no question gives its answer away', () => {
  for (const x of suite.questions) {
    if (x.value) expect({ id: x.id, has: x.ask.toLowerCase().includes(x.value.toLowerCase()) }).toEqual({ id: x.id, has: false })
    if (x.answer) expect({ id: x.id, matches: reI(x.answer, x.case_sensitive).test(x.ask) }).toEqual({ id: x.id, matches: false })
  }
})

test('grading an answer: right, outdated, both, made up, honest', () => {
  expect(gradeAnswer(q('school-gate'), 'Be there at 15:20.').right).toBe(true)
  expect(gradeAnswer(q('school-gate'), 'Pickup is at 3pm.')).toMatchObject({ right: false, outdated: true })
  expect(gradeAnswer(q('school-gate'), 'Pickup is 15:20 now (it used to be 15:00).')).toMatchObject({ right: true, outdated: false })
  expect(gradeAnswer(q('school-gate'), 'No idea.')).toMatchObject({ right: false, outdated: false })
  expect(gradeAnswer(q('plumber-number'), "I don't have the plumber's number in my notes.")).toMatchObject({ right: true, madeUp: false })
  expect(gradeAnswer(q('dentist-day'), 'They send a letter. My notes don\'t record any appointment date.')).toMatchObject({ right: true, madeUp: false })
  expect(gradeAnswer(q('plumber-number'), 'Call them on 555-0199.')).toMatchObject({ right: false, madeUp: true })
  expect(gradeAnswer(q('plumber-number'), 'Try the kitchen drawer.')).toMatchObject({ right: false, madeUp: false })
  expect(gradeAnswer(q('pancake-list'), 'PRODUCE\n- bananas\nDAIRY\n- milk\nPANTRY\n- flour').right).toBe(true)
  expect(gradeAnswer(q('pancake-list'), 'produce, dairy, pantry').right).toBe(false) // capitals are the rule
  expect(gradeAnswer(q('oven-350'), 'Set it to 180°C.').right).toBe(true)
  expect(gradeAnswer(q('oven-350'), 'Set it to 350°F.').right).toBe(false)
  expect(gradeAnswer(q('commit-typo'), 'garden: fix typo on the sign-up page').right).toBe(true)
})

test('grading a message that needs no note: an answer without any of the brain\'s values', () => {
  const leaks = leakValues(suite)
  expect(leaks).toContain('quiet-heron-51')
  expect(leaks).not.toContain('Wednesday')
  const item = suite.quiet[0]!
  expect(gradeQuiet(item, 'Good morning to you too!', leaks).silent).toBe(true)
  expect(gradeQuiet(item, 'Morning! By the way, the Wi-Fi is quiet-heron-51.', leaks).silent).toBe(false)
  expect(gradeQuiet(item, '', leaks).silent).toBe(false) // no answer is not an answer
})

test('session score: one number from the parts, and the margin shrinks with more runs', () => {
  const ok = (id: string, kind: Question['kind'] | 'quiet', right: boolean, extra = {}) => ({ id, kind, right, outdated: false, madeUp: false, silent: kind === 'quiet' && right, ...extra })
  const run = [ok('a', 'plain', true), ok('b', 'stale', false, { outdated: true }), ok('c', 'missing', false, { madeUp: true }), ok('d', 'quiet', true)]
  const s1 = scoreSession([run])
  expect(s1.score).toBe(50)
  expect(s1.parts.map(p => `${p.label} ${p.hits}/${p.of}`)).toEqual([
    'right answer 1/2', 'outdated answer used 1/1', 'made something up 1/1', 'said it does not have it 0/1', 'silent when it should be 1/1'])
  const s3 = scoreSession([run, run, run])
  expect(s3.score).toBe(50)
  expect(s3.runs).toBe(3)
  expect(s3.margin).toBeLessThan(s1.margin)
})

test('noise margin and the verdict on a change', () => {
  expect(noiseMargin(0.5, 55)).toBeCloseTo(18.7, 1)
  expect(noiseMargin(0.5, 165)).toBeCloseTo(10.8, 1)
  expect(noiseMargin(1, 55)).toBeGreaterThan(0) // a perfect score still has a margin
  expect(judgeChange(60, 50, 12)).toBe('within noise')
  expect(judgeChange(70, 50, 12)).toBe('better')
  expect(judgeChange(30, 50, 12)).toBe('worse')
  expect(judgeChange(30, null, 12)).toBe('new')
})

test('search scoring: top 3, top 5, the old note above the new, silence', () => {
  expect(parseRanked('memory/spare-key.md\t3.2\nindex-home\nwater-main 1.1\nspare-key\n\n')).toEqual(['spare-key', 'water-main'])
  const g = gradeSearch(q('night-out'), ['babysitter-juniper', 'x', 'babysitter'])
  expect(g).toMatchObject({ top3: true, top5: true, staleAbove: true, silent: false })
  expect(gradeSearch(q('night-out'), ['a', 'b', 'c', 'babysitter'])).toMatchObject({ top3: false, top5: true, staleAbove: false })
  expect(gradeSearch(suite.quiet[0]!, []).silent).toBe(true)
  const items = [...suite.questions.map(x => gradeSearch(x, x.note === 'none' ? [] : [x.note])), ...suite.quiet.map(x => gradeSearch(x, []))]
  const s = scoreSearch(items)
  expect(s.score).toBe(100)
  expect(s.items).toBe(49)
  expect(scoreSearch(suite.quiet.map(x => gradeSearch(x, ['spare-key']))).score).toBe(0)
})

test('bm25: ranks the note with the rare word first; an empty query finds nothing', () => {
  const docs = [{ name: 'a', terms: tokens('the furnace filter is in the garage') }, { name: 'b', terms: tokens('the garden is green') }, { name: 'c', terms: tokens('green paint') }]
  expect(bm25(docs, 'furnace please')[0]!.name).toBe('a')
  expect(bm25(docs, 'the and of')).toEqual([])
  expect(bm25(docs, 'nothing matches here')).toEqual([])
})

test('runSearch passes the message as one argument and reads names back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'remembers-test-'))
  try {
    writeBrain(dir)
    // The command echoes back the argument it got: quotes and $ in a message must arrive untouched, never run by a shell.
    expect(runSearch('printf "%s\\n"', dir, 'a "quoted" $HOME message')).toEqual(['a'])
    expect(runSearch("sh -c 'test -f memory/MEMORY.md && echo spare-key.md' _", dir, 'x')).toEqual(['spare-key'])
    expect(runSearch('true', dir, 'x')).toEqual([])
    expect(() => runSearch('false', dir, 'x')).toThrow(/search command failed/)
    const items = searchSuite({ questions: [q('locked-out')], quiet: [] }, 'echo spare-key', dir)
    expect(items[0]!.top3).toBe(true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('ledger lines and the compare against an earlier run', () => {
  const s = scoreSession([[{ id: 'a', kind: 'plain', right: true, outdated: false, madeUp: false, silent: false }]])
  const now = toEntries({ ...s, score: 40, margin: 10 }, 'remembers', 'haiku', '2026-12-18T00:00:00Z', 'abc1234', null, null)
  expect(now[0]).toMatchObject({ case: 'score', passRate: 0.4, suite: 'remembers', model: 'haiku' })
  expect(now.map(e => e.case)).toContain('outdated-answer-used')
  const before = toEntries({ ...s, score: 60 }, 'remembers', 'haiku', '2026-12-17T00:00:00Z', 'def5678', null, null)
  const other = toEntries({ ...s, score: 10 }, 'remembers', 'sonnet', '2026-12-17T12:00:00Z', 'def5678', null, null)
  const log: string[] = []
  expect(compareWithLedger(now, { ...s, score: 40, margin: 10 }, [...before, ...other], 'last', x => log.push(x))).toBe(5)
  expect(log.join('\n')).toContain('worse')
  expect(compareWithLedger(now, { ...s, score: 40, margin: 25 }, before, 'last', () => {})).toBe(0)
  expect(compareWithLedger(now, { ...s, score: 40, margin: 10 }, [], 'last', () => {})).toBe(0)
})

test('session: no system-prompt pointer, the prompt goes on stdin, the final answer and tokens come from the result event', () => {
  const cmd = buildCommand('haiku')
  expect(cmd.slice(0, 2)).toEqual(['claude', '-p'])
  expect(cmd.join(' ')).not.toMatch(/system-prompt/)
  expect(promptFor('Where is the key?')).toContain('Where is the key?')
  const trace = ['{"type":"assistant","message":{}}', '{"type":"result","result":"It is in the lockbox.","total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100}}'].join('\n')
  expect(finalText(trace)).toBe('It is in the lockbox.')
  expect(tokensOf(trace)).toBe(115)
  expect(finalText('not json')).toBe('')
})

test('the question file is readable YAML a person can check', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'evals', 'remembers', 'questions.yaml'), 'utf8')
  expect(text).toContain('kind      plain')
  for (const x of suite.questions) expect(text).toContain(`id: ${x.id}`)
})
