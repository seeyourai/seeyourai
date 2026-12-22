// The sources under a /why answer, as chips (lib/bot/why-parse.ts reads the block, the server checks each one:
// POST /api/bot-why-sources). A found note links to its folder in Memory & learning and has "Fix": Rewrite… and Flag, the
// same actions as Day by day, when the note was learned. A source that is not found is muted ("not found"), so a made-up
// one shows; a guess is a plain "own guess" chip.

import { useState } from 'react'
import { parseWhySources, type CheckedSource, type WhyBlock } from '../../lib/bot/why-parse.ts'
import type { LearnedRow } from '../../brain/learning-review-types.ts'
import { api } from '../api.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from './ui/button.tsx'
import { Link } from './bot-parts.tsx'
import { RewriteAsk } from './LearningReview.tsx'

/** The block of an agent message, parsed once (null: none, or the message is not from an agent). */
export const whyBlockOf = (text: string): WhyBlock | null => parseWhySources(text)

/** The checked sources of a message: null while they load or when the check failed (the plain text then stays). */
export function useWhySources(bot: string, block: WhyBlock | null, enabled: boolean): CheckedSource[] | null {
  const key = block ? JSON.stringify(block.sources) : ''
  const r = usePoll(() => api.whySources(bot, `Sources:\n${(block?.sources ?? []).map(sourceLine).join('\n')}`), 0, [bot, key], enabled && !!block)
  return enabled && block && r.data ? r.data.sources : null
}

/** A source back as a line of the format (the server parses the same text). */
function sourceLine(s: CheckedSource | WhyBlock['sources'][number]): string {
  if (s.kind === 'memory') return `- memory: ${s.path}`
  if (s.kind === 'skill') return `- skill: ${s.name}`
  if (s.kind === 'instruction') return `- instruction: ${s.file}${s.quote ? ` ('${s.quote.replace(/'/g, '’')}')` : ''}`
  if (s.kind === 'chat') return `- chat: ${s.date} '${s.quote.replace(/'/g, '’')}'`
  return '- guess: (no source; my own reasoning)'
}

const dirOf = (p: string): string => p.split('/').slice(0, -1).join('/')

function Fix({ bot, path }: { bot: string; path: string }) {
  const rows = usePoll(() => api.learningReview(bot), 0, [bot])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const row: LearnedRow | undefined = rows.data?.learned.find(r => r.file === path && !r.flagged)
  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true); setNote(null)
    try { await run(); setNote(done); rows.reload() } catch (e) { setNote(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (!rows.data) return <div className="text-xs text-muted-foreground">{rows.error ? 'Could not load what the agent learned.' : 'Loading…'}</div>
  if (!row) return <div className="text-xs text-muted-foreground" data-testid="why-fix-none">This note was not learned in chat, so it has no Flag. Open it in Memory & learning to change it.</div>
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-2" data-testid="why-fix">
      <div className="text-sm break-words">{row.text}</div>
      <div className="flex items-start gap-3">
        {row.generalizable && !row.generalizing && <RewriteAsk busy={busy} onSend={ask => void act(() => api.generalizeLearned(bot, row.id, ask), 'Sent to your Steward. The before and after wait in Memory & learning.')} testid="why-rewrite" />}
        {row.flaggable && <Button variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void act(() => api.flagLearned(bot, row.id), 'Flagged: the agent no longer uses this note.')} data-testid="why-flag">Flag</Button>}
      </div>
      {note && <div className="text-xs text-muted-foreground" role="status">{note}</div>}
    </div>
  )
}

function Chip({ bot, s, open, onFix }: { bot: string; s: CheckedSource; open: boolean; onFix: () => void }) {
  if (s.kind === 'guess') return <Badge variant="outline" className="text-muted-foreground" data-testid="why-chip" data-kind="guess">own guess</Badge>
  const label = s.kind === 'memory' ? s.path.replace(/^memory\//, '') : s.kind === 'skill' ? s.name : s.kind === 'instruction' ? s.file : `chat ${s.date}`
  const title = s.kind === 'instruction' ? s.quote : s.kind === 'chat' ? s.quote : undefined
  if (s.verified === false) return <Badge variant="outline" className="max-w-full border-dashed text-muted-foreground" title={title} data-testid="why-chip" data-kind={s.kind} data-verified="false"><span className="truncate line-through">{label}</span><span className="shrink-0">not found</span></Badge>
  const kind = <span className="shrink-0 text-muted-foreground">{s.kind === 'memory' ? 'note' : s.kind}</span>
  if (s.kind === 'memory') {
    return (
      <span className="inline-flex max-w-full items-center gap-1">
        <Badge asChild variant="outline" className="max-w-full bg-background/40 hover:bg-accent"><Link to={botTabHref(bot, 'memory', dirOf(s.path))} title={`Open ${s.path} in Memory & learning`} data-testid="why-chip" data-kind="memory" data-verified="true">{kind}<span className="truncate">{label}</span></Link></Badge>
        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" aria-expanded={open} onClick={onFix} data-testid="why-fix-toggle">Fix</Button>
      </span>
    )
  }
  return <Badge variant="outline" className="max-w-full bg-background/40" title={title} data-testid="why-chip" data-kind={s.kind} data-verified={String(s.verified)}>{kind}<span className="truncate">{label}</span></Badge>
}

export function WhySources({ bot, sources }: { bot: string; sources: CheckedSource[] }) {
  const [fix, setFix] = useState<string | null>(null)
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid="why-sources">
      <div className="text-xs font-medium text-muted-foreground">Where this came from</div>
      <div className="flex flex-wrap items-center gap-1.5">
        {sources.map((s, i) => <Chip key={i} bot={bot} s={s} open={s.kind === 'memory' && fix === s.path} onFix={() => s.kind === 'memory' && setFix(f => f === s.path ? null : s.path)} />)}
      </div>
      {fix && <Fix bot={bot} path={fix} />}
    </div>
  )
}
