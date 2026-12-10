// The desktop's left edge: the bot list (BotSidebar.tsx) and the page, split by a drag handle (shadcn's
// Resizable, react-resizable-panels). The list keeps its default width (20rem) until this device drags it; the
// width is remembered per device (panel-widths.ts), a double-click on the handle puts it back, and the arrow
// keys move it when the handle has focus. Folded to pictures (the header's button) it is not draggable.
// A phone (under 1024px) has no column and no handle: the list is the Menu's sheet, so this draws just the two.
//
// The sidebar is drawn by shadcn's Sidebar, which is `position: fixed` and reads its width from `--sidebar-width`,
// so the left Panel is the in-flow column (the Sidebar's own gap sits in it) and its width is handed to that variable.

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ImperativePanelHandle } from 'react-resizable-panels'
import { deviceKV } from '../chat-seen.ts'
import { LIST_ICON_PX, LIST_WIDTH, clampWidth, readWidth, resetWidth, saveWidth, toPercent, toPx } from '../panel-widths.ts'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable.tsx'
import { useSidebar } from './ui/sidebar.tsx'

const QUERY = '(min-width: 1024px)'
const subscribe = (fn: () => void) => {
  if (typeof matchMedia === 'undefined') return () => {}
  const m = matchMedia(QUERY)
  m.addEventListener('change', fn)
  return () => m.removeEventListener('change', fn)
}
/** Whether the list is a column (the Sidebar's `lg:`); without a window (a server-side render) it is. */
const useColumn = (): boolean => useSyncExternalStore(subscribe, () => typeof matchMedia === 'undefined' || matchMedia(QUERY).matches, () => true)

function useViewportWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth))
  useEffect(() => {
    const on = () => setW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return w
}

/** `wide` says whether the list is a column; left out, the screen says (a test gives it). */
export function ListSplit({ sidebar, children, wide }: { sidebar: ReactNode; children: ReactNode; wide?: boolean }) {
  const media = useColumn()
  const column = wide ?? media
  const { state } = useSidebar()
  const folded = state === 'collapsed'
  const total = useViewportWidth()
  const [width, setWidth] = useState(() => readWidth(deviceKV, LIST_WIDTH))
  const panel = useRef<ImperativePanelHandle | null>(null)
  // Never most of the screen: the page keeps at least 60% of a narrow desktop.
  const max = Math.min(LIST_WIDTH.max, Math.round(total * 0.4))
  const shown = folded ? LIST_ICON_PX : Math.min(width, max)

  // Whatever moved the target (folding, a window resize), the panel follows it.
  useEffect(() => { panel.current?.resize(toPercent(shown, total)) }, [shown, total, column])

  if (!column) return <>{sidebar}{children}</>
  return (
    <ResizablePanelGroup
      direction="horizontal"
      className="h-auto! min-w-0 flex-1 overflow-visible!"
      style={{ '--sidebar-width': `${shown}px` } as React.CSSProperties}
    >
      <ResizablePanel
        ref={panel}
        id="list" order={1}
        defaultSize={toPercent(shown, total)}
        minSize={toPercent(folded ? LIST_ICON_PX : Math.min(LIST_WIDTH.min, max), total)}
        maxSize={toPercent(folded ? LIST_ICON_PX : max, total)}
        onResize={size => { if (!folded) setWidth(clampWidth({ ...LIST_WIDTH, max }, toPx(size, total))) }}
        className="overflow-visible!"
      >
        {sidebar}
      </ResizablePanel>
      <ResizableHandle
        disabled={folded}
        aria-label="Resize the agent list"
        title={folded ? undefined : 'Drag to resize; double-click for the default width'}
        className={`z-20 -mx-px w-0 bg-transparent after:w-2 hover:bg-border data-[resize-handle-state=drag]:bg-ring ${folded ? 'hidden' : ''}`}
        onDoubleClick={() => setWidth(resetWidth(deviceKV, LIST_WIDTH))}
        onDragging={dragging => { if (!dragging) setWidth(w => saveWidth(deviceKV, LIST_WIDTH, w)) }}
      />
      {/* Visible overflow keeps overlays usable. Let the panel shrink below the content’s intrinsic width. */}
      <ResizablePanel id="page" order={2} defaultSize={100 - toPercent(shown, total)} className="flex min-w-0 overflow-visible!">
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
