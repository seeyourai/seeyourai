// The job detail view: what a run shows and offers, drawn from example records (components/JobDetail.tsx, job-detail.ts).

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { JobEventView, JobFull } from '../src/lib/jobs/run-record.ts'
import { canSay, cloneLastReply, eventText, fetchCommandFor, shellWord } from '../src/ui/job-detail.ts'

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
