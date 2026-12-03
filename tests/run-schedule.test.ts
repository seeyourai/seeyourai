// Tests for buildSchedulePrompt — the pure core of run-schedule. The tmux
// injection (bracketed paste + Enter) needs a live session, so like
// idle-clear's decideClear we test the pure prompt-building and rely on the
// shared scheduleBody() for frontmatter stripping.

import { describe, expect, test } from 'bun:test'
import { buildSchedulePrompt } from '../src/commands/run-schedule.ts'
import { scheduleBody } from '../src/lib/bot/schedule-file.ts'

const STAMP = '2026-01-31 09:15'

describe('buildSchedulePrompt', () => {
  test('names the schedule, the stamp, and the file in the header', () => {
    const p = buildSchedulePrompt('nightly-dreaming', 'do the thing', STAMP)
    expect(p).toContain('[scheduled-tick 2026-01-31 09:15]')
    expect(p).toContain('"nightly-dreaming"')
    expect(p).toContain('schedules/nightly-dreaming.md')
  })

  test('appends the body inline after a blank line', () => {
    const p = buildSchedulePrompt('s', 'line one\nline two', STAMP)
    expect(p).toContain('\n\nline one\nline two')
    // full multi-line body survives verbatim
    expect(p.endsWith('line one\nline two')).toBe(true)
  })

  test('trims surrounding whitespace on the body', () => {
    const p = buildSchedulePrompt('s', '\n\n  hello  \n\n', STAMP)
    expect(p.endsWith('hello')).toBe(true)
    expect(p).not.toContain('hello  \n')
  })

  test('empty body → header only, still a single line pointing at the file', () => {
    const p = buildSchedulePrompt('s', '   ', STAMP)
    expect(p).not.toContain('\n')
    expect(p).toContain('schedules/s.md')
  })

  test('round-trips a real frontmatter file: cron/name stripped, body inlined', () => {
    const file = '---\nname: nightly\ncron: "0 3 * * *"\n---\nRun the pass.\nBe conservative.'
    const p = buildSchedulePrompt('nightly', scheduleBody(file), STAMP)
    expect(p).not.toContain('cron:')
    expect(p).not.toContain('---')
    expect(p).toContain('Run the pass.\nBe conservative.')
  })

  test('a body containing --- (not frontmatter) is preserved once inlined', () => {
    // scheduleBody only strips a LEADING frontmatter block; a mid-body rule is content.
    const body = scheduleBody('---\nname: s\n---\nStep 1\n---\nStep 2')
    const p = buildSchedulePrompt('s', body, STAMP)
    expect(p).toContain('Step 1\n---\nStep 2')
  })
})
