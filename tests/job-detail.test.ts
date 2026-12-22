// The job detail view: what a run shows and offers, drawn from example records (components/JobDetail.tsx, job-detail.ts).

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { JobEventView, JobFull } from '../src/workers/run-record.ts'
import type { TerminalEntry, TerminalPage } from '../src/workers/view.ts'
import { addTerminalPage, canSay, cloneLastReply, eventText, fetchCommandFor, nowLine, outputOf, stopPending, shellWord, TERMINAL_SHOWN, type TerminalState } from '../src/ui/job-detail.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { JobDetailView } = (await ui('components/JobDetail.tsx')) as { JobDetailView: (p: Record<string, unknown>) => ReactElement }
const NOW = Date.parse('2026-12-02T14:53:00Z')
const actions = { answer: async () => {}, say: async () => {}, cancel: async () => {}, copy: async () => {} }
const base: JobFull = { id: 'j-aa11bb', worker: 'demo-linux', status: 'running', createdAt: NOW - 600_000, startedAt: NOW - 540_000, agent: 'helperbot', runner: 'claude-code', billing: 'plan' }
const events: JobEventView[] = [{ type: 'text', text: 'Reading the tests' }, { type: 'tool', text: 'Bash: bun test' }, { type: 'error', text: 'one test failed' }]
const draw = (job: JobFull, ev: JobEventView[] = events) => renderToStaticMarkup(h(JobDetailView, { job, events: ev, actions, now: NOW }))

describe('JobDetailView', () => {
  test('a running job with an open question: state, computer, time, live log, an Answer box, Say (steerable) and Cancel', () => {
    const html = draw({ ...base, steerable: true, questions: [{ id: 'q1', text: 'Which branch should I use?', askedAt: NOW - 1000 }] })
    expect(html).toContain('Running')
    expect(html).toContain('href="/machines/demo-linux">demo-linux</a>')
    expect(html).toContain('running 9m')
    expect(html).toContain('Log (live)')
    expect(html).toContain('tool: Bash: bun test')
    expect(html).toContain('Which branch should I use?')
    expect(html).toContain('data-testid="job-answer-q1"')
    expect(html).toContain('data-testid="job-say-box"')
    expect(html).toContain('Cancel this run')
    expect(html).not.toContain('job-fetch')
  })
  test('a job that cannot take a message has no Say box; an answered question is not asked again', () => {
    const html = draw({ ...base, questions: [{ id: 'q1', text: 'Which branch?', askedAt: NOW, answer: 'main', answeredAt: NOW }] })
    expect(html).not.toContain('job-say')
    expect(html).not.toContain('Waiting on you')
  })
  test('a done repo job shows its result and the fetch command to copy, never a button that writes to disk', () => {
    const html = draw({ ...base, status: 'done', outcome: 'done', endedAt: NOW - 60_000, result: 'Fixed the login bug.', repo: 'https://example.com/demo/app.git', bundle: { bytes: 900, commits: 2, branches: ['job/j-aa11bb'], at: NOW } })
    expect(html).toContain('Fixed the login bug.')
    expect(html).toContain('2 commits ready')
    expect(html).toContain('seeyourai job fetch j-aa11bb --into &lt;checkout&gt;')
    expect(html).toContain('Copy command')
    expect(html).not.toContain('Cancel this run')
    expect(html).toContain('data-testid="job-log"')
    expect(html).not.toMatch(/>Fetch</)
  })
  test('a failed job says why and offers neither Cancel nor Say', () => {
    const html = draw({ ...base, status: 'failed', outcome: 'failed', endedAt: NOW - 1000, reason: 'the worker disconnected', steerable: true })
    expect(html).toContain('Failed')
    expect(html).toContain('the worker disconnected')
    expect(html).not.toContain('job-cancel')
    expect(html).not.toContain('job-say')
  })
  test('commits that did not come back are said, not hidden', () => {
    expect(draw({ ...base, status: 'done', outcome: 'done', commitsLost: 'the worker stopped before it sent the commits' })).toContain('the worker stopped before it sent the commits')
  })
})

describe('helpers', () => {
  test('canSay: open, steerable, turn not over', () => {
    expect(canSay({ status: 'running', steerable: true })).toBe(true)
    expect(canSay({ status: 'running', instance: 'i-1' })).toBe(true)
    expect(canSay({ status: 'running' })).toBe(false)
    expect(canSay({ status: 'done', steerable: true })).toBe(false)
    expect(canSay({ status: 'running', steerable: true, turnDone: true })).toBe(false)
    expect(canSay({ status: 'running', steerable: true, cancelRequested: true })).toBe(false)
  })
  test('the fetch command quotes a path with a space or a quote and names a placeholder when empty', () => {
    expect(fetchCommandFor('j-1', '')).toBe('seeyourai job fetch j-1 --into <checkout>')
    expect(fetchCommandFor('j-1', '~/code/app')).toBe('seeyourai job fetch j-1 --into ~/code/app')
    expect(fetchCommandFor('j-1', '/a b/c')).toBe("seeyourai job fetch j-1 --into '/a b/c'")
    expect(shellWord("it's")).toBe(`'it'\\''s'`)
  })
  test('event lines', () => {
    expect(eventText({ type: 'link', url: 'https://example.com/x', label: 'PR' })).toBe('link: https://example.com/x (PR)')
    expect(eventText({ type: 'progress', text: 'half way' })).toBe('half way')
    expect(eventText({ type: 'tool', text: '$ bun test' })).toBe('$ bun test')
  })
})

describe('JobDetailView for a clone', () => {
  const clone: JobFull = { ...base, id: 'j-cc22dd', instance: 'i-0000abcd', interactive: true, clone: { id: 'i-0000abcd', thread: 'clone-i-0000abcd' } } as JobFull
  const drawClone = (extra: Record<string, unknown>) => renderToStaticMarkup(h(JobDetailView, { job: clone, events: [], actions, now: NOW, ...extra }))

  test('shows the conversation link, the last reply, "open", and End this clone; no empty log', () => {
    const html = drawClone({ lastReply: NOW - 5 * 60_000 })
    expect(html).toContain('Conversation')
    expect(html).toContain('href="/bot/helperbot/clone/i-0000abcd"')
    expect(html).toContain('Last activity: replied')
    expect(html).toContain('open · idle since')
    expect(html).toContain('End this clone')
    expect(html).not.toContain('Nothing in the log yet')
    expect(html).not.toContain('job-log')
    expect(html).not.toContain('running 9m')
  })
  test('no reply yet says so', () => {
    const html = drawClone({ lastReply: null })
    expect(html).toContain('no reply yet')
    expect(html).toContain('>open<')
  })
  test('a normal job keeps its log and Cancel', () => {
    const html = draw(base)
    expect(html).toContain('Log (live)')
    expect(html).toContain('Cancel this run')
    expect(html).not.toContain('job-conversation')
  })
  test('cloneLastReply: newest line the clone wrote, not the owner or a side message', () => {
    const lines = [
      { direction: 'in', ts: '2026-12-02T14:00:00Z' },
      { direction: 'out', ts: '2026-12-02T14:10:00Z' },
      { direction: 'out', ts: '2026-12-02T14:20:00Z', side: 'to-original' },
    ]
    expect(cloneLastReply(lines)).toBe(Date.parse('2026-12-02T14:10:00Z'))
    expect(cloneLastReply([{ direction: 'in', ts: '2026-12-02T14:00:00Z' }])).toBeNull()
  })
})

describe('the terminal on the page', () => {
  const page = (o: Partial<TerminalPage>): TerminalPage => ({ entries: [], next: 0, more: false, earlier: false, running: [], now: NOW, mayStop: true, ...o })
  const say = (text: string): TerminalEntry => ({ k: 'say', at: NOW, text })
  const run = (ago: number, o: object = {}) => ({ id: 't1', text: 'bun test', at: NOW - ago, stop: true as const, ...o })
  const job = { ...base, steerable: true, terminal: true } as JobFull
  const state = (o: Partial<TerminalState>): TerminalState => ({ entries: [], next: 0, earlier: false, running: [], mayStop: true, ahead: 0, ...o })
  const draw = (o: Partial<TerminalState> | null, extra: object = {}, j: JobFull = job) =>
    renderToStaticMarkup(h(JobDetailView, { job: j, events, actions: { ...actions, stopCommand: async () => {} }, now: NOW, terminal: o && state(o), ...extra }))

  test('pages add up: new ones at the end, a crossed read once, a gap or a full page says the start is missing, a restarted job starts over', () => {
    const a = addTerminalPage(null, page({ entries: [say('a'), say('b')], next: 2 }), NOW - 5_000)!
    expect(a).toMatchObject({ next: 2, earlier: false, ahead: 5_000 })
    const b = addTerminalPage(a, page({ entries: [say('b'), say('c')], next: 3, earlier: true }), NOW)!
    expect(b.entries.map(e => (e as { text: string }).text)).toEqual(['a', 'b', 'c'])
    expect(b.earlier).toBe(false)
    expect(addTerminalPage(b, page({ next: 3 }), NOW)!.entries).toBe(b.entries)
    expect(addTerminalPage(b, page({ entries: [say('z')], next: 9, earlier: true }), NOW)).toMatchObject({ entries: [say('z')], earlier: true })
    expect(addTerminalPage(b, page({ entries: [say('new')], next: 1 }), NOW)).toBeNull()
    const full = addTerminalPage(b, page({ entries: Array.from({ length: TERMINAL_SHOWN }, () => say('x')), next: 3 + TERMINAL_SHOWN }), NOW)!
    expect([full.entries.length, full.earlier]).toEqual([TERMINAL_SHOWN, true])
  })
  test('the top line: the longest-running command and its time; stuck only after 5 minutes, only for a command', () => {
    expect(nowLine(job, [run(130_000)], NOW)).toEqual({ text: 'bun test', span: '2 min 10 s', stop: run(130_000) })
    expect(nowLine(job, [run(300_000)], NOW).stuck).toBeUndefined()
    expect(nowLine(job, [run(301_000)], NOW).stuck).toBe(true)
    expect(nowLine(job, [{ id: 't2', text: 'ask which branch', at: NOW - 900_000 }], NOW)).toEqual({ text: 'ask which branch', span: '15 min 0 s' })
    expect(nowLine(job, [run(5_000), run(60_000, { id: 't0', text: 'sleep 90' }), { id: 't9', text: 'Task', at: 0 }], NOW)).toMatchObject({ text: 'sleep 90', more: 2 })
    expect(nowLine(job, [], NOW).text).toContain('No command is running')
    expect(nowLine({ ...job, status: 'done' }, [run(400_000)], NOW)).toEqual({ text: 'Ended. This is what its terminal showed.' })
  })
  test('output that does not follow its own command names it', () => {
    const e: TerminalEntry[] = [{ k: 'cmd', at: 1, id: 'a', text: 'one' }, { k: 'cmd', at: 1, id: 'b', text: 'two' }, { k: 'done', at: 2, id: 'b', text: '2' }, { k: 'done', at: 3, id: 'a', text: '1' }]
    expect(outputOf(e)).toEqual([null, null, null, 'one'])
  })
  test('a running job: the terminal with the button, Say and Cancel beside it, the log folded', () => {
    const html = draw({ entries: [{ k: 'cmd', at: NOW, id: 't1', text: 'bun test' }], running: [run(130_000)] })
    for (const has of ['job-terminal-pane', '2 min 10 s', 'Stop this command', 'job-say-box', 'Cancel this run', 'job-log-fold', 'Its output appears here when it ends']) expect(html).toContain(has)
    expect(html).not.toContain('job-stuck')
    expect(html).not.toContain('data-testid="job-event"')
    expect(html).not.toContain('Jump to latest')
  })
  test('stuck: says so and points at the button; without the owner\'s session there is no button', () => {
    expect(draw({ running: [run(400_000)] })).toMatch(/it may be stuck\. .*Stop this command.* ends only this command/)
    const other = draw({ running: [run(400_000)], mayStop: false })
    expect(other).toContain('it may be stuck')
    expect(other).not.toContain('job-stop-command')
  })
  test('a stop on its way, and one that did not work', () => {
    const asked = { ...job, stopCommand: { id: 't1', at: NOW, by: 'the owner' } } as JobFull
    expect(draw({ running: [run(9_000)] }, {}, asked)).toContain('Stopping…')
    const no = draw({ running: [run(9_000, { why: 'two commands could not be told apart' })] }, {}, asked)
    expect(no).toContain('Not stopped: two commands could not be told apart')
    expect(no).toContain('>Stop this command<')
    expect(draw({ running: [run(9_000, { id: 't5' })] }, {}, asked)).toContain('>Stop this command<')
  })
  test('a stop with no effect can be asked for again after 20 seconds, by the clock of the computer that has the job', () => {
    const at = (ago: number) => ({ ...job, stopCommand: { id: 't1', at: NOW - ago, by: 'the owner' } }) as JobFull
    expect(draw({ running: [run(90_000)] }, {}, at(19_000))).toMatch(/disabled=""[^>]*>Stopping…/)
    const again = draw({ running: [run(90_000)] }, {}, at(20_000))
    expect(again).toContain('Not stopped yet: try again')
    expect(again).not.toMatch(/disabled=""[^>]*>Not stopped yet/)
    // This browser's clock is 30 seconds behind.
    expect(draw({ running: [run(90_000)], ahead: 30_000 }, {}, at(-25_000))).toContain('Stopping…')
    expect([stopPending(null, NOW), stopPending(NOW, NOW), stopPending(NOW - 20_000, NOW)]).toEqual([false, true, false])
  })
  test('text only: HTML in a job\'s output or command is shown, never drawn', () => {
    const x = '<img src=x onerror=alert(1)>'
    const html = draw({ entries: [{ k: 'cmd', at: NOW, id: 't1', text: x }, { k: 'done', at: NOW, id: 't1', text: x, tail: x, left: 1234, failed: true }, say(x), { k: 'edit', at: NOW, path: x, add: 1, del: 2 }, { k: 'note', at: NOW, text: x }], running: [run(1, { text: x })] })
    expect(html).not.toContain('<img')
    expect(html).toContain('1,234 characters left out')
  })
  test('a finished job keeps its terminal, with nothing to press; one whose terminal is gone, or from an older worker, has its log', () => {
    const done = { ...job, status: 'done', outcome: 'done', endedAt: NOW } as JobFull
    const html = draw({ entries: [say('Committed.')], earlier: true }, {}, done)
    expect(html).toContain('Committed.')
    expect(html).toContain('seeyourai job logs j-aa11bb --full')
    expect(html).not.toContain('job-stop-command')
    expect(draw({}, {}, done)).toContain('data-testid="job-log"')
    expect(draw(null, {}, { ...base })).not.toContain('job-terminal')
  })
})

describe('taking a job over, on its page', () => {
  const act = async () => {}
  const job = { ...base, steerable: true, terminal: true, takeable: true } as JobFull
  const draw = (o: object = {}, mayStop = true) => renderToStaticMarkup(h(JobDetailView, {
    job: { ...job, ...o }, events, now: NOW, actions: { ...actions, stopCommand: act, takeOver: { start: act, say: act, stopTurn: act, handBack: act } },
    terminal: { entries: [{ k: 'owner', at: NOW, text: 'look at <b>this</b>' }], next: 1, earlier: false, running: [], mayStop, ahead: 0 },
  }))
  const taken = (o: object = {}) => ({ takeOver: { at: NOW, state: 'waiting', unread: 0, ...o } })

  test('a running job offers it to its owner only; an older computer is named', () => {
    expect(draw()).toMatch(/data-testid="job-take-over"[^>]*>Take over</)
    expect(draw({}, false)).not.toContain('job-take-over')
    const old = draw({ takeable: undefined })
    expect(old).not.toContain('data-testid="job-take-over"')
    expect(old).toContain('update demo-linux first')
    expect(draw({ status: 'done', outcome: 'done', endedAt: NOW })).not.toContain('job-take-over')
  })
  test('taken over: a box, Hand it back, one line; no Say box; the owner\'s words in the terminal as text', () => {
    const html = draw(taken())
    for (const x of ['You have taken over', 'job-take-over-box', '>Hand it back<', 'Nothing is running.', 'You: look at &lt;b&gt;this']) expect(html).toContain(x)
    for (const x of ['job-say-box', 'Stop this turn', 'data-testid="job-take-over"']) expect(html).not.toContain(x)
  })
  test('in a turn it can be stopped; on the way back there is nothing more to send', () => {
    expect(draw(taken({ state: 'turn', turn: 1 }))).toContain('>Stop this turn<')
    expect(draw(taken({ state: 'turn', turn: 1, stopTurn: 1 }))).toMatch(/disabled=""[^>]*>Stopping…/)
    const back = draw(taken({ state: 'turn', turn: 1, back: true }))
    expect(back).toContain('goes on with its task by itself')
    for (const x of ['job-take-over-box', '>Hand it back<']) expect(back).not.toContain(x)
  })
  test('anybody else sees that its owner has it, and gets no button', () => {
    const html = draw(taken({ state: 'turn', turn: 1 }), false)
    expect(html).toContain('Its owner has taken over this job')
    for (const x of ['job-take-over-box', 'Hand it back', 'Stop this turn']) expect(html).not.toContain(x)
  })
})
