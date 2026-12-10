import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChannelItem } from '../src/ui/chat-activity.ts'
import { wideCode, wideMessages, wideSubject, wideToken, wideUrl } from '../tools/media/lib/chat-overflow-data.ts'

// Follow the other render tests: the server's TypeScript program stays DOM-free.
const threadPath = '../src/ui/components/' + 'ChatThread.tsx'
const layoutPath = '../src/ui/components/' + 'AppLayout.tsx'
const { ChatThread } = await import(threadPath)
const { AppLayout } = await import(layoutPath)

test('a thread confines wide messages and truncates the mail subject', () => {
  const lines = [
    ...wideMessages,
    { direction: 'out', text: '[attached image: /demo/channels/helperbot/web/attachments/voice-panorama.png | Garden panorama.png]' },
  ].map((line, i) => ({ ...line, id: `m${i}`, ts: new Date(Date.UTC(2026, 11, 2, 14, i)).toISOString() }))
  const mail: ChannelItem = {
    key: 'mail1', source: 'mail', direction: 'out', to: 'gardenbot',
    subject: wideSubject, text: 'The updated garden plan is ready.', ts: '2026-12-02T14:05:00Z',
  }
  const html = renderToStaticMarkup(createElement(AppLayout, {
    route: { kind: 'bot', tab: 'home', bot: 'helperbot', path: '/bot/helperbot' }, signOut: null,
  }, createElement(ChatThread, { bot: 'helperbot', thread: 'voice', lines, links: true, composer: true, others: [mail] })))

  expect(html).toMatch(/class="flex min-w-0 overflow-visible!"[^>]*data-panel-id="page"/)
  expect(html).toContain('class="app min-w-0"')
  expect(html).toContain('class="chat-thread min-w-0 max-w-full"')
  expect(html).toContain('class="chat-scroll-wrap min-w-0"')
  expect(html).toContain('class="chat-scroll min-w-0 overflow-x-hidden"')
  expect(html).toContain(`class="chat-text min-w-0 wrap-anywhere"><a class="chat-link" href="${wideUrl}"`)
  expect(html).toContain(`class="md min-w-0 max-w-full wrap-anywhere md-chat"><p>${wideToken}</p>`)
  expect(html).toContain('class="md-table min-w-0 max-w-full overflow-x-auto"><table>')
  expect(html).toContain(`<pre class="overflow-x-auto whitespace-pre"><code>${wideCode.replaceAll('"', '&quot;')}</code></pre>`)
  expect(html).toContain('class="chat-picture min-w-0 max-w-full overflow-x-auto rounded-card"')
  expect(html).toContain(`class="chat-event-text min-w-0 truncate">${wideSubject.slice(0, 119)}…</span>`)
})
