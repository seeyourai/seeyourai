// "Claude Code channels" on Computers (and in setup): whether Claude Code lets messages reach
// agents on this computer, and how ALL agents here get them. One setting for the computer;
// an agent that sets BOT_DELIVERY itself keeps its own. (commands/channels-check-routes.ts)

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Item, ItemContent } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import type { ChannelsCheckState } from '../../lib/channels/channels-check.ts'
import { ErrorBox } from './basics.tsx'

const CHOICES = [
  ['auto', 'Auto'],
  ['channels', 'Channels'],
  ['typed', 'Typed'],
] as const
const HELP: Record<string, string> = {
  auto: 'Channels where Claude Code allows them, typed into the session where it does not.',
  channels: 'Always channels. Messages are lost where Claude Code has them turned off.',
  typed: 'Always typed into the agent session. Works everywhere.',
}

export function ChannelsCheckCard({ state, busy, error, onSet, onCheck }: { state: ChannelsCheckState; busy: boolean; error?: string | null; onSet: (d: 'auto' | 'channels' | 'typed') => void; onCheck: () => void }) {
  const tone = state.check?.state === 'allowed' ? 'text-ok' : state.check?.state === 'off' ? 'text-warn' : 'text-muted-foreground'
  return (
    <Item className="flex-wrap" variant="outline" data-testid="channels-check">
      <ItemContent className="min-w-0 basis-60">
        <span className="text-sm font-medium">Claude Code channels</span>
        <span className={cn('text-xs', tone)} data-testid="channels-status">{state.running ? 'Checking…' : state.text}</span>
        <span className="text-xs text-muted-foreground mt-1">All agents on this computer: {HELP[state.delivery]}</span>
        {state.check?.state === 'off' && state.delivery === 'auto' && <span className="text-xs text-muted-foreground">Agents start typed from the first launch; nothing to fix.</span>}
        {error && <ErrorBox error={error} />}
      </ItemContent>
      {state.isOwner && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1" role="group" aria-label="All agents on this computer">
            {CHOICES.map(([id, label]) => (
              <Button key={id} size="sm" className="min-h-11" variant={state.delivery === id ? 'default' : 'outline'} aria-pressed={state.delivery === id} disabled={busy} onClick={() => state.delivery !== id && onSet(id)}>{label}</Button>
            ))}
          </div>
          <Button variant="outline" className="min-h-11" disabled={busy || state.running} onClick={onCheck}>{state.running ? 'Checking…' : 'Check again'}</Button>
        </div>
      )}
    </Item>
  )
}

export function ChannelsCheck() {
  const poll = usePoll(api.channelsCheck, 20_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = poll.data?.running
  useEffect(() => {
    if (!running) return
    const t = setInterval(poll.reload, 1500)
    return () => clearInterval(t)
  }, [running, poll.reload])
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await f() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { poll.reload(); setBusy(false) }
  }
  if (!poll.data) return poll.error ? <ErrorBox error={poll.error} /> : null
  return <ChannelsCheckCard state={poll.data} busy={busy} error={error} onSet={d => act(() => api.setChannelsDelivery(d))} onCheck={() => act(() => api.runChannelsCheck())} />
}
