// A job's page: what it shows and offers, drawn from example records (components/JobPage.tsx, JobTerminal.tsx, job-detail.ts).

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { JobEventView, JobFull } from '../src/workers/run-record.ts'
import type { TerminalEntry, TerminalPage } from '../src/workers/view.ts'
import { addTerminalPage, canSay, nowLine, stopPending, TERMINAL_SHOWN, type TerminalState } from '../src/ui/job-detail.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { JobPageView } = (await ui('components/JobPage.tsx')) as { JobPageView: (p: Record<string, unknown>) => ReactElement }
const NOW = Date.parse('2026-12-02T14:53:00Z')
const actions = { answer: async () => {}, say: async () => {}, cancel: async () => {} }
const base: JobFull = { id: 'j-aa11bb', worker: 'demo-linux', status: 'running', createdAt: NOW - 600_000, startedAt: NOW - 540_000, agent: 'helperbot', runner: 'claude-code', billing: 'plan' }
const events: JobEventView[] = [{ type: 'text', text: 'Reading the tests' }, { type: 'tool', text: 'Bash: bun test' }, { type: 'error', text: 'one test failed' }]
const page = (p: Record<string, unknown>) => renderToStaticMarkup(h(JobPageView, { events, actions, now: NOW, view: 'chat', onView: () => {}, ...p }))
const draw = (job: JobFull, ev: JobEventView[] = events) => page({ job, events: ev })

describe('the page', () => {
  test('a job\'s words load nothing by themselves: a picture of another site waits for a tap, and no agent\'s attachment is shown', () => {
    const html = draw({ ...base, status: 'done', outcome: 'done', endedAt: NOW, result: 'Look: ![x](https://pictures.example.com/a.png?d=1) ![y](/api/chat/otherbot/attachments/a.png) ![z](/api/chat/helperbot/attachments/b.png)\n\n[attached image: /tmp/demo/a.png]' })
    expect(html).not.toMatch(/<img[^>]+(pictures\.example\.com|attachments)/)
    expect(html).toContain('[attached image: /tmp/demo/a.png]')
  })
  test('its plan hit its limit: until when it waits, and that the commits of that run are kept', () => {
    const html = draw({ ...base, status: 'queued', startedAt: undefined, interrupted: { at: NOW, limit: { worker: 'demo-linux', at: NOW, times: 1, most: NOW + 86_400_000, holds: [{ worker: 'demo-linux', until: NOW + 60_000 }] } }, earlier: [{ run: 1, worker: 'demo-linux', at: NOW, commits: 2 }] })
    expect(html).toMatch(/Its plan hit its limit at [^<]*, goes on at /)
    expect(html).toContain('2 commits from run 1, before its plan hit its limit, are kept apart.')
  })
  test('the commits of a run whose worker was lost are named as such', () => {
    expect(draw({ ...base, earlier: [{ run: 1, worker: 'demo-linux', at: NOW, commits: 1, lost: true }] })).toContain('1 commit from run 1, before its worker was lost, is kept apart.')
  })
  test('taken over: not "read only"', () => {
    expect(draw({ ...base, terminal: true, takeOver: { by: 'owner', state: 'waiting', turn: 0, at: NOW, quietAt: NOW } as never })).not.toContain('read only')
  })

  test('a running job with an open question: state, computer, time, the answer box and no second one; what is no business of the owner is not there', () => {
    const html = draw({ ...base, prompt: 'Fix the sign-in page', steerable: true, questions: [{ id: 'q1', text: 'Which branch should I use?', askedAt: NOW - 1000 }] })
    for (const has of ['Running', 'Fix the sign-in page', 'href="/machines/demo-linux">demo-linux</a>', 'running 9m', 'Which branch should I use?', 'data-testid="job-answer-q1"', 'job-menu-button', 'Waiting for your answer.']) expect(html).toContain(has)
    for (const no of ['chat-composer', 'read only']) expect(html).not.toContain(no)
    const answered = draw({ ...base, steerable: true, questions: [{ id: 'q1', text: 'Which branch should I use?', askedAt: NOW - 1000, answer: 'main', answeredAt: NOW }] })
    expect(answered).toContain('chat-composer')
    expect(answered).not.toContain('read only')
    expect(draw({ ...base, status: 'done', endedAt: NOW })).toContain('read only')
    expect(html).not.toContain('seeyourai job')
    expect(html).not.toContain('job-sheet')
  })
  test('a job that cannot take a message has no message box; an answered question is shown with its answer and not asked again', () => {
    const html = draw({ ...base, questions: [{ id: 'q1', text: 'Which branch?', askedAt: NOW, answer: 'main, please', answeredAt: NOW }] })
    expect(html).not.toContain('chat-composer')
    expect(html).toContain('main, please')
    expect(html).not.toContain('job-answer-q1')
  })
  test('a done repo job shows its result and its commits, with no command to type', () => {
    const html = draw({ ...base, status: 'done', outcome: 'done', endedAt: NOW - 60_000, result: 'Fixed the login bug.\n\n[2 commits came back with this job: seeyourai job fetch j-aa11bb --into <checkout>]', repo: 'https://example.com/demo/app.git', bundle: { bytes: 900, commits: 2, branches: ['job/j-aa11bb'], at: NOW }, diffStat: { files: 3, insertions: 120, deletions: 14, top: [] } })
    expect(html).toContain('Fixed the login bug.')
    expect(html).toContain('2 commits came back: 3 files changed, +120 -14.')
    expect(html).not.toContain('job fetch')
    expect(html).not.toContain('chat-composer')
  })
  test('commits whose last one is unfinished say so', () => {
    const job = { ...base, status: 'failed', outcome: 'failed', endedAt: NOW, repo: 'https://example.com/demo/app.git', bundle: { bytes: 900, commits: 2, branches: ['job/j-aa11bb'], at: NOW, unfinished: true } } as JobFull
    expect(draw(job)).toContain('the last commit is UNFINISHED')
    expect(draw({ ...job, bundle: { ...job.bundle!, unfinished: undefined } })).not.toContain('UNFINISHED')
  })
  test('a failed job says why and takes no message', () => {
    const html = draw({ ...base, status: 'failed', outcome: 'failed', endedAt: NOW - 1000, reason: 'the worker disconnected', steerable: true })
    expect(html).toContain('Failed')
    expect(html).toContain('the worker disconnected')
    expect(html).not.toContain('chat-composer')
  })
  test('commits that did not come back are said, not hidden', () => {
    expect(draw({ ...base, status: 'done', outcome: 'done', commitsLost: 'the worker stopped before it sent the commits' })).toContain('the worker stopped before it sent the commits')
  })
  test('a clone\'s job leads to the clone\'s chat', () => {
    const html = page({ job: { ...base, instance: 'i-0000abcd', clone: { id: 'i-0000abcd', thread: 'i-0000abcd' } }, events: [] })
    expect(html).toContain('href="/bot/helperbot/clone/i-0000abcd"')
    expect(html).not.toContain('job-tabs')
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
})

describe('the terminal on the page', () => {
  const answer = (o: Partial<TerminalPage>): TerminalPage => ({ entries: [], next: 0, more: false, earlier: false, running: [], now: NOW, mayStop: true, ...o })
  const say = (text: string): TerminalEntry => ({ k: 'say', at: NOW, text })
  const run = (ago: number, o: object = {}) => ({ id: 't1', text: 'bun test', at: NOW - ago, stop: true as const, ...o })
  const job = { ...base, steerable: true, terminal: true } as JobFull
  const state = (o: Partial<TerminalState>): TerminalState => ({ entries: [], next: 0, earlier: false, running: [], mayStop: true, ahead: 0, ...o })
  const draw = (o: Partial<TerminalState> | null, extra: object = {}, j: JobFull = job) =>
    page({ job: j, view: 'terminal', actions: { ...actions, stopCommand: async () => {} }, terminal: o && state(o), ...extra })

  test('pages add up: new ones at the end, a crossed read once, a gap or a full page says the start is missing, a restarted job starts over', () => {
    const a = addTerminalPage(null, answer({ entries: [say('a'), say('b')], next: 2 }), NOW - 5_000)!
    expect(a).toMatchObject({ next: 2, earlier: false, ahead: 5_000 })
    const b = addTerminalPage(a, answer({ entries: [say('b'), say('c')], next: 3, earlier: true }), NOW)!
    expect(b.entries.map(e => (e as { text: string }).text)).toEqual(['a', 'b', 'c'])
    expect(b.earlier).toBe(false)
    expect(addTerminalPage(b, answer({ next: 3 }), NOW)!.entries).toBe(b.entries)
    expect(addTerminalPage(b, answer({ entries: [say('z')], next: 9, earlier: true }), NOW)).toMatchObject({ entries: [say('z')], earlier: true })
    expect(addTerminalPage(b, answer({ entries: [say('new')], next: 1 }), NOW)).toBeNull()
    const full = addTerminalPage(b, answer({ entries: Array.from({ length: TERMINAL_SHOWN }, () => say('x')), next: 3 + TERMINAL_SHOWN }), NOW)!
    expect([full.entries.length, full.earlier]).toEqual([TERMINAL_SHOWN, true])
  })
  test('the line on what it does now: the longest-running command and its time; stuck only after 5 minutes, only for a command', () => {
    expect(nowLine(job, [run(130_000)], NOW)).toEqual({ text: 'bun test', span: '2 min 10 s', stop: run(130_000) })
    expect(nowLine(job, [run(300_000)], NOW).stuck).toBeUndefined()
    expect(nowLine(job, [run(301_000)], NOW).stuck).toBe(true)
    expect(nowLine(job, [{ id: 't2', text: 'ask which branch', at: NOW - 900_000 }], NOW)).toEqual({ text: 'ask which branch', span: '15 min 0 s' })
    expect(nowLine(job, [run(5_000), run(60_000, { id: 't0', text: 'sleep 90' }), { id: 't9', text: 'Task', at: 0 }], NOW)).toMatchObject({ text: 'sleep 90', more: 2 })
    expect(nowLine(job, [], NOW).text).toContain('No command is running')
    expect(nowLine({ ...job, status: 'done' }, [run(400_000)], NOW)).toEqual({ text: 'Ended. This is what its terminal showed.' })
  })
  test('a running job: the terminal with the command that runs, its time and the button', () => {
    const html = draw({ entries: [{ k: 'cmd', at: NOW, id: 't1', text: 'bun test' }], running: [run(130_000)] })
    for (const has of ['job-terminal-pane', '2 min 10 s', 'Stop this command', 'Running…']) expect(html).toContain(has)
    expect(html).not.toContain('job-stuck')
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
    expect(page({ job, terminal: state({ entries: [say(x)] }) })).not.toContain('<img src=x')
  })
  test('a finished job keeps its terminal, with nothing to press; one whose terminal is gone, or from an older worker, says so and shows its log', () => {
    const done = { ...job, status: 'done', outcome: 'done', endedAt: NOW } as JobFull
    const html = draw({ entries: [say('Committed.')], earlier: true }, {}, done)
    expect(html).toContain('Committed.')
    expect(html).toContain('Earlier lines are not shown.')
    expect(html).not.toContain('seeyourai job')
    expect(html).not.toContain('job-stop-command')
    for (const old of [draw({}, {}, done), draw(null, {}, { ...base })]) {
      expect(old).toContain('was not recorded, only this short log')
      expect(old).toContain('Reading the tests')
    }
    expect(draw(null, { events: [] }, { ...base, status: 'done', outcome: 'done', endedAt: NOW })).toContain('The terminal of this job was not recorded.')
  })
})

describe('taking a job over, on its page', () => {
  const act = async () => {}
  const job = { ...base, steerable: true, terminal: true, takeable: true } as JobFull
  const draw = (o: object = {}, mayStop = true) => page({
    job: { ...job, ...o }, view: 'terminal', actions: { ...actions, stopCommand: act, takeOver: { start: act, say: act, stopTurn: act, handBack: act } },
    terminal: { entries: [{ k: 'owner', at: NOW, text: 'look at <b>this</b>' }], next: 1, earlier: false, running: [], mayStop, ahead: 0 },
  })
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
    for (const x of ['You have taken over', 'job-take-over-box', '>Hand it back<', 'Nothing is running.', 'look at &lt;b&gt;this']) expect(html).toContain(x)
    for (const x of ['chat-composer', 'Stop this turn', 'data-testid="job-take-over"']) expect(html).not.toContain(x)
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
