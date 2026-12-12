// Links (`/links`): what every bot is serving, on this computer and on the others on the
// network, from /api/links?fleet=1. A link from another computer already points at that
// computer (lib/bot/peer-links.ts), so the cards open it as given. A computer that does not
// answer is named in one quiet line; its links are simply not listed.

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { BotName, LinkCard } from '../components/bot-badges.tsx'
import { Section, SectionStack } from '../components/Section.tsx'

export function LinksView() {
  const state = usePoll(() => api.allLinks(true, true), 30_000)
  const data = state.data
  if (!data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Loading links" />
  const bots = [
    ...data.bots.filter(b => b.links.length > 0).map(b => ({ ...b, host: null as string | null })),
    ...(data.remote ?? []).filter(b => b.links.length > 0),
  ]
  const silent = (data.hosts ?? []).filter(h => !h.reachable)
  return (
    <SectionStack data-testid="links-view">
      <h1 className="m-0 text-[21px] font-semibold tracking-[-0.01em]">Links</h1>
      {silent.length > 0 && (
        <p className="m-0 text-[11px] text-faint">
          Links not shown from {silent.map(h => `${h.host}: ${h.error ?? 'no answer'}`).join('; ')}
        </p>
      )}
      {bots.length === 0 && <Empty>No agent has declared a link yet. An agent lists what it serves in links.json in its own folder.</Empty>}
      {bots.map(b => (
        <Section key={`${b.host ?? ''}/${b.bot}`} title={<span className="tracking-normal text-foreground normal-case"><BotName bot={b.bot} host={b.host} picture /></span>} label={b.bot}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3">{b.links.map(l => <LinkCard key={l.url} link={l} />)}</div>
        </Section>
      ))}
    </SectionStack>
  )
}
