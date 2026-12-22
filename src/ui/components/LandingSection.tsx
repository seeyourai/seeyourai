// Computers: "Jobs may merge their own reviewed work", which agent's jobs may merge in which repo on this computer
// (GET/POST /api/jobs/landing, the same switch as `seeyourai job landing`). Off until the owner turns it on. Only the
// owner sees it, and a change asks for a fresh sign-in. The server's reason for a refused entry is shown as is.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Section } from './Section.tsx'
import { Empty, ErrorBox } from './basics.tsx'

export interface LandingRow { agent: string; repo: string; into: string; missing?: string }

export function LandingSection({ isOwner }: { isOwner: boolean }) {
  return isOwner ? <OwnersLanding /> : null
}

function OwnersLanding() {
  const state = usePoll(api.jobLandings, 60_000)
  const bots = usePoll(api.botsHere, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (c: Parameters<typeof api.setJobLanding>[0]): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await api.setJobLanding(c); return true }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <LandingPanel rows={state.data?.landings ?? null} agents={bots.data?.bots.map(b => b.bot) ?? []} busy={busy} error={error ?? state.error}
      onAllow={e => change({ action: 'allow', ...e })} onOff={e => void change({ action: 'remove', agent: e.agent, repo: e.repo })} />
  )
}

/** The section as it is drawn; `rows` null while the list has not been read. */
export function LandingPanel({ rows, agents, busy, error, onAllow, onOff }: {
  rows: LandingRow[] | null
  agents: string[]
  busy: boolean
  error: string | null
  onAllow: (entry: { agent: string; repo: string; into: string }) => Promise<boolean>
  onOff: (row: LandingRow) => void
}) {
  const [agent, setAgent] = useState('')
  const [repo, setRepo] = useState('')
  const [into, setInto] = useState('')
  const complete = agent !== '' && repo.trim() !== '' && into.trim() !== ''
  const allow = async () => {
    if (await onAllow({ agent, repo: repo.trim(), into: into.trim() })) { setRepo(''); setInto('') }
  }
  const field = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, className: 'min-h-11 min-w-0', disabled: busy } as const
  return (
    <Section title="Jobs may merge their own reviewed work" note={rows ? (rows.length ? `${rows.length}` : 'none') : undefined} testid="job-landing">
      <div className="small muted">A second copy has to read every line and say ship first, and your agent's own landing file does the merge.</div>
      {rows?.length === 0 && <Empty>This is off for every agent and repo.</Empty>}
      {rows && rows.length > 0 && (
        <ItemGroup className="gap-2">
          {rows.map(r => (
            <Item key={`${r.agent} ${r.repo}`} size="sm" variant="outline" className="flex-nowrap" data-testid={`job-landing-${r.agent}`}>
              <ItemContent className="min-w-0">
                <b className="small break-all">{r.agent}</b>
                <span className="small break-all">{r.repo}</span>
                <span className="small muted break-all">Through {r.into}</span>
                {r.missing && <span className="small break-words" data-testid="job-landing-missing">Not ready yet: {r.missing}. See "Jobs that land their own work" in docs/WORKERS.md.</span>}
              </ItemContent>
              <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Turn off for ${r.agent} in ${r.repo}`} onClick={() => onOff(r)}>Turn off</Button>
            </Item>
          ))}
        </ItemGroup>
      )}
      <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (complete) void allow() }}>
        <Select value={agent} onValueChange={setAgent} disabled={busy}>
          <SelectTrigger aria-label="Agent" className="w-full data-[size=default]:h-11" data-testid="job-landing-agent"><SelectValue placeholder="Choose an agent" /></SelectTrigger>
          <SelectContent position="popper" align="start">
            {agents.map(a => <SelectItem key={a} value={a} className="min-h-11">{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input {...field} value={repo} placeholder="https://github.com/owner/repo" aria-label="Repo" onChange={e => setRepo(e.target.value)} data-testid="job-landing-repo" />
        <Input {...field} value={into} placeholder="Full path of your checkout on this computer" aria-label="Folder of your checkout" onChange={e => setInto(e.target.value)} data-testid="job-landing-into" />
        <Button type="submit" variant="outline" className="min-h-11" disabled={busy || !complete} data-testid="job-landing-allow">Turn on</Button>
      </form>
      {error && <ErrorBox error={error} />}
    </Section>
  )
}
