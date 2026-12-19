import { expect, test } from 'bun:test'
import { createDraftStore } from '../src/ui/chat-drafts.ts'
import { handOffMessage, takeHandOff } from '../src/ui/chat-handoff.ts'

test('a hand-off fills an empty box once', () => {
  const d = createDraftStore()
  handOffMessage('helperbot', 'web', 'Find a good place for dinner near me')
  expect(takeHandOff('helperbot', 'web', d)).toBe('Find a good place for dinner near me')
  expect(takeHandOff('helperbot', 'web', d)).toBeNull()
  d.clear('helperbot', 'web')
  expect(takeHandOff('helperbot', 'web', d)).toBeNull() // opening the chat later does not fill it again
})

test('an existing draft is kept, and the hand-off is still used up', () => {
  const d = createDraftStore()
  d.set('helperbot', 'web', 'my own words')
  handOffMessage('helperbot', 'web', 'idea')
  expect(takeHandOff('helperbot', 'web', d)).toBeNull()
  expect(d.get('helperbot', 'web')).toBe('my own words')
  d.clear('helperbot', 'web')
  expect(takeHandOff('helperbot', 'web', d)).toBeNull()
})

test('it is for one agent only, and a URL cannot set it', () => {
  const d = createDraftStore()
  handOffMessage('helperbot', 'web', 'idea')
  expect(takeHandOff('otherbot', 'web', d)).toBeNull()
  // The only way in is handOffMessage: nothing reads location, query or history state.
  const src = require('node:fs').readFileSync(new URL('../src/ui/chat-handoff.ts', import.meta.url), 'utf8') as string
  expect(src.replace(/\/\/.*$/gm, '')).not.toMatch(/location|URLSearchParams|history|localStorage|sessionStorage/)
})

test('tapping an idea opens the chat with the text in memory, not in the URL', async () => {
  const g = globalThis as unknown as Record<string, unknown>
  const pushed: { state: unknown; url: string }[] = []
  g.location = { search: '' }
  g.history = { pushState: (state: unknown, _t: string, url: string) => pushed.push({ state, url }), replaceState() {} }
  g.PopStateEvent = class { constructor(public type: string) {} }
  g.dispatchEvent = () => true
  // By a computed path: the view is checked by tsconfig.ui.json, not by this DOM-free program.
  const view = (f: string) => import(`../src/ui/views/${f}`)
  const { tryThis } = (await view('NewBotView.tsx')) as { tryThis: (name: string, text: string) => void }
  const { THREAD } = await import('../packages/talk-sdk/src/browser/conversation.ts')
  const d = createDraftStore()
  tryThis('helperbot', 'Every morning, brief me on my day')
  expect(pushed).toHaveLength(1)
  expect(pushed[0]!.url).toBe('/talk?bot=helperbot')
  expect(JSON.stringify(pushed[0]!.state ?? {})).not.toContain('morning')
  expect(takeHandOff('helperbot', THREAD, d)).toBe('Every morning, brief me on my day')
  expect(takeHandOff('helperbot', THREAD, d)).toBeNull()
})
