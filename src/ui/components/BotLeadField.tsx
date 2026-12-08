// "Lead bot" in a bot's Settings: make this bot your main one, or stop it being (lib/bot/lead-bot.ts,
// commands/bot-lead.ts). One at most on an install, so making this one the lead replaces another. The lead is
// pinned first on the dashboard with a star; it is never a gate, every bot can still be talked to directly.
// One decision, one button.

import { useState } from 'react'
import { StarIcon } from 'lucide-react'
import { api } from '../api.ts'
import { isLead } from '../bot-list.ts'
import { useBots } from '../useBotList.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export function BotLeadField({ bot }: { bot: string }) {
  const bots = useBots()
  const label = useBotLabel(bot, bot)
  const list = bots.data?.bots ?? []
  const mine = list.find(b => b.bot === bot && !b.remote)
  const lead = isLead(mine ?? {})
  const other = list.find(b => isLead(b) && b.bot !== bot)
  const otherLabel = useBotLabel(other?.bot ?? '', other?.bot)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const set = async (on: boolean) => {
    setBusy(true); setErr(null)
    try { await api.setLead(bot, on); bots.reload() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return (
    <Section title="Lead bot" className="mb-4" testid="bot-lead-field" note="your main bot">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="m-0 min-w-0 flex-1 basis-56 text-sm" data-testid="bot-lead-state">
            {lead
              ? <><StarIcon className="mr-1 inline size-4 align-text-bottom text-warn" fill="currentColor" aria-hidden />This is your lead bot.</>
              : other ? `${otherLabel} is your lead bot now. Making ${label} the lead replaces it.` : 'No lead bot yet.'}
          </p>
          {lead
            ? <Button type="button" variant="outline" disabled={busy} onClick={() => void set(false)} data-testid="bot-lead-stop">{busy ? 'Saving…' : 'Stop'}</Button>
            : <Button type="button" disabled={busy || !mine} onClick={() => void set(true)} data-testid="bot-lead-make">{busy ? 'Saving…' : 'Make this your lead bot'}</Button>}
        </div>
        <p className="m-0 text-xs text-muted-foreground">The bot that knows you best: pinned first, with a star. You can still talk to any bot directly.</p>
        {err && <ErrorBox error={err} />}
      </Card>
    </Section>
  )
}
