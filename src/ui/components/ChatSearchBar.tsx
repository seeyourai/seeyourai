// The search in a chat: a button at the end of the tab row (ChatSearchButton) that opens a field, the number of hits, and arrows that
// step through them (up = an older hit, down = a newer one). Esc or the close button ends it.
// Presentational: the state is useChatSearch's, and the page scrolls to the hit (ChatThread `focus`).

import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { hitLabel } from '../chat-search.ts'
import { useChatSearch } from '../useChatSearch.ts'
type Search = ReturnType<typeof useChatSearch>

/** What the bar says under or beside the field for a state that is not a plain count. */
export function searchNote(status: Search['status'], typed: string): string | null {
  if (status === 'unavailable') return 'Search is not available for this agent yet.'
  if (status === 'failed') return 'Search did not work. Try again.'
  if (status === 'idle' && typed.trim().length > 0) return 'Type at least 2 letters.'
  return null
}

/** The state of a bot's chat search, held by the page so the button (in the tab row) and the bar (above the chat) share it. */
export function useBotChatSearch(bot: string) {
  const search = useChatSearch(bot, THREAD)
  const [open, setOpen] = useState(false)
  const { clear } = search
  const close = () => { setOpen(false); clear() }
  // Another bot: its own, closed search.
  useEffect(() => { setOpen(false); clear() }, [bot])
  return { search, open, openIt: () => setOpen(true), close }
}
export type BotChatSearch = ReturnType<typeof useBotChatSearch>

/** The magnifying glass: 44px, at the end of the tab row beside the channel filter. Tapping it again closes the search. */
export function ChatSearchButton({ bot, chat }: { bot: string; chat: BotChatSearch }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg" className="text-muted-foreground hover:text-foreground"
      aria-label={chat.open ? 'Close search' : `Search ${bot}'s chat`} aria-pressed={chat.open} data-testid="chat-search-button"
      onClick={() => (chat.open ? chat.close() : chat.openIt())}>
      <SearchIcon aria-hidden="true" />
    </Button>
  )
}

/** The open search: its own row above the chat (a closed search takes none). */
export function ChatSearchBar({ search, onClose }: { search: Search; onClose: () => void }) {
  const field = useRef<HTMLInputElement | null>(null)
  useEffect(() => { field.current?.focus() }, [])
  const { hits, status, index, more, typed } = search
  const note = searchNote(status, typed)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'Enter') { e.preventDefault(); search.step(!e.shiftKey) }
  }
  return (
    <div className="bot-chat-bar chat-search flex-col items-stretch gap-1" role="search" data-testid="chat-search">
      <div className="flex items-center gap-1.5">
        <Input ref={field} type="search" inputMode="search" enterKeyHint="search" className="h-11 min-w-0 flex-1 text-base"
          placeholder="Search this chat" aria-label="Search this chat" value={typed}
          onChange={e => search.type(e.target.value)} onKeyDown={onKey} />
        <span className="chat-search-count min-w-16 text-center text-xs text-muted-foreground" aria-live="polite" data-testid="chat-search-count">
          {status === 'searching' ? 'Searching' : status === 'done' ? hitLabel(hits.length, index, more) : ''}
        </span>
        <Button type="button" variant="outline" size="icon-lg" aria-label="Older match" disabled={hits.length === 0} onClick={() => search.step(true)}>
          <ChevronUpIcon aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon-lg" aria-label="Newer match" disabled={hits.length === 0} onClick={() => search.step(false)}>
          <ChevronDownIcon aria-hidden="true" />
        </Button>
        <Button type="button" variant="ghost" size="icon-lg" aria-label="Close search" onClick={onClose}>
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {note && <div className="text-xs text-muted-foreground" role="status">{note}</div>}
      {search.current && (
        <div className="chat-search-snippet truncate text-xs text-muted-foreground" data-testid="chat-search-snippet">{search.current.snippet}</div>
      )}
    </div>
  )
}
