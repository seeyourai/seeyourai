// A clone's words reach its thread whole (line breaks, Markdown), and its message box shows while it runs, on this computer or a worker.
import { describe, expect, test } from 'bun:test'
import { capThreadText, THREAD_TEXT_MAX } from '../src/lib/jobs/clone-chat.ts'
import { parseStreamLine } from '../src/lib/jobs/stream-events.ts'
import { cleanEvent } from '../src/lib/jobs/job-store.ts'
import { CLONE_ENDED_NOTE, cloneComposer } from '../src/ui/clones.ts'

describe('clone thread text', () => {
  test('capThreadText keeps newlines and cuts only past the cap, saying so', () => {
    expect(capThreadText('  a\n\n- b\n')).toBe('a\n\n- b')
    const cut = capThreadText('x'.repeat(THREAD_TEXT_MAX + 50))
    expect(cut.length).toBe(THREAD_TEXT_MAX)
    expect(cut.endsWith('… (cut, full text in the clone log)')).toBe(true)
  })

  test('a worker clone\'s model text is kept whole up to 20k, as one event the primary accepts', () => {
    const text = `## Heading\n\n| PR | State |\n|---|---|\n| #1 | "merged" |\n${'y'.repeat(15_000)}`
    const line = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
    const p = parseStreamLine(line)
    if (p.kind !== 'events') throw new Error('no events')
    expect(p.events[0]).toEqual({ type: 'progress', text })
    expect(cleanEvent(p.events[0])).toEqual({ type: 'progress', text })
  })
})

describe('the clone page message box', () => {
  test('shown for a running clone, while the list loads, and after one stray miss', () => {
    expect(cloneComposer({ loaded: true, clone: { state: 'running' }, misses: 0 })).toBe('show')
    expect(cloneComposer({ loaded: false, clone: undefined, misses: 0 })).toBe('show')
    expect(cloneComposer({ loaded: true, clone: undefined, misses: 1 })).toBe('show')
  })
  test('replaced by the ended note once it stays out of the running list, or is marked ended', () => {
    expect(cloneComposer({ loaded: true, clone: undefined, misses: 2 })).toBe('ended')
    expect(cloneComposer({ loaded: true, clone: { state: 'ended' }, misses: 0 })).toBe('ended')
    expect(CLONE_ENDED_NOTE).toContain('ended')
  })
})
