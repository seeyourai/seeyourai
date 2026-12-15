// An agent's History tab (SYA-609): everything it said and heard, on every channel, and its Claude Code
// work sessions (on this computer and carried over from another), in one read-only timeline, newest
// last. "Load older" pages back (GET /api/bot/<bot>/history, commands/history-routes.ts); the search
// box asks the server, so it finds lines that are not loaded yet. A work session shows its words and
// the NAMES of the tools it called, never what went in or came out.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, clock, type HistoryLine } from '../api.ts'
import { dayOf, sourceChip, startsDay, whoLine } from '../history-view.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'

const PAGE = 50
const SEARCH_WAIT_MS = 350

/** What scrolls the page around `el`: its nearest scrolling ancestor, else the document. */
function scrollerOf(el: HTMLElement | null): HTMLElement {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

export function BotHistory({ bot }: { bot: string }) {
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [lines, setLines] = useState<HistoryLine[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [partial, setPartial] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Where to put the scroll after drawing: the end on a first page, the same line after older ones were put above.
  const keep = useRef<{ end: true } | { height: number } | null>(null)
  const ask = useRef(0)
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), SEARCH_WAIT_MS)
    return () => clearTimeout(t)
  }, [typed])

  useEffect(() => {
    const n = ++ask.current
    setLoading(true)
    setError(null)
    api.botHistory(bot, { q, limit: PAGE }).then(p => {
      if (n !== ask.current) return
      keep.current = { end: true }
      setLines(p.items); setCursor(p.cursor); setMore(p.more); setPartial(p.partial)
    }, (e: unknown) => {
      if (n === ask.current) setError(e instanceof Error ? e.message : String(e))
    }).finally(() => { if (n === ask.current) setLoading(false) })
  }, [bot, q])

  const loadOlder = () => {
    if (!cursor || loading) return
    const n = ++ask.current
    setLoading(true)
    setError(null)
    api.botHistory(bot, { q, limit: PAGE, before: cursor }).then(p => {
      if (n !== ask.current) return
      keep.current = { height: scrollerOf(list.current).scrollHeight }
      setLines(cur => [...p.items, ...cur]); setCursor(p.cursor); setMore(p.more); setPartial(p.partial)
    }, (e: unknown) => {
      if (n === ask.current) setError(e instanceof Error ? e.message : String(e))
    }).finally(() => { if (n === ask.current) setLoading(false) })
  }

  useLayoutEffect(() => {
    const k = keep.current
    if (!k) return
    keep.current = null
    const el = scrollerOf(list.current)
    if ('end' in k) el.scrollTop = el.scrollHeight
    else el.scrollTop += el.scrollHeight - k.height
  }, [lines])

  return (
    <Section title="History" note="every channel and its work sessions, read-only" testid="bot-history">
      <Input
        type="search"
        value={typed}
        onChange={e => setTyped(e.target.value)}
        placeholder="Search the whole history"
        aria-label="Search the history"
        data-testid="history-search"
      />
      {error && <ErrorBox error={error} />}
      {more && (
        <Button variant="outline" size="sm" className="self-center" disabled={loading || !cursor} onClick={loadOlder} data-testid="history-older">
          {loading ? 'Loading…' : 'Load older'}
        </Button>
      )}
      {partial && <div className="text-xs text-faint" role="status">Some of the history could not be read this time; load older again to keep going.</div>}
      {!loading && !error && lines.length === 0 && (
        <div className="text-sm text-dim" data-testid="history-empty">{q ? `Nothing in ${bot}'s history says "${q}".` : `Nothing in ${bot}'s history yet.`}</div>
      )}
      {loading && lines.length === 0 && <div className="text-sm text-faint">Loading…</div>}
      <ol ref={list} className="flex min-w-0 flex-col gap-1" aria-label={`${bot}'s history, oldest first`}>
        {lines.map((l, i) => (
          <li key={l.key} className="flex min-w-0 flex-col gap-1">
            {startsDay(lines, i) && <div className="mt-3 text-center text-xs font-medium text-faint">{dayOf(l.ts)}</div>}
            <HistoryRow line={l} agent={bot} />
          </li>
        ))}
      </ol>
    </Section>
  )
}

function HistoryRow({ line, agent }: { line: HistoryLine; agent: string }) {
  const chip = sourceChip(line)
  const tools = line.kind === 'tools'
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-card border border-line-soft bg-surface px-3 py-2" data-testid="history-line" data-source={line.source}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
        <Badge variant={chip.tone}>{chip.label}</Badge>
        {line.folder && <Badge variant="outline" title={line.folder}>another computer</Badge>}
        <span className="min-w-0 truncate">{whoLine(line, agent)}</span>
        {line.thread && line.thread !== 'main' && <span className="truncate text-faint">#{line.thread}</span>}
        <time className="ml-auto shrink-0 text-faint" dateTime={line.ts} title={new Date(line.ts).toLocaleString()}>{clock(line.ts)}</time>
      </div>
      {line.subject && <div className="text-sm font-medium">{line.subject}</div>}
      {tools
        ? <div className="font-mono text-xs break-words text-dim">{line.text}</div>
        : <div className="text-sm break-words whitespace-pre-wrap">{line.text}</div>}
    </div>
  )
}
