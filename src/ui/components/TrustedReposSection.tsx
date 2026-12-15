// Computers: "Repos trusted to install", the install-wide list of repos that may run their own setup before a
// job starts (GET/POST /api/jobs/trusted-repos). Empty until the owner adds one. Only an Owner session changes
// it; anyone else reads the list. The server's reason for a refused URL is shown as is.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { withRepo, withoutRepo } from '../trusted-repos.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Section } from './Section.tsx'
import { Empty, ErrorBox } from './basics.tsx'

export function TrustedReposSection({ isOwner }: { isOwner: boolean }) {
  const state = usePoll(api.trustedJobRepos, 60_000)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const repos = state.data?.repos ?? []
  const save = async (next: string[]): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await api.setTrustedJobRepos(next); return true }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
    finally { state.reload(); setBusy(false) }
  }
  const add = async () => { if (await save(withRepo(repos, name))) setName('') }
  return (
    <Section title="Repos trusted to install" note={state.data ? (repos.length ? `${repos.length}` : 'none') : undefined} testid="trusted-repos">
      <div className="small muted">
        A repo on this list may run its own setup command (its .seeyourai/job.json) on a computer before a job starts. Add only repos whose code you would run yourself.
        {!isOwner && ' Only the owner can change this.'}
      </div>
      {repos.length === 0
        ? state.data && <Empty>No repos are trusted yet: none runs a setup command until the owner adds it.</Empty>
        : (
          <ItemGroup className="gap-2">
            {repos.map(h => (
              <Item key={h} size="sm" variant="outline" className="flex-nowrap" data-testid={`trusted-repo-${h}`}>
                <ItemContent className="min-w-0"><b className="small break-all">{h}</b></ItemContent>
                {isOwner && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Remove ${h}`} onClick={() => void save(withoutRepo(repos, h))}>Remove</Button>}
              </Item>
            ))}
          </ItemGroup>
        )}
      {isOwner && (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
          <Input value={name} placeholder="https://github.com/owner/repo" aria-label="Repo to trust" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            className="min-h-11 min-w-0 flex-1" disabled={busy} onChange={e => setName(e.target.value)} data-testid="trusted-repo-input" />
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy || name.trim() === ''} data-testid="trusted-repo-add">Add</Button>
        </form>
      )}
      {error && <ErrorBox error={error} />}
    </Section>
  )
}
