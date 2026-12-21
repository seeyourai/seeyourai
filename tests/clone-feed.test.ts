// The read-only activity feed of a clone on a worker (src/instances/clone-feed.ts): pure, no clock, no files.
import { describe, expect, test } from 'bun:test'
import { appendFeed, feedState, feedText, feedView, remoteWakeWords, FEED_LINE_MAX, FEED_MAX_CHARS, FEED_MAX_LINES, FEED_WORKING_MS } from '../src/instances/clone-feed.ts'

describe('clone feed', () => {
  test('an entry is one plain line, cut', () => {
    expect(feedText('a\n\n  b\u0007\tc')).toBe('a b c')
    expect(feedText('x'.repeat(FEED_LINE_MAX + 50)).length).toBe(FEED_LINE_MAX)
  })

  test('appending keeps order, skips empty text and withholds what the filter flags', () => {
    const f = appendFeed([], [{ at: 1, kind: 'text', text: 'hello' }, { at: 2, kind: 'tool', text: '  ' }, { at: 3, kind: 'note', text: 'token abc' }], t => t.includes('token'))
    expect(f.map(l => l.kind)).toEqual(['text', 'note'])
    expect(f[1]!.text).toContain('withheld')
    expect(JSON.stringify(f)).not.toContain('abc')
  })

  test('the line and character caps drop the oldest first', () => {
    const many = Array.from({ length: FEED_MAX_LINES + 30 }, (_, n) => ({ at: n, kind: 'progress' as const, text: `step ${n}` }))
    const f = appendFeed([], many)
    expect(f).toHaveLength(FEED_MAX_LINES)
    expect(f[0]!.text).toBe('step 30')
    const big = appendFeed([], Array.from({ length: 100 }, (_, n) => ({ at: n, kind: 'text' as const, text: 'y'.repeat(FEED_LINE_MAX) })))
    expect(big.reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(FEED_MAX_CHARS)
    expect(big.at(-1)!.at).toBe(99)
  })

  test('working while an event is fresh, idle after the window or an error, unknown with nothing', () => {
    const now = 1_000_000
    const line = (kind: 'text' | 'error', at: number) => [{ at, kind, text: 'x' }]
    expect(feedState([], undefined, now)).toBe('unknown')
    expect(feedState(line('text', now - 1000), now - 1000, now)).toBe('working')
    expect(feedState(line('text', now - FEED_WORKING_MS - 1), now - FEED_WORKING_MS - 1, now)).toBe('idle')
    expect(feedState(line('error', now - 1000), now - 1000, now)).toBe('idle')
  })

  test('the view says plainly what it is, and the wake words say whether a turn runs', () => {
    const v = feedView([{ at: Date.parse('2026-12-17T10:00:05Z'), kind: 'tool', text: 'Bash' }], 'demo-linux', 'working')
    expect(v).toContain('not a raw terminal')
    expect(v).toContain('10:00:05 tool: Bash')
    expect(feedView([], 'demo-linux', 'unknown')).toContain('Nothing has been reported')
    expect(remoteWakeWords('working', 'demo-linux')).toContain('running it now')
    expect(remoteWakeWords('idle', 'demo-linux')).toContain('idle')
  })
})
