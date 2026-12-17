// A bot's canvas for a component: what is held, whether it shows, and the first read.
// Updates come on the chat socket (useChatThread publishes them); this reads once when a pane opens,
// so a canvas set before the page was opened is there without waiting for a frame.

import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import { canvasStore } from './store.ts'
import { phoneLayer, type Layer } from './phone.ts'
import { hasNew, type Snap } from './sheet.ts'
import { isEmbed } from '../embed.ts'

export function useCanvas(bot: string | null): { canvas: CanvasState | undefined; visible: boolean; closed: boolean; held: boolean; reopen: () => void; layer: Layer; snap: Snap; isNew: boolean; setSnap: (s: Snap) => void; close: () => void; showChat: () => void; showCanvas: () => void } {
  useSyncExternalStore(canvasStore.subscribe, canvasStore.version, canvasStore.version)
  useEffect(() => {
    // A bot on another computer has no canvas here (its pane would need that host's daemon).
    if (!bot || bot.includes('@') || canvasStore.get(bot)) return
    let gone = false
    api.canvas(bot).then(r => { if (!gone) canvasStore.publish(bot, r.canvas) }).catch(() => { /* the socket's first frame is the other way in */ })
    return () => { gone = true }
  }, [bot])
  const canvas = bot ? canvasStore.get(bot) : undefined
  // Never inside a canvas's own frame: a canvas in a canvas.
  const visible = !!bot && !(typeof location !== 'undefined' && isEmbed(location.search)) && canvasStore.visible(bot)
  const memo = bot ? canvasStore.sheet(bot) : undefined
  return {
    canvas,
    snap: memo?.snap ?? 'half',
    isNew: !!canvas && hasNew(memo, canvas.rev),
    setSnap: (s: Snap) => { if (bot) canvasStore.setSheet(bot, s) },
    visible,
    closed: !!bot && !(typeof location !== 'undefined' && isEmbed(location.search)) && canvasStore.closed(bot),
    held: !!bot && !(typeof location !== 'undefined' && isEmbed(location.search)) && canvasStore.held(bot),
    reopen: () => { if (bot) canvasStore.reopen(bot) },
    layer: bot && canvas ? phoneLayer(visible, canvas.rev, canvasStore.chatRev(bot)) : 'none',
    close: () => { if (bot) canvasStore.close(bot) },
    showChat: () => { if (bot) canvasStore.showChat(bot) },
    showCanvas: () => { if (bot) canvasStore.showCanvas(bot) },
  }
}
