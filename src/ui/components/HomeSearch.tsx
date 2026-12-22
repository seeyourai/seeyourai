// Home's search: one field over every agent on this computer. While it holds words, the results take the place of
// the rest of Home; a result opens that agent's chat at the message. Escape or the X clears it.

import { XIcon } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { splitSnippet, type AgentHit } from '../../chat/view.ts'
import type { BotBrief } from '../api.ts'
import { foundHref, reachNoteAll } from '../chat-search.ts'
import { chatWhen } from '../home-list.ts'
import { navigate, usePathname } from '../hooks.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { useEverySearch } from '../useEverySearch.ts'
import { BotPicture } from './BotPicture.tsx'
import { Link } from './bot-parts.tsx'

/** One match: the agent, the thread when it is not the one its chat shows, the words with the match marked, and when. */
function Result({ hit, query, bot, now }: { hit: AgentHit; query: string; bot?: BotBrief; now: Date }) {
  const name = useBotLabel(hit.agent)
  const { before, match, after } = splitSnippet(hit.snippet, query)
  return (
    <Link className="botrow" to={foundHref(hit.agent, { id: hit.id, thread: hit.thread })}>
      <BotPicture bot={hit.agent} picture={bot?.picture ?? ''} emoji={bot?.emoji ?? ''} size="md" />
      <span className="t">
        <span className="n"><span className="botrow-name">{name}</span></span>
        {hit.thread !== THREAD && <span className="block truncate text-xs text-muted-foreground" data-testid="home-search-thread">{hit.title}</span>}
        <span className="block text-sm text-muted-foreground line-clamp-2 [overflow-wrap:anywhere]">
          {hit.direction === 'in' && 'You: '}{before}{match && <mark className="rounded-sm bg-primary/20 text-foreground">{match}</mark>}{after}
        </span>
      </span>
      <span className="when">{chatWhen(hit.ts, now)}</span>
    </Link>
  )
}

/** What is under the field while it holds words. */
export function HomeSearchResults({ search, bots, others, now = new Date() }: {
  search: ReturnType<typeof useEverySearch>; bots: readonly BotBrief[]; others: boolean; now?: Date
}) {
  const { status, hits, query, more, older } = search
  const reach = status === 'done' && more ? reachNoteAll(more, search.searchedBack, now) : null
  return (
    <div data-testid="home-search-results">
      {status === 'idle' && <p className="hint" role="status">Type at least 2 letters.</p>}
      {status === 'searching' && (
        <div className="flex flex-col gap-2" role="status" aria-label="Searching">
          <Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" />
        </div>
      )}
      {status === 'failed' && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <span className="text-sm text-muted-foreground">Search did not work.</span>
          <Button type="button" variant="outline" className="h-11" onClick={search.retry}>Try again</Button>
        </div>
      )}
      {status === 'done' && hits.length === 0 && <p className="hint" role="status">{more ? 'Nothing found yet.' : 'Nothing found.'}</p>}
      {status === 'done' && hits.length > 0 && (
        <div className="botlist">
          {hits.map(h => <Result key={`${h.agent}/${h.thread}/${h.id}`} hit={h} query={query} now={now} bot={bots.find(b => !b.remote && b.bot === h.agent)} />)}
        </div>
      )}
      {reach && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status" data-testid="home-search-reach">
          <span>{reach}</span>
          <Button type="button" variant="outline" className="h-11" disabled={older === 'loading'} onClick={search.searchOlder}>{older === 'loading' ? 'Searching' : 'Search older'}</Button>
          {older === 'failed' && <span role="alert">That did not work. Try again.</span>}
        </div>
      )}
      {others && status !== 'idle' && <p className="hint" data-testid="home-search-others">Agents on your other computers are not searched.</p>}
    </div>
  )
}

/** The field, and under it the results, or (when it is empty) `children`, the rest of Home. */
export function HomeSearch({ bots, children }: { bots: readonly BotBrief[]; children: ReactNode }) {
  // The words stay in the address, so Back from a result returns to the results.
  const search = useEverySearch(new URLSearchParams(usePathname().split('?')[1] ?? '').get('q') ?? '', q => navigate(q.trim() ? `/?${new URLSearchParams({ q })}` : '/', { replace: true }))
  const field = useRef<HTMLInputElement | null>(null)
  const clear = () => { search.clear(); field.current?.focus() }
  return (
    <>
      <div className="mb-3" role="search" data-testid="home-search" onKeyDown={e => { if (e.key === 'Escape' && search.typed) { e.preventDefault(); clear() } }}>
        <div className="flex items-center gap-1.5">
          {/* The browser's own clear mark is hidden: the X beside the field does it, and is large enough to tap. */}
          <Input ref={field} type="search" inputMode="search" enterKeyHint="search" className="h-11 min-w-0 flex-1 text-base md:text-base [&::-webkit-search-cancel-button]:hidden"
            placeholder="Search all chats" aria-label="Search all chats" value={search.typed} onChange={e => search.type(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          {search.typed && (
            <Button type="button" variant="ghost" size="icon-lg" className="size-11 flex-none" aria-label="Clear search" onClick={clear}>
              <XIcon aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {search.typed.trim()
        // Escape works from a result too, not only from the field.
        ? <div onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); clear() } }}>
          <HomeSearchResults search={search} bots={bots} others={bots.some(b => b.remote)} />
        </div>
        : children}
    </>
  )
}
