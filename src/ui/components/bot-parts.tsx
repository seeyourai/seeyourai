// Pieces the New bot page and a bot's own page share.

import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode, type Ref } from 'react'
import { api, ApiError, type BotState } from '../api.ts'
import { navigate } from '../hooks.ts'
import { BOT_STATUS, statusOfState } from '../bot-status.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'

/** An address on another computer (`http://…`): the browser follows it, the app's own router does not. */
const elsewhere = (to: string) => /^https?:\/\//i.test(to)

/**
 * `current`: this link is the page shown (`true`), or the page shown is under it (`'location'`).
 * `state`: kept on the history entry (hooks.ts navigate).
 * Other anchor props are passed on, so a Radix part can render it (`<DropdownMenuItem asChild><Link …/>`).
 */
export function Link({ to, className, current, role, children, onClick, state, ...rest }: { to: string; className?: string; current?: boolean | 'location'; role?: string; state?: object; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'className' | 'role' | 'children'> & { ref?: Ref<HTMLAnchorElement> }) {
  return (
    <a {...rest} className={className ?? 'linkish'} href={to} role={role} aria-current={current === 'location' ? 'location' : current ? 'page' : undefined}
      onClick={e => { onClick?.(e); if (e.defaultPrevented || elsewhere(to) || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(to, state ? { state } : {}) }}>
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
function statusTag(s: BotState['state'], stuck?: string, disabled?: boolean): { word: string; tone: 'ok' | 'destructive' | 'warn' | 'outline' } {
  if (s === 'none') return { word: 'not there', tone: 'outline' }
  if (disabled) return { word: BOT_STATUS.disabled.word, tone: 'outline' }
  const { word, tone } = BOT_STATUS[statusOfState(s, stuck)]
  return { word, tone: tone === 'off' ? 'outline' : tone === 'err' ? 'destructive' : tone }
}

/** What it is doing, and what to do about it (`instead`: another way to do it). */
export function BotStatus({ s, instead }: { s: BotState; instead?: ReactNode }) {
  const tag = statusTag(s.state, s.stuck, s.disabled)
  return (
    <div data-testid="bot-status" data-state={s.state}>
      <div className="row gap-x-2 items-baseline flex-wrap">
        <Badge variant={tag.tone} className="bot-tag">{tag.word}</Badge>
        <span className="small wrap bot-detail">{s.detail}</span>
      </div>
      {instead}
      {!instead && (s.state === 'stuck' || s.state === 'stopped') && s.fix && (
        <div className="small muted wrap mt-2">
          {s.fix.text}
          {s.fix.command && <Command>{s.fix.command}</Command>}
        </div>
      )}
      {!instead && s.state === 'stuck' && <div className="mt-2.5"><Button asChild variant="outline">{s.stuck === 'usage-limit'
        ? <Link to="/usage">View usage</Link>
        : <Link to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link>}</Button></div>}
    </div>
  )
}
