// What was said: the last question with its answer, and the lines before it. How a
// line's text is drawn is the page's (`render`): links, pictures, markdown.

import type { ReactNode } from 'react'
import type { SdkLine } from '../browser/conversation.ts'

type Line = Pick<SdkLine, 'id' | 'from' | 'text'>

/** "You said …" and the answer (tap to hear it again). */
export function Answer<L extends { id: string; text: string }>({
  heard, typed = false, replies, onReplay, render = l => l.text, said = 'You said', wrote = 'You wrote', replied = 'Reply · tap to replay',
  replayTitle = 'Tap to hear it again', empty,
}: {
  heard: string
  typed?: boolean
  replies: readonly L[]
  onReplay?: () => void
  render?: (l: L) => ReactNode
  said?: ReactNode
  wrote?: ReactNode
  replied?: ReactNode
  replayTitle?: string
  /** Shown before anything was said, in the place that is kept; without it there is no such place. */
  empty?: ReactNode
}) {
  if (!heard && replies.length === 0) return empty === undefined ? null : <div className="psdk-answer empty">{empty}</div>
  return (
    <div className="psdk-answer">
      {heard && (
        <div className="psdk-heard">
          <div className="psdk-cap">{typed ? wrote : said}</div>
          <div>“{heard}”</div>
        </div>
      )}
      {replies.length > 0 && (
        // A tap on a link in the answer opens the link; it does not also replay.
        <div className="psdk-reply" onClick={e => { if (!(e.target instanceof Element && e.target.closest('a'))) onReplay?.() }} title={replayTitle}>
          <div className="psdk-cap">{replied}</div>
          {replies.map(r => <div key={r.id} className="psdk-reply-text">{render(r)}</div>)}
        </div>
      )}
    </div>
  )
}

/** The conversation as plain lines, oldest first. */
export function Conversation<L extends Line>({ lines, you = 'you', bot, render = l => l.text, limit }: {
  lines: readonly L[]
  you?: ReactNode
  bot?: ReactNode
  render?: (l: L) => ReactNode
  /** Only the last ones. */
  limit?: number
}) {
  return (
    <div className="psdk-lines">
      {(limit ? lines.slice(-limit) : lines).map(l => (
        <div key={l.id} className={`psdk-line ${l.from}`}>
          <span className="psdk-cap">{l.from === 'me' ? you : bot}</span> {render(l)}
        </div>
      ))}
    </div>
  )
}
