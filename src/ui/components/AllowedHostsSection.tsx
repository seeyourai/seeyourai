// Computers: "Allowed hosts for jobs", the install-wide list of hosts any agent may ask a job to reach
// (GET/POST /api/jobs/allowed-hosts). Empty until the owner adds one. Only an Owner session changes it;
// anyone else reads the list. The server refuses a name it will not allow, and its reason is shown as is.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { withHost, withoutHost } from '../allowed-hosts.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Section } from './Section.tsx'
import { Empty, ErrorBox } from './basics.tsx'

export function AllowedHostsSection({ isOwner }: { isOwner: boolean }) {
  const state = usePoll(api.allowedJobHosts, 60_000)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hosts = state.data?.hosts ?? []
  const save = async (next: string[]): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await api.setAllowedJobHosts(next); return true }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
    finally { state.reload(); setBusy(false) }
  }
  const add = async () => { if (await save(withHost(hosts, name))) setName('') }
  return (
    <Section title="Allowed hosts for jobs" note={state.data ? (hosts.length ? `${hosts.length}` : 'none') : undefined} testid="allowed-hosts">
      <div className="small muted">
        A job can send anything it can read to these hosts. Add only hosts the jobs need, like a package registry.
        {!isOwner && ' Only the owner can change this.'}
      </div>
      {hosts.length === 0
        ? state.data && <Empty>No hosts are allowed yet: jobs reach none until the owner allows one.</Empty>
        : (
          <ItemGroup className="gap-2">
            {hosts.map(h => (
              <Item key={h} size="sm" variant="outline" className="flex-nowrap" data-testid={`allowed-host-${h}`}>
                <ItemContent className="min-w-0"><b className="small break-all">{h}</b></ItemContent>
                {isOwner && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Remove ${h}`} onClick={() => void save(withoutHost(hosts, h))}>Remove</Button>}
              </Item>
            ))}
          </ItemGroup>
        )}
      {isOwner && (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
          <Input value={name} placeholder="registry.example.org" aria-label="Host to allow" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            className="min-h-11 min-w-0 flex-1" disabled={busy} onChange={e => setName(e.target.value)} data-testid="allowed-host-input" />
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy || name.trim() === ''} data-testid="allowed-host-add">Add</Button>
        </form>
      )}
      {error && <ErrorBox error={error} />}
    </Section>
  )
}
