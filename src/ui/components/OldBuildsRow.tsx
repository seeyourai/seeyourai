// Computers: "Remove N old builds (X MB)". Every update leaves a build folder in the runtime
// folder; nothing removes one by itself. The owner sees the count and size, and confirms.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { sizeWords } from '../../lib/system/runtime-prune-words.ts'
import { Button } from '@/components/ui/button'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { ErrorBox } from './basics.tsx'

export function OldBuildsRow() {
  const state = usePoll(api.oldBuilds, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const s = state.data
  if (!s || (s.count === 0 && !done)) return null
  const remove = async () => {
    if (!confirm(`Remove ${s.count} old build${s.count === 1 ? '' : 's'} (${sizeWords(s.bytes)})? The current build, the 3 newest, and any a running agent uses are kept.`)) return
    setBusy(true); setError(null)
    try { setDone((await api.removeOldBuilds()).words) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <div data-testid="old-builds">
      <Item variant="outline" className="min-h-11 flex-wrap">
        <ItemContent className="min-w-0 basis-40 gap-0.5">
          <ItemTitle className="text-sm font-medium">Old builds</ItemTitle>
          <ItemDescription className="line-clamp-none text-[12.5px]">
            {done ?? `Each update leaves a copy of the app's files behind. ${s.count} of ${s.total} are not in use and can go. Nothing is removed until you confirm.`}
            {!s.isOwner && !done && ' Only the owner can remove them.'}
          </ItemDescription>
        </ItemContent>
        {s.count > 0 && <Button variant="outline" className="min-h-11" disabled={busy || !s.isOwner} onClick={remove}>{busy ? 'Removing…' : `Remove ${s.count} old build${s.count === 1 ? '' : 's'} (${sizeWords(s.bytes)})`}</Button>}
      </Item>
      {error && <ErrorBox error={error} />}
    </div>
  )
}
