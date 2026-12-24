// What a bot runs on, quietly, as a small line under its name in the page title: "Claude · Opus 5.5 · medium · auto mode". Muted small text,
// never a badge. Tapping it opens Settings, where the model and effort are changed (when given).

import { runNote } from '../run-label.ts'
import type { BotBrief } from '../api.ts'
import { Link } from './bot-parts.tsx'

export function BotRuns({ bot, to, className = '', short = false }: { className?: string; /** One line, without the word "Claude" before a model's name (the name says it). */ short?: boolean; bot: Pick<BotBrief, 'model' | 'effort' | 'effortSetting' | 'observedModel' | 'observedModelAt' | 'provider' | 'remote' | 'permissions' | 'auth'> | undefined; to?: string }) {
  const note = bot ? runNote(bot) : null
  if (!note) return null
  const text = short ? note.text.replace(/^(set: )?Claude · (?=(?:Opus|Sonnet|Haiku|Fable)\b)/, '$1') : note.text
  const cls = `bot-runs max-w-full ${short ? 'truncate' : 'line-clamp-2'} text-xs font-normal ${note.stale ? 'text-faint italic' : 'text-faint'} ${className}`
  return to
    ? <Link to={to} className={`${cls} no-underline hover:underline`} title={note.title} data-testid="bot-runs">{text}</Link>
    : <span className={cls} data-testid="bot-runs" title={note.title}>{text}</span>
}
