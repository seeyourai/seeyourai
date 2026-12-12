// "Lead bot" in a bot's Settings: make this bot your main one, or stop it being (lib/bot/lead-bot.ts,
// commands/bot-lead.ts). One at most on an install, so making this one the lead replaces another. The lead is
// pinned first on the dashboard with a star; it is never a gate, every bot can still be talked to directly.
// One decision, one button. The lead alone also shows the full-scope switch: the owner letting it ASK to change
// every bot's model, effort and restart (commands/fleet-change.ts); each change still waits for their OK, and
// only a signed-in session may turn it on (commands/bot-lead.ts).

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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/** What the confirmation says changes: who becomes the lead, and who stops. */
export const leadChangeText = (name: string, current: string | null): string =>
  `${name} becomes your lead. ${current ? `${current} stops being the lead.` : 'There is no lead now.'}`

export function BotLeadField({ bot }: { bot: string }) {
  const bots = useBots()
  const label = useBotLabel(bot, bot)
  const list = bots.data?.bots ?? []
  const mine = list.find(b => b.bot === bot && !b.remote)
  const lead = isLead(mine ?? {})
  const other = list.find(b => isLead(b) && b.bot !== bot)
  const otherLabel = useBotLabel(other?.bot ?? '', other?.bot)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const full = lead && !!mine?.leadFullScope
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await f(); bots.reload() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const set = (on: boolean) => run(() => api.setLead(bot, on))

  return (
    <Section title="Lead agent" className="mb-4" testid="bot-lead-field" note="your main agent">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="m-0 min-w-0 flex-1 basis-56 text-sm" data-testid="bot-lead-state">
            {lead
              ? <><StarIcon className="mr-1 inline size-4 align-text-bottom text-warn" fill="currentColor" aria-hidden />This is your lead.</>
              : other ? `${otherLabel} is your lead agent now. Making ${label} the lead replaces it.` : 'No lead agent yet.'}
          </p>
          {lead
            ? <Button type="button" variant="outline" disabled={busy} onClick={() => void set(false)} data-testid="bot-lead-stop">{busy ? 'Saving…' : 'Stop'}</Button>
            : <Button type="button" disabled={busy || !mine} onClick={() => setAsking(true)} data-testid="bot-lead-make">{busy ? 'Saving…' : 'Make lead'}</Button>}
        </div>
        <p className="m-0 text-xs text-muted-foreground">The agent that knows you best: pinned first, with a star. You can still talk to any agent directly.</p>
        {lead && (
          <div className="flex flex-col gap-1.5 border-t border-border pt-3" data-testid="bot-lead-scope">
            <div className="flex items-center gap-2.5">
              <Switch id="lead-full-scope" checked={full} disabled={busy} onCheckedChange={on => void run(() => api.setLeadFullScope(bot, on))} />
              <Label htmlFor="lead-full-scope" className="text-sm font-normal">Let your lead agent change settings for all agents</Label>
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              Model, effort and restart, for every agent on this computer. Each change waits for your OK. Never permissions, sign-in, removing agents or other computers.
            </p>
          </div>
        )}
        {err && <ErrorBox error={err} />}
      </Card>
      <Dialog open={asking} onOpenChange={o => { if (!busy) setAsking(o) }}>
        <DialogContent data-testid="bot-lead-confirm">
          <DialogHeader>
            <DialogTitle>Make {label} your lead?</DialogTitle>
            <DialogDescription>{leadChangeText(label, other ? otherLabel : null)}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button disabled={busy} onClick={() => void set(true).then(() => setAsking(false))} data-testid="bot-lead-confirm-yes">{busy ? 'Saving…' : 'Make lead'}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  )
}
