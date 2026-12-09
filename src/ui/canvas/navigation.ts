import { useEffect } from 'react'
import { isCanvasView, type CanvasView } from '../../lib/channels/canvas-navigation.ts'
import { boardViewHref, botTabHref, BOT_TABS } from '../bot-tabs.ts'
import { isEmbed } from '../embed.ts'
import { navigate, usePathname } from '../hooks.ts'

const OPEN_VIEW = 'sya:canvas-open-view'

export function canvasViewHref(bot: string, view: CanvasView): string {
  if (view === 'board-timeline') return boardViewHref(bot, 'timeline')
  return botTabHref(bot, view)
}

export function canvasViewLabel(view: CanvasView): string {
  return view === 'board-timeline' ? 'Board timeline' : BOT_TABS.find(tab => tab.id === view)!.label
}

/** Agent moves of the screen are rare: one per bot in this many ms. It also drops the same request
 *  arriving on two sockets of one page, and a looping agent cannot keep taking the view away. */
export const NAVIGATION_GAP_MS = 5000
const lastRequest = new Map<string, number>()

/** Whether a request for `bot` at `now` (ms) goes through; records it when it does. */
export function acceptNavigation(bot: string, now: number): boolean {
  const last = lastRequest.get(bot)
  if (last !== undefined && now >= last && now - last < NAVIGATION_GAP_MS) return false
  lastRequest.set(bot, now)
  return true
}

/** True once the agent has moved this page's view since it loaded: only then is there an earlier entry of ours to go back to. */
let movedHere = false
export const canGoBackToChat = (): boolean => movedHere

export function requestCanvasView(bot: string, view: unknown, now: number = Date.now()): void {
  if (isCanvasView(view) && acceptNavigation(bot, now)) dispatchEvent(new CustomEvent(OPEN_VIEW, { detail: { bot, view } }))
}

/** What the guards in useCanvasNavigation decide: the request is for this chat, in this address, not an embed. */
export function mayNavigate(open: { bot: string | null; sender: string; path: string; here: string; embed: boolean }): boolean {
  return !!open.bot && !open.embed && open.sender === open.bot && open.path === open.here
}

/** Only mounted chats listen. Check the address as well, in case navigation has just unmounted the chat. */
export function useCanvasNavigation(bot: string | null): void {
  const path = usePathname()
  useEffect(() => {
    if (!bot) return
    const open = (event: Event) => {
      const { bot: sender, view } = (event as CustomEvent<{ bot: string; view: CanvasView }>).detail
      if (!mayNavigate({ bot, sender, path, here: location.pathname + location.search, embed: isEmbed(location.search) })) return
      movedHere = true
      navigate(canvasViewHref(bot, view), { state: { canvasView: view } })
    }
    addEventListener(OPEN_VIEW, open)
    return () => removeEventListener(OPEN_VIEW, open)
  }, [bot, path])
}
