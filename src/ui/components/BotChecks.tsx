// "Checks" on an agent's Memory tab: own skills that shadow or crowd a built-in one, and notes, skills or
// schedules that name a file or a command that is gone, each with one step to fix it. Shown only when
// something is found (`seeyourai agent brain-check` prints the same list).

import { api, type BotCheckFinding } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { Link } from './bot-parts.tsx'
import { Section } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Card } from './ui/card.tsx'

const KIND: Record<BotCheckFinding['check'], string> = {
  shadow: 'Skill clash',
  overlap: 'Skill overlap',
  'dead-ref': 'Gone',
  schedule: 'Schedule',
  machine: 'This computer',
  unsaved: 'Not saved',
  load: 'Start-up size',
  index: 'Memory index',
  fact: 'Memory note',
  package: 'Worker package',
}

export function BotChecksList({ findings, bot }: { findings: BotCheckFinding[]; bot?: string }) {
  if (!findings.length) return null
  return (
    <Section title="Checks" note={<Badge variant="warn" data-testid="checks-count">{findings.length}</Badge>} testid="bot-checks">
      <div className="grid grid-cols-1 gap-3">
        {findings.map((f, i) => (
          <Card key={`${f.where}-${i}`} size="sm" className="gap-1 px-4 py-3" data-testid="check-item">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{KIND[f.check]}</Badge>
              <code className="text-xs break-all">{f.where}</code>
            </div>
            <p className="m-0 text-sm">{f.text}</p>
            <p className="m-0 text-xs text-muted-foreground" data-testid="check-fix">Fix: {f.fix}</p>
            {f.link && bot && <Link className="text-xs" to={botTabHref(bot, f.link)} data-testid="check-link">Open the Package tab</Link>}
          </Card>
        ))}
      </div>
    </Section>
  )
}

export function BotChecks({ bot }: { bot: string }) {
  const checks = usePoll(() => api.checks(bot), 60_000, [bot])
  // A failed read shows nothing: the page is not wrong because a check could not run.
  return <BotChecksList findings={checks.data?.findings ?? []} bot={bot} />
}
