// Computers: "Agents answer for themselves in macOS warnings", one switch for the whole computer
// (lib/bot/own-responsibility.ts). Only on macOS; only an Owner session can change it.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { ErrorBox } from './basics.tsx'

export function OwnResponsibilityRow() {
  const state = usePoll(api.ownResponsibility, 60_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const s = state.data
  if (!s?.supported) return null
  const set = async (on: boolean) => {
    setBusy(true); setError(null)
    try { await api.setOwnResponsibility(on) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { state.reload(); setBusy(false) }
  }
  return (
    <div data-testid="own-responsibility" data-on={s.enabled}>
      <Item variant="outline" className="min-h-11 flex-nowrap">
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-medium">Agents answer for themselves in macOS warnings</ItemTitle>
          <ItemDescription className="line-clamp-none text-[12.5px]">
            macOS will name Claude Code or Codex instead of seeyourai, and ask about each agent's own program. It may ask again after that program updates. New installs turn it on. Applies at each agent's next restart; a tmux server that is already running keeps its old attribution until it restarts.
          </ItemDescription>
        </ItemContent>
        <Switch checked={s.enabled} disabled={busy || !s.isOwner} onCheckedChange={set} aria-label="Agents answer for themselves in macOS warnings" />
      </Item>
      {error && <ErrorBox error={error} />}
    </div>
  )
}
