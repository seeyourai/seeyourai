// What a bot runs on, quietly, as a small line under its name in the page title: "Claude · Opus 5.5 · medium · auto mode". Muted small text,
// never a badge. Tapping it opens Settings, where the model and effort are changed (when given).

import { runNote } from '../run-label.ts'
import type { BotBrief } from '../api.ts'
import { Link } from './bot-parts.tsx'

export function BotRuns({ bot, to, className = '' }: { className?: string; bot: Pick<BotBrief, 'model' | 'effort' | 'effortSetting' | 'observedModel' | 'observedModelAt' | 'provider' | 'remote' | 'permissions'> | undefined; to?: string }) {
  const note = bot ? runNote(bot) : null
  if (!note) return null
  const cls = `bot-runs block max-w-full truncate whitespace-nowrap text-xs font-normal ${note.stale ? 'text-faint italic' : 'text-faint'} ${className}`
  return to
    ? <Link to={to} className={`${cls} no-underline hover:underline`} title={note.title} data-testid="bot-runs">{note.text}</Link>
    : <span className={cls} data-testid="bot-runs" title={note.title}>{note.text}</span>
}
