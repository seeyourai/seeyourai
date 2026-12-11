// "Brain folder" on the Computers page: where this computer's brain lives (new bots, boards and skills go
// in it), how that was decided, whether it is there and backed up, and what is in it. Under that, where
// agents already live. A full-access device can change it; that moves nothing (commands/brain-folder-routes.ts).
// "Use … for new agents" is the same save as Change, with the same access rules.

import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type BrainFolderHome, type BrainFolderInfo } from '../api.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ErrorBox, Loading } from './basics.tsx'
import { Section } from './Section.tsx'

const SOURCE: Record<BrainFolderInfo['source'], string> = { default: 'default: not set', config: 'from config', env: 'from environment' }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The git folder most agents share, when the setting is unset and this device may change it. */
function suggestedFolder(info: BrainFolderInfo): string | null {
  if (info.source !== 'default' || !info.canChange) return null
  const homes = info.homes ?? []
  const total = homes.reduce((n, h) => n + h.count, 0)
  return homes.find(h => h.isGitRepo && h.count * 2 > total)?.path ?? null
}

function homeLine(h: BrainFolderHome): string {
  return `${h.path} · ${plural(h.count, 'agent', 'agents')} · ${h.isGitRepo ? 'git repo' : 'not a git repo'}`
}

export function BrainFolderPanel() {
  const [info, setInfo] = useState<BrainFolderInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setInfo(await api.brainFolder()); setError(null) } catch (e) {
      if (e instanceof ApiError && e.status === 403) setHidden(true)
      else setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const save = async (path: string, create: boolean) => {
    setBusy(true); setError(null)
    try { setInfo(await api.setBrainFolder(path, create)); setEditing(false) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (hidden) return null
  return <BrainFolderCard info={info} error={error} editing={editing} busy={busy} onEdit={setEditing} onSave={(p, c) => void save(p, c)} />
}

export interface BrainFolderCardProps {
  info: BrainFolderInfo | null
  error: string | null
  editing: boolean
  busy: boolean
  onEdit: (on: boolean) => void
  onSave: (path: string, create: boolean) => void
}

export function BrainFolderCard({ info, error, editing, busy, onEdit, onSave }: BrainFolderCardProps) {
  const [path, setPath] = useState('')
  const [create, setCreate] = useState(false)
  const homes = info?.homes ?? []
  const usePath = info ? suggestedFolder(info) : null
  return (
    <div id="brain-folder" data-testid="brain-folder">
      <Section title="Brain folder" note="where new agents, boards and skills go">
        <Card className="flex flex-col gap-2.5 p-4">
          {error && <ErrorBox error={error} />}
          {!info && !error && <Loading what="Looking" />}
          {info && (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <code className="break-all" data-testid="brain-path">{info.path}</code>
                <Badge variant={info.exists ? 'ok' : 'warn'}>{info.exists ? 'Exists' : 'Missing'}</Badge>
              </div>
              <div className="tiny faint" data-testid="brain-source">{SOURCE[info.source]}</div>
              {info.exists && (
                <div className="small" data-testid="brain-git">
                  {info.isGitRepo ? <>Git repo{info.remote ? <> · <code className="break-all">{info.remote}</code></> : <span className="muted"> · no remote</span>}</> : <span className="muted">Not a git repo</span>}
                </div>
              )}
              <div className="small muted" data-testid="brain-contents">
                {plural(info.contents.bots, 'agent', 'agents')} · {plural(info.contents.boards, 'board', 'boards')} · {plural(info.contents.skills, 'skill', 'skills')}
              </div>
              {!!info.pendingMoves?.length && <p className="tiny faint m-0" data-testid="brain-pending-moves">{plural(info.pendingMoves.length, 'agent', 'agents')} still in the old bots/ folder: {info.pendingMoves.length === 1 ? 'it moves' : 'they move'} to agents/ at the next start.</p>}
              {!info.exists && <p className="small m-0 text-warn" data-testid="brain-warn-missing">New agents would go into a folder that does not exist yet.</p>}
              {info.exists && !info.isGitRepo && <p className="small m-0 text-warn" data-testid="brain-warn-git">New agents go here, and this folder is not a git repo, so they won't be backed up or synced.</p>}
              {info.source === 'env' && <p className="tiny faint m-0">Set by the SEEYOURAI_BRAIN_ROOT environment variable, which wins over any setting here.</p>}
              {homes.length > 0 && (
                <div data-testid="brain-homes">
                  <div className="tiny faint">Your agents live in</div>
                  {homes.map(h => <div key={h.path} className="small break-all" data-testid="brain-home"><code>{homeLine(h)}</code></div>)}
                </div>
              )}
              {usePath && !editing && (
                <div><Button type="button" variant="outline" size="sm" className="h-auto max-w-full justify-start whitespace-normal break-all text-left" disabled={busy} onClick={() => onSave(usePath, false)} data-testid="brain-use">Use {usePath} for new agents</Button></div>
              )}
              {info.canChange && info.source !== 'env' && !editing && (
                <div><Button variant="outline" size="sm" onClick={() => { setPath(info.path); setCreate(!info.exists); onEdit(true) }} data-testid="brain-change">Change</Button></div>
              )}
              {editing && (
                <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); onSave(path, create) }} data-testid="brain-form">
                  <Input value={path} onChange={e => setPath(e.target.value)} aria-label="Brain folder path" placeholder="~/brain" autoFocus />
                  <label className="small flex items-center gap-2"><input type="checkbox" checked={create} onChange={e => setCreate(e.target.checked)} /> Create the folder if it is missing</label>
                  <p className="tiny faint m-0">Changing this does not move anything: new agents, boards and skills go to the new folder.</p>
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={busy || !path.trim()}>{busy ? 'Saving…' : 'Save'}</Button>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onEdit(false)}>Cancel</Button>
                  </div>
                </form>
              )}
            </>
          )}
        </Card>
      </Section>
    </div>
  )
}
