// What a clone on a worker is doing, as read-only text. A worker clone is a headless process (no terminal pane to capture), so its
// "terminal" is the feed of what it reported: its own words, the tools it called, its notes and errors. The primary keeps the newest
// part in memory as it reads the clone's events (they are dropped from the job's log once read). Pure: events in, lines out.

/** The kinds of event that show in the feed (a `link` and a `limit` are shown elsewhere). */
export type FeedKind = 'text' | 'tool' | 'progress' | 'note' | 'error'
export interface FeedLine { at: number; kind: FeedKind; text: string }

/** At most this many lines, and this many characters in all, are kept per clone: a long run never loads megabytes. */
export const FEED_MAX_LINES = 200
export const FEED_MAX_CHARS = 24_000
/** One entry is cut to this many characters. */
export const FEED_LINE_MAX = 600
/** After this long without an event a worker clone reads as idle (the same window as the dashboard's "working" dot). */
export const FEED_WORKING_MS = 2 * 60_000

const KIND_LABEL: Record<FeedKind, string> = { text: 'says', tool: 'tool', progress: 'step', note: 'note', error: 'error' }

// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g

/** Plain text for one entry: control characters out, whitespace collapsed to one line, cut. */
export function feedText(s: string, max = FEED_LINE_MAX): string {
  const t = s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Add entries, newest last, and drop the oldest past the line and character caps. Returns a new list. `hidden` (e.g. secretKinds) = true skips an entry. */
export function appendFeed(feed: readonly FeedLine[], add: readonly { at: number; kind: FeedKind; text: string }[], hidden: (text: string) => boolean = () => false): FeedLine[] {
  const out = [...feed]
  for (const a of add) {
    const raw = a.text
    if (!raw.trim()) continue
    out.push({ at: a.at, kind: a.kind, text: hidden(raw) ? '(withheld: it looked like it held a secret)' : feedText(raw) })
  }
  let chars = out.reduce((n, l) => n + l.text.length, 0)
  while (out.length > FEED_MAX_LINES || (chars > FEED_MAX_CHARS && out.length > 1)) chars -= out.shift()!.text.length
  return out
}

/** `working` while an event is fresh and the newest is not an error; `idle` otherwise; `unknown` when nothing has been seen. */
export type FeedState = 'working' | 'idle' | 'unknown'
export function feedState(feed: readonly FeedLine[], lastEventAt: number | undefined, now: number): FeedState {
  const at = lastEventAt ?? feed.at(-1)?.at
  if (at === undefined) return 'unknown'
  if (feed.at(-1)?.kind === 'error') return 'idle'
  return now - at <= FEED_WORKING_MS ? 'working' : 'idle'
}

const clock = (at: number): string => { const d = new Date(at); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` }

/** The text the dashboard shows: a heading that says what this is, then one line per entry. */
export function feedView(feed: readonly FeedLine[], computer: string, state: FeedState): string {
  const head = [`Activity of this clone on ${computer} (what it reported, not a raw terminal). Times are local.`, state === 'working' ? 'Working now: a message you send is read at its next step.' : state === 'idle' ? 'Idle, waiting for you: a message you send is picked up right away.' : 'No report seen yet.']
  if (!feed.length) return [...head, '', 'Nothing has been reported since this computer last started; new activity appears here.'].join('\n')
  return [...head, '', ...feed.map(l => `${clock(l.at)} ${KIND_LABEL[l.kind]}: ${l.text}`)].join('\n')
}

/** What Wake says for a clone on a worker: there is no pane to type into, so nothing is held back and nothing needs waking. */
export function remoteWakeWords(state: FeedState, computer: string): string {
  if (state === 'working') return `${computer} is running it now; your messages go straight to it and it reads them at its next step.`
  if (state === 'idle') return `It is idle on ${computer}; your messages go straight to it and it answers when it gets them.`
  return `It runs on ${computer}; your messages go straight to it (nothing is held here).`
}
