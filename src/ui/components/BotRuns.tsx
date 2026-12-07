// What a bot runs on, quietly, beside its status: "Claude · Opus 5.5 · medium". Muted small text,
// never a badge. Tapping it opens Settings, where the model and effort are changed (when given).

import { runNote } from '../run-label.ts'
import type { BotBrief } from '../api.ts'
import { Link } from './bot-parts.tsx'

export function BotRuns({ bot, to }: { bot: Pick<BotBrief, 'model' | 'effort' | 'effortSetting' | 'observedModel' | 'observedModelAt' | 'provider' | 'remote'> | undefined; to?: string }) {
  const note = bot ? runNote(bot) : null
  if (!note) return null
  const cls = `bot-runs whitespace-nowrap text-xs ${note.stale ? 'text-faint italic' : 'text-muted-foreground'}`
  return to
    ? <Link to={to} className={`${cls} no-underline hover:underline`} title={note.title} data-testid="bot-runs">{note.text}</Link>
    : <span className={cls} data-testid="bot-runs" title={note.title}>{note.text}</span>
}
