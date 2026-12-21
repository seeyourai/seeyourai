// "Defaults for every agent" on Computers: the settings kept once per install. An agent follows
// them unless it sets its own (its page says which; agent-settings/install-defaults-types.ts). A change
// reaches an agent at its next start. Turning permission checks off for everyone is the owner's.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Item, ItemContent } from '@/components/ui/item'
import { EFFORT_CHOICES } from '../botcmd.ts'
import { MODEL_CHOICES } from '../../harness/view.ts'
import type { InstallDefaults as Defaults } from '../../agent-settings/view.ts'
import { ErrorBox } from './basics.tsx'
import { Choice } from './BotSettings.tsx'

const MODEL_OPTIONS = [{ value: '', label: "Claude's own default" }, ...MODEL_CHOICES.map(m => ({ value: m.value, label: m.label }))]
const EFFORT_OPTIONS = [{ value: '', label: "Claude's own default" }, ...EFFORT_CHOICES.map(e => ({ value: e.value, label: e.label }))]

function Switch({ label, value, on, off, onChange, disabled }: { label: string; value: boolean | null; on: string; off: string; onChange: (v: boolean | null) => void; disabled: boolean }) {
  const choices: [boolean | null, string][] = [[null, 'Not set'], [true, on], [false, off]]
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm">{label}</span>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {choices.map(([v, t]) => <Button key={String(v)} size="sm" className="min-h-11" variant={value === v ? 'default' : 'outline'} aria-pressed={value === v} disabled={disabled} onClick={() => value !== v && onChange(v)}>{t}</Button>)}
      </div>
    </div>
  )
}

export function InstallDefaultsCard({ defaults, isOwner, creditFromClaude, busy, error, onSet }: { defaults: Defaults; isOwner: boolean; creditFromClaude: 'off' | 'partly' | null; busy: boolean; error?: string | null; onSet: (patch: Partial<Defaults>) => void }) {
  const locked = !isOwner && defaults.permissionMode === 'bypass'
  return (
    <Item className="flex-wrap items-start" variant="outline" data-testid="install-defaults">
      <ItemContent className="min-w-0 basis-full gap-3">
        <span className="text-sm font-medium">Defaults for every agent</span>
        <span className="text-xs text-muted-foreground">Set once here. Each agent follows these unless you change it for that agent only. They apply when an agent next starts.</span>
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice label="Model" value={defaults.model ?? ''} options={defaults.model && !MODEL_OPTIONS.some(o => o.value === defaults.model) ? [...MODEL_OPTIONS, { value: defaults.model, label: `${defaults.model} (current)` }] : MODEL_OPTIONS} onChange={v => onSet({ model: v || null })} />
          <Choice label="Effort" value={defaults.effort ?? ''} options={EFFORT_OPTIONS} onChange={v => onSet({ effort: v || null })} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm">Permission checks</span>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Permission checks">
              {([[null, 'Not set'], ['auto', 'Auto'], ['bypass', 'Skip all checks']] as const).map(([v, t]) => (
                <Button key={String(v)} size="sm" className="min-h-11" variant={defaults.permissionMode === v ? 'default' : 'outline'} aria-pressed={defaults.permissionMode === v}
                  disabled={busy || (v === 'bypass' && !isOwner)} onClick={() => defaults.permissionMode !== v && onSet({ permissionMode: v })}>{t}</Button>
              ))}
            </div>
            {!isOwner && <span className="text-xs text-faint">Only you, signed in as Owner, can skip all checks.</span>}
          </div>
          <Switch label="Remote Control" value={defaults.remoteControl} on="On" off="Off" disabled={busy} onChange={v => onSet({ remoteControl: v })} />
          <Switch label="Start at login" value={defaults.startAtLogin} on="On" off="Off" disabled={busy} onChange={v => onSet({ startAtLogin: v })} />
          <Switch label="Stop claude.ai skills and plugins syncing into agents" value={defaults.stopAccountSync} on="On" off="Off" disabled={busy} onChange={v => onSet({ stopAccountSync: v })} />
          <Switch label="Nightly memory pass (dreaming) for agents with a memory folder" value={defaults.dreaming} on="On" off="Off" disabled={busy} onChange={v => onSet({ dreaming: v })} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <Switch label="Credit the AI in commits and pull requests" value={defaults.creditAi} on="On" off="Off" disabled={busy || !isOwner} onChange={v => onSet({ creditAi: v })} />
            <span className="text-xs text-faint">Off: no Co-Authored-By line or session link from Claude Code agents, clones or jobs. Applies when an agent next restarts.{!isOwner && ' Only you, signed in as Owner, can change this.'}</span>
            {defaults.creditAi !== false && creditFromClaude && <span className="text-xs text-faint" data-testid="credit-from-claude">{creditFromClaude === 'off' ? "Already off in Claude Code's own settings on this computer." : "Claude Code's own settings on this computer already turn part of it off: commits or pull requests."}</span>}
          </div>
        </div>
        {locked && <span className="text-xs text-warn">Every agent without its own setting skips nearly all permission checks.</span>}
        {error && <ErrorBox error={error} />}
      </ItemContent>
    </Item>
  )
}

export function InstallDefaults() {
  const poll = usePoll(api.installDefaults, 30_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!poll.data) return poll.error ? <ErrorBox error={poll.error} /> : null
  const set = async (patch: Partial<Defaults>) => {
    setBusy(true); setError(null)
    try { await api.setInstallDefaults(patch) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { poll.reload(); setBusy(false) }
  }
  return <InstallDefaultsCard defaults={poll.data.defaults} isOwner={poll.data.isOwner} creditFromClaude={poll.data.creditFromClaude} busy={busy} error={error} onSet={set} />
}
