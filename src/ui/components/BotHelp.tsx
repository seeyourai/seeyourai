// The help banner above a broken bot's tabs: what is wrong, in plain words (session/trouble-words.ts
// writes them), and one button that helps: Restart, or Start for a stopped bot. A bot that is
// fine has none. Stuck on a permission prompt the chat shows as a card, the button goes to that
// card instead (a restart would only throw the question away), and the terminal is the other way.

import { useState } from 'react'
import { api, type BotState } from '../api.ts'
import { type BotTrouble, promptWords, troubleWords } from '../../session/view.ts'
import { navigate, usePoll } from '../hooks.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { displayText } from '../../lib/core/permission-text.ts'
import { PROMPTS_ID } from './PermissionPrompts.tsx'
import type { BotPermissions } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { useBotLabel } from '../useBotLabel.ts'
import { Command, Link } from './bot-parts.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { cn } from 'cn'

/** "3:14 AM" today, "Tue 3:14 AM" before. */
export function readerTime(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

/** A person has to do something on its screen first. */
const ON_SCREEN = new Set<BotTrouble['kind']>(['login', 'stuck', 'input-box'])

/** Bring the prompt card into view: on the chat when it is there, else open the chat first and look again as it draws. */
export function goToPromptCard(bot: string): void {
  const find = () => document.getElementById(PROMPTS_ID)
  const show = (el: HTMLElement) => { el.scrollIntoView({ block: 'end', behavior: 'smooth' }); el.querySelector<HTMLElement>('[data-testid="permission-card"]')?.focus({ preventScroll: true }) }
  const here = find()
  if (here) return show(here)
  navigate(botTabHref(bot, 'chat'))
  let tries = 0
  const again = () => { const el = find(); if (el) show(el); else if (++tries < 20) setTimeout(again, 150) }
  setTimeout(again, 50)
}

export function BotHelp({ s, trouble: t, reload, prompts: given }: {
  s: BotState
  trouble: BotTrouble
  reload: () => Promise<unknown>
  /** The prompts waiting as cards (tests and the media scene); default: read while it is stuck. */
  prompts?: BotPermissions | null
}) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const label = useBotLabel(s.bot)
  // Stuck on a question: is it a prompt the chat shows as a card? Only then, and only while stuck, is it asked.
  const read = usePoll<BotPermissions>(() => api.permissions(s.bot), 10_000, [s.bot], t.kind === 'stuck' && given === undefined)
  const perms = given !== undefined ? given : read.data
  const cards = perms?.available && perms.pending.length ? { tool: displayText(perms.pending[0]!.tool), count: perms.pending.length } : null
  const asks = promptWords(t, cards)
  const w = asks ?? troubleWords(label, t, iso => readerTime(iso))

  const help = async () => {
    setBusy(true); setErr(null); setSaid(null)
    try {
      if (t.action === 'start') {
        const r = await api.botAction(s.bot, 'start')
        setSaid(r.pending ? 'Starting it. This can take a minute.' : 'Started. It is getting ready.')
      } else {
        await api.restartBot(s.bot)
        setSaid('Restarted. It is getting ready.')
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); void reload() }
  }

  // A prompt the chat shows as a card: one compact strip, so the chat and the card keep their room.
  if (asks) {
    return (
      <Card className="gap-0 border border-destructive/45 bg-destructive/7 px-4 py-3" role="status" data-testid="bot-help" data-kind={t.kind}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-64 flex-wrap items-baseline gap-x-2">
            <Badge variant="destructive" className="bot-tag">needs you</Badge>
            <b>{w.title}</b>
            <span className="small text-dim">{w.lines.join(' ')}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => goToPromptCard(s.bot)} data-testid="go-to-prompt">{w.button}</Button>
            <Button asChild variant="outline"><Link to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link></Button>
          </div>
        </div>
      </Card>
    )
  }

  return (
    <Card className={cn('gap-0 p-4', t.kind === 'usage-limit' ? 'border border-warn/45 bg-warn/7' : t.kind === 'stopped' ? '' : 'border border-destructive/45 bg-destructive/7')} role="status" data-testid="bot-help" data-kind={t.kind}>
      <div className="mb-1 flex flex-wrap items-baseline gap-2">
        <Badge variant={t.kind === 'stopped' ? 'outline' : t.kind === 'usage-limit' ? 'warn' : 'destructive'} className="bot-tag">{t.kind === 'stopped' ? 'stopped' : t.kind === 'usage-limit' ? 'plan limit' : 'needs you'}</Badge>
        <b className="text-lg">{w.title}</b>
      </div>
      {w.lines.map(l => <p key={l} className="small wrap mt-1.5 mb-0 leading-[1.45]">{l}</p>)}
      {/* What to run, when there is no screen of its own to do it on (Claude Code not installed). */}
      {t.fix?.command && !ON_SCREEN.has(t.kind) && <Command>{t.fix.command}</Command>}
      <div className="mt-3 flex flex-wrap gap-2">
        {t.action === 'usage'
          ? <Button asChild variant="outline"><Link to="/usage">{w.button}</Link></Button>
          : <Button disabled={busy} onClick={help}>{busy ? (t.action === 'start' ? 'Starting…' : 'Restarting…') : w.button}</Button>}
        {ON_SCREEN.has(t.kind) && <Button asChild variant="outline"><Link to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link></Button>}
      </div>
      {said && <p className="small muted mt-1.5 mb-0 leading-[1.45]">{said}</p>}
      {err && <div className="mt-2.5"><ErrorBox error={err} /></div>}
    </Card>
  )
}
