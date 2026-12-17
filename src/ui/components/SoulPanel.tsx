// The agent's SOUL.md, read-only, on its Settings page. There is no file editor in the dashboard yet, so no Edit link:
// the file is the agent's folder, and the agent (or you, in any editor) changes it.

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { SOUL_FILE, soulIsUnshaped } from '../../lib/bot/soul.ts'
import { Card } from './ui/card.tsx'

export function SoulPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.file(bot, SOUL_FILE).catch(() => null), 60_000, [bot])
  const f = state.data
  if (!f) return null
  return (
    <Card className="mb-3 gap-2 p-3" data-testid="soul">
      <div className="text-sm font-semibold">{SOUL_FILE} <span className="text-xs font-normal text-faint">read-only</span></div>
      {soulIsUnshaped(f.content) && <div className="text-xs text-faint">Not shaped yet: your agent will ask you a few questions in your first chat.</div>}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs wrap">{f.content}{f.truncated ? '\n…' : ''}</pre>
    </Card>
  )
}
