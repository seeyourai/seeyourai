// The Maintainer's "Act on its own" setting: on (the default) it applies routine cleanup and config at once, with a receipt and Undo;
// off, it asks with a Yes/No card for every change. Only the owner can turn it back on,
// with a fresh sign-in (commands/bot-admin-routes.ts); this shows what the server says.

import { useState } from 'react'
import { api } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

export const ACTS_KEY = 'MAINTAINER_ACTS'

export function ActsOnItsOwnPanel({ bot, on, onChanged }: { bot: string; on: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = async (next: boolean) => {
    setBusy(true); setErr(null)
    try {
      await (next ? api.unsetConfig(bot, ACTS_KEY) : api.setConfig(bot, ACTS_KEY, 'off'))
      onChanged()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <Card className="mb-3 gap-2 p-3" data-testid="acts-on-its-own">
      <div className="text-sm font-semibold">Act on its own</div>
      {err && <ErrorBox error={err} />}
      <div className="text-xs text-faint">
        {on
          ? 'On (default): it cleans up and tunes agents at once when the rules allow, and posts a receipt with Undo. It still asks when unsure.'
          : 'Off: it asks you with a Yes/No card before every change, and acts only after you tap Yes.'}
      </div>
      <Button size="sm" className="min-h-11" variant={on ? 'outline' : 'default'} disabled={busy} onClick={() => void set(!on)}>
        {on ? 'Turn off' : 'Turn on'}
      </Button>
    </Card>
  )
}
