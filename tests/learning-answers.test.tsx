// What a waiting row shows while the owner's Accept or Decline is on its way and after it: the pressed row only, then the
// result for a moment, or the refusal, which stays although the row left the list. Static markup and plain functions, not a browser.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { reviewRows } from '../src/brain/learning-review.ts'
import type { ReviewRow } from '../src/brain/learning-review-types.ts'
import { ApiError } from '../src/ui/api.ts'
import { registerNames } from '../src/ui/bot-identity.ts'
import { answerWords, ReviewRowView } from '../src/ui/components/LearningReview.tsx'
import { refusalWords, rowAnswers, type RowAnswer } from '../src/ui/row-answers.ts'

const row = (id: string, o: Partial<ReviewRow> = {}): ReviewRow => ({ id, kind: 'instructions', state: 'queued', name: 'taught', text: `Rule ${id}.`, why: '', trigger: 'agent', source: 'agent:helperbot', outside: null, createdAt: 0, ...o })
const html = (answer?: RowAnswer, o: Partial<ReviewRow> = {}) => renderToStaticMarkup(createElement(ReviewRowView, { row: row('a', o), now: 1000, ...(answer ? { answer } : {}) }))
const button = (h: string, id: string): string => new RegExp(`<button[^>]*data-testid="${id}"[^>]*>.*?</button>`).exec(h)?.[0] ?? ''

function setup(rows = [row('a'), row('b'), row('c')]) {
  let list = rows
  const timers: (() => void)[] = []
  let reloads = 0
  const answers = rowAnswers<ReviewRow>({ keyOf: r => r.id, changed: () => {}, reload: () => { reloads++ }, later: fn => { timers.push(fn) } })
  const shown = () => answers.rows(list).map(r => r.id).join('')
  shown()
  return { answers, shown, poll: (ids: string) => { list = rows.filter(r => ids.includes(r.id)) }, passTime: () => { for (const f of timers.splice(0)) f() }, reloads: () => reloads }
}
const later = <T,>() => { let ok!: (v: T) => void, no!: (e: unknown) => void; const p = new Promise<T>((a, b) => { ok = a; no = b }); return { p, ok, no } }
const words = answerWords('helperbot', row('a'), 'accept')

describe('one press, one row', () => {
  test('two rows can be on their way at once; a third stays free; a second press on a busy row does nothing', async () => {
    const t = setup()
    const [one, two] = [later<object>(), later<object>()]
    const a = t.answers.act('a', () => one.p, words)
    const b = t.answers.act('b', () => two.p, words)
    let again = 0
    await t.answers.act('a', async () => { again++ }, words)
    expect(again).toBe(0)
    expect([t.answers.of('a')?.phase, t.answers.of('b')?.phase, t.answers.of('c')]).toEqual(['busy', 'busy', undefined])
    one.ok({})
    await a
    expect([t.answers.of('a')?.phase, t.answers.of('b')?.phase]).toEqual(['done', 'busy'])
    two.ok({})
    await b
  })

  test('a yes stays for a moment at its place, though the list has dropped it, then goes and does not come back with an old list', async () => {
    const t = setup()
    await t.answers.act('b', async () => ({}), words)
    expect(t.reloads()).toBe(1)
    t.poll('ac')
    expect(t.shown()).toBe('abc')
    expect(t.answers.of('b')).toMatchObject({ phase: 'done', text: "Added to helperbot's instructions" })
    t.passTime()
    expect(t.shown()).toBe('ac')
    t.poll('abc')
    expect(t.shown()).toBe('ac')
  })

  test('a refusal stays when the row left the list, until the owner has read it', async () => {
    const t = setup()
    await t.answers.act('b', async () => { throw new ApiError('b is already stale', 409, 'stale') }, words)
    expect(t.answers.of('b')).toMatchObject({ phase: 'refused', text: 'Not added: b is already stale.' })
    expect(t.answers.of('b')!.gone).toBeUndefined()
    t.poll('ac')
    t.passTime()
    expect(t.shown()).toBe('abc')
    expect(t.answers.of('b')!.gone).toBe(true)
    t.answers.dismiss('b')
    expect(t.shown()).toBe('ac')
  })

  test('a press with no words of its own (Read all of it) leaves nothing behind', async () => {
    const t = setup()
    await t.answers.act('a', async () => {})
    expect(t.answers.of('a')).toBeUndefined()
    expect(t.shown()).toBe('abc')
  })
})

describe('the words', () => {
  test('they name the agent as the page does, and what was done', () => {
    registerNames([{ bot: 'gardenbot', displayName: 'Garden Bot' }])
    expect(answerWords('gardenbot', row('a'), 'accept').done({})).toBe("Added to Garden Bot's instructions")
    expect(answerWords('gardenbot', row('a'), 'accept').done({ already: true })).toBe("Already in Garden Bot's instructions")
    expect(answerWords('gardenbot', row('a', { kind: 'note' }), 'accept').done({})).toBe("Added to Garden Bot's memory")
    expect(answerWords('gardenbot', row('a', { removes: true }), 'accept')).toMatchObject({ doing: 'Removing…', failed: 'Not removed' })
    expect(answerWords('gardenbot', row('a'), 'decline')).toMatchObject({ doing: 'Declining…', failed: 'Not declined' })
  })

  test('a refusal says what to do next', () => {
    expect(refusalWords(new ApiError('only the owner', 403), words).next).toBe('Sign in as the owner on this dashboard, then press Accept again.')
    expect(refusalWords(new ApiError('no', 409), words).next).toBe('When that is fixed, press Accept again, or press Decline to clear it.')
    // A reason that says it itself is not followed by the same words again.
    expect(refusalWords(new ApiError('CLAUDE.md is being written right now: press Accept again in a moment', 409), words).next).toBe('')
    expect(refusalWords(new ApiError('boom', 500), words).next).toContain('press Accept again')
    expect(refusalWords(new TypeError('Failed to fetch'), words)).toEqual({ text: 'The dashboard did not answer, so this may not be saved.', next: 'Check the connection, then press Accept again.' })
  })

  test('a rule row carries the whole rule, which is what a yes is to; an undo says it removes', () => {
    const rule = `Always ${'very '.repeat(80)}kind.`
    const rec = { id: 'c-00000001', agent: 'helperbot', kind: 'instructions', name: 'taught', op: 'add', content: rule, base: 'unknown', source: 'agent:helperbot', worker: 'local', createdAt: 1, state: 'queued' } as const
    expect(rule.length).toBeGreaterThan(300)
    expect(reviewRows([rec], true)[0]!.text).toBe(rule)
    expect(reviewRows([rec], true)[0]!.removes).toBeUndefined()
    expect(reviewRows([{ ...rec, op: 'archive' }], true)[0]!.removes).toBe(true)
  })
})

describe('the row', () => {
  test('adding: a spinner and "Adding…" on the pressed button, both buttons off, and a line for screen readers', () => {
    const h = html({ phase: 'busy', button: 'accept', text: 'Adding…' })
    expect(button(h, 'review-accept')).toContain('animate-spin')
    expect(button(h, 'review-accept')).toContain('Adding…')
    expect(button(h, 'review-accept')).toContain('disabled=""')
    expect(button(h, 'review-decline')).toContain('disabled=""')
    expect(button(h, 'review-decline')).not.toContain('animate-spin')
    expect(h).toContain('role="status" data-testid="review-status">Adding…</span>')
    // The live line is there before anything happens, or a screen reader would not hear it change.
    expect(html()).toContain('role="status" data-testid="review-status"></span>')
  })

  test('declining puts the spinner on Decline', () => {
    const h = html({ phase: 'busy', button: 'decline', text: 'Declining…' })
    expect(button(h, 'review-decline')).toContain('Declining…')
    expect(button(h, 'review-accept')).not.toContain('animate-spin')
  })

  test('done: the result and no buttons', () => {
    const h = html({ phase: 'done', button: 'accept', text: "Added to Garden Bot's instructions" }, { askable: { version: 'v' } })
    expect(h).toContain('data-testid="review-done"')
    expect(h).not.toContain('<button')
  })

  test('refused: an alert with the reason and what to do, and the buttons are back; one that is not waiting any more has only OK', () => {
    const refused: RowAnswer = { phase: 'refused', button: 'accept', text: 'Not added: no room.', next: 'You can press Accept again.' }
    const h = html(refused)
    expect(h).toContain('role="alert"')
    expect(h).toContain('Not added: no room. You can press Accept again.')
    expect(button(h, 'review-accept')).not.toContain('disabled=""')
    const gone = html({ ...refused, gone: true })
    expect(gone).toContain('Not added: no room.')
    expect(button(gone, 'review-accept')).toBe('')
    expect(button(gone, 'review-seen')).toContain('OK, hide this')
  })
})
