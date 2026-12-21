// What a bot may put on the canvas as a `view`: one page of this same dashboard, shown in a
// frame of it. Pure, so the bot's tool (channels/web), the daemon's answer and the page that
// draws the frame all apply the one rule.
//
// A view is NEVER a URL. It is an absolute path, `/`, then plain path characters, that names a
// real page: one of nav.ts's PAGES, or one tab of a bot's page (bot-tabs.ts). Nothing else
// gets through: no scheme, no host (`//host`, `/\host`), no `.` or `..` segment, no `%` in the
// path (an escaped `/`, `\` or `.` is how a filter is walked around), no fragment, no control
// character. The query may only use a short set of plain characters.
//
// Not allowed even though they are real pages, and why:
//   /talk              holds the canvas itself: a frame of it in a frame of it, without end.
//   /bot/<name>        the Chat tab, the same page as Talk.
//   /terminal, /setup, /access
//                      type into a live session, change the computer, change who may sign in:
//                      a bot has no reason to put one up for the person to tap through.

import { PAGES } from '../lib/core/nav.ts'
import { BOT_TABS } from '../lib/core/bot-tabs.ts'

/** The most a path (with its query) may be. */
export const MAX_VIEW_CHARS = 512

const NOT_FRAMED = new Set(['/talk', '/terminal', '/setup', '/access'])
const PATH_CHARS = /^\/[A-Za-z0-9._~\-/]*$/
const QUERY_CHARS = /^[A-Za-z0-9._~\-%=&+,:@/]*$/
/** A bot's name in an address: what route-kit's BOT_IN_PATH_RE lets a path carry. */
const BOT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export type ViewCheck = { ok: true; path: string } | { ok: false; error: string }

const refuse = (error: string): ViewCheck => ({ ok: false, error })

/** The pages a view may name, as the bot is told them. */
export function viewablePages(): string[] {
  return [
    ...PAGES.map(p => p.path).filter(p => !NOT_FRAMED.has(p)),
    ...BOT_TABS.filter(t => t.id !== 'chat').map(t => `/bot/<name>/${t.id}`),
  ]
}

/** `path` is what to show (`/bot/alpha/board`, `/schedules?…`); on success, the same path with
 *  its `embed` parameter, which the page adds itself, taken off. */
export function checkViewPath(input: unknown): ViewCheck {
  if (typeof input !== 'string' || !input) return refuse('view must be a path of this dashboard, like "/schedules" or "/bot/<name>/board"')
  if (input.length > MAX_VIEW_CHARS) return refuse(`view is longer than ${MAX_VIEW_CHARS} characters`)
  if (!input.startsWith('/') || input.startsWith('//')) return refuse(`view must be a path on this dashboard starting with a single "/", not "${input.slice(0, 40)}"`)
  if (input.includes('#')) return refuse('view must not have a #fragment')
  const q = input.indexOf('?')
  const pathPart = q < 0 ? input : input.slice(0, q)
  const queryPart = q < 0 ? '' : input.slice(q + 1)
  if (!PATH_CHARS.test(pathPart)) return refuse('view has a character a path of this dashboard never has (no scheme, host, backslash, "%" or space)')
  if (!QUERY_CHARS.test(queryPart)) return refuse('view has a character in its query that is not allowed')
  // A page may follow an address in its own query (a "next"); nothing here is one.
  if (queryPart.includes('//')) return refuse('view must not carry an address in its query')
  const path = pathPart.length > 1 ? pathPart.replace(/\/+$/, '') : pathPart
  if (path.includes('//')) return refuse('view must not have an empty path segment')
  const segments = path.split('/').slice(1)
  if (segments.some(s => s === '.' || s === '..')) return refuse('view must not have "." or ".." in its path')

  if (NOT_FRAMED.has(path)) return refuse(`${path} cannot be shown on the canvas`)
  const page = PAGES.find(p => p.path === path)
  const tab = segments[0] === 'bot' && segments.length === 3 ? BOT_TABS.find(t => t.id === segments[2]) : undefined
  const botTab = tab && tab.id !== 'chat' && BOT_SEGMENT.test(segments[1]!)
  if (!page && !botTab) {
    return refuse(`no such page to show: ${path}. Pages: ${viewablePages().join(', ')}`)
  }
  // `embed` is the page's own parameter; a bot's copy of it is dropped.
  const kept = queryPart.split('&').filter(kv => kv && kv.split('=')[0] !== 'embed')
  return { ok: true, path: kept.length ? `${path}?${kept.join('&')}` : path }
}

/** The address the frame loads: the view with the page's no-chrome mode on (ui/embed.ts). */
export function embedSrc(path: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}embed=1`
}
