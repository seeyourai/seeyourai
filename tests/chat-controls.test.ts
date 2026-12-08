// The chat's controls are the shared components: the composer's fields and buttons, and the viewer's
// buttons. The marker class names the media scenes and other tests look for stay.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { ChatComposer } = (await ui('components/ChatThread.tsx')) as {
  ChatComposer: (p: { bot: string; thread: string; composer?: boolean; attach?: boolean; singleLine?: boolean }) => ReactElement
}
const { MediaViewer } = (await ui('components/MediaViewer.tsx')) as {
  MediaViewer: (p: { items: unknown[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) => ReactElement
}

const composer = (extra: object = {}) =>
  renderToStaticMarkup(createElement(ChatComposer, { bot: 'helperbot', thread: 't1', composer: true, attach: true, ...extra }))

describe('the composer', () => {
  test('the message box is the shared Textarea and the paperclip is a shared Button', () => {
    const html = composer()
    expect(html).toMatch(/<textarea[^>]*data-slot="textarea"[^>]*class="[^"]*\bchat-input\b/)
    expect(html).toMatch(/<button[^>]*data-variant="ghost"[^>]*class="[^"]*\bchat-attach\b/)
    expect(html).toContain('aria-label="Attach a file or picture"')
    expect(html).toContain('aria-label="Message helperbot"')
  })
  test('the one-line box is the shared Input', () => {
    expect(composer({ singleLine: true })).toMatch(/<input[^>]*data-slot="input"[^>]*class="[^"]*\bchat-input\b/)
  })
  test('the box grows by script, not by the textarea\'s own sizing', () => {
    expect(composer()).toContain('field-sizing-fixed')
  })
})

describe('the viewer', () => {
  const items = [
    { key: 'a', kind: 'image', url: '/a.png', name: 'a.png' },
    { key: 'b', kind: 'image', url: '/b.png', name: 'b.png' },
  ]
  const html = renderToStaticMarkup(createElement(MediaViewer, { items, index: 0, onIndex() { /* */ }, onClose() { /* */ } }))
  test('Save is a link drawn as a Button, Close and the arrow are Buttons', () => {
    const tag = (name: string, has: string) => html.match(new RegExp(`<${name} [^>]*>`, 'g'))?.find(t => t.includes(has)) ?? ''
    for (const t of [tag('a', 'download='), tag('button', 'aria-label="Close"'), tag('button', 'aria-label="Next"')]) {
      expect(t).toContain('data-slot="button"')
    }
    expect(tag('a', 'download=')).toContain('chat-viewer-btn')
    expect(tag('button', 'aria-label="Close"')).toContain('chat-viewer-btn')
    expect(tag('button', 'aria-label="Next"')).toContain('chat-viewer-nav next')
    expect(html).not.toContain('chat-viewer-nav prev')
  })
})
