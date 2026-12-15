// More: which bots may notify you, one choice each, All messages by default. Kept on this computer (the
// daemon's notify-settings.json), so it holds for the phone app and for web push alike. The choice is All messages, Urgent only (just what
// the bot marks urgent) or Off. Changing it needs
// your own signed-in session; anything else says so in one line.

import { BellIcon } from 'lucide-react'
import { botLabel } from '../bot-identity.ts'
import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { NOTIFY_CHOICES } from '../notify-choice.ts'
import { api, type NotifyMode } from '../api.ts'
import { usePoll } from '../hooks.ts'

export function BotNotifyRow() {
  const { data, reload } = usePoll(() => api.notifySettings(), 60_000)
  const [error, setError] = useState<string | null>(null)
  if (!data || data.bots.length === 0) return null
  const set = (bot: string, mode: NotifyMode) => {
    setError(null)
    api.setNotifyMode(bot, mode).then(reload, e => setError(e instanceof Error ? e.message : String(e)))
  }
  return (
    <Card className="gap-0 py-0" data-testid="bot-notify">
      <Item className="rounded-none px-4 py-2.5">
        <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><BellIcon className="size-4" /></ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-normal">Agents that notify you</ItemTitle>
          <ItemDescription className="line-clamp-none text-sm" role={error ? 'alert' : undefined}>
            {error ?? 'Pick what each agent may notify you about, on every device. Urgent only lets through just what the agent marks urgent.'}
          </ItemDescription>
        </ItemContent>
      </Item>
      {data.bots.map(({ bot, mode }) => (
        <div key={bot}>
          <ItemSeparator className="my-0" />
          <Item className="min-h-11 rounded-none px-4 py-2" data-testid="bot-notify-item" data-bot={bot} data-mode={mode}>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="text-sm font-normal" title={botLabel(bot) !== bot ? bot : undefined}>{botLabel(bot)}</ItemTitle>
            </ItemContent>
            <Select value={mode} onValueChange={m => set(bot, m as NotifyMode)}>
              <SelectTrigger size="sm" className="w-[9.5rem] shrink-0" data-testid="bot-notify-choice" aria-label={`Notifications from ${botLabel(bot)}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {NOTIFY_CHOICES.map(c => <SelectItem key={c.mode} value={c.mode}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Item>
        </div>
      ))}
    </Card>
  )
}
