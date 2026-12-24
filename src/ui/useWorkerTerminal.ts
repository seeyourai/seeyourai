// One terminal on a worker as a page has it (docs/WORKERS.md#a-terminal-on-a-worker): asked for, open, refused, or ended with why.
// Used by the shell's page (views/WorkerTerminalPage.tsx) and a Steward's Terminal view (components/StewardTerminal.tsx).

import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, workerTerminalSocketUrl } from './api.ts'
import { TERMINAL_LEFT, TERMINAL_LIMITS, type TerminalKind } from '../workers/view.ts'
import type { TerminalSource } from './components/FullTerminal.tsx'

export type WorkerTerminalPhase = { at: 'before'; ended?: string } | { at: 'opening' } | { at: 'open'; session: string; key: string } | { at: 'refused'; text: string; reason?: string }

export function useWorkerTerminal(name: string, kind: TerminalKind): {
  phase: WorkerTerminalPhase
  start: () => Promise<void>
  /** End the one that is there (from any page), then ask again. */
  endOther: () => Promise<void>
  /** Where the open one connects; the words are the page's. */
  link: Pick<TerminalSource, 'url'> & { own: NonNullable<TerminalSource['own']> }
} {
  const [phase, setPhase] = useState<WorkerTerminalPhase>({ at: 'before' })
  // Left while the worker was still answering: what it opened is ended, not left waiting for a page.
  const [gone] = useState(() => ({ left: false }))
  useEffect(() => { gone.left = false; return () => { gone.left = true } }, [gone])
  // The key lives here and nowhere else, so only this page as it is now can come back to the terminal: a reload has lost it.
  const { session, key } = phase.at === 'open' ? phase : { session: '', key: '' }
  const link = useMemo(() => ({
    url: () => workerTerminalSocketUrl(name, session),
    own: { key, leaveCode: TERMINAL_LEFT, resumeMs: TERMINAL_LIMITS.awayMs, onEnded: (why: string) => setPhase({ at: 'before', ended: why }) },
  }), [name, session, key])
  const start = async () => {
    setPhase({ at: 'opening' })
    try {
      const r = await api.workerTerminal(name, kind)
      if (gone.left) { void api.workerTerminalEnd(name).catch(() => {}); return }
      setPhase({ at: 'open', session: r.session, key: r.key })
    } catch (e) {
      setPhase({ at: 'refused', text: e instanceof Error ? e.message : String(e), ...(e instanceof ApiError && e.reason ? { reason: e.reason } : {}) })
    }
  }
  const endOther = async () => {
    await api.workerTerminalEnd(name).catch(() => { /* it had ended */ })
    await start()
  }
  return { phase, start, endOther, link }
}
