// Searching inside one bot's web chat: the rules the server (chat/store.ts searchThread) and the
// page share. Pure, no DOM, no file reads.
//
// The query is plain words, never a pattern: it is trimmed, folded to lower case and matched as a
// substring. A file marker line ("[attached image: /…/<id>]") matches by the name the sender gave
// the file only, never by its stored path, so searching "channels" finds no picture.

import { MARKER_RE, parseMarkerBody } from './markers.ts'

/** The longest query read; a longer one is cut. */
export const SEARCH_Q_MAX = 100
/** Hits one search returns (newest first); `more` says there were others. */
export const SEARCH_LIMIT = 50
/** Characters of a message shown around the match. */
export const SNIPPET_CHARS = 120

/** One hit, as the server answers it. */
export interface SearchHit {
  id: string
  direction: 'in' | 'out'
  ts: string
  /** A short piece of the message with the match in it. */
  snippet: string
  /** Only in a search across threads: the thread the message is in and its title. */
  thread?: string
  title?: string
  /** Who said it, when a search with its own rule (SearchLook) says so. */
  who?: string
}
export interface SearchResult {
  hits: SearchHit[]
  more: boolean
}
/** One hit of a search across every agent: the agent, its thread and the thread's title. */
export interface AgentHit extends SearchHit {
  agent: string
  thread: string
  title: string
}
export interface EveryAgentResult {
  /** Newest first. */
  hits: AgentHit[]
  more: boolean
  /** Send it back for the hits after these. */
  cursor: string | null
  /** With `more`: every match since this time has been given. */
  searchedBack: string | null
}

/** The query as it is matched: trimmed, whitespace folded, lower case, cut to SEARCH_Q_MAX. '' = nothing to search. */
export function normalizeQuery(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_Q_MAX).toLowerCase()
}

/** A search the page should send: at least 2 characters (one letter matches nearly everything). */
export function worthSearching(q: string): boolean {
  return normalizeQuery(q).length >= 2
}

/** What a message is searched as: its words, a file marker line as the file's name. */
export function searchableText(text: unknown): string {
  return String(text ?? '')
    .split('\n')
    .map(line => {
      const m = MARKER_RE.exec(line.trim())
      if (!m) return line
      const b = parseMarkerBody(m[2]!)
      return b.label ?? b.path.split('/').pop() ?? ''
    })
    .join('\n')
}

/** Where the query is in a message (-1: not at all). `q` is already normalised. */
export function matchIndex(text: unknown, q: string): number {
  if (!q) return -1
  return searchableText(text).replace(/\s+/g, ' ').toLowerCase().indexOf(q)
}

/**
 * A short one-line piece of the message around the first match, with "…" where it is cut.
 * Whitespace is folded. The match keeps its original letters.
 */
export function snippetOf(text: unknown, q: string, chars = SNIPPET_CHARS): string {
  const flat = searchableText(text).replace(/\s+/g, ' ').trim()
  const at = q ? flat.toLowerCase().indexOf(q) : -1
  if (flat.length <= chars) return flat
  const start = at < 0 ? 0 : Math.max(0, Math.min(at - Math.floor((chars - q.length) / 3), flat.length - chars))
  const end = Math.min(flat.length, start + chars)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`
}

/** The snippet cut in three, for drawing the match in bold. No match: all of it is `before`. */
export function splitSnippet(snippet: string, q: string): { before: string; match: string; after: string } {
  const at = q ? snippet.toLowerCase().indexOf(q) : -1
  if (at < 0) return { before: snippet, match: '', after: '' }
  return { before: snippet.slice(0, at), match: snippet.slice(at, at + q.length), after: snippet.slice(at + q.length) }
}
