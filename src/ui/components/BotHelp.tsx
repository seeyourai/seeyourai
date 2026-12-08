// The help banner above a broken bot's tabs: what is wrong, in plain words (lib/bot/bot-trouble.ts
// writes them), and one button that helps: Restart, or Start for a stopped bot. A bot that is
// fine has none.

import { useState } from 'react'
import { api, type BotState } from '../api.ts'
import { troubleWords, type BotTrouble } from '../../lib/bot/bot-trouble.ts'
import { ErrorBox } from './basics.tsx'
import { useBotLabel } from '../useBotLabel.ts'
import { Command, Link } from './bot-parts.tsx'

/** "3:14 AM" today, "Tue 3:14 AM" before. */
export function readerTime(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

/** A person has to do something on its screen first. */
const ON_SCREEN = new Set<BotTrouble['kind']>(['login', 'stuck'])

export function BotHelp({ s, trouble: t, reload }: { s: BotState; trouble: BotTrouble; reload: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const w = troubleWords(useBotLabel(s.bot), t, iso => readerTime(iso))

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

  return (
    <div className={`card bot-help${t.kind === 'stopped' ? ' calm' : ''}`} role="status" data-testid="bot-help" data-kind={t.kind}>
      <div className="bot-help-head">
        <span className={`tag ${t.kind === 'stopped' ? '' : 'err'}`}>{t.kind === 'stopped' ? 'stopped' : 'needs you'}</span>
        <b className="bot-help-title">{w.title}</b>
      </div>
      {w.lines.map(l => <p key={l} className="small wrap bot-help-line">{l}</p>)}
      {/* What to run, when there is no screen of its own to do it on (Claude Code not installed). */}
      {t.fix?.command && !ON_SCREEN.has(t.kind) && <Command>{t.fix.command}</Command>}
      <div className="bot-help-actions">
        <button className="btn" disabled={busy} onClick={help}>{busy ? (t.action === 'start' ? 'Starting…' : 'Restarting…') : w.button}</button>
        {ON_SCREEN.has(t.kind) && <Link className="btn ghost" to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link>}
      </div>
      {said && <p className="small muted bot-help-line">{said}</p>}
      {err && <div className="mt-2.5"><ErrorBox error={err} /></div>}
    </div>
  )
}
