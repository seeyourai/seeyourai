// The Taught card: Accept and Request changes (no Decline); an expired proposal has no Accept, and Undo is hidden once an
// undo of that rule was accepted.
// Rendered to static markup (the same way as the other dashboard component tests). Not a browser.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { acceptedUndoOf, TaughtCard, type TaughtItem } from '../src/ui/components/TaughtCards.tsx'

const html = (item: TaughtItem, canUndo?: boolean) => renderToStaticMarkup(createElement(TaughtCard, { item, ...(canUndo === undefined ? {} : { canUndo }) }))

const queued = (expired: boolean): TaughtItem => ({
  change: { id: 'c-abcdef01', op: 'add', content: 'Be kind.', state: 'queued', fileHash: 'abc' },
  diff: { file: 'CLAUDE.md', before: '', after: '## Taught\n\n- Be kind.', stale: false, expired },
})

describe('TaughtCard', () => {
  test('an expired card says Expired and has no Accept', () => {
    const expired = html(queued(true))
    expect(expired).toContain('data-testid="taught-expired"')
    expect(expired).toContain('Expired')
    expect(expired).not.toContain('data-testid="review-accept"')
    expect(expired).toContain('data-testid="review-request"')
    const live = html(queued(false))
    expect(live).toContain('data-testid="review-accept"')
    expect(live).toContain('>Request changes<')
    expect(live).not.toMatch(/>(Decline|No)</)
    expect(live).not.toContain('data-testid="taught-expired"')
  })

  test('Undo is hidden once an undo of that rule was accepted', () => {
    const item: TaughtItem = {
      change: { id: 'c-abcdef01', op: 'add', content: 'Be kind.', state: 'accepted', check: { loads: true, text: 'loads' } },
      diff: null,
    }
    expect(html(item, true)).toContain('data-testid="taught-undo"')
    expect(html(item, false)).not.toContain('data-testid="taught-undo"')
    expect(acceptedUndoOf([{ state: 'accepted', undoes: 'c-abcdef01' }], 'c-abcdef01')).toBe(true)
    expect(acceptedUndoOf([{ state: 'queued', undoes: 'c-abcdef01' }], 'c-abcdef01')).toBe(false)
    expect(acceptedUndoOf([{ state: 'accepted', undoes: 'c-00000000' }], 'c-abcdef01')).toBe(false)
  })
})
