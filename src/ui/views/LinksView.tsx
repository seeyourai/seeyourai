// Links (`/links`): what every bot is serving, on this computer and on the others on the
// network, from /api/links?fleet=1. A link from another computer already points at that
// computer (lib/bot/peer-links.ts), so the cards open it as given. A computer that does not
// answer is named in one quiet line; its links are simply not listed.

import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { BotName, LinkCard } from '../components/bot-badges.tsx'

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
    <div data-testid="links-view">
      <div className="ph"><h1>Links</h1></div>
      {silent.length > 0 && (
        <div className="tiny faint" style={{ marginBottom: 10 }}>
          Links not shown from {silent.map(h => `${h.host}: ${h.error ?? 'no answer'}`).join('; ')}
        </div>
      )}
      {bots.length === 0 && <Empty>No bot has declared a link yet. A bot lists what it serves in links.json in its own folder.</Empty>}
      {bots.map(b => (
        <div key={`${b.host ?? ''}/${b.bot}`} style={{ marginBottom: 18 }}>
          <div className="h2"><BotName bot={b.bot} host={b.host} dot /></div>
          <div className="grid cols2">{b.links.map(l => <LinkCard key={l.url} link={l} />)}</div>
        </div>
      ))}
    </div>
  )
}
