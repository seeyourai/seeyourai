// A job's own page (/job/<id>): its address, its chat made from the record and the terminal's entries, its terminal drawn as
// Claude Code draws one, and the Chat / Terminal switch it shares with clones and agents.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ui = (f: string) => import(`../src/ui/${f}`)
const src = (f: string) => readFileSync(join(import.meta.dir, '..', 'src', 'ui', f), 'utf8')
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }
const { isChatShell } = (await ui('components/AppLayout.tsx')) as { isChatShell(r: Record<string, unknown>): boolean }

describe('a job has a page', () => {
  test('/job/<id> is that job, laid out as a chat, in either view', () => {
    expect(parseRoute('/job/j-aa11bb')).toEqual({ kind: 'job', tab: 'home', job: 'j-aa11bb' })
    expect(parseRoute('/job/j-aa11bb?view=terminal').job).toBe('j-aa11bb')
    expect(isChatShell(parseRoute('/job/j-aa11bb'))).toBe(true)
  })
  test('every place that listed a job goes to its page; no side panel is left', () => {
    for (const f of ['components/RunsList.tsx', 'components/RightNow.tsx', 'components/BotSidebar.tsx', 'views/ComputerPage.tsx', 'components/RunNowBox.tsx']) {
      expect([f, src(f).includes('jobHref(')]).toEqual([f, true])
      expect([f, src(f).includes('<JobDetail ')]).toEqual([f, false])
    }
  })
  test('clones, jobs and agents share one Chat / Terminal switch', () => {
    for (const f of ['components/CloneChat.tsx', 'components/JobPage.tsx', 'views/BotPage.tsx']) expect([f, src(f).includes('<ViewSwitch')]).toEqual([f, true])
  })
})

const { jobLines, jobEntries, workWords } = (await ui('job-chat.ts')) as typeof import('../src/ui/job-chat.ts')
const { terminalBlocks, foldedLines, foldedText } = (await ui('job-terminal.ts')) as typeof import('../src/ui/job-terminal.ts')
const { viewHref, viewOf } = (await ui('page-view.ts')) as typeof import('../src/ui/page-view.ts')
const T = Date.parse('2026-12-02T14:00:00Z')
const min = 60_000
const job = { id: 'j-aa11bb', worker: 'demo-linux', status: 'running', createdAt: T, startedAt: T, agent: 'helperbot', prompt: 'Fix the sign-in page' } as Parameters<typeof jobLines>[0]
const say = (m: number, text: string) => ({ k: 'say' as const, at: T + m * min, text })
const cmd = (m: number, id: string, text = 'bun test') => ({ k: 'cmd' as const, at: T + m * min, id, text })
const done = (m: number, id: string, text = 'ok') => ({ k: 'done' as const, at: T + m * min, id, text })
const edit = (m: number, path: string) => ({ k: 'edit' as const, at: T + m * min, path, add: 2, del: 1 })
const words = (l: ReturnType<typeof jobLines>) => l.map(x => [x.kind, x.text, ...(x.after ? [x.after.words] : [])])

describe('a job as a conversation', () => {
  test('the task first, its words in order, what it ran between them folded with how long, the result last', () => {
    const lines = jobLines({ ...job, status: 'done', endedAt: T + 9 * min, result: 'All fixed.' }, [
      cmd(1, 'a'), done(2, 'a'), edit(3, 'x.ts'), edit(4, 'x.ts'), say(4, 'One case is left.'), cmd(5, 'b'), done(8, 'b'), say(8, 'Committed.'),
    ])
    expect(words(lines)).toEqual([
      ['task', 'Fix the sign-in page', 'worked 4 min: 1 command, 1 file changed'], ['say', 'One case is left.', 'worked 4 min: 1 command'], ['say', 'Committed.'], ['result', 'All fixed.'],
    ])
    expect(lines[0]!.who).toBe('the task, from helperbot')
  })
  test('last words that are the result are said once', () => {
    expect(words(jobLines({ ...job, status: 'done', result: 'All fixed. ' }, [say(1, 'All fixed.')])).slice(1)).toEqual([['result', 'All fixed.']])
    // The result of a job that ended with `done` is its summary and then its last words.
    expect(words(jobLines({ ...job, status: 'done', result: 'Two tests added.\n\nAll fixed.' }, [say(1, 'All fixed.')])).slice(1)).toEqual([['result', 'Two tests added.\n\nAll fixed.']])
    expect(words(jobLines({ ...job, status: 'done', result: 'Two tests added.' }, [say(1, 'All fixed.')])).slice(1)).toEqual([['say', 'All fixed.'], ['result', 'Two tests added.']])
  })
  test('a question stands where it was asked, its answer where it was given, and so does what was typed here', () => {
    const questions = [{ id: 'q1', text: 'Which branch?', askedAt: T + 2 * min, answer: 'main', answeredAt: T + 4 * min, answeredBy: 'helperbot' }, { id: 'q2', text: 'Ship it?', askedAt: T + 7 * min }]
    const lines = jobLines({ ...job, questions }, [say(1, 'Looking.'), say(5, 'On main then.'), say(6, 'Done.')], [{ id: 's1', at: T + 5.5 * min, text: 'be quick' }])
    expect(lines.slice(1).map(l => [l.direction, l.text, l.who])).toEqual([
      ['out', 'Looking.', undefined], ['out', 'Which branch?', undefined], ['in', 'main', 'helperbot'], ['out', 'On main then.', undefined], ['in', 'be quick', 'you'], ['out', 'Done.', undefined], ['out', 'Ship it?', undefined],
    ])
  })
  test('what went into a cloud session comes from the record, with how far it got; an answer stands once', () => {
    const questions = [{ id: 'q1', text: 'Euro or dollar?', askedAt: T + 3 * min, answer: 'Euro', answeredAt: T + 4 * min, answeredBy: 'helperbot' }]
    const toSession = [{ n: 1, text: 'Use the new API', at: T + 2 * min, by: 'the owner', state: 'read' as const }, { n: 2, text: 'Euro', at: T + 4 * min, by: 'helperbot', question: 'q1', state: 'sent' as const }]
    const lines = jobLines({ ...job, worker: 'cloud.main', questions, toSession }, [])
    expect(lines.slice(1).map(l => [l.text, l.who, l.message?.state])).toEqual([['Use the new API', 'you', 'read'], ['Euro or dollar?', undefined, undefined], ['Euro', 'helperbot', 'sent']])
  })
  test('output that comes after it said more stays with its command, and silence is no fold', () => {
    const lines = jobLines(job, [cmd(1, 'a'), say(2, 'Meanwhile.'), done(3, 'a'), { k: 'done', at: T + 3 * min, id: 'zz' }])
    expect(lines[0]!.after!.entries.map(e => e.k)).toEqual(['cmd', 'done'])
    expect(lines[1]!.after).toBeUndefined()
  })
  test('names of lines do not move when the oldest entries are dropped', () => {
    const all = [say(1, 'a'), say(2, 'b'), say(3, 'c')]
    expect(jobLines(job, all).slice(2).map(l => l.id)).toEqual(jobLines(job, all.slice(1)).slice(1).map(l => l.id))
  })
  test('an older worker sends a log only: the same conversation, with no times made up', () => {
    const events = [{ type: 'text' as const, text: 'Reading' }, { type: 'tool' as const, text: '$ bun test' }, { type: 'tool' as const, text: 'Read a.ts' }]
    const { entries, log } = jobEntries({ status: 'running' }, null, false, events)
    expect(log).toBe(true)
    const lines = jobLines(job, entries)
    expect(words(lines).slice(1)).toEqual([['say', 'Reading', 'worked: 1 command']])
    expect(lines[1]!.ts).toBe('')
    expect(jobEntries({ status: 'running', terminal: true }, null, false, events).entries).toBeNull()
  })
  test('the fold says what there was', () => {
    expect(workWords([edit(1, 'a'), edit(1, 'b')], 45_000)).toBe('worked 45 s: 2 files changed')
    expect(workWords([{ k: 'tool', at: 1, id: 'x', text: 'Read a' }], 0)).toBe('worked: 1 step')
  })
})

describe('the terminal, as Claude Code draws one', () => {
  test('each output is with its own command; another tool is Name(what)', () => {
    const b = terminalBlocks([cmd(1, 'a', 'git status'), { k: 'tool', at: 1, id: 't', text: 'Read src/a.ts' }, done(2, 't', ''), done(3, 'a', 'clean\n'), done(4, 'gone', 'late')])
    expect(b).toMatchObject([
      { kind: 'call', name: 'Bash', arg: 'git status', out: { lines: ['clean'], failed: false } }, { kind: 'call', name: 'Read', arg: 'src/a.ts', out: { lines: [] } }, { kind: 'orphan', out: { lines: ['late'] } },
    ])
  })
  test('the first lines show, and how many more there are; one more is just shown', () => {
    const n = (c: number) => Array.from({ length: c }, (_, i) => `${i}`)
    expect(foldedLines(n(41))).toMatchObject({ shown: ['0', '1', '2', '3'], more: 37 })
    expect(foldedLines(n(5))).toMatchObject({ more: 0, cut: false })
    expect(foldedLines(['x'.repeat(900)])).toMatchObject({ more: 0, cut: true })
  })
  test('a long task is folded after a few lines, a short one is not', () => {
    expect(foldedText('one\ntwo')).toBeNull()
    expect(foldedText('1\n2\n3\n4\n5\n6\n7\n8')).toBe('1\n2\n3\n4\n5\n6\n…')
  })
})

test('the view is in the address, with the rest of it kept', () => {
  expect(viewHref('/bot/helperbot?x=1', 'terminal')).toBe('/bot/helperbot?x=1&view=terminal')
  expect(viewHref('/job/j-1?view=terminal', 'chat')).toBe('/job/j-1')
  expect([viewOf('/job/j-1'), viewOf('/job/j-1?view=terminal')]).toEqual(['chat', 'terminal'])
})
