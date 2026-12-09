// The chat's controls are the shared components: the composer's fields and buttons, and the viewer's
// buttons. The marker class names the media scenes and other tests look for stay.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { ChatComposer, ChatComposerAction } = (await ui('components/ChatThread.tsx')) as {
  ChatComposer: (p: { bot: string; thread: string; composer?: boolean; attach?: boolean; singleLine?: boolean; mic?: ReactElement }) => ReactElement
  ChatComposerAction: (p: { text: string; staged: number; busy: boolean; mic?: ReactElement }) => ReactElement
}
const { ChatMicButton } = (await ui('components/ChatVoice.tsx')) as { ChatMicButton: () => ReactElement }
const { chatDrafts } = await import('../src/ui/chat-drafts.ts')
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
  const mic = createElement(ChatMicButton)
  test('the empty box shows a 44px hold button when voice is available', () => {
    const html = composer({ mic })
    expect(html).toMatch(/<button[^>]*data-size="icon-lg"[^>]*type="button"[^>]*aria-label="Hold to record a voice message"/)
    expect(html).toContain('touch-none')
    expect(html).not.toContain('aria-label="Send"')
  })
  test('typing swaps the mic for Send at the same size', () => {
    chatDrafts.set('helperbot', 't1', 'Can you check the parcel?')
    try {
      const html = composer({ mic })
      expect(html).toMatch(/<button[^>]*data-size="icon-lg"[^>]*type="submit"[^>]*aria-label="Send"/)
      expect(html).not.toContain('Hold to record a voice message')
    } finally { chatDrafts.clear('helperbot', 't1') }
  })
  test('a staged attachment alone is enough to enable Send', () => {
    const html = renderToStaticMarkup(createElement(ChatComposerAction, { text: '', staged: 1, mic, busy: false }))
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*aria-label="Send"/)
    expect(html).not.toContain(' disabled=""')
    expect(html).not.toContain('Hold to record a voice message')
  })
  test('without voice the empty box shows disabled Send', () => {
    expect(composer()).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*aria-label="Send"/)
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
