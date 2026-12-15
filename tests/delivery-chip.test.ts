// The dashboard's channel chips say when messages are typed in, or lost (lib/channels/delivery.ts).

import { expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { ChannelChips } = (await ui('components/bot-badges.tsx')) as { ChannelChips: (p: Record<string, unknown>) => ReactElement | null }
const chips = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(ChannelChips, { declared: [], ...p }))
const web = { spec: 'server:web', name: 'web', kind: 'server', health: 'connected', detail: 'running' }

test('typed: said in full, as a warning', () => {
  const html = chips({ states: [web], declared: ['web'], delivery: { mode: 'typed', text: 'delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)' } })
  expect(html).toMatch(/data-variant="warn" class="[^"]*" data-testid="delivery"/)
  expect(html).toContain('delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)')
})

test('an error is an error; the usual is not shown', () => {
  expect(chips({ states: [web], delivery: { mode: 'channels', text: 'delivery: channels — error: web: x', error: true } })).toMatch(/data-variant="destructive" class="[^"]*" data-testid="delivery"/)
  expect(chips({ states: [web], delivery: { mode: 'channels', text: 'delivery: channels' } })).not.toContain('delivery')
  // No channel states reported: still said.
  expect(chips({ delivery: { mode: 'typed', text: 'delivery: typed — set by BOT_DELIVERY=typed' } })).toContain('set by BOT_DELIVERY=typed')
})

test("a stopped bot's channels are grey, not red: red is for what needs you", () => {
  const down = { spec: 'plugin:telegram', name: 'telegram', kind: 'plugin', health: 'not-connected', detail: 'not running' }
  expect(chips({ states: [down] })).toContain('data-variant="destructive"')
  const stopped = chips({ states: [down, web], running: false })
  expect(stopped).not.toContain('data-variant="destructive"')
  expect(stopped).not.toContain('data-variant="ok"')
  expect(stopped).toContain('data-variant="outline"')
  expect(stopped).toContain('title="telegram: off while the agent is stopped"')
})
