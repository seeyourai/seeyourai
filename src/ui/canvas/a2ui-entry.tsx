// The A2UI renderer, as a bundle of its own (/canvas.js, built like /buddy.js): the page imports
// it the first time a canvas holds A2UI, so the dashboard's main bundle carries none of it.
//
// It draws into an element it is given, with its own React root, and keeps the message
// processor between updates: while the canvas has not been replaced (same epoch) and only grew,
// just the new messages are fed in, so a tab or a scroll position survives an update.

import { createRoot, type Root } from 'react-dom/client'
import { A2uiSurface } from '@a2ui/react'
import { MessageProcessor } from '@a2ui/web_core'
import { useEffect, useState } from 'react'
import { TapContext, canvasCatalog, type TapState } from './a2ui-catalog.tsx'

/** What a tap on a Button reports (A2UI's action). */
export interface A2uiAction {
  name: string
  surfaceId: string
  sourceComponentId: string
  timestamp?: string
  context?: Record<string, unknown>
}

export interface A2uiHost {
  /** Draw `messages` (the whole stored list). `epoch` changes when the content was replaced. Throws if they cannot be drawn. */
  update(messages: unknown[], epoch: number): void
  /** After a tap: every Button off, and the one with this id shown as pressed. Null puts them back. */
  setPending(componentId: string | null): void
  dispose(): void
}

type Proc = InstanceType<typeof MessageProcessor<any>>

function Surfaces({ processor }: { processor: Proc }) {
  const read = () => Array.from(processor.model.surfacesMap.values())
  const [surfaces, setSurfaces] = useState(read)
  useEffect(() => {
    const sync = () => setSurfaces(read())
    sync()
    const a = processor.onSurfaceCreated(sync)
    const b = processor.onSurfaceDeleted(sync)
    return () => { a.unsubscribe(); b.unsubscribe() }
  }, [processor])
  return <>{surfaces.map(s => <A2uiSurface key={s.id} surface={s as any} />)}</>
}

export function mountA2ui(el: HTMLElement, onAction: (a: A2uiAction) => void): A2uiHost {
  const root: Root = createRoot(el)
  const catalog = canvasCatalog()
  let proc: Proc | null = null
  let epoch = -1
  let fed = 0
  let tap: TapState = { busy: false, pressed: null }
  const draw = () => { if (proc) root.render(<TapContext.Provider value={tap}><Surfaces processor={proc} /></TapContext.Provider>) }
  return {
    update(messages, nextEpoch) {
      if (!proc || nextEpoch !== epoch || messages.length < fed) {
        proc = new MessageProcessor<any>([catalog], a => onAction(a as A2uiAction)) as Proc
        epoch = nextEpoch
        fed = 0
      }
      const fresh = messages.slice(fed)
      try {
        proc.processMessages(fresh as any)
      } catch (e) {
        // Start over next time rather than keep a half-fed processor.
        proc = null
        throw e
      }
      fed = messages.length
      draw()
    },
    setPending(componentId) {
      tap = componentId === null ? { busy: false, pressed: null } : { busy: true, pressed: componentId }
      draw()
    },
    // After the caller's own render: unmounting a root while React is rendering is refused.
    dispose() { queueMicrotask(() => root.unmount()) },
  }
}
