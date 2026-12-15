import type { AiSetup, WorkerHarnessInfo } from '../../lib/ai-setup/types.ts'
import { aiSetupRows, aiSetupView } from '../ai-setup-rows.ts'
import { Fragment } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ModelTiers } from './ModelTiers.tsx'
import { Section } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Item, ItemContent, ItemGroup, ItemSeparator, ItemTitle } from './ui/item.tsx'
import { Progress } from './ui/progress.tsx'

export function PeerAiSetup({ computer }: { computer: string }) {
  const setup = usePoll(signal => api.aiSetup(computer, signal), 60_000, [computer])
  return <AiSetupSection setup={setup.data} pending={setup.loading} />
}

export function AiSetupSection({ setup, legacy, pending, note, tiers }: {
  setup?: AiSetup | null
  legacy?: WorkerHarnessInfo
  pending?: boolean
  note?: string
  /** Show the model tiers under the tools: install-wide, so only where this computer's own setup is. */
  tiers?: boolean
}) {
  const all = aiSetupRows(setup, legacy)
  const { installed: rows, notInstalled, note: updateNote } = aiSetupView(all)
  return (
    <Section title="AI setup" note={note} className="mt-3" testid="ai-setup">
      {all.length === 0 ? (
        <div className="text-sm text-dim">{pending ? 'Reading AI setup…' : 'AI setup unavailable'}</div>
      ) : rows.length === 0 ? null : (
        <ItemGroup className="gap-0 border-t border-border has-data-[size=sm]:gap-0">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
              {index > 0 && <ItemSeparator className="my-0" />}
              <Item role="listitem" size="sm" className={`rounded-none px-0${row.outOfCredit ? ' opacity-60' : ''}`}
                data-testid={`ai-tool-${row.id}`} data-out-of-credit={row.outOfCredit ? 'true' : undefined}>
                <ItemContent className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <ItemTitle>{row.label}</ItemTitle>
                    {row.outOfCredit
                      ? <Badge variant="outline" data-testid="ai-out-of-credit">{row.outOfCredit}</Badge>
                      : row.legacy ? null : <Badge variant={row.tone}>{row.status}</Badge>}
                  </div>
                  {row.account && <div className="text-xs wrap-anywhere" data-testid="ai-account">{row.account}</div>}
                  {(row.detail || row.modelCount) && (
                    <div className="flex flex-wrap justify-between gap-x-2 text-xs text-dim">
                      {row.detail && <span className="wrap-anywhere">{row.detail}</span>}
                      {row.modelCount && <span>{row.modelCount}</span>}
                    </div>
                  )}
                  {row.usage.map((window, index) => (
                    <div key={index} className="grid grid-cols-[minmax(min-content,1fr)_minmax(36px,3fr)_4ch] items-center gap-2 text-xs text-dim">
                      <span className="wrap-break-word">{window.label}</span>
                      <Progress aria-label={`${row.label} ${window.label} used`} value={window.pct}
                        className={window.pct >= 70 ? '[&_[data-slot=progress-indicator]]:bg-warn' : '[&_[data-slot=progress-indicator]]:bg-ok'} />
                      <span className="text-right tabular-nums">{window.percent}</span>
                    </div>
                  ))}
                  {row.problem && <div className="text-xs text-warn wrap-anywhere">{row.problem}</div>}
                </ItemContent>
              </Item>
            </Fragment>
          ))}
        </ItemGroup>
      )}
      {rows.length === 0 && all.length > 0 && <div className="text-sm text-dim" data-testid="ai-none-installed">No AI tools installed.</div>}
      {updateNote && <div className="mt-1 text-xs text-faint" data-testid="ai-update-note">{updateNote}</div>}
      {notInstalled && rows.length > 0 && <div className="mt-1 text-xs text-faint" data-testid="ai-not-installed">{notInstalled}</div>}
      {tiers && <ModelTiers />}
    </Section>
  )
}
