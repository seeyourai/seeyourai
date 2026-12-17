// An HTML attachment in the side pane, beside the chat: the same warning line and the same sandboxed iframe as the full-screen viewer.

import { useEffect } from 'react'
import { ExternalLinkIcon, XIcon } from 'lucide-react'
import { htmlAttachmentWarning } from '../../lib/channels/html-attachment.ts'
import { closePage, type PanePage } from '../card-preview.ts'
import { Button } from '@/components/ui/button'
import { HtmlAttachmentFrame, openHtmlWindow } from './chat-media-parts.tsx'

/** The page (`url` is the attachment's address; the frame adds the page query), from known data (tests draw it the same way). */
export function HtmlPage({ page, onClose }: { page: PanePage; onClose: () => void }) {
  const part: Parameters<typeof HtmlAttachmentFrame>[0]['part'] = { kind: 'file', path: '', name: page.title, url: page.url, label: page.title }
  return (
    <>
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-solid border-line px-3 py-1">
        <div className="min-w-0">
          <h2 className="m-0 truncate text-sm font-semibold" title={page.title}>{page.title}</h2>
          <p className="m-0 mt-1 text-xs text-dim">{htmlAttachmentWarning(page.agent)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Open in new window" title="New window" onClick={() => openHtmlWindow(part, page.agent)}>
            <ExternalLinkIcon aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Close page" onClick={onClose}><XIcon aria-hidden="true" /></Button>
        </div>
      </div>
      <div className="min-h-0 flex-1"><HtmlAttachmentFrame part={part} /></div>
    </>
  )
}

/** The page in the pane's place: closes on Esc (not while typing in a field). */
export function HtmlPagePane({ page }: { page: PanePage }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      closePage()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <aside className="absolute inset-0 flex flex-col overflow-hidden" aria-label="Page beside the chat" data-testid="right-now" data-collapsed="false" data-page="true">
      <HtmlPage page={page} onClose={closePage} />
    </aside>
  )
}
