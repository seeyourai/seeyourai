// Pieces the New bot page and a bot's own page share.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, type BotState } from '../api.ts'
import { navigate } from '../hooks.ts'
import { BOT_STATUS, statusOfState } from '../bot-status.ts'

/** An address on another computer (`http://…`): the browser follows it, the app's own router does not. */
const elsewhere = (to: string) => /^https?:\/\//i.test(to)

/** `current`: this link is the page shown (`true`), or the page shown is under it (`'location'`). */
export function Link({ to, className, current, role, children }: { to: string; className?: string; current?: boolean | 'location'; role?: string; children: ReactNode }) {
  return (
    <a className={className ?? 'linkish'} href={to} role={role} aria-current={current === 'location' ? 'location' : current ? 'page' : undefined}
      onClick={e => { if (elsewhere(to) || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(to) }}>
      {children}
    </a>
  )
}

/** A command to run; one tap selects it. */
export const Command = ({ children }: { children: string }) => <code className="cmd">{children}</code>

/** A bot's observed state, kept current. Gone = no such bot. */
export function useBotState(bot: string | undefined, everyMs: number): { state: BotState | null; gone: boolean; error: string | null; reload: () => Promise<BotState | null> } {
  const [state, setState] = useState<BotState | null>(null)
  const [gone, setGone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = useRef(bot)
  live.current = bot
  const reload = async (): Promise<BotState | null> => {
    if (!bot) return null
    try {
      const s = await api.botState(bot)
      if (live.current === bot) { setState(s); setGone(false); setError(null) }
      return s
    } catch (e) {
      if (live.current === bot) {
        if (e instanceof ApiError && e.status === 404) setGone(true)
        else setError(e instanceof Error ? e.message : String(e))
      }
      return null
    }
  }
  useEffect(() => {
    setState(null); setGone(false); setError(null)
    let stop = false
    let t: ReturnType<typeof setTimeout>
    // One at a time: a slow answer must not pile up behind itself.
    const loop = async () => {
      await reload()
      if (!stop) t = setTimeout(loop, everyMs)
    }
    void loop()
    return () => { stop = true; clearTimeout(t); live.current = undefined }
  }, [bot, everyMs])
  return { state, gone, error, reload }
}

/** The tag: the words every page uses (bot-status.ts). A bot not made yet has no status. */
function statusTag(s: BotState['state']): { word: string; tone: string } {
  if (s === 'none') return { word: 'not there', tone: '' }
  const { word, tone } = BOT_STATUS[statusOfState(s)]
  return { word, tone: tone === 'off' ? '' : tone }
}

/** What it is doing, and what to do about it (`instead`: another way to do it). */
export function BotStatus({ s, instead }: { s: BotState; instead?: ReactNode }) {
  return (
    <div data-testid="bot-status" data-state={s.state}>
      <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
        <span className={`tag ${statusTag(s.state).tone}`} style={{ flex: 'none' }}>{statusTag(s.state).word}</span>
        <span className="small wrap">{s.detail}</span>
      </div>
      {instead}
      {!instead && (s.state === 'stuck' || s.state === 'stopped') && s.fix && (
        <div className="small muted wrap" style={{ marginTop: 8 }}>
          {s.fix.text}
          {s.fix.command && <Command>{s.fix.command}</Command>}
        </div>
      )}
      {!instead && s.state === 'stuck' && <div style={{ marginTop: 10 }}><Link className="btn ghost" to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link></div>}
    </div>
  )
}
