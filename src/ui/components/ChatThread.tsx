// A web-chat thread as chat bubbles. Presentational: the caller owns the socket
// (useChatThread) and passes the lines in. Features are capability props:
//   composer  text box + Send
//   attach    image button; picked pictures are staged as thumbnails and sent with the caption
//   readOnly  forces both off
// `[attached image: <path>]` lines render inline when the path is in this bot's
// attachments dir; an audio `file` marker renders as a player.
// `links`: http(s) addresses open in a new tab (not inside code blocks).
// `reactions`: double-tap/double-click a bubble to 👍; the ☺ button or a right-click
// opens a picker. A single tap and a long-press are left to the browser.
// `others`: what the bot did on its other channels, set in among the lines by time (the timeline,
// chat-timeline.ts), read-only. The operator's own Telegram chat shows as bubbles like the
// thread's; everything else is a slim dimmed background row, opened on tap, and a run of them
// folds into "+N background events". `filter` is the chip chosen. The text from another channel
// is plain (never markers, links or HTML) and attachments are names only.

import {
  useEffect, useLayoutEffect, useRef, useState,
  type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import { api, type ChannelItem, type ChatLine } from '../api.ts'
import type { ReactionSummary } from '../../lib/channels/chat-reactions.ts'
import {
  DEFAULT_REACTION, REACTION_PICKER, hasReaction, isDoubleTap, reactionsSig, toggledReactions, type Tap,
} from '../../lib/channels/chat-reactions.ts'
import { splitMarkers } from '../../lib/channels/chat-markers.ts'
import { splitCode } from '../chat-code.ts'
import { LinkedText } from './LinkedText.tsx'
import { addStaged, removeStaged, sendPlan, type Staged } from '../chat-staging.ts'
import { SOURCE_LABEL } from '../chat-activity.ts'
import { partiesOf, whoOf } from '../chat-people.ts'
import { CHANNEL_TAG, buildTimeline, foldLabel, previewOf, type Channel, type ChatFilter } from '../chat-timeline.ts'

/** A code block in a message: monospace, scrolls sideways, its own Copy (just this block). */
function CodeBlock({ code, copy, lang }: { code: string; copy: string; lang?: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('')
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(''), 1500)
    return () => clearTimeout(t)
  }, [state])
  return (
    <div className="chat-code">
      <pre><code>{code}</code></pre>
      <button type="button" className="chat-code-copy" aria-label={lang ? `Copy ${lang} code` : 'Copy code'}
        onClick={e => { e.stopPropagation(); copyText(copy).then(() => setState('copied'), () => setState('failed')) }}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </button>
    </div>
  )
}

/** One message body: text runs (code blocks set apart, addresses linked when `links`) and inline attachments, in order. */
export function MessageBody({ bot, text, onImage, onLoad, links = false }: {
  bot: string; text: string; onImage?: (url: string) => void; onLoad?: () => void
  /** Show http(s) addresses as links (off: plain text). */
  links?: boolean
}) {
  const parts = splitMarkers(bot, text)
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'text') {
          return splitCode(p.text).map((c, j) => c.kind === 'code'
            ? <CodeBlock key={`${i}.${j}`} code={c.code} copy={c.copy} lang={c.lang} />
            : <div key={`${i}.${j}`} className="chat-text"><LinkedText text={c.text} links={links} /></div>)
        }
        if (p.kind === 'image') {
          return (
            <button key={i} type="button" className="chat-img" onClick={e => { e.stopPropagation(); onImage?.(p.url) }} title="Tap to enlarge">
              <img src={p.url} alt={p.name} loading="lazy" onLoad={onLoad} />
            </button>
          )
        }
        if (p.kind === 'audio') {
          // preload="metadata" fetches only enough for the length. The link is the fallback for an unsupported codec.
          return (
            <div key={i} className="chat-audio" onClick={e => e.stopPropagation()}>
              <audio controls preload="metadata" src={p.url} />
              <a className="chat-file tiny" href={p.url} download={p.name}>⬇ {p.name}</a>
            </div>
          )
        }
        return (
          <a key={i} className="chat-file" href={p.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>
            📎 {p.name}
          </a>
        )
      })}
    </>
  )
}

/** A tap this soon after the viewer opens is the tail of the tap that opened it. */
const VIEWER_GRACE_MS = 350

/** Full-screen view of one picture; tap anywhere (or Escape) to close. `over`: stays on top of it. */
export function ImageViewer({ url, onClose, over }: { url: string | null; onClose: () => void; over?: ReactNode }) {
  const openedAt = useRef(0)
  useEffect(() => {
    if (!url) return
    openedAt.current = performance.now()
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [url, onClose])
  if (!url) return null
  return (
    <div className="chat-viewer" role="dialog" aria-label="Picture"
      onClick={() => { if (performance.now() - openedAt.current >= VIEWER_GRACE_MS) onClose() }}>
      <img src={url} alt="" />
      {over && <div className="chat-viewer-over" onClick={e => e.stopPropagation()}>{over}</div>}
    </div>
  )
}

const timeOf = (ts: string) => {
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export interface ChatThreadProps {
  bot: string
  thread: string
  /** The thread's lines, in thread order (from useChatThread). */
  lines: ChatLine[]
  /** Socket state, shown as a small dot. Omit to hide it. */
  live?: boolean
  composer?: boolean
  attach?: boolean
  readOnly?: boolean
  /** Display transform for a line's text (e.g. strip a machine suffix). */
  formatText?: (line: ChatLine) => string
  /** Labels for the two sides. */
  youLabel?: string
  botLabel?: string
  /** Called with the new line's id (and the text sent) after a successful send/attach. */
  onSent?: (id: string, text: string) => void
  /** How text and pictures are sent (default: straight to the chat API). The talk pages pass their talk SDK's. */
  sender?: ChatSender
  /** Extra controls at the end of the composer row (e.g. a push-to-talk mic). */
  composerExtra?: ReactNode
  /** A line just above the composer (e.g. that mic's status). */
  composerNote?: ReactNode
  /** Stays on top of a full-screen picture. */
  viewerOver?: ReactNode
  /** Shown when the thread has no lines. */
  emptyText?: string
  className?: string
  /** Size the list so the whole thread, composer included, ends at the screen bottom and follows the keyboard. */
  fit?: boolean
  /** Emoji reactions: double-tap to 👍, a picker, chips under the bubble. Off unless set. */
  reactions?: boolean
  /** How a reaction is sent (default: straight to the chat API). The talk pages pass their talk SDK's. */
  reactor?: Reactor
  /** http(s) addresses in messages are links (new tab). Off unless set: plain text. */
  links?: boolean
  /** The bot's other channels (Telegram, mail, schedules), shown among the lines by time. Omit for just the thread. */
  others?: readonly ChannelItem[]
  /** Which of them show (default all). */
  filter?: ChatFilter
}

/**
 * How a reaction is sent: put `emoji` on (remove=false) or take it off message
 * `id`; answers the message's reactions afterwards. Default: the chat API.
 */
export type Reactor = (id: string, emoji: string, remove: boolean) => Promise<{ reactions: ReactionSummary[] }>

/** The send path a composer uses. The talk pages route it through their talk SDK (chat.send / chat.attach). */
export interface ChatSender {
  text(text: string): Promise<{ id: string }>
  pictures(files: File[], caption: string): Promise<{ id: string }>
}

export interface ChatComposerProps {
  bot: string
  thread: string
  /** Default: POST …/send and …/attach directly. */
  sender?: ChatSender
  /** A text box + Send. */
  composer?: boolean
  /** An image button. */
  attach?: boolean
  /** A one-line <input> instead of the growing textarea. */
  singleLine?: boolean
  placeholder?: string
  /** Called synchronously in the send gesture, before the request, so a page can bank a user activation. */
  onBeforeSend?: () => void
  onSent?: (id: string, text: string) => void
  /** Extra controls at the end of the row. */
  extra?: ReactNode
  className?: string
}

/** The send path for a web-chat thread: POST …/send (text) and …/attach (pictures). */
export function ChatComposer({
  bot, thread, composer = false, attach = false, singleLine = false, placeholder, onBeforeSend, onSent, extra, className, sender,
}: ChatComposerProps) {
  const sendText = (text: string) => (sender ? sender.text(text) : api.chatSend(bot, thread, text))
  const sendPictures = (files: File[], caption: string) => (sender ? sender.pictures(files, caption) : api.chatAttach(bot, thread, files, caption))
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Staged pictures go out with the caption as one message. Thumbnails are object URLs, revoked on exit.
  const [staged, setStaged] = useState<Staged<File>[]>([])
  const stagedRef = useRef(staged)
  stagedRef.current = staged
  useEffect(() => () => { for (const x of stagedRef.current) URL.revokeObjectURL(x.url) }, [])
  const fileRef = useRef<HTMLInputElement | null>(null)

  const fail = (e: unknown) => {
    setErr(e instanceof Error ? e.message : String(e))
  }

  const stage = (files: FileList | null) => {
    if (files && files.length) {
      const r = addStaged(staged, [...files], f => URL.createObjectURL(f))
      setStaged(r.list)
      setErr(r.error || null)
    }
    if (fileRef.current) fileRef.current.value = ''
  }
  const unstage = (key: string) => {
    const r = removeStaged(staged, key)
    if (r.removed) URL.revokeObjectURL(r.removed.url)
    setStaged(r.list)
  }

  const send = async (ev?: FormEvent) => {
    ev?.preventDefault()
    if (busy) return
    const plan = sendPlan(draft, attach ? staged : [])
    if (plan.kind === 'none') return
    try { onBeforeSend?.() } catch { /* */ }
    setBusy(true); setErr(null)
    try {
      if (plan.kind === 'text') {
        const r = await sendText(plan.text)
        setDraft('')
        onSent?.(r.id, plan.text)
      } else {
        const sent = staged
        const r = await sendPictures(sent.map(x => x.file), plan.caption)
        setDraft('')
        for (const x of sent) URL.revokeObjectURL(x.url)
        setStaged(cur => cur.filter(x => !sent.includes(x)))
        onSent?.(r.id, plan.caption)
      }
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
  }
  const canSend = !!draft.trim() || (attach && staged.length > 0)

  if (!composer && !attach && !extra) return null
  const ph = placeholder ?? `Message ${bot}`
  return (
    <>
      {err && <div className="chat-err small">{err}</div>}
      {attach && staged.length > 0 && (
        <div className="chat-staged" aria-label="Pictures to send">
          {staged.map(x => (
            <div key={x.key} className="chat-staged-item">
              <img src={x.url} alt={x.file.name} />
              <button type="button" className="chat-staged-x" disabled={busy} onClick={() => unstage(x.key)}
                aria-label={`Remove ${x.file.name}`} title="Remove">×</button>
            </div>
          ))}
          <span className="tiny faint">{busy ? 'Sending…' : composer ? 'Add a caption, then Send' : ''}</span>
        </div>
      )}
      <form className={`chat-composer${singleLine ? ' single' : ''}${className ? ` ${className}` : ''}`} onSubmit={send}>
        {attach && (
          <>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => stage(e.target.files)} />
            <button type="button" className="chat-attach" disabled={busy} onClick={() => fileRef.current?.click()}
              aria-label="Send a picture" title="Send a picture">📷</button>
          </>
        )}
        {composer && (singleLine
          ? <input type="text" className="chat-input" value={draft} placeholder={ph} enterKeyHint="send" autoComplete="off"
              onChange={e => setDraft(e.target.value)} onKeyDown={onKey} disabled={busy} aria-label={ph} />
          : <textarea className="chat-input" rows={1} value={draft} placeholder={ph}
              onChange={e => setDraft(e.target.value)} onKeyDown={onKey} disabled={busy} aria-label={ph} />)}
        {(composer || (attach && staged.length > 0)) && <button type="submit" className="chat-send" disabled={busy || !canSend}>Send</button>}
        {extra}
      </form>
    </>
  )
}

const mine = (rs: readonly ReactionSummary[] | undefined, emoji: string) =>
  hasReaction({ reactions: rs ? [...rs] : undefined }, emoji, 'human')

function chipTitle(r: ReactionSummary, youLabel: string, botLabel: string): string {
  return r.by.map(b => (b === 'human' ? youLabel : botLabel)).join(' and ')
}

/** The reactions under a bubble. Tapping one toggles your own. */
function ReactionChips({ reactions, youLabel, botLabel, onToggle }: {
  reactions: readonly ReactionSummary[]; youLabel: string; botLabel: string; onToggle: (emoji: string) => void
}) {
  if (!reactions.length) return null
  return (
    <div className="chat-reactions">
      {reactions.map(r => {
        const own = r.by.includes('human')
        const who = chipTitle(r, youLabel, botLabel)
        return (
          <button key={r.emoji} type="button" className={`chat-chip${own ? ' mine' : ''}`}
            aria-pressed={own} title={who} aria-label={`${r.emoji} from ${who}`}
            onClick={e => { e.stopPropagation(); onToggle(r.emoji) }}>
            <span className="chat-chip-emoji">{r.emoji}</span>{r.by.length > 1 && <span className="chat-chip-n">{r.by.length}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** The small emoji picker over a bubble. Escape or a press outside closes it. */
function ReactionPicker({ reactions, onPick, onCopy, onClose }: {
  reactions: readonly ReactionSummary[] | undefined; onPick: (emoji: string) => void; onCopy?: () => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    // A press outside only dismisses; the click it becomes must not also 👍 the bubble below.
    // Swallowed once, briefly (a press that becomes a scroll sends no click).
    const eat = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault() }
    const onDown = (e: globalThis.PointerEvent) => {
      if (!ref.current || ref.current.contains(e.target as Node)) return
      addEventListener('click', eat, { capture: true, once: true })
      // Not cleared on unmount: closing is the unmount, and the swallow must outlive it.
      setTimeout(() => removeEventListener('click', eat, { capture: true }), 600)
      closeRef.current()
    }
    addEventListener('keydown', onKey)
    // Next tick, so the press that opened the picker does not close it.
    const t = setTimeout(() => addEventListener('pointerdown', onDown), 0)
    ref.current?.querySelector('button')?.focus({ preventScroll: true })
    return () => { clearTimeout(t); removeEventListener('keydown', onKey); removeEventListener('pointerdown', onDown) }
  }, [])
  return (
    <div ref={ref} className="chat-picker" role="menu" aria-label="React" onClick={e => e.stopPropagation()}>
      {REACTION_PICKER.map(e => (
        <button key={e} type="button" role="menuitemcheckbox" aria-checked={mine(reactions, e)}
          className={mine(reactions, e) ? 'mine' : ''} onClick={() => onPick(e)}>{e}</button>
      ))}
      {onCopy && <button type="button" role="menuitem" className="chat-picker-copy" onClick={onCopy} title="Copy the text">Copy</button>}
    </div>
  )
}

/** Copy text; navigator.clipboard needs a secure page, so fall back to a hidden textarea. */
async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return }
  } catch { /* fall through */ }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy') } finally { ta.remove() }
}

/** Does this target have its own tap/long-press (a picture, a link, a player, a button)? */
const ownGesture = (t: EventTarget | null) => t instanceof Element && !!t.closest('a, audio, img, button')

/** Is there a non-empty text selection inside `el`? */
function selectionInside(el: Element): boolean {
  const sel = getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false
  return [sel.anchorNode, sel.focusNode].some(n => !!n && el.contains(n))
}

/**
 * Bubble gestures: double-tap/double-click = 👍, right-click = picker.
 * Single taps and touch long-press (text selection) are left alone, and taps on
 * a picture, link, player or button never count towards a double-tap.
 */
function useReactGestures(enabled: boolean, onDoubleTap: () => void, onMenu: () => void) {
  const lastTap = useRef<Tap | null>(null)
  // Pointer kind of the last press, for contextmenu events that do not say.
  const lastPointer = useRef('')
  if (!enabled) return {}
  return {
    onPointerDown: (e: ReactPointerEvent) => { lastPointer.current = e.pointerType },
    // Inside our double-click window, stop the second press selecting a word, which would read as "selecting text".
    onMouseDown: (e: ReactMouseEvent) => {
      if (e.detail >= 2 && !ownGesture(e.target) && isDoubleTap(lastTap.current, { t: performance.now(), x: e.clientX, y: e.clientY })) e.preventDefault()
    },
    onContextMenu: (e: ReactMouseEvent) => {
      // Leave the browser's menu for touch long-press, picture/link/player/button targets, and selected text in this bubble.
      const pt = (e.nativeEvent as Partial<PointerEvent>).pointerType || lastPointer.current
      if (pt === 'touch' || pt === 'pen') return
      if (ownGesture(e.target) || selectionInside(e.currentTarget)) return
      e.preventDefault()
      lastTap.current = null
      onMenu()
    },
    onClick: (e: ReactMouseEvent) => {
      // Own-gesture targets handle themselves and also break a double-tap in progress.
      if (ownGesture(e.target)) { lastTap.current = null; return }
      const tap = { t: performance.now(), x: e.clientX, y: e.clientY }
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null
        // Clear the word some phones select on a double-tap.
        try { getSelection()?.removeAllRanges() } catch { /* */ }
        onDoubleTap()
        return
      }
      // Selecting text is not a tap.
      lastTap.current = selectionInside(e.currentTarget) ? null : tap
    },
  }
}

/** One message row: the bubble, its reactions, and (when open) the picker. */
function MessageRow({
  bot, line, text, reactions, canReact, picking, links, youLabel, botLabel, tags, onImage, onLoad, onReact, onPicker,
}: {
  bot: string; line: ChatLine; text: string; reactions: readonly ReactionSummary[] | undefined; canReact: boolean; picking: boolean; links: boolean
  youLabel: string; botLabel: string
  /** The channels it was on, when the chat shows more than one. */
  tags?: readonly Channel[]
  onImage: (url: string) => void; onLoad: () => void
  onReact: (emoji: string) => void; onPicker: (open: boolean) => void
}) {
  const gestures = useReactGestures(canReact, () => onReact(DEFAULT_REACTION), () => onPicker(true))
  return (
    <div className={`chat-row ${line.direction}${canReact ? ' reactable' : ''}`}>
      <div className="chat-col">
        {picking && (
          <ReactionPicker reactions={reactions} onClose={() => onPicker(false)}
            onPick={e => { onPicker(false); onReact(e) }}
            onCopy={text.trim() ? () => { onPicker(false); void copyText(text).catch(() => { /* */ }) } : undefined} />
        )}
        <div className="chat-bubble-wrap">
          <div className="chat-bubble" {...gestures}>
            <MessageBody bot={bot} text={text} onImage={onImage} onLoad={onLoad} links={links} />
            <div className="chat-meta tiny faint">
              <ChannelTags tags={tags} />{line.direction === 'in' ? youLabel : botLabel}{line.from_host ? ` via ${line.from_host}` : ''}{timeOf(line.ts) ? ` · ${timeOf(line.ts)}` : ''}
            </div>
          </div>
          {canReact && (
            <button type="button" className="chat-react-btn" aria-label="React" title="React"
              aria-haspopup="menu" aria-expanded={picking} onClick={() => onPicker(!picking)}>☺</button>
          )}
        </div>
        {canReact && reactions && reactions.length > 0 && (
          <ReactionChips reactions={reactions} youLabel={youLabel} botLabel={botLabel} onToggle={onReact} />
        )}
      </div>
    </div>
  )
}

/** Where a message was, as small tags: "Web", "Telegram", or both. Nothing when the chat shows one channel. */
function ChannelTags({ tags }: { tags?: readonly Channel[] }) {
  if (!tags?.length) return null
  return <>{tags.map(t => <span key={t} className={`chat-tag tag-${t}`}>{CHANNEL_TAG[t]}</span>)}</>
}

/** One of the operator's own Telegram messages, or the bot's answer to one: a bubble like the thread's, in plain text. */
function TelegramBubble({ item, youLabel, botLabel }: { item: ChannelItem; youLabel: string; botLabel: string }) {
  return (
    <div className={`chat-row ${item.direction}`}>
      <div className="chat-col">
        <div className="chat-bubble">
          {item.text && <div className="chat-text">{item.text}</div>}
          {item.files && <div className="chat-other-files tiny faint">📎 {item.files.join(', ')}</div>}
          <div className="chat-meta tiny faint">
            <ChannelTags tags={['telegram']} />{item.direction === 'in' ? youLabel : botLabel}{timeOf(item.ts) ? ` · ${timeOf(item.ts)}` : ''}
          </div>
        </div>
      </div>
    </div>
  )
}

/** A background event: one dimmed line (channel, who, the first words, the time); tap for the whole text. */
function EventRow({ bot, item, you }: { bot: string; item: ChannelItem; you: string }) {
  const [open, setOpen] = useState(false)
  const p = partiesOf(item, bot, you)
  return (
    <div className={`chat-event src-${item.source}${open ? ' open' : ''}`}>
      <button type="button" className="chat-event-line tiny" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="chat-src">{SOURCE_LABEL[item.source]}</span>
        <span className="chat-event-who">{whoOf(item, bot, you)}</span>
        {!open && <span className="chat-event-text">{previewOf(item)}</span>}
        <span className="chat-event-time">{timeOf(item.ts)}</span>
      </button>
      {open && (
        <div className="chat-event-body small">
          <div className="chat-event-between tiny faint">{p.from} → {p.to}</div>
          {item.subject && <div className="chat-other-subject">{item.subject}</div>}
          {item.text && <div className="chat-text">{item.text}</div>}
          {item.files && <div className="chat-other-files tiny faint">📎 {item.files.join(', ')}</div>}
        </div>
      )}
    </div>
  )
}

/** A run of background events as one line, "+N background events"; tap to list them. */
function FoldRow({ bot, items, you }: { bot: string; items: readonly ChannelItem[]; you: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`chat-fold${open ? ' open' : ''}`}>
      <button type="button" className="chat-event-line chat-fold-line tiny" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="chat-fold-sign" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span>{foldLabel(items.length)}</span>
      </button>
      {open && items.map(it => <EventRow key={it.key} bot={bot} item={it} you={you} />)}
    </div>
  )
}

/** Smallest list height `fit` will set; below that the page scrolls instead. */
const FIT_MIN_PX = 160

export function ChatThread({
  bot, thread, lines, live, composer = false, attach = false, readOnly = false,
  formatText, youLabel = 'you', botLabel, onSent, sender, composerExtra, composerNote, viewerOver, emptyText = 'No messages yet.', className, fit = false,
  reactions: reactionsOn = false, reactor, links = false, others, filter,
}: ChatThreadProps) {
  const rows = buildTimeline(lines, others ?? [], { filter })
  const lineText = (l: ChatLine) => (formatText ? formatText(l) : l.text)
  const [viewing, setViewing] = useState<string | null>(null)
  // Optimistic reactions until the lines catch up; dropped once the line says the same.
  const [over, setOver] = useState<Record<string, ReactionSummary[]>>({})
  const [picker, setPicker] = useState<string | null>(null)
  const [reactErr, setReactErr] = useState<string | null>(null)
  useEffect(() => {
    setOver(cur => {
      let changed = false
      const next: Record<string, ReactionSummary[]> = {}
      for (const [id, rs] of Object.entries(cur)) {
        const l = lines.find(x => x.id === id)
        if (l && reactionsSig(l) === reactionsSig({ reactions: rs })) { changed = true; continue }
        next[id] = rs
      }
      return changed ? next : cur
    })
  }, [lines])
  const shownReactions = (l: ChatLine) => over[l.id] ?? l.reactions
  const sendReaction: Reactor = reactor ?? ((id, emoji, remove) => api.chatReact(bot, thread, id, emoji, remove))
  const react = (l: ChatLine, emoji: string) => {
    const before = shownReactions(l)
    const remove = mine(before, emoji)
    setReactErr(null)
    setOver(cur => ({ ...cur, [l.id]: toggledReactions(before, emoji, !remove) }))
    sendReaction(l.id, emoji, remove)
      .then(r => setOver(cur => ({ ...cur, [l.id]: Array.isArray(r?.reactions) ? r.reactions : [] })))
      .catch(e => {
        setOver(cur => { const n = { ...cur }; delete n[l.id]; return n })
        setReactErr(e instanceof Error ? e.message : String(e))
      })
  }
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  // Stay pinned to the bottom unless the reader has scrolled up.
  const pinned = useRef(true)

  const onScroll = () => {
    const el = scrollRef.current
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [rows.length])
  // A loaded picture changes the height.
  const onImgLoad = () => {
    const el = scrollRef.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }

  // fit: list height = visible viewport - tab bar - list top - everything below the list. Measured in
  // document coordinates; re-measured on resize, keyboard and content changes.
  useLayoutEffect(() => {
    const root = rootRef.current
    const sc = scrollRef.current
    if (!fit || !root || !sc) return
    const tabbar = document.querySelector('.tabbar')
    let raf = 0
    const apply = () => {
      raf = 0
      const vv = window.visualViewport
      const vh = vv && Math.abs(vv.scale - 1) < 0.01 ? vv.height : window.innerHeight
      const r = sc.getBoundingClientRect()
      const below = root.getBoundingClientRect().bottom - r.bottom
      // The phone's tab bar (App.tsx) covers the bottom of the screen; 0 where it is not shown.
      const bar = tabbar?.getBoundingClientRect().height ?? 0
      const h = Math.max(FIT_MIN_PX, Math.floor(vh - bar - (r.top + window.scrollY) - below - 8))
      const px = `${h}px`
      if (sc.style.height !== px) { sc.style.height = px; sc.style.maxHeight = 'none' }
      if (pinned.current) sc.scrollTop = sc.scrollHeight
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply) }
    apply()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    ro?.observe(root)
    ro?.observe(document.body)
    if (tabbar) ro?.observe(tabbar) // it steps aside while typing
    addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro?.disconnect()
      removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      sc.style.height = ''; sc.style.maxHeight = ''
    }
  }, [fit])

  return (
    <div ref={rootRef} className={`chat-thread${fit ? ' fit' : ''}${className ? ` ${className}` : ''}`}>
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        {rows.length === 0 && <div className="chat-empty small muted">{emptyText}</div>}
        {rows.map(r => {
          if (r.kind === 'fold') return <FoldRow key={r.key} bot={bot} items={r.items} you={youLabel} />
          if (r.kind === 'event') return <EventRow key={r.key} bot={bot} item={r.item} you={youLabel} />
          if (r.item) return <TelegramBubble key={r.key} item={r.item} youLabel={youLabel} botLabel={botLabel ?? bot} />
          const l = r.line!
          return (
            <MessageRow key={r.key} bot={bot} line={l} text={lineText(l)}
              reactions={shownReactions(l)} canReact={reactionsOn} picking={picker === l.id} links={links}
              youLabel={youLabel} botLabel={botLabel ?? bot} tags={others ? r.channels : undefined} onImage={setViewing} onLoad={onImgLoad}
              onReact={e => react(l, e)} onPicker={open => setPicker(open ? l.id : null)} />
          )
        })}
      </div>
      {reactErr && <div className="chat-err small" role="alert">{reactErr}</div>}
      {live !== undefined && (
        <div className="chat-status tiny faint">{live ? '● live' : '○ reconnecting'}</div>
      )}
      {!readOnly && composerNote}
      <ChatComposer
        bot={bot}
        thread={thread}
        composer={composer && !readOnly}
        attach={attach && !readOnly}
        placeholder={`Message ${botLabel ?? bot}`}
        onSent={(id, text) => { pinned.current = true; onSent?.(id, text) }}
        sender={sender}
        extra={readOnly ? undefined : composerExtra}
      />
      <ImageViewer url={viewing} onClose={() => setViewing(null)} over={viewerOver} />
    </div>
  )
}
