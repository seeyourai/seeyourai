// "Model tiers" on the AI setup: five names for how capable a model a job needs, each with one line on what it is
// good at. The lines are the owner's to edit and are kept once per install (commands/model-tier-routes.ts). An empty
// line puts its default back. The model each tier means is in lib/jobs/model-tiers.ts.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { MAX_TIER_NOTE, type Tier, type TierInfo } from '../../lib/jobs/model-tiers.ts'
import { ErrorBox } from './basics.tsx'

function TierRow({ tier, onSave }: { tier: TierInfo; onSave: (note: string) => void }) {
  const [text, setText] = useState(tier.note)
  const models = Object.values(tier.models)
  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-t border-border py-2" data-testid={`tier-${tier.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-sm font-medium">{tier.name}</span>
        {models.length > 0 && <Badge variant="outline">{models.join(' · ')}</Badge>}
      </div>
      <Input value={text} maxLength={MAX_TIER_NOTE} aria-label={`${tier.name}: what it is good at`} placeholder={tier.defaultNote}
        onChange={e => setText(e.target.value)} onBlur={() => text.trim() !== tier.note && onSave(text)} />
    </div>
  )
}

export function ModelTiers() {
  const poll = usePoll(api.modelTiers, 60_000)
  const [error, setError] = useState<string | null>(null)
  if (!poll.data) return poll.error ? <ErrorBox error={poll.error} /> : null
  const save = async (id: Tier, note: string) => {
    setError(null)
    try { await api.setModelTiers({ [id]: note.trim() || null }) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { poll.reload() }
  }
  return (
    <div className="mt-3 flex min-w-0 flex-col" data-testid="model-tiers">
      <h3 className="text-[11px] font-semibold tracking-[.09em] text-faint uppercase">Model tiers</h3>
      <p className="mb-1 text-xs text-muted-foreground">Ask a job for a tier, or for one model. Each line says what that tier is for.</p>
      {poll.data.tiers.map(t => <TierRow key={`${t.id}:${t.note}`} tier={t} onSave={n => save(t.id, n)} />)}
      {error && <ErrorBox error={error} />}
    </div>
  )
}
