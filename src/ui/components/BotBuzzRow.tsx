// A bot's Settings page: is Buzz on for this agent? Read-only; the one setting for the computer
// is under Computers (BuzzPanel), and this links to it.

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { buzzRowState } from '../buzz-state.ts'
import { Switch } from '@/components/ui/switch'
import { useState } from 'react'
import { Link } from './bot-parts.tsx'
import { pageOf } from '../nav.ts'

export function BotBuzzRow({ bot }: { bot: string }) {
  const poll = usePoll(api.buzz, 15_000, [bot])
  const owner = usePoll(api.workers, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const me = poll.data?.agents.find(a => a.agent === bot)
  if (!me) return null
  const isOwner = owner.data?.isOwner === true
  const setReadOthers = async (readOthers: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await api.setBuzz({ agent: bot, readOthers })
      poll.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const row = buzzRowState(me)
  return (
    <Card className="mb-4 flex-row flex-wrap items-center justify-between gap-3 p-4" data-testid="settings-buzz">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          Buzz <Badge variant={me.on ? 'ok' : 'outline'}>{me.on ? 'On' : 'Off'}</Badge>
          {row && row.text !== 'Connected' && <Badge variant={row.tone}>{row.text}</Badge>}
        </div>
        <div className="text-xs text-muted-foreground">
          {me.refusal ? `Not possible for this agent: ${me.refusal}.` : poll.data?.config.agents === 'all' ? 'On for all agents.' : 'Chosen for this computer in the Buzz setting.'}
        </div>
      </div>
      <Link to={pageOf('machines').path} className="text-sm text-brand underline-offset-4 hover:underline">Buzz setting</Link>
      {me.on && (
        <div className="flex w-full items-center justify-between gap-3 border-t border-border pt-3" data-testid="settings-buzz-read-others">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Read what others wrote</div>
            <div className="text-xs text-muted-foreground">
              When you call it in a thread, it reads the earlier messages of other people there. Only you can call it. Other people&apos;s words can influence what it does when you call it.
            </div>
            {error && <div className="text-xs text-destructive">{error}</div>}
            {!isOwner && <div className="text-xs text-muted-foreground">Only the owner can change this.</div>}
          </div>
          <Switch checked={me.readOthers} disabled={busy || !isOwner} onCheckedChange={v => void setReadOthers(v)} aria-label={`Let ${bot} read what others wrote`} data-testid="buzz-read-others-switch" />
        </div>
      )}
    </Card>
  )
}
