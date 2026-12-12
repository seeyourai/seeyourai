// The live instances of an agent (commands/instances.ts): copies of it started for one task each, with their age,
// their card, a box to type to one, and End (the owner's). Nothing is drawn when there are none.

import { useState } from 'react'
import { api, type InstanceBrief } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { instanceAge } from '../../lib/jobs/instance-age.ts'
import { taskHref } from '../bot-tabs.ts'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { Input } from './ui/input.tsx'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'

function Row({ bot, i, now, isOwner, onChanged }: { bot: string; i: InstanceBrief; now: number; isOwner: boolean; onChanged: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await fn(); onChanged() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <li className="flex flex-col gap-2 border-t border-border/60 py-3 first:border-t-0 first:pt-0 last:pb-0" data-testid="instance-row">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-mono text-xs font-medium" data-testid="instance-id">{i.id}</span>
            <span className="text-xs text-muted-foreground">{instanceAge(i, now)} old</span>
            <span className="text-xs text-muted-foreground" data-testid="instance-where">on {i.on ?? 'this computer'}</span>
            {i.card && <Link to={taskHref(bot, i.card)} className="text-xs">card {i.card}</Link>}
          </div>
          <p className="m-0 mt-0.5 text-sm [overflow-wrap:anywhere]" data-testid="instance-task">{i.task}</p>
          <p className="m-0 mt-0.5 font-mono text-xs text-faint [overflow-wrap:anywhere]">{i.address}</p>
        </div>
        {isOwner && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.endInstance(i.id))} aria-label={`End instance ${i.id}`}>End</Button>}
      </div>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const t = text.trim(); if (t) void run(async () => { await api.sayToInstance(bot, i.thread, t); setText('') }) }}>
        <Input value={text} onChange={e => setText(e.target.value)} placeholder="Type to this instance" aria-label={`Message to instance ${i.id}`} className="h-8 min-w-0 flex-1 text-sm" />
        <Button size="sm" type="submit" disabled={busy || !text.trim()}>Send</Button>
      </form>
      {error && <ErrorBox error={error} />}
    </li>
  )
}

export function BotInstances({ bot }: { bot: string }) {
  const q = usePoll(() => api.instances(bot), 5000, [bot])
  const [open, setOpen] = useState(false)
  const list = q.data?.instances ?? []
  if (!list.length) return null
  // One line while closed, so the chat is not pushed down on a phone; the rows open on a tap.
  return (
    <Card size="sm" className="mb-3 gap-2 px-4 py-2" data-testid="bot-instances">
      <button type="button" className="flex w-full items-center justify-between gap-2 rounded-sm border-0 bg-transparent p-0 text-left text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-expanded={open} onClick={() => setOpen(v => !v)} data-testid="instances-toggle">
        <span className="min-w-0 truncate"><span className="font-medium">{list.length} {list.length === 1 ? 'instance' : 'instances'} running</span> <span className="text-xs text-muted-foreground">{list.map(i => i.id).join(', ')}</span></span>
        <span className="shrink-0 text-xs text-muted-foreground">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <ul className="m-0 flex list-none flex-col p-0">
          {list.map(i => <Row key={i.id} bot={bot} i={i} now={q.data!.now} isOwner={q.data!.isOwner} onChanged={q.reload} />)}
        </ul>
      )}
    </Card>
  )
}
