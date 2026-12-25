// "Rename" on a computer's page: the name this dashboard shows it by. Empty puts its host name back.

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { COMPUTER_NAME_MAX } from '../../computers/view.ts'
import { api } from '../api.ts'
import { pollStore } from '../shared-poll.ts'

export function RenameComputer({ computer, shown }: { /** A name it goes by. */ computer: string; shown: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.renameComputer(computer, draft ?? '')
      pollStore.reload('computer-names')
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  if (draft === null) {
    return <Button variant="outline" size="sm" className="self-start" onClick={() => { setError(null); setDraft(shown) }} data-testid="computer-rename">Rename</Button>
  }
  return (
    <form className="flex flex-col gap-1.5" onSubmit={e => void save(e)} data-testid="computer-rename-form">
      <div className="flex flex-wrap items-center gap-2">
        <Input autoFocus className="h-11 min-w-0 max-w-xs flex-1" aria-label="Name for this computer" maxLength={COMPUTER_NAME_MAX} value={draft} onChange={e => setDraft(e.target.value)} />
        <Button type="submit" disabled={busy}>Save</Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
      </div>
      <p className="m-0 text-xs text-dim">Only what this dashboard shows. Leave it empty to use the host name.</p>
      {error && <p role="alert" className="m-0 text-sm text-err" data-testid="computer-rename-error">{error}</p>}
    </form>
  )
}
