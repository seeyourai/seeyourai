// "Tell me if it goes quiet" on another computer's page (lib/system/quiet-watch.ts): this computer watches that one and tells
// the owner once when it stops answering, and once when it is back. Off by default. Only the owner at this dashboard sees it:
// the server refuses everyone else, and then nothing is shown.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { quietWatchWords } from '../quiet-watch-words.ts'
import { Switch } from '@/components/ui/switch'

export function QuietWatchSwitch({ name }: { name: string }) {
  const state = usePoll(api.quietWatch, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!state.data) return null
  const on = state.data.watching.some(n => n.toLowerCase() === name.toLowerCase())
  const words = quietWatchWords(name, state.data)
  const change = async (next: boolean) => {
    setBusy(true); setError(null)
    try { await api.setQuietWatch(name, next) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <div className="mt-3" data-testid={`quiet-watch-${name}`}>
      <div className="row between gap-3 max-sm:flex-col max-sm:items-stretch">
        <div className="small muted">
          <b>Tell me if it goes quiet</b>: {words.text}
          {words.cannot && <div className="mt-1 text-warn" data-testid="quiet-watch-cannot">{words.cannot}</div>}
        </div>
        <Switch className="max-sm:self-start max-sm:my-2.5 max-sm:after:-inset-y-3.5" checked={on} disabled={busy} aria-label={`Tell me if ${name} goes quiet`} data-testid={`quiet-watch-switch-${name}`}
          onCheckedChange={v => void change(v)} />
      </div>
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}
