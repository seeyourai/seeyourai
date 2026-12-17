// A card as a preview in the side pane: what the preview shows, and when a click on a card link opens it
// (only with a pane showing for that bot, never for a click meant for a new tab). Server-rendered markup.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BoardTask } from '../src/lib/bot/board-model.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type Ev = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button: number; preventDefault: () => void }
const cp = (await ui('card-preview.ts')) as {
  setPaneBot(b: string | null): void; setPaneExpand(f: (() => void) | null): void; previewCard(e: Ev, bot: string | undefined, id: string): void; previewOf(bot: string): string | null; closePreview(): void
}
const { CardPreview, noteWhen } = (await ui('components/CardPreview.tsx')) as {
  CardPreview: (p: { bot: string; id: string; board: unknown; now: number; onClose: () => void }) => ReactElement
  noteWhen(created: string, now: number): string
}

const NOW = new Date(2026, 11, 2, 14, 53).getTime()
const task: BoardTask = {
  id: 'HELP-12', title: 'Order soil sensor batteries', status: 'In Progress', assignee: ['@helperbot'], labels: ['garden'], dependencies: [],
  created: '2026-12-01 09:00', updated: '2026-12-02 12:00', priority: 'high', description: 'Two **AA**, from the usual shop.', notes: '',
  comments: [1, 2, 3, 4].map(n => ({ author: '@helperbot', created: `2026-12-02 1${n}:00`, body: `note ${n}` })),
  links: [{ url: 'https://github.com/example-org/example-repo/pull/92' }],
}
const board = { statuses: ['To Do', 'In Progress', 'Done'], tasks: [task], prefix: 'HELP' }
const draw = (id: string, b: typeof board | null = board) => renderToStaticMarkup(createElement(CardPreview, { bot: 'helperbot', id, board: b, now: NOW, onClose: () => {} }))
const click = (o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button: number }> = {}) => {
  const e = { metaKey: false, ctrlKey: false, shiftKey: false, button: 0, ...o, stopped: false, preventDefault() { this.stopped = true } }
  return e
}

describe('the preview', () => {
  test('the key and each link look like links; an outside link has an icon and opens safely', () => {
    const html = draw('HELP-12')
    expect(html).toContain('text-[var(--info)]')
    expect(html).toContain('card-preview-link-icon')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  test('shows key, title, status, who, priority, labels, markdown description, the newest three notes, links, updated', () => {
    const h = draw('HELP-12')
    for (const s of ['HELP-12', 'Order soil sensor batteries', 'Now', 'helperbot', 'high', 'garden', '<strong>AA</strong>', 'Pull request #92', 'Updated']) expect(h).toContain(s)
    expect(h).toContain('note 4'); expect(h).toContain('note 2'); expect(h).not.toContain('note 1')
    expect(h.indexOf('note 4')).toBeLessThan(h.indexOf('note 2'))
    expect(h).toContain('href="https://github.com/example-org/example-repo/pull/92"'); expect(h).toContain('target="_blank"')
  })
  test('Open full goes to the card page, and a card that is gone says so', () => {
    expect(draw('help-12')).toContain('href="/bot/helperbot/task/HELP-12"')
    expect(draw('HELP-12')).toMatch(/card-preview-key[^>]*>HELP-12</)
    expect(draw('HELP-99')).toContain('is not on')
    expect(draw('HELP-12', null)).toContain('card-preview-missing')
  })
  test('a note time is "ago" within a day', () => expect(noteWhen('2026-12-02 14:00', NOW)).toBe('53 min ago'))
})

describe('opening it from a link', () => {
  test('nothing opens without a pane for that bot', () => {
    cp.setPaneBot(null)
    const e = click(); cp.previewCard(e, 'helperbot', 'HELP-12')
    expect(e.stopped).toBe(false); expect(cp.previewOf('helperbot')).toBeNull()
  })
  test('with a pane, a plain click opens it and is stopped; a new-tab click is left alone', () => {
    cp.setPaneBot('helperbot')
    for (const m of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const e = click(m); cp.previewCard(e, 'helperbot', 'HELP-12'); expect(e.stopped).toBe(false)
    }
    expect(cp.previewOf('helperbot')).toBeNull()
    const e = click(); cp.previewCard(e, 'helperbot', 'HELP-12')
    expect(e.stopped).toBe(true); expect(cp.previewOf('helperbot')).toBe('HELP-12')
    const other = click(); cp.previewCard(other, 'gardenbot', 'HELP-1'); expect(other.stopped).toBe(false)
    cp.closePreview(); expect(cp.previewOf('helperbot')).toBeNull()
    cp.setPaneBot(null)
  })
})

describe('a folded pane', () => {
  test('a plain click unfolds it and opens the card; a new-tab click leaves it folded', () => {
    let unfolded = 0
    cp.setPaneBot('helperbot'); cp.setPaneExpand(() => { unfolded++ })
    const tab = click({ metaKey: true }); cp.previewCard(tab, 'helperbot', 'HELP-12')
    expect(tab.stopped).toBe(false); expect(unfolded).toBe(0)
    const e = click(); cp.previewCard(e, 'helperbot', 'HELP-12')
    expect(e.stopped).toBe(true); expect(unfolded).toBe(1); expect(cp.previewOf('helperbot')).toBe('HELP-12')
    cp.closePreview(); cp.setPaneExpand(null); cp.setPaneBot(null)
  })
  test('narrow (no pane): the link is left to navigate and nothing unfolds', () => {
    let unfolded = 0
    cp.setPaneBot(null); cp.setPaneExpand(() => { unfolded++ })
    const e = click(); cp.previewCard(e, 'helperbot', 'HELP-12')
    expect(e.stopped).toBe(false); expect(unfolded).toBe(0); cp.setPaneExpand(null)
  })
})

const page = { url: '/api/chat/helperbot/attachments/seedlings.html', title: 'Seedlings.html', agent: 'helperbot' }
const p = (await ui('card-preview.ts')) as {
  openPreview(b: string, id: string): void; openPage(b: string, pg: typeof page): boolean; closePage(): void; pageOf(b: string): typeof page | null
  previewOf(b: string): string | null; paneAvailable(b: string | undefined): boolean; closePreview(): void
}

describe('an HTML attachment beside the chat', () => {
  test('no pane: nothing opens and the button would be hidden', () => {
    cp.setPaneBot(null)
    expect(p.paneAvailable('helperbot')).toBe(false)
    expect(p.openPage('helperbot', page)).toBe(false)
    expect(p.pageOf('helperbot')).toBeNull()
  })

  test('a page opens in the pane, unfolding it, and closing returns to the card it replaced', () => {
    cp.setPaneBot('helperbot')
    let unfolded = 0
    cp.setPaneExpand(() => { unfolded++ })
    p.openPreview('helperbot', 'HELP-12')
    expect(p.openPage('helperbot', page)).toBe(true)
    expect(unfolded).toBe(1)
    expect(p.pageOf('helperbot')).toEqual(page)
    expect(p.previewOf('helperbot')).toBeNull()
    p.closePage()
    expect(p.pageOf('helperbot')).toBeNull()
    expect(p.previewOf('helperbot')).toBe('HELP-12')
    cp.setPaneExpand(null)
  })

  test('a page with no card behind it closes to the plain pane; a card link replaces the page', () => {
    cp.setPaneBot(null); cp.setPaneBot('helperbot')
    p.openPage('helperbot', page)
    p.closePage()
    expect(p.pageOf('helperbot')).toBeNull()
    expect(p.previewOf('helperbot')).toBeNull()
    p.openPage('helperbot', page)
    p.openPreview('helperbot', 'HELP-3')
    expect(p.pageOf('helperbot')).toBeNull()
    expect(p.previewOf('helperbot')).toBe('HELP-3')
    cp.setPaneBot(null)
  })

  test('the pane and the overlay use the same sandbox, and the window page repeats it', async () => {
    const { HtmlPage } = (await ui('components/HtmlPagePane.tsx')) as { HtmlPage: (x: { page: typeof page; onClose: () => void }) => ReactElement }
    const { HtmlAttachmentFrame } = (await ui('components/chat-media-parts.tsx')) as { HtmlAttachmentFrame: (x: { part: unknown }) => ReactElement }
    const { HTML_ATTACHMENT_SANDBOX, htmlAttachmentWarning, htmlAttachmentWindowDoc } = await import('../src/lib/channels/html-attachment.ts')
    const pane = renderToStaticMarkup(createElement(HtmlPage, { page, onClose: () => {} }))
    const overlay = renderToStaticMarkup(createElement(HtmlAttachmentFrame, { part: { kind: 'file', path: '', name: page.title, url: page.url, label: page.title } }))
    const attrs = (h: string, a: string) => h.match(new RegExp(`<iframe[^>]*? ${a}="([^"]*)"`))?.[1]
    for (const a of ['sandbox', 'src', 'referrerPolicy']) expect(attrs(pane, a)).toBe(attrs(overlay, a))
    expect(attrs(pane, 'sandbox')).toBe(HTML_ATTACHMENT_SANDBOX)
    expect(pane).toContain(htmlAttachmentWarning('helperbot').replace(/'/g, '&#x27;'))
    const doc = htmlAttachmentWindowDoc('https://demo-host.example/x.html?view=page', 'a "b".html', 'helperbot')
    expect(doc).toContain(`sandbox="${HTML_ATTACHMENT_SANDBOX}"`)
    expect(doc).toContain(htmlAttachmentWarning('helperbot'))
    expect(doc).not.toContain('<script')
    expect(doc).toContain('a &quot;b&quot;.html')
  })
})
