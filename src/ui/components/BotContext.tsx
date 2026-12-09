// "Context" section on an agent's Memory tab (phone-first): what the agent sends to the model
// on every turn, split into sorted startup parts with token counts and % of the startup footprint,
// plus sessions + sub-agents started in the last 24h, startup tokens each, and latest session history.

import type { CSSProperties } from 'react'
import { api, type BotContextBreakdown, type BotContextPart } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Section } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Card } from './ui/card.tsx'

const POLL_MS = 30_000

const BAR_COLOR: Record<BotContextPart['kind'], string> = {
  system: 'bg-brand',
  mcp: 'bg-info',
  instruction: 'bg-ok',
  memory: 'bg-warn',
}

const formatTokens = (n: number): string => n.toLocaleString('en-US')

export function BotContextView({ data }: { data: BotContextBreakdown }) {
  if (!data.supported) {
    return (
      <Section title="Context" testid="bot-context" note="what is sent to the model on each turn">
        <Card size="sm" className="px-4 py-3">
          <p className="m-0 text-sm text-muted-foreground" data-testid="bot-context-unsupported">
            {data.reason || 'not measured yet'}
          </p>
        </Card>
      </Section>
    )
  }

  return (
    <Section title="Context" testid="bot-context" note="what is sent to the model on each turn">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3" data-testid="bot-context-summary">
          <Card size="sm" className="gap-0 px-4 py-3">
            <div className="font-mono text-2xl font-semibold tracking-tight" data-testid="bot-context-sessions">
              {data.sessions24h}
            </div>
            <div className="mt-0.75 text-[10px] tracking-[.09em] text-faint uppercase">
              sessions + sub-agents (24h)
            </div>
          </Card>
          <Card size="sm" className="gap-0 px-4 py-3">
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tracking-tight" data-testid="bot-context-startup">
                {formatTokens(data.startupTokens)}
              </span>
              <span className="text-[11px] text-faint">{data.startupExact ? 'exact' : 'est.'}</span>
            </div>
            <div className="mt-0.75 text-[10px] tracking-[.09em] text-faint uppercase">
              startup tokens each
            </div>
          </Card>
        </div>

        <Card size="sm" className="gap-2.5 px-4 py-3.5" data-testid="bot-context-parts">
          {data.parts.map(p => {
            const widthPct = Math.min(100, Math.max(p.tokens > 0 ? 2 : 0, p.pct))
            return (
              <div key={p.id} className="flex flex-col gap-1" data-testid="bot-context-part">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium text-fg">{p.label}</span>
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal">
                      {p.exact ? 'exact' : 'est'}
                    </Badge>
                  </span>
                  <span className="flex-none font-mono text-muted-foreground">
                    {formatTokens(p.tokens)} · {p.pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className={`h-full w-(--w) rounded-full ${BAR_COLOR[p.kind]}`}
                    style={{ '--w': `${widthPct}%` } as CSSProperties}
                  />
                </div>
              </div>
            )
          })}
          {data.overshoot && (
            <p className="m-0 text-[11px] text-faint" data-testid="bot-context-overshoot">
              Part estimates exceed measured turn-1 startup; percentages are shown against estimated total.
            </p>
          )}
        </Card>

        {data.historyTokens > 0 && (
          <Card size="sm" className="flex-row items-center justify-between gap-3 px-4 py-3" data-testid="bot-context-history">
            <span className="flex items-center gap-1.5 text-xs">
              <span className="font-medium text-fg">Conversation history (latest session)</span>
              <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal">exact</Badge>
            </span>
            <span className="font-mono text-xs text-muted-foreground">
              +{formatTokens(data.historyTokens)}
            </span>
          </Card>
        )}
      </div>
    </Section>
  )
}

export function BotContextSection({ bot }: { bot: string }) {
  const state = usePoll(() => api.context(bot), POLL_MS, [bot])
  if (state.error) return <ErrorBox error={state.error} />
  if (!state.data) return <Loading />
  return <BotContextView data={state.data} />
}
