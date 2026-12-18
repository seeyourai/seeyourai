// The canvas header's live part: the clock (so the age ticks) and Refresh (one message to the bot on the
// canvas's own thread, by the chat's own send route). The rules are in fresh.ts.

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import { AGE_TICK_MS, REFRESH_WAIT_MS, refreshMessage, refreshPhase, type Asked, type RefreshPhase } from './fresh.ts'

/** The time, re-read every AGE_TICK_MS while the pane is open (and `extra` ms steps while waiting are covered by the tick). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), AGE_TICK_MS)
    return () => clearInterval(t)
  }, [])
  return now
}

export interface Refresh { phase: RefreshPhase; failed: boolean; ask: () => void }

export function useRefresh(bot: string, thread: string, canvas: CanvasState, now: number): Refresh {
  const [asked, setAsked] = useState<Asked | null>(null)
  const [failed, setFailed] = useState(false)
  const [, bump] = useState(0)
  // The wait ends on its own clock, not only on the next tick.
  useEffect(() => {
    if (!asked) return
    const t = setTimeout(() => bump(n => n + 1), Math.max(0, asked.at + REFRESH_WAIT_MS - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [asked])
  const phase = refreshPhase(asked, canvas.rev, Math.max(now, Date.now()))
  return {
    phase,
    failed,
    ask: () => {
      if (phase === 'updating') return
      setFailed(false)
      setAsked({ at: Date.now(), rev: canvas.rev })
      api.chatSend(bot, thread, refreshMessage(canvas.title), undefined, 'canvas refresh').catch(() => { setAsked(null); setFailed(true) })
    },
  }
}
