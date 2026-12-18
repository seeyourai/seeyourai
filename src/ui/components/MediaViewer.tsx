// Full-screen viewer for the chat's pictures and videos. It pages through ALL of the loaded
// conversation's media (`items`, in order): swipe left/right, the arrow buttons or the arrow
// keys. A picture zooms (pinch, double tap, the wheel) and pans (drag); swipe down, Escape, the
// Close button or a tap on the dark area closes. Save downloads it under its own name.
// `over` (the Talk page's microphone) stays on top of it. The gesture rules are viewer-math.ts;
// the pointer plumbing is useViewerGestures.ts.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { moveIndex, type MediaItem } from '../chat-media.ts'
import { attachmentDownloadUrl, safeDownloadName } from '../chat-files.ts'
import { useCloseOnBack } from '../useCloseOnBack.ts'
import { useViewerGestures } from '../useViewerGestures.ts'
import { Button } from '@/components/ui/button'

/** Save and Close in the viewer's bar: pills on the dark stage (the bar itself lets taps through to the picture). */
const BAR_BTN = 'pointer-events-auto min-h-10 rounded-full bg-[rgba(255,255,255,.16)] px-3.5 text-base font-normal text-[#fff] no-underline hover:bg-[rgba(255,255,255,.28)] hover:text-[#fff]'
/** The arrows at the sides: tall, over the picture, quieter on a touch screen. */
const NAV_BTN = 'absolute top-1/2 z-2 -mt-8 h-16 w-11 min-w-0 rounded-xl bg-[rgba(255,255,255,.16)] p-0 text-[32px] leading-none text-[#fff] hover:bg-[rgba(255,255,255,.28)] hover:text-[#fff] pointer-coarse:w-9 pointer-coarse:opacity-60'

/** A tap this soon after the viewer opens is the tail of the tap that opened it. */
const VIEWER_GRACE_MS = 350

export interface MediaViewerProps {
  items: readonly MediaItem[]
  /** The item showing (an index into `items`); null = closed. */
  index: number | null
  onIndex: (i: number) => void
  onClose: () => void
  /** Stays on top of the picture. */
  over?: ReactNode
}

export function MediaViewer({ items, index, onIndex, onClose, over }: MediaViewerProps) {
  const item = index === null ? null : items[index] ?? null
  const open = item !== null
  const stageRef = useRef<HTMLDivElement | null>(null)
  const mediaRef = useRef<HTMLElement | null>(null)
  const openedAt = useRef(0)
  const [failed, setFailed] = useState<string | null>(null)
  const hasPrev = open && index! > 0
  const hasNext = open && index! < items.length - 1
  const go = (step: number) => { if (open) { const i = moveIndex(index!, step, items.length); if (i !== index) onIndex(i) } }
  const goRef = useRef(go)
  goRef.current = go
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useCloseOnBack(open, () => closeRef.current())
  useEffect(() => { if (open) openedAt.current = performance.now() }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
      else if (e.key === 'ArrowRight') goRef.current(1)
      else if (e.key === 'ArrowLeft') goRef.current(-1)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])

  const bad = !!item && failed === item.url
  useViewerGestures({
    stage: stageRef, media: mediaRef, mediaKey: item?.url ?? '', active: open && !bad, zoomable: item?.kind === 'image',
    hasNext, hasPrev,
    onSwipe: to => (to === 'close' ? closeRef.current() : goRef.current(to === 'next' ? 1 : -1)),
    onBackdropTap: () => { if (performance.now() - openedAt.current >= VIEWER_GRACE_MS) closeRef.current() },
  })

  if (!item) return null
  const label = item.label ?? item.name
  return (
    <div className="chat-viewer pointer-events-auto" role="dialog" aria-modal="true" aria-label={item.kind === 'video' ? 'Video' : 'Picture'}>
      <div className="chat-viewer-stage" ref={stageRef}>
        {bad ? (
          <div className="chat-viewer-bad" ref={el => { mediaRef.current = el }}>
            <div>This browser can’t show this {item.kind === 'video' ? 'video' : 'picture'}.</div>
            <div className="tiny">Save it to open it elsewhere.</div>
          </div>
        ) : item.kind === 'video' ? (
          <video key={item.url} ref={el => { mediaRef.current = el }} src={item.url} controls playsInline preload="metadata"
            aria-label={label} onError={() => setFailed(item.url)} />
        ) : (
          <img key={item.url} ref={el => { mediaRef.current = el }} src={item.url} alt={label} draggable={false}
            onError={() => setFailed(item.url)} />
        )}
      </div>
      <div className="chat-viewer-bar">
        <span className="chat-viewer-count tiny" aria-live="polite">{items.length > 1 ? `${index! + 1} of ${items.length}` : ''}</span>
        <Button asChild variant="ghost" className={`chat-viewer-btn ${BAR_BTN}`}>
          <a href={attachmentDownloadUrl(item.url, item.label)} download={safeDownloadName(label, item.name)} title="Save">Save</a>
        </Button>
        <Button type="button" variant="ghost" className={`chat-viewer-btn ${BAR_BTN}`} onClick={onClose} aria-label="Close" title="Close (Esc)">✕ Close</Button>
      </div>
      {hasPrev && <Button type="button" variant="ghost" className={`chat-viewer-nav prev ${NAV_BTN} left-[max(8px,var(--safe-left))]`} onClick={() => go(-1)} aria-label="Previous" title="Previous">‹</Button>}
      {hasNext && <Button type="button" variant="ghost" className={`chat-viewer-nav next ${NAV_BTN} right-[max(8px,var(--safe-right))]`} onClick={() => go(1)} aria-label="Next" title="Next">›</Button>}
      {over && <div className="chat-viewer-over">{over}</div>}
    </div>
  )
}
