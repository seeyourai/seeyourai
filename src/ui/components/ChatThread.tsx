// A web-chat thread as chat bubbles. Presentational: the caller owns the socket
// (useChatThread) and passes the lines in. Features are capability props:
//   composer  text box (one line, growing to six) and ONE round button: the microphone when `composerMic` is
//             given and nothing is typed or attached, else Send (talk-chat.ts composerButton)
//   attach    paperclip button; picked, pasted or dropped files are staged (a picture as a thumbnail,
//             any other file as a chip) and sent with the caption
//   readOnly  forces both off
// `[attached image: <path>]` lines render inline when the path is in this bot's
// attachments dir (2+ in a row as an album); an audio `file` marker renders as a player, a video
// as a video, any other file as a file bubble (its own name and size, tap to download).
// Tapping a picture or video opens the viewer (MediaViewer.tsx) on all the loaded media.
// `links`: http(s) addresses open in a new tab (not inside code blocks).
// `reactions`: double-tap/double-click a bubble to 👍; the ☺ button or a right-click
// opens a picker. A single tap and a long-press are left to the browser.
// `working` row + message state (chat-status.ts): while the bot is on your message a quiet row in its place
// (its picture and three dots) ends the thread; your own message is drawn at once as "Sending…", a
// plain bubble once the server has it, and "Not sent" with Retry and Delete when it did not go (the
// text kept). The composer hands the send to the thread (`outbox`), which matches the server's line to
// the one shown. A composer without a thread round it (the Talk page's small one) sends as it always did.
// `others`: what the bot did on its other channels, set in among the lines by time (the timeline,
// chat-timeline.ts), read-only. The operator's own Telegram chat shows as bubbles like the
// thread's; everything else is a slim dimmed background row, opened on tap, and a run of them
// folds into "+N background events". `filter` is the chip chosen. The text from another channel
// is plain (never markers, links or HTML) and attachments are names only.

import { sendingLabel } from '../chat-composer-state.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { namesVersion, registeredBotNames, subscribeNames } from '../bot-identity.ts'
import { applySlash, filterSlashCommands, resolveSlashKey, slashQueryAt } from '../chat-slash.ts'
import { ANSWER_HINT, answerWords, cardState, chatCommandsOf, type ChatPart, DEFAULT_REACTION, hasReaction, isDoubleTap, openCard, parseDecision, parseSurface, REACTION_PICKER, reactionsSig, type ReactionSummary, replySnippet, splitMarkers, SURFACE_LABEL, type Tap, tappedChoice, toggledReactions } from '../../chat/view.ts'
import { usePoll } from '../hooks.ts'
import { applyMention, filterMentionCandidates, mentionQueryAt, resolveMentionKey } from '../chat-mentions.ts'
import { visibleViewportBox } from '../visible-viewport.ts'
import { BotPicture } from './BotPicture.tsx'
import { placeCloneLines } from '../../instances/view.ts'
import { CloneSideRow } from './CloneSideRow.tsx'
import {
  Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject,
} from 'react'
import { api, type ChannelItem, type ChatLine } from '../api.ts'
import { createPortal } from 'react-dom'
import { chatDrafts, shouldRefocusAfterSend } from '../chat-drafts.ts'
import { takeHandOff } from '../chat-handoff.ts'
import { splitCode, stripMarkdown } from '../chat-code.ts'
import { composerButton, fieldHeight } from '../talk-chat.ts'
import { LinkedText } from './LinkedText.tsx'
import { CodeBlock } from './CodeBlock.tsx'
import { RichText } from './RichText.tsx'
import { Markdown } from './Markdown.tsx'
import { Ticks, WorkingRow, useWorkRow } from './ChatTicks.tsx'
import { TurnBlock } from './ChatTurn.tsx'
import { madeOf, madeRows, noteStopped, readStopped, turnView, turnsOf, type Turn, type TurnView } from '../chat-turns.ts'
import { addTransferred, removeStaged, sendPlan, stagedViewerItems, type Staged } from '../chat-staging.ts'
import { dragDepth, dragHasFiles, filesFromTransfer } from '../chat-transfer.ts'
import { goneNote, groupParts, mediaOf, mediaParts, mediaSequence } from '../chat-media.ts'
import { AttachMenu } from './AttachMenu.tsx'
import { extLabel, fileIcon, safeDownloadName } from '../chat-files.ts'
import { bytes } from '../format.ts'
import { MediaViewer } from './MediaViewer.tsx'
import { Album, FileOrPreview, PictureBlock, VideoBlock, labelOf } from './chat-media-parts.tsx'
import { SOURCE_LABEL } from '../chat-activity.ts'
import { partiesOf, whoOf } from '../chat-people.ts'
import { CHANNEL_TAG, buildTimeline, foldLabel, previewOf, promptOf, runsLine, cadenceOf, scheduleOf, isRemoteBot, type Channel, type ChatFilter } from '../chat-timeline.ts'
import { copyText } from '../copy-text.ts'
import { arrivals, firstUnread, jumpCount, showsJump, withDayLines, type MoreState } from '../chat-history.ts'
import { parseAbout } from '../../lib/channels/task-about.ts'
import { parseSender, shortDeviceId, THIS_COMPUTER } from '../../access/view.ts'
import { deviceDisplay, useDeviceNames } from '../device-names.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ArrowDownIcon, ClockIcon, LoaderCircleIcon, XIcon, CopyIcon } from 'lucide-react'
import { TaskChip } from './TaskChip.tsx'
import { WhySources, useWhySources, whyBlockOf } from './WhySources.tsx'
import { Link } from './bot-parts.tsx'
import { scheduleHref } from '../../lib/core/links.ts'
import { canvasStore } from '../canvas/store.ts'
import { parseNote, parseTap, tapRowText } from '../canvas/phone.ts'
import { DecisionCard } from './DecisionCard.tsx'
import { isRefreshMessage } from '../canvas/fresh.ts'
import {
  GRACE_MS, NO_WORK_SEEN, awaiting, awaitingKey, discard, isOfflineError, markFailed, markRetry, markSent, markWaiting,
  pendingLine, resolvePending, seeWork, showsWorking, startSend, stateWord, timersWanted,
  failureText, waitingItems, retryDelay, shouldRetryWaiting, type Pending,
} from '../chat-status.ts'
import { deviceKV } from '../chat-seen.ts'
import { readOutbox, writeOutbox } from '../chat-outbox.ts'
import { useBotWorking } from '../useBotWorking.ts'
import { useComputer } from '../use-media.ts'
import { ChatCapsContext, FixedStatusContext, useChatCaps, withCaps, type ChatCaps, type FixedStatus } from '../chat-caps.ts'
import { isNote, outcomeStore, placeNotes } from '../permission-outcomes.ts'
import { PermissionOutcome } from './PermissionPrompts.tsx'

/** A message as the one line that quotes it: plain words. */
const quoteLine = (text: string): string => replySnippet(stripMarkdown(text))

/** One message body: text runs (code blocks set apart, addresses linked when `links`) and attachments, in order. */
export function MessageBody({ bot, text, onOpen, onLoad, onBroken, links = false, markdown = false, fromAgent }: {
  bot: string; text: string
  /** The sender's display name on messages sent by an agent. */
  fromAgent?: string
  /** A picture or video was tapped: its address. */
  onOpen?: (url: string) => void; onLoad?: () => void
  /** A picture or video the browser could not show (drawn as a file bubble instead). */
  onBroken?: (url: string) => void
  /** Show http(s) addresses as links (off: plain text). */
  links?: boolean
  /** Draw the text as Markdown (a bot's message). Off: plain text (the person's own). */
  markdown?: boolean
}) {
  const own = useChatCaps().media
  const blocks = groupParts(own ? splitMarkers(bot, text) : [{ kind: 'text', text }])
  const media = { onOpen, onLoad, onBroken }
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === 'album') return <Album key={i} images={b.images} {...media} />
        const p = b.part
        if (p.kind === 'text' && markdown) return <Markdown key={i} text={p.text} compact {...(own ? { bot } : { ownBot: '', remoteImages: 'tap' })} />
        if (p.kind === 'text') {
          return splitCode(p.text).map((c, j) => c.kind === 'code'
            ? <CodeBlock key={`${i}.${j}`} code={c.code} copy={c.copy} lang={c.lang} />
            : <div key={`${i}.${j}`} className="chat-text min-w-0 wrap-anywhere"><LinkedText text={c.text} links={links} bot={bot} /></div>)
        }
        if (p.kind === 'image') return <PictureBlock key={i} part={p} {...media} />
        if (p.kind === 'video') return <VideoBlock key={i} part={p} {...media} />
        if (p.kind === 'audio') {
          // preload="metadata" fetches only enough for the length. The link is the fallback for an unsupported codec.
          return (
            <div key={i} className="chat-audio min-w-0 max-w-full overflow-x-auto" onClick={e => e.stopPropagation()}>
              <audio controls preload="metadata" src={p.url} />
              <a className="chat-file tiny truncate" href={p.url} download={safeDownloadName(labelOf(p), p.name)}>⬇ {labelOf(p)}</a>
            </div>
          )
        }
        return <FileOrPreview key={i} part={p} fromAgent={fromAgent} />
      })}
    </>
  )
}

/** A message's already-split attachments (a Telegram message's): pictures inline (2+ as an album), videos as players, other files to download. */
function MediaParts({ parts, onOpen, onLoad, onBroken, fromAgent }: {
  parts: ChatPart[]; onOpen: (url: string) => void; onLoad: () => void; onBroken: (url: string) => void
  fromAgent?: string
}) {
  const media = { onOpen, onLoad, onBroken }
  return (
    <>
      {groupParts(parts).map((b, i) => {
        if (b.kind === 'album') return <Album key={i} images={b.images} {...media} />
        const p = b.part
        if (p.kind === 'image') return <PictureBlock key={i} part={p} {...media} />
        if (p.kind === 'video') return <VideoBlock key={i} part={p} {...media} />
        return <FileOrPreview key={i} part={p as Exclude<ChatPart, { kind: 'text' }>} fromAgent={fromAgent} />
      })}
    </>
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
  /** Set when this thread cannot take files: a paste or drop says so (this text) instead of doing nothing. */
  noFiles?: string
  readOnly?: boolean
  /** Display transform for a line's text (e.g. strip a machine suffix). */
  formatText?: (line: ChatLine) => string
  /** Labels for the two sides. */
  youLabel?: string
  botLabel?: string
  /**
   * A clone's own thread. What the clone says (replies, updates, Done) is a clone bubble with a clone badge, and its started
   * announcement is a quiet centred line. Talk between the clone and its original stays a quiet row. Without this prop (the
   * parent agent's chat) a clone update stays the dashed side row.
   */
  clone?: { original: string; originalLabel: string; /** It has not started: nothing shows it working, and no grace after a send. */ notStarted?: boolean }
  /**
   * One block per turn (chat-turns.ts): each answer carries its state ("Working for 3 min", "Done in 6 min",
   * "Stopped after 4 min") and what it made. `working`: a clone's own liveness (its agent's busy word is not
   * the clone's); absent = the bot list's. Without this prop, or for an agent that cannot say when it works
   * (another tool, an older computer, a member's view), the chat is drawn as before.
   */
  turns?: { working?: boolean }
  /** The Stop button while the agent works: what it does, and (for a clone, which is not the agent) whether it is working. Default: stop the agent (Esc in its pane); none on a clone. */
  interrupt?: { run: () => Promise<{ ok: boolean; state: string; detail?: string }>; working?: boolean }
  /** Called with the new line's id (and the text sent) after a successful send/attach. */
  onSent?: (id: string, text: string) => void
  /** How text and files are sent (default: straight to the chat API). The talk pages pass their talk SDK's. */
  sender?: ChatSender
  /** The round button at the end of the composer row while nothing is typed or attached (a push-to-talk mic). Send takes its place once there is something to send. */
  composerMic?: ReactNode
  /** A line just above the composer (e.g. that mic's status). */
  composerNote?: ReactNode
  /** A row after the last line, in the list (a call's "hearing you" bubble). */
  tail?: ReactNode
  /** Whether `tail` is drawn now: when it comes, a thread pinned to the bottom keeps its foot in view. */
  tailShown?: boolean
  /** Stays on top of a full-screen picture. */
  viewerOver?: ReactNode
  /** Shown when the thread has no lines. */
  emptyText?: string
  className?: string
  /** Size the list so the whole thread, composer included, ends at the screen bottom and follows the keyboard. */
  fit?: boolean
  /**
   * The smallest share of the screen `fit` will give the list (default 0.6). 0 lets whatever is
   * left be the height, for a call whose avatar already takes the top of the screen.
   */
  fitMinShare?: number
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
  /** Show the schedules' runs (default yes; the filter menu's switch). */
  showSchedules?: boolean
  /** Older history (useChatThread): loaded a page at a time when the top is reached or "Load earlier messages" is tapped. Omit for a thread held whole. */
  history?: ChatHistory
  /** A message to show: the view scrolls to it and it is marked (the chat search). `n` changes to scroll to the same one again. */
  focus?: { id: string; n: number } | null
  /** Reply to a message (a quote): "Reply" in a bubble's menu, a strip above the composer, a quoted header in the bubble. Needs `onJumpTo` for the header to be tappable. Off unless set. */
  replies?: boolean
  /** Bring a message into view: load older history if needed, scroll to it and mark it. Answers false when it cannot be reached (the quote then reads "original message not available"). */
  onJumpTo?: (id: string) => Promise<boolean>
  /** Something small under a line's bubble (Talk: how fast a spoken turn was answered, under the bot's line). */
  lineFooter?: (line: ChatLine) => ReactNode
  /** A row of its own after a line's row, over the whole width (a job: what it did next, the box that answers its question). */
  rowAfter?: (line: ChatLine) => ReactNode
  /** Who wrote this line, when it is neither of the two labels (a job's task comes from its agent, not from you). */
  whoOf?: (line: ChatLine) => string | undefined
  /** What this chat may ask the dashboard for beyond its own thread (chat-caps.ts). Default: all of it. A member's page turns the admin reads off. */
  caps?: Partial<ChatCaps>
  /** Edit and Delete in the menu of your own messages. Default true; false where the thread is kept elsewhere and cannot be changed from here. */
  ownEdits?: boolean
  /** With `caps.botStatus` off: whether the agent is running, as the page knows it (the messenger: /api/me). */
  fixedStatus?: FixedStatus
}

export interface ChatHistory {
  more: MoreState
  loading: boolean
  failed: boolean
  load: () => Promise<void>
  /** When this device last saw the chat, as the page opened: lines from the bot after it get the "New messages" line. */
  seenAt?: string
}

/**
 * How a reaction is sent: put `emoji` on (remove=false) or take it off message
 * `id`; answers the message's reactions afterwards. Default: the chat API.
 */
export type Reactor = (id: string, emoji: string, remove: boolean) => Promise<{ reactions: ReactionSummary[] }>

/** The send path a composer uses. The talk pages route it through their talk SDK (chat.send / chat.attach). */
export interface ChatSender {
  /** `replyTo`: the message this one answers, when the thread has replies on. */
  text(text: string, replyTo?: string): Promise<{ id: string }>
  /** Files of any type (pictures included) with an optional caption, as ONE message. */
  files(files: File[], caption: string, replyTo?: string): Promise<{ id: string }>
}

export interface ChatComposerProps {
  bot: string
  thread: string
  /** Default: POST …/send and …/attach directly. */
  sender?: ChatSender
  /** A text box + Send. */
  composer?: boolean
  /** A paperclip button, and paste and drop: send files of any type. */
  attach?: boolean
  /** Why files cannot be attached here; a pasted or dropped file shows it under the box. */
  noFiles?: string
  /** Where files may be dropped (default: nowhere; the chat thread passes itself). */
  dropRef?: RefObject<HTMLElement | null>
  /** Told when a file drag is over the drop area (to highlight it). */
  onDragging?: (over: boolean) => void
  /** A one-line <input> instead of the growing textarea. */
  singleLine?: boolean
  placeholder?: string
  /** Called synchronously in the send gesture, before the request, so a page can bank a user activation. */
  onBeforeSend?: () => void
  onSent?: (id: string, text: string) => void
  /** The round button while there is nothing to send, e.g. a push-to-talk mic. Without one, Send is always there. */
  mic?: ReactNode
  /** The box's name for a screen reader, when its placeholder is shorter than that. */
  label?: string
  /** The message the next send answers (its id); the composer sends it with the text or files. */
  replyTo?: string
  /** When editing an existing message: its id and current text. */
  editing?: { id: string; text: string } | null
  /** Save an edit; rejects on failure so the composer shows the error. */
  onSaveEdit?: (id: string, text: string) => Promise<void>
  /** Cancel editing. */
  onCancelEdit?: () => void
  /** Changes when a reply or edit is started: the box takes focus (the keyboard comes up on a phone). */
  focusKey?: number
  /** Hand the send to the thread, which draws the message at once and keeps it when the send fails. Without it the composer waits for the send itself and shows an error under the box. */
  outbox?: Outbox
  className?: string
  /** Set while the agent works: the Stop button (nothing typed). */
  stop?: () => void
}

/** What a thread does with a send the composer hands it. `run` sends it, and may be run again (Retry). */
export interface Outbox {
  begin(m: { text: string; files: number; replyTo?: string; run: () => Promise<{ id: string }> }): void
}

/** The send path for a web-chat thread: POST …/send (text) and …/attach (files). */
/** The composer's round buttons (paperclip, Send, cancel reply) are one 44px circle. */
export const CHAT_BUTTON_SIZE = 'size-11 min-h-11 min-w-11 flex-none rounded-full p-0 [&_svg:not([class*=size-])]:size-[22px]'
const ROUND = CHAT_BUTTON_SIZE
/** The message box: a pill that grows with the text (ChatComposer sets its height, up to six lines). */
const FIELD = 'min-h-11 flex-1 resize-none overflow-y-hidden rounded-[22px] border-border bg-surface px-3.5 py-2.5 text-[16px] leading-[22px] md:text-[16px] dark:bg-surface'
/** The remove (x) on a staged picture, in the corner of its thumbnail. */
const STAGED_X = 'absolute top-0.5 right-0.5 size-6 min-h-6 min-w-6 max-desk:min-h-6 max-desk:min-w-6 pointer-coarse:min-h-6 pointer-coarse:min-w-6 rounded-full bg-[rgba(0,0,0,.7)] p-0 text-base leading-6 text-[#fff] hover:bg-[rgba(0,0,0,.7)] hover:text-[#fff]'

/** Chat controls on the base `Button`: the sizes they had before. A reaction chip and an event line stay compact on a phone (no 44px floor), as they were. */
const CHIP = 'h-auto min-h-6 max-desk:min-h-6 pointer-coarse:min-h-6 gap-[3px] rounded-full bg-surface px-2 py-px text-[13px] font-normal text-foreground hover:bg-surface'
const CHIP_MINE = ' mine border-brand bg-[color-mix(in_srgb,var(--brand)_16%,var(--surface))] hover:bg-[color-mix(in_srgb,var(--brand)_16%,var(--surface))]'
const PICK = 'rounded-full'
const PICK_EMOJI = 'h-9 min-h-9 min-w-9 max-desk:min-h-9 max-desk:min-w-9 pointer-coarse:min-h-9 rounded-full px-1 text-xl leading-none font-normal text-foreground hover:bg-surface'
const QUOTE = 'mb-1.5 h-auto min-h-11 w-full flex-col items-start justify-start gap-0 rounded-md border-0 border-l-[3px] border-l-brand bg-[color-mix(in_srgb,currentColor_10%,transparent)] px-2 py-1 text-left font-normal whitespace-normal text-inherit hover:bg-[color-mix(in_srgb,currentColor_16%,transparent)] hover:text-inherit disabled:pointer-events-auto disabled:cursor-default disabled:opacity-100'
const REACT_BTN = 'size-7 min-h-0 rounded-full text-base leading-none text-faint hover:bg-raised hover:text-foreground'
const EVENT_LINE = 'h-auto min-h-0 w-full max-desk:min-h-0 pointer-coarse:min-h-0 items-baseline justify-start gap-2 rounded-md px-1 py-0.5 text-left text-[12.5px] font-normal text-muted-foreground hover:bg-raised hover:text-muted-foreground'

export function ChatComposerAction({ text, staged, mic, busy, stop }: {
  text: string; staged: number; mic?: ReactNode; busy: boolean
  /** The agent is working: with nothing typed, Stop (a square) takes the place of the mic and Send. */
  stop?: () => void
}) {
  if (stop && !text.trim() && !staged) {
    return (
      <Button type="button" size="icon-lg" variant="outline" className={`chat-stop ${ROUND}`} aria-label="Stop" title="Stop: interrupt its turn now" data-testid="chat-stop"
        onMouseDown={e => e.preventDefault()} onClick={stop}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.5" /></svg>
      </Button>
    )
  }
  if (composerButton({ text, staged, mic: !!mic }) === 'mic') return mic
  return (
    <Button type="submit" size="icon-lg" className={`chat-send ${ROUND}`} disabled={busy || (!text.trim() && !staged)} aria-label="Send" title="Send"
      // Keep the keyboard open after a tapped send.
      onMouseDown={e => e.preventDefault()}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
    </Button>
  )
}

// A row of the @mention and / lists. The dashboard has no preflight for a plain <button>, so the border and font are reset here.
const MENU_OPTION = 'flex w-full gap-2 rounded-md border-0 px-2.5 py-1.5 text-left font-[inherit] text-sm'

export function ChatComposer({
  bot, thread, composer = false, attach = false, noFiles, singleLine = false, placeholder, onBeforeSend, onSent, mic, label, className, sender, dropRef, onDragging, outbox, replyTo, editing, onSaveEdit, onCancelEdit, focusKey, stop,
}: ChatComposerProps) {
  const caps = useChatCaps()
  const sendText = (text: string) => (sender ? sender.text(text, replyTo) : api.chatSend(bot, thread, text, replyTo))
  const sendFiles = (files: File[], caption: string) => (sender ? sender.files(files, caption, replyTo) : api.chatAttach(bot, thread, files, caption, replyTo))
  const [draft, setDraftState] = useState(() => chatDrafts.get(bot, thread))
  // The same box may be shown for another bot or thread: swap in that one's draft.
  const draftKey = `${bot}\u0000${thread}`
  const [shownKey, setShownKey] = useState(draftKey)
  if (shownKey !== draftKey) { setShownKey(draftKey); setDraftState(chatDrafts.get(bot, thread)) }
  const setDraft = (text: string) => { setDraftState(text); if (!editing) chatDrafts.set(bot, thread, text) }
  const preEditDraftRef = useRef('')
  const prevEditingIdRef = useRef<string | null>(null)
  useEffect(() => {
    const nextId = editing?.id ?? null
    const prevId = prevEditingIdRef.current
    if (nextId && nextId !== prevId) {
      if (!prevId) preEditDraftRef.current = chatDrafts.get(bot, thread)
      setDraftState(editing!.text)
    } else if (!nextId && prevId) {
      setDraftState(preEditDraftRef.current)
    }
    prevEditingIdRef.current = nextId
  }, [editing, bot, thread])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Staged files go out with the caption as one message. Thumbnails are object URLs, revoked on exit.
  const [staged, setStaged] = useState<Staged<File>[]>([])
  // A thumbnail the browser could not decode (a HEIC in Chrome) is shown as a chip.
  const [noThumb, setNoThumb] = useState<ReadonlySet<string>>(new Set())
  const stagedRef = useRef(staged)
  stagedRef.current = staged
  useEffect(() => () => { for (const x of stagedRef.current) if (x.url) URL.revokeObjectURL(x.url) }, [])
  // Tapping a staged picture or video opens the same full-size viewer the sent ones use (it steps between them).
  const [viewKey, setViewKey] = useState<string | null>(null)
  const stagedMedia = stagedViewerItems(staged)
  const stagedViewIndex = viewKey === null ? -1 : stagedMedia.findIndex(m => m.key === viewKey)
  const closeStagedViewer = () => { setViewKey(null); boxRef.current?.focus({ preventScroll: true }) }

  const fail = (e: unknown, kind: 'text' | 'attach' | 'edit' = 'text') => {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    if (kind === 'attach' && isOfflineError(e, offline)) {
      setErr('Could not upload attachment. Check your connection.')
      return
    }
    setErr(e instanceof Error ? e.message : String(e))
  }

  /** Stage what was picked, pasted or dropped. */
  const stageFiles = (got: { files: File[]; folders: string[] }) => {
    if (!got.files.length && !got.folders.length) return
    const r = addTransferred(stagedRef.current, got, f => URL.createObjectURL(f))
    stagedRef.current = r.list
    setStaged(r.list)
    setErr(r.error || null)
  }
  const stage = (files: FileList | null) => {
    if (files && files.length) stageFiles({ files: [...files], folders: [] })
  }
  const unstage = (key: string) => {
    const r = removeStaged(staged, key)
    if (r.removed?.url) URL.revokeObjectURL(r.removed.url)
    setStaged(r.list)
  }
  // Paste: files on the clipboard (a screenshot, a copied file) are staged; plain text pastes as text.
  const onPaste = (e: ReactClipboardEvent) => {
    const got = filesFromTransfer<File>(e.clipboardData)
    if (!got.files.length && !got.folders.length) return
    if (!attach || busy) {
      // Say why nothing was attached rather than pasting nothing.
      const why = !attach ? noFiles : 'Wait for the send to finish, then paste again.'
      if (why) { e.preventDefault(); setErr(why) }
      return
    }
    e.preventDefault()
    stageFiles(got)
  }
  // Drop: files dragged onto the drop area (the whole chat) are staged, and the area is highlighted meanwhile.
  const dropLatest = useRef({ busy, stageFiles, attach, noFiles, setErr })
  dropLatest.current = { busy, stageFiles, attach, noFiles, setErr }
  const dropsOn = attach || !!noFiles
  useEffect(() => {
    const area = dropRef?.current
    if (!dropsOn || !area) return
    let depth = 0
    const show = (on: boolean) => onDragging?.(on)
    const enter = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return
      e.preventDefault()
      depth = dragDepth(depth, 'enter')
      show(true)
    }
    const over = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return
      e.preventDefault() // a drop only happens where dragover was cancelled
      if (e.dataTransfer) e.dataTransfer.dropEffect = dropLatest.current.busy || !dropLatest.current.attach ? 'none' : 'copy'
    }
    const leave = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return
      depth = dragDepth(depth, 'leave')
      if (depth === 0) show(false)
    }
    const drop = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return
      e.preventDefault()
      depth = dragDepth(depth, 'drop')
      show(false)
      const d = dropLatest.current
      if (!d.attach) { if (d.noFiles) d.setErr(d.noFiles); return }
      if (d.busy) { d.setErr('Wait for the send to finish, then drop again.'); return }
      const got = filesFromTransfer<File>(e.dataTransfer)
      if (!got.files.length && !got.folders.length) { d.setErr('Could not read that drop. Save the picture first, then attach it.'); return }
      d.stageFiles(got)
    }
    area.addEventListener('dragenter', enter)
    area.addEventListener('dragover', over)
    area.addEventListener('dragleave', leave)
    area.addEventListener('drop', drop)
    return () => {
      area.removeEventListener('dragenter', enter)
      area.removeEventListener('dragover', over)
      area.removeEventListener('dragleave', leave)
      area.removeEventListener('drop', drop)
      show(false)
    }
  }, [dropsOn, dropRef, onDragging])

  const send = async (ev?: FormEvent) => {
    ev?.preventDefault()
    if (busy) return
    if (editing && onSaveEdit) {
      const nextText = draft.trim()
      if (!nextText) return
      const box = boxRef.current
      const refocus = shouldRefocusAfterSend({
        boxHadFocus: !!box && document.activeElement === box,
        finePointer: typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches,
      })
      setBusy(true); setErr(null)
      try {
        await onSaveEdit(editing.id, nextText)
        preEditDraftRef.current = ''
        setDraftState('')
        chatDrafts.set(bot, thread, '')
      } catch (e) { fail(e) } finally {
        setBusy(false)
        if (refocus) boxRef.current?.focus({ preventScroll: true })
      }
      return
    }
    const plan = sendPlan(draft, attach ? staged : [])
    if (plan.kind === 'none') return
    try { onBeforeSend?.() } catch { /* */ }
    const box = boxRef.current
    const refocus = shouldRefocusAfterSend({
      boxHadFocus: !!box && document.activeElement === box,
      finePointer: typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches,
    })
    const giveBackFocus = () => { if (refocus) boxRef.current?.focus({ preventScroll: true }) }
    if (outbox && plan.kind === 'text') {
      // The thread draws it now and keeps it if the send fails or is offline: the box is free again at once.
      setErr(null)
      const text = plan.text
      outbox.begin({ text, files: 0, replyTo, run: () => sendText(text) })
      setDraft('')
      giveBackFocus()
      return
    }
    if (plan.kind === 'attach' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      setErr('Could not upload attachment. Check your connection.')
      giveBackFocus()
      return
    }
    setBusy(true); setErr(null)
    try {
      if (plan.kind === 'text') {
        const r = await sendText(plan.text)
        setDraft('')
        onSent?.(r.id, plan.text)
      } else {
        const sent = staged
        const r = await sendFiles(sent.map(x => x.file), plan.caption)
        setDraft('')
        for (const x of sent) if (x.url) URL.revokeObjectURL(x.url)
        setStaged(cur => cur.filter(x => !sent.includes(x)))
        onSent?.(r.id, plan.caption)
      }
    } catch (e) { fail(e, plan.kind) } finally {
      setBusy(false)
      // The box stays focusable while sending (read-only, not disabled: disabling drops focus), so this is a safety net.
      giveBackFocus()
    }
  }
  const boxRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null)
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  const [cursor, setCursor] = useState(0)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null)
  const liveCursor = () => boxRef.current?.selectionStart ?? Math.min(cursor, draft.length)
  const mentionMatch = composer && !busy ? mentionQueryAt(draft, Math.min(cursor, draft.length)) : null
  const mentionKey = mentionMatch ? `${mentionMatch.start}:${mentionMatch.query}` : null
  const mentionList = mentionMatch && mentionKey !== mentionDismissed
    ? filterMentionCandidates(mentionMatch.query, caps.mentions ? registeredBotNames() : [])
    : []
  const activeMentionIdx = mentionList.length > 0 ? Math.min(mentionIdx, mentionList.length - 1) : 0
  const pickMention = (username: string) => {
    const match = mentionQueryAt(draft, liveCursor())
    if (!match) return
    const next = applyMention(draft, match, username)
    setDraft(next.text)
    setCursor(next.cursor)
    setMentionIdx(0)
    setMentionDismissed(null)
    queueMicrotask(() => {
      const el = boxRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      try { el.setSelectionRange(next.cursor, next.cursor) } catch { /* */ }
    })
  }
  // Slash commands: `/` at a line start or after a space lists the agent's skills (asked for once, the first time).
  const [slashIdx, setSlashIdx] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null)
  const slashKeyOf = (m: { start: number; query: string }) => `${m.start}:${m.query}`
  const slashMatch = composer && caps.slash && !busy ? slashQueryAt(draft, Math.min(cursor, draft.length)) : null
  const skills = usePoll(() => api.skillSources(bot), 0, [bot], !!slashMatch)
  const slashAll = chatCommandsOf(skills.data)
  const slashList = slashMatch && slashKeyOf(slashMatch) !== slashDismissed ? filterSlashCommands(slashMatch.query, slashAll) : []
  const slashEmpty = !!slashMatch && slashKeyOf(slashMatch) !== slashDismissed && !skills.loading && slashAll.length === 0
  const activeSlashIdx = slashList.length > 0 ? Math.min(slashIdx, slashList.length - 1) : 0
  const pickSlash = (name: string) => {
    const match = slashQueryAt(draft, liveCursor())
    if (!match) return
    const next = applySlash(draft, match, name)
    setDraft(next.text)
    setCursor(next.cursor)
    setSlashIdx(0)
    setSlashDismissed(null)
    queueMicrotask(() => {
      const el = boxRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      try { el.setSelectionRange(next.cursor, next.cursor) } catch { /* */ }
    })
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    const sm = composer && caps.slash && !busy ? slashQueryAt(draft, e.currentTarget.selectionStart ?? draft.length) : null
    if (sm) {
      const sl = slashKeyOf(sm) !== slashDismissed ? filterSlashCommands(sm.query, slashAll) : []
      const act = resolveSlashKey(e.key, { shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, open: slashKeyOf(sm) !== slashDismissed, query: sm.query, candidates: sl, activeIdx: sl.length > 0 ? Math.min(slashIdx, sl.length - 1) : 0 })
      if (act) {
        e.preventDefault()
        if (act.action === 'move') setSlashIdx(act.nextIdx)
        else if (act.action === 'pick') pickSlash(act.name)
        else setSlashDismissed(slashKeyOf(sm))
        return
      }
    }
    const match = composer && !busy ? mentionQueryAt(draft, e.currentTarget.selectionStart ?? draft.length) : null
    const key = match ? `${match.start}:${match.query}` : null
    const list = match && key !== mentionDismissed ? filterMentionCandidates(match.query, caps.mentions ? registeredBotNames() : []) : []
    const act = resolveMentionKey(e.key, {
      shiftKey: e.shiftKey,
      isComposing: e.nativeEvent.isComposing,
      query: match?.query ?? '',
      candidates: list,
      activeIdx: list.length > 0 ? Math.min(mentionIdx, list.length - 1) : 0,
    })
    if (act) {
      e.preventDefault()
      if (act.action === 'move') setMentionIdx(act.nextIdx)
      else if (act.action === 'pick') pickMention(act.username)
      else if (act.action === 'dismiss') setMentionDismissed(key)
      return
    }
    if (e.key === 'Escape' && editing && onCancelEdit) { e.preventDefault(); onCancelEdit(); return }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
  }

  // The box is one line tall and grows with what is typed, up to six lines (then it scrolls).
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el || el instanceof HTMLInputElement) return
    const resize = () => {
      el.style.height = 'auto'
      const cs = getComputedStyle(el)
      const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
      const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + border
      const line = parseFloat(cs.lineHeight)
      if (!(line > 0)) return // (not drawn yet)
      const content = el.scrollHeight + border
      const h = fieldHeight({ content, line, padding })
      el.style.height = `${h}px`
      el.style.overflowY = content > h + 1 ? 'auto' : 'hidden'
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    let lastWidth = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return
      lastWidth = el.clientWidth
      resize()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [draft, composer, singleLine])

  useEffect(() => { if (focusKey) boxRef.current?.focus({ preventScroll: true }) }, [focusKey])

  // Text another screen left for this box (an idea to try): shown once, never sent, never over a draft.
  useEffect(() => {
    if (!composer || editing) return
    const text = takeHandOff(bot, thread)
    if (text === null) return
    setDraftState(text)
    boxRef.current?.focus({ preventScroll: true })
  }, [bot, thread, composer]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!composer && !attach && !mic) return null
  const ph = placeholder ?? `Message ${bot}`
  const name = label ?? ph
  return (
    <>
      {err && <div className="chat-err small">{err}</div>}
      {attach && staged.length > 0 && (
        <div className="chat-staged" aria-label="Files to send">
          {staged.map(x => (
            <div key={x.key} className={`chat-staged-item${x.kind === 'image' && !noThumb.has(x.key) ? '' : ' chip'}`}>
              {x.kind === 'image' && !noThumb.has(x.key)
                ? (
                  <button type="button" className="chat-staged-open" onClick={() => setViewKey(x.key)}
                    aria-label={`View ${x.file.name} full size`} title="View full size">
                    <img src={x.url} alt="" onError={() => setNoThumb(cur => new Set(cur).add(x.key))} />
                  </button>
                )
                : (
                  <>
                    <span className="chat-staged-icon" aria-hidden="true">{fileIcon(x.file.name)}</span>
                    <span className="chat-staged-text">
                      <span className="chat-staged-name">{x.file.name}</span>
                      <span className="tiny faint">{x.file.size ? bytes(x.file.size) : extLabel(x.file.name)}</span>
                    </span>
                    {x.kind === 'video' && (
                      <button type="button" className="chat-staged-open" onClick={() => setViewKey(x.key)}
                        aria-label={`Play ${x.file.name}`} title="Play" />
                    )}
                  </>
                )}
              <Button type="button" variant="ghost" size="icon-xs" className={`chat-staged-x ${STAGED_X}`} disabled={busy} onClick={() => unstage(x.key)}
                aria-label={`Remove ${x.file.name}`} title="Remove">×</Button>
            </div>
          ))}
          {busy
            ? <span className="tiny faint chat-sending" role="status" aria-live="polite"><span className="chat-spinner" aria-hidden="true" />{sendingLabel({ phase: 'sending', images: staged.filter(x => x.kind === 'image').length, files: staged.filter(x => x.kind !== 'image').length })}</span>
            : <span className="tiny faint">{composer ? 'Add a caption, then Send' : ''}</span>}
        </div>
      )}
      {composer && mentionList.length > 0 && (
        <div className="mb-1.5 flex max-h-52 flex-col overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md" role="listbox" aria-label="Mention an agent" data-testid="mention-menu">
          {mentionList.map((m, i) => {
            const selected = i === activeMentionIdx
            return (
              <button
                key={m.bot ?? m.name}
                type="button"
                role="option"
                aria-selected={selected}
                data-testid="mention-option"
                className={`${MENU_OPTION} items-center ${selected ? 'bg-accent text-accent-foreground' : 'bg-transparent text-popover-foreground hover:bg-accent/60'}`}
                onMouseDown={e => { e.preventDefault(); pickMention(m.username) }}
              >
                <BotPicture bot={m.bot ?? m.name} size="sm" />
                <span className="min-w-0 truncate font-medium">{m.displayName || m.name}</span>
                <span className="ml-auto font-mono text-xs text-muted-foreground">@{m.username}</span>
              </button>
            )
          })}
        </div>
      )}
      {composer && (slashList.length > 0 || slashEmpty) && (
        <div className="mb-1.5 flex max-h-52 flex-col overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md" role="listbox" aria-label="Commands and skills" data-testid="slash-menu">
          {slashList.length === 0
            ? <div className="px-2.5 py-1.5 text-sm text-muted-foreground" data-testid="slash-empty">No commands for this agent</div>
            : slashList.map((c, i) => {
              const selected = i === activeSlashIdx
              return (
                <button
                  key={c.name}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-testid="slash-option"
                  className={`${MENU_OPTION} min-h-11 items-baseline ${selected ? 'bg-accent text-accent-foreground' : 'bg-transparent text-popover-foreground hover:bg-accent/60'}`}
                  onMouseDown={e => { e.preventDefault(); pickSlash(c.name) }}
                >
                  <span className="shrink-0 font-mono font-medium">/{c.name}</span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">{c.description}</span>
                </button>
              )
            })}
        </div>
      )}
      <form className={`chat-composer${singleLine ? ' single' : ''}${className ? ` ${className}` : ''}`} onSubmit={send}>
        {attach && (
          <>
            <AttachMenu disabled={busy} onFiles={stage}>
            <Button type="button" variant="ghost" size="icon-lg" className={`chat-attach ${ROUND}`} disabled={busy}
              aria-label="Attach a file or picture" title="Attach a file or picture">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" /></svg>
            </Button>
            </AttachMenu>
          </>
        )}
        {composer && (singleLine
          ? <Input ref={boxRef as RefObject<HTMLInputElement | null>} type="text" className={`chat-input ${FIELD}`} value={draft} placeholder={ph} enterKeyHint="send" autoComplete="off"
              onChange={e => { setDraft(e.target.value); setCursor(e.target.selectionStart ?? e.target.value.length); setMentionIdx(0); setMentionDismissed(null); setSlashIdx(0); setSlashDismissed(null) }}
              onSelect={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onClick={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyUp={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyDown={onKey} onPaste={onPaste} readOnly={busy} aria-busy={busy} aria-label={name} />
          : <Textarea ref={boxRef as RefObject<HTMLTextAreaElement | null>} className={`chat-input ${FIELD} field-sizing-fixed`} rows={1} value={draft} placeholder={ph}
              onChange={e => { setDraft(e.target.value); setCursor(e.target.selectionStart ?? e.target.value.length); setMentionIdx(0); setMentionDismissed(null); setSlashIdx(0); setSlashDismissed(null) }}
              onSelect={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onClick={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyUp={e => setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
              onKeyDown={onKey} onPaste={onPaste} readOnly={busy} aria-busy={busy} aria-label={name} />)}
        {(composer || mic || (attach && staged.length > 0)) && (
          <ChatComposerAction text={draft} staged={attach && !editing ? staged.length : 0} mic={editing || busy ? undefined : mic} busy={busy} {...(stop && !editing ? { stop } : {})} />
        )}
      </form>
      {attach && stagedViewIndex >= 0 && createPortal(
        // On the page itself, so a parent's stacking context cannot put the page's own header over the viewer's bar.
        <MediaViewer items={stagedMedia} index={stagedViewIndex}
          onIndex={i => setViewKey(stagedMedia[i]?.key ?? null)} onClose={closeStagedViewer} />,
        document.body,
      )}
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
          <Button key={r.emoji} type="button" variant="outline" size="xs" className={`chat-chip ${CHIP}${own ? CHIP_MINE : ''}`}
            aria-pressed={own} title={who} aria-label={`${r.emoji} from ${who}`}
            onClick={e => { e.stopPropagation(); onToggle(r.emoji) }}>
            <span className="chat-chip-emoji">{r.emoji}</span>{r.by.length > 1 && <span className="chat-chip-n">{r.by.length}</span>}
          </Button>
        )
      })}
    </div>
  )
}

/** The small emoji picker over a bubble. Escape or a press outside closes it. */
function ReactionPicker({ reactions, onPick, onCopy, onReply, onEdit, onDelete, onClose }: {
  reactions: readonly ReactionSummary[] | undefined; onPick?: (emoji: string) => void; onCopy?: () => void; onReply?: () => void; onEdit?: () => void; onDelete?: () => void; onClose: () => void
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
    <div ref={ref} className="chat-picker" role="menu" aria-label="Message actions" onClick={e => e.stopPropagation()}>
      {onReply && <Button type="button" variant="ghost" role="menuitem" className={`chat-picker-reply ${PICK} h-11 px-3.5 text-sm font-semibold text-brand`} onClick={onReply} title="Reply to this message">Reply</Button>}
      {onEdit && <Button type="button" variant="ghost" role="menuitem" className={`chat-picker-edit ${PICK} h-11 px-3.5 text-sm font-semibold text-brand`} onClick={onEdit} title="Edit this message">Edit</Button>}
      {onPick && REACTION_PICKER.map(e => (
        <Button key={e} type="button" variant="ghost" role="menuitemcheckbox" aria-checked={mine(reactions, e)}
          className={`${PICK_EMOJI}${mine(reactions, e) ? ' mine bg-[color-mix(in_srgb,var(--brand)_22%,var(--raised))] hover:bg-[color-mix(in_srgb,var(--brand)_22%,var(--raised))]' : ''}`} onClick={() => onPick(e)}>{e}</Button>
      ))}
      {onCopy && <Button type="button" variant="ghost" role="menuitem" className={`chat-picker-copy ${PICK} px-2.5 text-[13px] text-faint`} onClick={onCopy} title="Copy the text">Copy</Button>}
      {onDelete && <Button type="button" variant="ghost" role="menuitem" className={`chat-picker-delete ${PICK} h-11 px-3 text-sm font-semibold text-err`} onClick={onDelete} title="Delete this message">Delete</Button>}
    </div>
  )
}

/** Does this target have its own tap/long-press (a picture, a link, a player, a button)? */
const ownGesture = (t: EventTarget | null) => t instanceof Element && !!t.closest('a, audio, img, button')

/** Is the reader selecting text inside `el`? Then the list must not scroll under them. */
export function readerHoldsSelection(el: Element | null): boolean {
  return !!el && selectionInside(el)
}

/** Is there a non-empty text selection inside `el`? */
function selectionInside(el: Element): boolean {
  const sel = getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false
  return [sel.anchorNode, sel.focusNode].some(n => !!n && el.contains(n))
}

/**
 * Bubble gestures: double-tap/double-click = 👍, right-click or touch long-press = menu.
 * Single taps are left alone, and taps on a picture, link, player or button never count.
 */
function useReactGestures(canReact: boolean, canMenu: boolean, onDoubleTap: () => void, onMenu: () => void) {
  const lastTap = useRef<Tap | null>(null)
  // Pointer kind of the last press, for contextmenu events that do not say.
  const lastPointer = useRef('')
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressOrigin = useRef<{ x: number; y: number } | null>(null)
  const longPressed = useRef(false)
  const clearLongPress = () => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null }
    longPressOrigin.current = null
  }
  useEffect(() => clearLongPress, [])
  if (!canReact && !canMenu) return {}
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      lastPointer.current = e.pointerType
      longPressed.current = false
      clearLongPress()
      if (!canMenu || e.pointerType !== 'touch' || ownGesture(e.target)) return
      const el = e.currentTarget
      longPressOrigin.current = { x: e.clientX, y: e.clientY }
      longPressTimer.current = setTimeout(() => {
        longPressTimer.current = null
        if (selectionInside(el)) return
        longPressed.current = true
        try { getSelection()?.removeAllRanges() } catch { /* */ }
        onMenu()
      }, 500)
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const o = longPressOrigin.current
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) clearLongPress()
    },
    onPointerUp: clearLongPress,
    onPointerCancel: clearLongPress,
    // Inside our double-click window, stop the second press selecting a word, which would read as "selecting text".
    onMouseDown: (e: ReactMouseEvent) => {
      if (canReact && e.detail >= 2 && !ownGesture(e.target) && isDoubleTap(lastTap.current, { t: performance.now(), x: e.clientX, y: e.clientY })) e.preventDefault()
    },
    onContextMenu: (e: ReactMouseEvent) => {
      // Leave the browser's menu for touch long-press (unless our menu just opened), picture/link/player/button targets, and selected text in this bubble.
      const pt = (e.nativeEvent as Partial<PointerEvent>).pointerType || lastPointer.current
      if (pt === 'touch' || pt === 'pen') {
        if (longPressed.current) { e.preventDefault(); longPressed.current = false }
        return
      }
      if (!canMenu || ownGesture(e.target) || selectionInside(e.currentTarget)) return
      e.preventDefault()
      lastTap.current = null
      onMenu()
    },
    onClick: (e: ReactMouseEvent) => {
      if (!canReact) return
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

/** What a reply answers, as drawn: who wrote it and one line of it. `snippet` null = not held (yet): older than what is loaded. */
export interface QuoteView { who: string; snippet: string | null; gone: boolean }

/** The quoted header at the top of a reply's bubble. A real button: it goes to the original. */
function QuoteHeader({ quote, onTap }: { quote: QuoteView; onTap?: () => void }) {
  const text = quote.gone ? 'Original message not available' : quote.snippet ?? 'Earlier message'
  return (
    <Button type="button" variant="ghost" className={`chat-quote${quote.gone ? ' gone justify-center italic disabled:opacity-75' : ''} ${QUOTE}`} onClick={onTap} disabled={quote.gone || !onTap}
      aria-label={quote.gone ? text : `Go to the message this answers: ${quote.who}, ${text}`}>
      {!quote.gone && <span className="chat-quote-who">{quote.who}</span>}
      <span className="chat-quote-text">{text}</span>
    </Button>
  )
}

/**
 * Under a message on a computer: the time, and the ticks for your own. How it was sent (channel, surface, device) and by whom
 * is there on hover and while anything in the row has the keyboard's focus. A channel that is not the thread's own is always
 * said (Telegram, say), and so is `shown`. A screen reader hears all of it. The hidden part keeps its place: nothing moves when it shows.
 */
function UnderMessage({ direction, tags, state, edited, ticks, shown, more }: { direction: 'in' | 'out'; tags?: readonly Channel[]; state: ReactNode; edited?: ReactNode; ticks?: ReactNode; shown?: ReactNode; more: ReactNode }) {
  const own = tags?.filter(t => t === 'web'), other = tags?.filter(t => t !== 'web')
  const details = <span className="chat-more" data-testid="chat-more"><ChannelTags tags={own} />{more}</span>
  return (
    <div className="chat-under text-xs text-faint" data-testid="chat-under">
      {direction === 'in' && details}
      <ChannelTags tags={other} />{shown}
      <span className="whitespace-nowrap">{state}{edited}</span>
      {ticks}
      {direction === 'out' && details}
    </div>
  )
}

/** One message row: the bubble, its reactions, and (when open) the picker. */
export function MessageRow({
  bot, line, text, reactions, canReact, canReply, canEdit, canDelete, quote, picking, links, youLabel, botLabel, tags, pending, found, onRetry, onDiscard, onOpen, onBroken, onLoad, onReact, onPicker, onReply, onEdit, onDelete, onQuote, footer, cloneBadge, wide = false, whoShown = false,
}: {
  /** A computer's chat (ChatThreadBody `wide`): the time and the ticks go under the bubble, the rest shows on hover and focus. */
  wide?: boolean
  /** `youLabel` names someone else than the reader (whoOf): always shown. */
  whoShown?: boolean
  bot: string; line: ChatLine; text: string; reactions: readonly ReactionSummary[] | undefined; canReact: boolean; picking: boolean; links: boolean
  youLabel: string; botLabel: string
  /** The channels it was on, when the chat shows more than one. */
  tags?: readonly Channel[]
  /** Yours, and not plain yet (sending, or not sent): its state shows, and a failed one offers Retry. */
  pending?: Pending
  /** The chat search is on this message. */
  found?: boolean
  onRetry?: () => void; onDiscard?: () => void
  onOpen: (url: string) => void; onBroken: (url: string) => void; onLoad: () => void
  onReact: (emoji: string) => void; onPicker: (open: boolean) => void
  /** Reply is in the menu. */
  canReply?: boolean
  onReply?: () => void
  /** Edit / Delete are in the menu (your own messages only). */
  canEdit?: boolean
  canDelete?: boolean
  onEdit?: () => void
  onDelete?: () => void
  /** What this message answers (it is a reply), drawn as a header; tapping it goes to the original. */
  quote?: QuoteView
  onQuote?: () => void
  /** Under the bubble (ChatThreadProps.lineFooter). */
  footer?: ReactNode
  /** A clone speaking: the agent's picture with a small clone badge. */
  cloneBadge?: boolean
}) {
  const caps = useChatCaps()
  const canMenu = !!(canReact || canReply || canEdit || canDelete)
  const gestures = useReactGestures(canReact, canMenu, () => onReact(DEFAULT_REACTION), () => onPicker(true))
  const [waitingOpen, setWaitingOpen] = useState(false)
  const isWaiting = pending?.state === 'waiting'
  useEffect(() => { if (!isWaiting) setWaitingOpen(false) }, [isWaiting])
  // A message the person sent from a card's page starts with a line naming the card: a chip, not text.
  const about = line.direction === 'in' ? parseAbout(text) : null
  // An agent's /why answer ends with a Sources block: with it checked, the block is drawn as chips instead of text.
  const whyBlock = line.direction === 'out' && caps.sources ? whyBlockOf(text) : null
  const why = useWhySources(bot, whyBlock, !!whyBlock)
  // What the line under the message can say; where each part goes is the two layouts' (`wide`, below).
  const mineLine = line.direction === 'in'
  const sender = line as { person?: unknown; person_id?: unknown }
  const surface = mineLine ? <SurfaceBadge surface={line.surface} /> : null
  const device = mineLine ? <DeviceBadge device={line.device} via={line.via} auth={line.auth} deviceId={line.device_id} person={sender.person} personId={sender.person_id} /> : null
  const who = <>{mineLine ? youLabel : <>{cloneBadge && <span className="clone-pill" data-testid="clone-pill">clone</span>}{botLabel}</>}{line.from_host ? ` via ${line.from_host}` : ''}</>
  const state = isWaiting
    ? <span className="chat-waiting-meta inline-flex items-center gap-1" data-testid="chat-waiting-meta"><ClockIcon aria-hidden="true" className="chat-clock size-3" /><span>{stateWord(pending!)}</span></span>
    : (pending && stateWord(pending)) || timeOf(line.ts)
  const edited = line.edited ? <span className="chat-edited"> · edited</span> : null
  const ticks = mineLine && !pending && line.receipt ? <Ticks bot={bot} name={botLabel} receipt={line.receipt} /> : null
  // Someone else's words (another person, a job's agent) are named at once, not on hover.
  const named = mineLine && !!parseSender({ person: sender.person, person_id: sender.person_id })?.person
  const other = mineLine && !!whoShown
  return (
    <div className={`chat-row ${line.direction}${canReact ? ' reactable' : ''}${found ? ' chat-hit' : ''}`} data-state={pending?.state} data-line-id={line.id}>
      {line.direction === 'out' && (cloneBadge
        ? <span className="relative mr-2 mt-0.5 shrink-0 self-start" data-testid="clone-avatar"><BotPicture bot={bot} size="sm" /><span className="absolute -bottom-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-background ring-1 ring-border" title="Clone"><CopyIcon className="size-2.5 text-muted-foreground" aria-hidden="true" /></span><span className="sr-only">clone</span></span>
        : <BotPicture bot={bot} size="sm" className="mr-2 mt-0.5" />)}
      <div className="chat-col">
        {picking && (
          <ReactionPicker reactions={reactions} onClose={() => onPicker(false)}
            onPick={canReact ? e => { onPicker(false); onReact(e) } : undefined}
            onReply={canReply ? () => { onPicker(false); onReply?.() } : undefined}
            onEdit={canEdit ? () => { onPicker(false); onEdit?.() } : undefined}
            onDelete={canDelete ? () => { onPicker(false); onDelete?.() } : undefined}
            onCopy={text.trim() ? () => { onPicker(false); void copyText(text).catch(() => { /* */ }) } : undefined} />
        )}
        <div className="chat-bubble-wrap">
          <div className={`chat-bubble min-w-0 wrap-anywhere${pending ? ` ${pending.state}` : ''}${isWaiting ? ' cursor-pointer' : ''}`}
            {...gestures}
            onClick={isWaiting ? e => {
              if (ownGesture(e.target) || selectionInside(e.currentTarget)) return
              setWaitingOpen(o => !o)
            } : gestures.onClick}>
            {quote && <QuoteHeader quote={quote} onTap={onQuote} />}
            {about && caps.tasks && <TaskChip bot={bot} id={about.id} title={about.title} />}
            {(!about || about.rest.trim()) && <MessageBody bot={bot} text={about ? about.rest : why && whyBlock ? whyBlock.body : text} onOpen={onOpen} onBroken={onBroken} onLoad={onLoad} links={links}
              markdown={line.direction === 'out'} fromAgent={line.direction === 'out' ? botLabel : undefined} />}
            {why && <WhySources bot={bot} sources={why} />}
            {!wide && <div className="chat-meta tiny faint">
              <ChannelTags tags={tags} />{surface}{device}{who}{typeof state === 'string' ? state && ` · ${state}` : <> · {state}</>}{edited}{ticks}
            </div>}
          </div>
          {canMenu && (
            <Button type="button" variant="ghost" size="icon-xs" className={`chat-react-btn ${REACT_BTN}`} aria-label={canReact ? 'Message actions' : 'Reply'} title={canReact ? 'Message actions' : 'Reply'}
              aria-haspopup="menu" aria-expanded={picking} onClick={() => onPicker(!picking)}>☺</Button>
          )}
        </div>
        {wide && (
          <UnderMessage direction={line.direction} tags={tags} state={state} edited={edited} ticks={ticks}
            shown={named || other ? <>{named && device}{other && who}</> : undefined}
            more={<>{surface}{!named && device}{!other && <span>{who}</span>}</>} />
        )}
        {canReact && reactions && reactions.length > 0 && (
          <ReactionChips reactions={reactions} youLabel={youLabel} botLabel={botLabel} onToggle={onReact} />
        )}
        {footer}
        {isWaiting && waitingOpen && (
          <div className="chat-failed flex flex-wrap items-center justify-end gap-1" role="group" aria-label="Queued message actions">
            <Button type="button" variant="outline" size="lg" onClick={() => { setWaitingOpen(false); onRetry?.() }}>Retry</Button>
            <Button type="button" variant="ghost" size="lg" onClick={onDiscard}>Delete</Button>
          </div>
        )}
        {pending?.state === 'failed' && (
          <div className="chat-failed flex flex-wrap items-center justify-end gap-1" role="alert">
            <span className="chat-err basis-full text-right text-xs">{pending.error ?? 'Not sent'}</span>
            <Button type="button" variant="outline" size="lg" onClick={onRetry}>Retry</Button>
            <Button type="button" variant="ghost" size="lg" onClick={onDiscard}>Delete</Button>
          </div>
        )}
      </div>
    </div>
  )
}

export { WorkingRow } from './ChatTicks.tsx'

/** Which surface of the web channel the person typed it on: "phone app", quiet and dashed. Nothing when unknown. A hint, not a fact. */
export function SurfaceBadge({ surface }: { surface?: unknown }) {
  const s = parseSurface(surface)
  if (!s) return null
  return <Badge variant="outline" className="mr-1 h-5 px-1.5 text-xs" data-surface={s}>{SURFACE_LABEL[s]}</Badge>
}

/**
 * The device a message came from, as the server worked it out: "Demo phone · Chrome on Android".
 * The name is the device's CURRENT display name, looked up by its id when drawn (device-names.ts),
 * so a rename shows on old messages; a removed device keeps the label the message stored. The
 * tooltip adds the computer, how it signed in and the device's short id. `names` is for tests.
 */
export function DeviceBadge({ device, via, auth, deviceId, person, personId, names }: { device?: unknown; via?: unknown; auth?: unknown; deviceId?: unknown; person?: unknown; personId?: unknown; names?: Record<string, string> | null }) {
  const caps = useChatCaps()
  const live = useDeviceNames(caps.deviceNames)
  const s = parseSender({ device, via, auth, device_id: deviceId, person_id: personId, person })
  // A person's name is shown only with a valid person id (parseSender): a name with no id is nobody's.
  if (!caps.deviceNames || (!s?.device && !s?.person)) return null
  const shown = s.device ? deviceDisplay(s.device, s.device_id, names !== undefined ? names : live) : { label: '', removed: false }
  // "Alex · demo-phone": who, then which device.
  if (s.person) shown.label = [s.person, shown.label].filter(Boolean).join(' · ')
  const more = [s.via && s.via !== THIS_COMPUTER ? `through ${s.via}` : '', s.auth ? `signed in: ${s.auth}` : '', s.device_id ? `device ${shortDeviceId(s.device_id)}${shown.removed ? ' (removed device)' : ''}` : ''].filter(Boolean).join(' · ')
  return <Badge variant="outline" className="mr-1 h-5 max-w-[min(100%,11rem)] px-1.5 text-xs" data-device={shown.label} title={more ? `${shown.label} · ${more}` : shown.label}><span className="min-w-0 truncate">{shown.label}</span></Badge>
}

/** Where a message was, as small tags: "Web", "Telegram", or both. Nothing when the chat shows one channel. */
function ChannelTags({ tags }: { tags?: readonly Channel[] }) {
  if (!tags?.length) return null
  return <>{tags.map(t => <span key={t} className={`chat-tag tag-${t}`}>{CHANNEL_TAG[t]}</span>)}</>
}

/** One of the operator's own Telegram messages, or the bot's answer to one: a bubble like the thread's, in plain text. */
export function TelegramBubble({ bot, item, youLabel, botLabel, onOpen, onBroken, onLoad, wide = false }: {
  wide?: boolean
  bot: string; item: ChannelItem; youLabel: string; botLabel: string
  onOpen: (url: string) => void; onBroken: (url: string) => void; onLoad: () => void
}) {
  const { parts, gone } = mediaParts(bot, item.media)
  const tags: Channel[] = [item.source in CHANNEL_TAG ? item.source as Channel : 'telegram']
  const who = item.direction === 'in' ? youLabel : botLabel
  return (
    <div className={`chat-row ${item.direction}`}>
      <div className="chat-col">
        <div className="chat-bubble min-w-0 wrap-anywhere">
          {item.text && <RichText text={item.text} bot={bot} markdown={item.direction === 'out'} />}
          {parts.length > 0 && <MediaParts parts={parts} onOpen={onOpen} onBroken={onBroken} onLoad={onLoad}
            fromAgent={item.direction === 'out' ? botLabel : undefined} />}
          {gone.length > 0 && <div className="chat-other-files tiny faint">{gone.map(m => `📎 ${m.name} ${goneNote(m)}`).join(', ')}</div>}
          {item.files && <div className="chat-other-files tiny faint">📎 {item.files.join(', ')}</div>}
          {!wide && <div className="chat-meta tiny faint">
            <ChannelTags tags={tags} />{who}{timeOf(item.ts) ? ` · ${timeOf(item.ts)}` : ''}
          </div>}
        </div>
        {wide && <UnderMessage direction={item.direction} tags={tags} state={timeOf(item.ts)} more={<span>{who}</span>} />}
      </div>
    </div>
  )
}

/** A background event: one dimmed line (channel, who, the first words, the time); tap for the whole text. */
function EventRow({ bot, item, you }: { bot: string; item: ChannelItem; you: string }) {
  const [open, setOpen] = useState(false)
  if (item.source === 'schedule') return <ScheduleRow bot={bot} items={[item]} />
  const p = partiesOf(item, bot, you)
  return (
    <div className={`chat-event src-${item.source}${open ? ' open' : ''}`}>
      <Button type="button" variant="ghost" className={`chat-event-line min-w-0 tiny ${EVENT_LINE}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="chat-src">{SOURCE_LABEL[item.source]}</span>
        <span className="chat-event-who min-w-0 truncate">{whoOf(item, bot, you)}</span>
        {!open && <span className="chat-event-text min-w-0 truncate">{previewOf(item)}</span>}
        <span className="chat-event-time">{timeOf(item.ts)}</span>
      </Button>
      {open && (
        <div className="chat-event-body small wrap-anywhere">
          <div className="chat-event-between tiny faint">{p.from} → {p.to}</div>
          {item.subject && <div className="chat-other-subject">{item.subject}</div>}
          {item.text && <RichText text={item.text} bot={bot} />}
          {item.files && <div className="chat-other-files tiny faint">📎 {item.files.join(', ')}</div>}
        </div>
      )}
    </div>
  )
}

/** Each bot's schedules' crons, read once per bot for the cadence under a chip (none if it cannot be read). */
const cronsByBot = new Map<string, Promise<Map<string, string | null>>>()
function cronsOf(bot: string): Promise<Map<string, string | null>> {
  let p = cronsByBot.get(bot)
  if (!p) {
    p = api.scheduleRuns(1, bot)
      .then(r => new Map(r.bots.flatMap(b => b.schedules.map(s => [s.name, s.cron] as const))))
      .catch(() => { cronsByBot.delete(bot); return new Map<string, string | null>() })
    cronsByBot.set(bot, p)
  }
  return p
}

/**
 * A schedule's run as a small centred line: "⏰ plant-check · 5 runs since the last message · 10:00 AM–2:00 PM",
 * then how often it runs and a link to all its runs. Several in a row (nothing said between) are one line,
 * and the count is only those. A tap shows what the schedule told the bot (the file's prompt as it was sent)
 * and, for a run of them, each time. Display only.
 */
function ScheduleRow({ bot, items }: { bot: string; items: readonly ChannelItem[] }) {
  const [open, setOpen] = useState(false)
  const [cadence, setCadence] = useState('')
  const last = items[items.length - 1]!
  const many = items.length > 1
  const name = scheduleOf(last)
  const remote = isRemoteBot(bot)
  const readCrons = useChatCaps().schedules
  useEffect(() => {
    if (remote || !readCrons) return
    let live = true
    void cronsOf(bot).then(m => { if (live) setCadence(cadenceOf(m.get(name))) })
    return () => { live = false }
  }, [bot, name, remote, readCrons])
  return (
    <div className={`chat-event chat-schedule src-schedule${open ? ' open' : ''}`} data-testid="chat-schedule-row">
      <Button type="button" variant="ghost" className={`chat-event-line min-w-0 tiny ${EVENT_LINE}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span aria-hidden="true">⏰</span>
        <span className="chat-event-who">{name} · {runsLine(items.map(i => timeOf(i.ts)))}</span>
      </Button>
      {(cadence || !remote) && (
        <div className="chat-schedule-more tiny faint">
          {cadence && <span>{cadence}</span>}
          {cadence && !remote && ' · '}
          {!remote && <Link to={scheduleHref(bot, name)} data-testid="chat-schedule-link">All runs ›</Link>}
        </div>
      )}
      {open && (
        <div className="chat-event-body small wrap-anywhere">
          {many && <div className="chat-event-between tiny faint">{items.map(i => timeOf(i.ts)).filter(Boolean).join(', ')}</div>}
          {promptOf(last) && <RichText text={promptOf(last)} bot={bot} />}
        </div>
      )}
    </div>
  )
}

type CloneMarkedLine = ChatLine & { cloneSystem?: true }

/** Display lines for a clone's own chat. Stored lines are not changed. */
function cloneViewLines(lines: readonly ChatLine[]): CloneMarkedLine[] {
  return placeCloneLines(lines).map(p => ({
    ...p.source,
    id: p.id,
    direction: p.direction,
    text: p.text,
    ...(p.side ? { side: p.side } : { side: undefined, ask: undefined }),
    ...(p.system ? { cloneSystem: true as const } : {}),
  }))
}

/** The "Clone started" announcement: a small centred line, not a bubble, neither the clone speaking nor the owner. */
function StartedRow({ text, ts, id }: { text: string; ts: string; id: string }) {
  return (
    <div className="chat-event chat-schedule" role="note" data-testid="clone-started-note" data-line-id={id}>
      <div className="chat-event-line flex min-w-0 items-baseline gap-2 px-1 py-0.5 text-[12.5px] text-muted-foreground">
        <span className="min-w-0 whitespace-normal break-words">{text}</span>
        <span className="chat-event-time">{timeOf(ts)}</span>
      </div>
    </div>
  )
}

/** A tap on the bot's canvas, as the person's slim row ("Tapped: Confirm the dentist"): the bot's own message stays as it was sent. */
function TapRow({ text, ts, source = 'Canvas', whole = false }: { text: string; ts: string; source?: string; /** Show every word, on as many lines as it takes. */ whole?: boolean }) {
  return (
    <div className="chat-event chat-tap" role="note">
      <div className="chat-event-line min-w-0 tiny">
        <span className="chat-src">{source}</span>
        <span className={`chat-event-text min-w-0 ${whole ? 'whitespace-normal break-words' : 'truncate'}`}>{text}</span>
        <span className="chat-event-time">{timeOf(ts)}</span>
      </div>
    </div>
  )
}

/** A run of background events as one line, "+N background events"; tap to list them. */
function FoldRow({ bot, items, you }: { bot: string; items: readonly ChannelItem[]; you: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`chat-fold${open ? ' open' : ''}`}>
      <Button type="button" variant="ghost" className={`chat-event-line chat-fold-line min-w-0 tiny ${EVENT_LINE}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="chat-fold-sign" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="min-w-0 truncate">{foldLabel(items.length)}</span>
      </Button>
      {open && items.map(it => <EventRow key={it.key} bot={bot} item={it} you={you} />)}
    </div>
  )
}

/** Smallest list height `fit` will set; below that the page scrolls instead. */
const FIT_MIN_PX = 160
/** ...and never less than this share of the visible screen, so what sits above the chat (a long work list) cannot squeeze it to a strip. */
const FIT_MIN_SHARE = 0.6

/** The chat thread. `caps` (chat-caps.ts) says what it may ask the dashboard for; everything below reads it from here. */
export function ChatThread({ caps, fixedStatus, ...props }: ChatThreadProps) {
  return (
    <ChatCapsContext.Provider value={withCaps(caps)}>
      <FixedStatusContext.Provider value={fixedStatus ?? null}>
        <ChatThreadBody {...props} />
      </FixedStatusContext.Provider>
    </ChatCapsContext.Provider>
  )
}

function ChatThreadBody({
  bot, thread, lines, live, composer = false, attach = false, noFiles, readOnly = false,
  formatText, youLabel = 'you', botLabel: givenLabel, clone, turns: turnsProp, interrupt, onSent, sender, composerMic, composerNote, tail, tailShown = false, viewerOver, emptyText = 'No messages yet.', className, fit = false, fitMinShare,
  reactions: reactionsOn = false, reactor, links = false, others, filter, showSchedules, history, focus, replies = false, onJumpTo, lineFooter, rowAfter, whoOf, ownEdits = true,
}: Omit<ChatThreadProps, 'caps' | 'fixedStatus'>) {
  const caps = useChatCaps()
  // A chat that fills a computer's window: one centred column, a thin outline round the agent's words, only the time under a message (styles.css .chat-wide).
  const wide = useComputer() && !fit
  // The bot's display name (BOT_DISPLAY_NAME) unless the page names it itself; else its address.
  const named = useBotLabel(bot)
  const botLabel = givenLabel ?? named
  // Your messages not plain yet (chat-status.ts, chat-outbox.ts), drawn after the lines until the server's own line arrives.
  const botThreadRef = useRef({ bot, thread })
  botThreadRef.current = { bot, thread }
  const [pending, setPending] = useState<Pending[]>(() => readOutbox(deviceKV, bot, thread))
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  const linesRef = useRef(lines)
  linesRef.current = lines
  const commitPending = (fn: (cur: Pending[]) => Pending[]) => {
    setPending(cur => {
      const next = fn(cur)
      if (next !== cur) writeOutbox(deviceKV, botThreadRef.current.bot, botThreadRef.current.thread, next)
      return next
    })
  }
  useEffect(() => { commitPending(cur => resolvePending(cur, lines)) }, [lines])
  // Optimistic edits/deletes until the lines catch up; dropped once the line says the same.
  const [editedOver, setEditedOver] = useState<Record<string, { text: string; edited: string }>>({})
  const [deletedOver, setDeletedOver] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    setEditedOver(cur => {
      let changed = false
      const next: Record<string, { text: string; edited: string }> = {}
      for (const [id, e] of Object.entries(cur)) {
        const l = lines.find(x => x.id === id)
        if (l && l.text === e.text && l.edited === e.edited) { changed = true; continue }
        next[id] = e
      }
      return changed ? next : cur
    })
    setDeletedOver(cur => {
      if (!cur.size) return cur
      const ids = new Set(lines.map(x => x.id))
      let changed = false
      const next = new Set<string>()
      for (const id of cur) {
        if (ids.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : cur
    })
  }, [lines])
  const effectiveLines = (deletedOver.size || Object.keys(editedOver).length)
    ? lines.filter(l => !deletedOver.has(l.id)).map(l => (editedOver[l.id] ? { ...l, ...editedOver[l.id]! } : l))
    : lines
  const shown: ChatLine[] = pending.length
    ? [...effectiveLines, ...pending.map(p => pendingLine(p, effectiveLines[effectiveLines.length - 1]?.ts) as ChatLine)]
    : effectiveLines
  const pendingOf = (id: string) => pending.find(p => p.cid === id)
  // The clone's own chat re-places lines (owner task on the right, its speech on the left). The parent agent's chat is `shown` as stored.
  const timelineLines = clone ? cloneViewLines(shown) : shown
  const rows = buildTimeline(timelineLines, others ?? [], { filter, showSchedules })
  // A permission prompt that ended is a line in the conversation, in time order (permission-outcomes.ts).
  useSyncExternalStore(outcomeStore.subscribe, outcomeStore.version, outcomeStore.version)
  // A tap row names the Button tapped, from the canvas as it is now: redrawn when the canvas changes.
  useSyncExternalStore(canvasStore.subscribe, canvasStore.version, canvasStore.version)
  const canvasMessages = caps.canvas ? canvasStore.get(bot)?.messages : undefined
  const lineText = (l: ChatLine) => (formatText ? formatText(l) : l.text)
  // The viewer's picture, by address; it pages through every picture and video of the loaded lines.
  const [viewing, setViewing] = useState<string | null>(null)
  // Addresses the browser could not show: drawn as file bubbles, and skipped by the viewer.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const markBroken = (url: string) => setBroken(cur => (cur.has(url) ? cur : new Set(cur).add(url)))
  const media = rows.flatMap(r => {
    if (r.kind !== 'bubble') return []
    if (r.line) return mediaSequence(bot, [lineText(r.line)], broken)
    return mediaOf(mediaParts(bot, r.item?.media).parts).filter(m => !broken.has(m.url))
  })
  const viewIndex = viewing === null ? -1 : media.findIndex(m => m.url === viewing)
  // Dragging files over the chat: highlight it.
  const [dropping, setDropping] = useState(false)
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
  // Reply & edit/delete: the message the next send answers or edits, and delete confirmation.
  const [replyingTo, setReplyingTo] = useState<ChatLine | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ChatLine | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [replyFocus, setReplyFocus] = useState(0)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    setReplyingTo(null); setEditing(null); setConfirmDelete(null)
    setEditedOver({}); setDeletedOver(new Set()); setGone(new Set())
  }, [bot, thread])
  const saveEdit = async (id: string, text: string) => {
    const r = await api.chatEdit(bot, thread, id, text)
    setEditedOver(cur => ({ ...cur, [id]: { text: r.text, edited: r.edited || new Date().toISOString() } }))
    setEditing(null)
    onSent?.(id, r.text)
  }
  const runDelete = async () => {
    if (!confirmDelete || deleteBusy) return
    const id = confirmDelete.id
    setDeleteBusy(true); setReactErr(null)
    try {
      await api.chatDelete(bot, thread, id)
      setDeletedOver(cur => new Set([...cur, id]))
      if (editing?.id === id) setEditing(null)
      if (replyingTo?.id === id) setReplyingTo(null)
      setConfirmDelete(null)
      onSent?.(id, '')
    } catch (e) {
      setReactErr(e instanceof Error ? e.message : String(e))
      setConfirmDelete(null)
    } finally {
      setDeleteBusy(false)
    }
  }
  const held = new Map<string, ChatLine>()
  for (const l of lines) held.set(l.id, l)
  const nameOf = (l: Pick<ChatLine, 'direction'>) => (l.direction === 'in' ? youLabel : botLabel)
  const quoteOf = (l: ChatLine): QuoteView | undefined => {
    if (!replies || !l.replyTo) return undefined
    const t = held.get(l.replyTo)
    return t
      ? { who: nameOf(t), snippet: quoteLine(lineText(t)) || '[empty]', gone: false }
      : { who: '', snippet: null, gone: gone.has(l.replyTo) }
  }
  const goToQuote = (id: string) => {
    if (!onJumpTo) return
    void onJumpTo(id).then(ok => { if (!ok) setGone(cur => new Set(cur).add(id)) }, () => setGone(cur => new Set(cur).add(id)))
  }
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
  // Sends, one after another, so two quick messages reach the bot in the order they were typed.
  const retries = useRef(new Map<string, () => Promise<{ id: string }>>())
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const counter = useRef(0)
  const botWork = useBotWorking(bot)
  const sendFnFor = (cid: string, text: string, replyTo?: string): (() => Promise<{ id: string }>) =>
    retries.current.get(cid) ?? (() => (sender ? sender.text(text, replyTo) : api.chatSend(botThreadRef.current.bot, botThreadRef.current.thread, text, replyTo)))
  const attempt = (cid: string, run: () => Promise<{ id: string }>) => {
    chain.current = chain.current.then(async () => {
      // navigator.onLine === false is not final (it can stick in a WebView): still try; a failed try keeps it waiting.
      try {
        const r = await run()
        const sentText = pendingRef.current.find(p => p.cid === cid)?.text ?? ''
        commitPending(cur => resolvePending(markSent(cur, cid, r.id), linesRef.current))
        pinned.current = true
        markRead()
        onSent?.(r.id, sentText)
        botWork.ask()
      } catch (e) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        if (isOfflineError(e, offline)) {
          commitPending(cur => markWaiting(cur, cid))
        } else {
          commitPending(cur => markFailed(cur, cid, failureText(e, false)))
        }
      }
    })
  }
  const flushWaiting = () => {
    const queued = waitingItems(pendingRef.current)
    if (!queued.length) return
    const before = linesRef.current.map(l => l.id)
    const now = Date.now()
    commitPending(cur => {
      let next = cur
      for (const p of queued) next = markRetry(next, p.cid, now, before)
      return next
    })
    for (const p of queued) attempt(p.cid, sendFnFor(p.cid, p.text, p.replyTo))
  }
  const flushRef = useRef(flushWaiting)
  flushRef.current = flushWaiting
  const prevThreadRef = useRef(`${bot}\u0000${thread}`)
  useEffect(() => {
    const k = `${bot}\u0000${thread}`
    if (prevThreadRef.current === k) return
    prevThreadRef.current = k
    retries.current.clear()
    chain.current = Promise.resolve()
    setPending(resolvePending(readOutbox(deviceKV, bot, thread), linesRef.current))
  }, [bot, thread])
  useEffect(() => {
    const onOnline = () => flushRef.current()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])
  useEffect(() => {
    if (live !== false) flushRef.current()
  }, [live, bot, thread])
  // Retry waiting messages on a backoff timer, and after any read that brought lines, without the 'online' event.
  const anyWaiting = shouldRetryWaiting(pending)
  const retryTries = useRef(0)
  useEffect(() => {
    if (!anyWaiting) { retryTries.current = 0; return }
    const t = setTimeout(() => { retryTries.current++; flushRef.current() }, retryDelay(retryTries.current))
    return () => clearTimeout(t)
  }, [anyWaiting, pending])
  useEffect(() => { flushRef.current() }, [lines])
  const outbox: Outbox = {
    begin: m => {
      setReplyingTo(null) // the run closure already holds what it answers
      const cid = `sending-${++counter.current}-${Date.now().toString(36)}`
      retries.current.set(cid, m.run)
      pinned.current = true
      flushWaiting()
      commitPending(cur => startSend(cur, { cid, text: m.text, files: m.files, at: Date.now(), before: linesRef.current.map(l => l.id), replyTo: m.replyTo }))
      attempt(cid, m.run)
    },
  }
  const retry = (cid: string) => {
    const p = pendingRef.current.find(x => x.cid === cid)
    if (!p) return
    pinned.current = true
    commitPending(cur => markRetry(cur, cid, Date.now(), linesRef.current.map(l => l.id)))
    attempt(cid, sendFnFor(cid, p.text, p.replyTo))
  }
  const dropPending = (cid: string) => {
    retries.current.delete(cid)
    commitPending(cur => discard(cur, cid))
  }
  useEffect(() => {
    // A message that is plain now has nothing left to retry.
    const live = new Set(pending.map(p => p.cid))
    for (const k of [...retries.current.keys()]) if (!live.has(k)) retries.current.delete(k)
  }, [pending])

  // The working row: from your message until a reply lands or the bot goes idle (chat-status.ts showsWorking).
  const [, setTick] = useState(0)
  const wait = readOnly ? null : awaiting(lines, pending)
  const waitKey = awaitingKey(wait, pending)
  const [seen, setSeen] = useState(NO_WORK_SEEN)
  useEffect(() => { setSeen(cur => seeWork(cur, waitKey, botWork.working)) }, [waitKey, botWork.working])
  const sawNow = seen.key === waitKey && seen.sawWorking
  const want = timersWanted({ awaiting: wait, working: botWork.working, sawWorking: sawNow, now: Date.now() })
  // Only while the row can still change (chat-status.ts timersWanted): the clock moves on (the grace ends), and the list is asked again, as it is only read every 15 s.
  useEffect(() => {
    if (!want.tick && !want.ask) return
    const tick = want.tick ? setInterval(() => setTick(n => n + 1), 1000) : null
    const ask = want.ask ? setInterval(() => botWork.ask(), 5000) : null
    return () => { if (tick) clearInterval(tick); if (ask) clearInterval(ask) }
  }, [waitKey, want.tick, want.ask])
  const working = showsWorking({ awaiting: wait, working: botWork.working, sawWorking: sawNow, now: Date.now() })
  // One block per turn (chat-turns.ts), for an agent whose host says when it works; else the chat as before.
  const turnsOn = !!turnsProp && botWork.turns && (!clone || turnsProp.working !== undefined)
  // The live word: a clone's own liveness, or the bot list's; plus the grace after a send, as the working row has.
  const graceNow = !clone?.notStarted && !!wait && Date.now() - wait.at < GRACE_MS
  // What the row at the end says today; the working block shows it as its latest action instead.
  const statusRow = useWorkRow(bot, botLabel, clone && turnsOn ? graceNow : working, clone && turnsOn ? turnsProp?.working === true : undefined, !readOnly && !clone?.notStarted)
  const liveBusy = !readOnly && statusRow?.kind !== 'offline' && (clone ? turnsProp?.working === true || graceNow : botWork.working === true || working)
  const [stoppedTurns, setStoppedTurns] = useState<Record<string, number>>(() => readStopped(deviceKV, bot, thread))
  useEffect(() => { setStoppedTurns(readStopped(deviceKV, bot, thread)) }, [bot, thread])
  const turnInfo = turnsProp ? turnsOf(timelineLines) : null
  const latestTurn = turnInfo && !turnInfo.trailing ? turnInfo.turns[turnInfo.turns.length - 1] ?? null : null
  const turnViews = new Map<string, { turn: Turn; view: TurnView }>()
  if (turnInfo && turnsOn) {
    const byId = new Map(timelineLines.map(l => [l.id, l]))
    const now = Date.now()
    // Known not running: a turn its computer notes as running is not working now (chat-turns.ts).
    const down = readOnly || statusRow?.kind === 'offline'
    turnInfo.turns.forEach((t, i) => {
      const latest = t === latestTurn
      const made = madeOf(bot, t.answers.map(id => byId.get(id)).filter((l): l is ChatLine => !!l).map(lineText))
      const next = turnInfo.turns[i + 1]
      const v = turnView(t, { working: latest && liveBusy, latest, down, ...(next ? { nextStart: next.sent } : {}), ...(stoppedTurns[t.key] !== undefined ? { stoppedAt: stoppedTurns[t.key] } : {}), now }, made)
      if (v?.showHeader) turnViews.set(t.key, { turn: t, view: v })
    })
  }
  const latestView = latestTurn ? turnViews.get(latestTurn.key)?.view ?? null : null
  // The block's clock: every second while it works, every half minute while it says "Last active".
  useEffect(() => {
    if (latestView?.state !== 'working' && latestView?.state !== 'last-active') return
    const t = setInterval(() => setTick(n => n + 1), latestView.state === 'working' ? 1000 : 30_000)
    return () => clearInterval(t)
  }, [latestView?.state])
  // Stop: Esc in the pane, now, not a "stop" message it reads after its turn. The agent's own chat, or a clone's when its page gives one.
  // An agent on another computer (`bot@host`) is not interrupted through this one: no button.
  const stopRun = interrupt?.run ?? (clone || bot.includes('@') ? undefined : () => api.interruptBot(bot))
  const stopWorking = interrupt?.working ?? botWork.working === true
  const [stopNote, setStopNote] = useState<{ text: string; error?: boolean } | null>(null)
  // One press at a time; after it the button waits for the note to fade (the working poll catches up meanwhile).
  const stopping = useRef(false)
  const doStop = () => {
    if (!stopRun || stopping.current) return
    stopping.current = true
    stopRun().then(
      r => { if (r.ok && latestTurn) setStoppedTurns(noteStopped(deviceKV, bot, thread, latestTurn.key, Date.now())); return r },
    ).then(
      r => setStopNote(r.ok ? { text: 'Interrupted' } : { text: r.state === 'not working' ? 'Not working' : r.state === 'not supported' ? 'Stop works for Claude Code only' : (r.detail ?? r.state), error: r.state !== 'not working' }),
      e => setStopNote({ text: e instanceof Error ? e.message : String(e), error: true }),
    ).finally(() => { stopping.current = false; botWork.ask() })
  }
  useEffect(() => { if (stopNote && !stopNote.error) { const t = setTimeout(() => setStopNote(null), 8000); return () => clearTimeout(t) } }, [stopNote])
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  // Stay pinned to the bottom unless the reader has scrolled up.
  const pinned = useRef(true)
  const lastClientH = useRef(0)
  // The jump button: shown once the reader is more than a screen above the newest line.
  const [away, setAway] = useState(false)
  // Lines the reader missed (came in while the view was scrolled up or the page hidden), and the
  // first of them: where the "New messages" line goes. Opening with lines newer than the last
  // visit (history.seenAt) also puts it there, once the first look at the thread is back.
  const [missed, setMissed] = useState(0)
  const [unreadId, setUnreadId] = useState<string | null>(null)
  const unreadRef = useRef<HTMLDivElement | null>(null)
  const prevLast = useRef<string | null>(null)
  const settled = useRef(false)
  // The reader has used the list (scroll, touch, key): only then does reaching the bottom count as reading.
  const engaged = useRef(false)
  // Older lines are about to be put above: where the view was, to keep it there (see the layout effect).
  const hold = useRef<{ firstId: string; height: number; top: number } | null>(null)
  const more = history?.more
  const firstId = lines[0]?.id

  const markRead = () => { setMissed(0); setUnreadId(null) }
  const loadOlder = () => {
    const el = scrollRef.current
    if (!history || !el || history.loading || !firstId) return
    hold.current = { firstId, height: el.scrollHeight, top: el.scrollTop }
    void history.load()
  }
  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const prevH = lastClientH.current
    lastClientH.current = el.clientHeight
    if (prevH > 0 && el.clientHeight < prevH && pinned.current) {
      el.scrollTop = el.scrollHeight
      return
    }
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    pinned.current = fromBottom < 48
    const far = showsJump(fromBottom, el.clientHeight)
    setAway(a => (a === far ? a : far))
    if (pinned.current && engaged.current && (missed || unreadId)) markRead()
    if (history && history.more === 'more' && !history.failed && el.scrollTop < 60) loadOlder()
  }
  const touched = () => { engaged.current = true }
  const jump = () => {
    const el = scrollRef.current
    if (!el) return
    pinned.current = true
    el.scrollTop = el.scrollHeight
    markRead()
  }

  // The first look is back: the "New messages" line, from the last visit.
  useEffect(() => {
    if (settled.current || !history || history.more === 'unknown' || !lines.length) return
    settled.current = true
    setUnreadId(firstUnread(lines, history.seenAt))
  }, [history?.more, lines.length])
  // Lines at the end since last time: the ones the reader is not looking at are counted.
  useEffect(() => {
    const got = arrivals(lines, prevLast.current)
    prevLast.current = lines[lines.length - 1]?.id ?? null
    if (!got.length || !settled.current && history) return
    if (!pinned.current || document.hidden) {
      setMissed(n => n + got.length)
      setUnreadId(cur => cur ?? got[0]!.id)
    }
  }, [lines])
  // Back to the page: the reader sees what came in, so the line stays until they scroll down.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const h = hold.current
    if (h && firstId !== h.firstId) {
      // Older lines went in above: keep what the reader was looking at where it was.
      el.scrollTop = h.top + (el.scrollHeight - h.height)
      hold.current = null
      return
    }
    if (pinned.current && !readerHoldsSelection(el)) el.scrollTop = el.scrollHeight
  }, [rows.length, outcomeStore.get(bot).length, firstId, working, latestView?.state, pending.map(p => p.state).join(), tailShown])
  // Opened with lines not seen yet: show them from the "New messages" line down, not the newest.
  useLayoutEffect(() => {
    const el = scrollRef.current
    const mark = unreadRef.current
    if (!el || !mark || engaged.current || !settled.current) return
    if (el.scrollHeight - mark.offsetTop <= el.clientHeight) return // it all fits on the screen below the line
    pinned.current = false
    el.scrollTop = Math.max(0, mark.offsetTop - 24)
  }, [unreadId])
  // The chat search stepped to a message: scroll it into view (a third of the way down) and keep the view off the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!focus || !el) return
    const row = [...el.querySelectorAll<HTMLElement>('[data-line-id]')].find(r => r.dataset.lineId === focus.id)
    if (!row) return
    pinned.current = false
    engaged.current = true
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3
  }, [focus?.id, focus?.n])
  // A loaded picture changes the height.
  const onImgLoad = () => {
    const el = scrollRef.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }

  // fit: list height = visible viewport - list top - everything below the list. Measured in
  // document coordinates; re-measured on resize, keyboard and content changes.
  useLayoutEffect(() => {
    const root = rootRef.current
    const sc = scrollRef.current
    if (!fit || !root || !sc) return
    let raf = 0
    const apply = () => {
      raf = 0
      const vv = window.visualViewport
      const box = visibleViewportBox({
        layoutHeight: window.innerHeight,
        height: vv?.height,
        offsetTop: vv?.offsetTop,
        scale: vv?.scale,
      })
      const r = sc.getBoundingClientRect()
      const below = root.getBoundingClientRect().bottom - r.bottom
      // Where the list starts on the page, not on the screen: by the screen, a page scrolled down makes the list
      // taller, which makes the page longer, and it scrolls on into empty space.
      // fitMinShare 0 (a call whose avatar already takes the top) drops the 60% floor so the list uses what is left.
      const h = Math.max(FIT_MIN_PX, Math.floor(box.height * (fitMinShare ?? FIT_MIN_SHARE)), Math.floor((box.top + box.height) - (r.top + window.scrollY) - below - 8))
      const px = `${h}px`
      if (sc.style.height !== px) { sc.style.height = px; sc.style.maxHeight = 'none' }
      if (pinned.current && !readerHoldsSelection(sc)) sc.scrollTop = sc.scrollHeight
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply) }
    apply()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    ro?.observe(root)
    ro?.observe(document.body)
    addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro?.disconnect()
      removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
      sc.style.height = ''; sc.style.maxHeight = ''
    }
  }, [fit, fitMinShare])

  // In flex-filled chat-shell (`!fit`), keep pinned to the latest messages when the list shrinks (e.g. keyboard opens).
  useLayoutEffect(() => {
    const sc = scrollRef.current
    if (fit || !sc || typeof ResizeObserver === 'undefined') return
    lastClientH.current = sc.clientHeight
    const ro = new ResizeObserver(() => {
      if (pinned.current && !readerHoldsSelection(sc)) {
        lastClientH.current = sc.clientHeight
        sc.scrollTop = sc.scrollHeight
        setAway(false)
      }
    })
    ro.observe(sc)
    return () => ro.disconnect()
  }, [fit])

  const dayRows = withDayLines(placeNotes(rows, caps.botStatus ? bot : '', r => (r.kind === 'bubble' ? r.ts : r.kind === 'event' ? r.item.ts : r.items[0]?.ts)), r => (isNote(r) ? r.note.ts : r.kind === 'bubble' ? r.ts : r.kind === 'event' ? r.item.ts : r.items[0]?.ts), new Date())
  // The turns whose block is drawn (the working one's replaces the row at the end).
  const placedTurns = new Set<string>()
  /**
   * Each turn with a block (turnViews): its answers, and anything drawn between them, inside it; a turn
   * with no answer yet gets an empty block after your message. Everything else is drawn as it was.
   * A turn's answers are in the same wrapper with or without a header, so a header that comes or goes (the bot
   * list arrived, a quick reply ended) does not draw them anew: a playing video would start over.
   */
  const foldTurns = (items: typeof dayRows, nodes: ReactNode[]): ReactNode[] => {
    if (!turnInfo) return nodes
    const ids = items.map(d => (d.kind === 'row' && !isNote(d.row) && d.row.kind === 'bubble' ? d.row.line?.id : undefined))
    const span = new Map<string, { first: number; last: number; lastAsk: number }>()
    ids.forEach((id, i) => {
      const t = id ? turnInfo.of.get(id) : undefined
      if (!t) return
      const sp = span.get(t.key) ?? { first: -1, last: -1, lastAsk: -1 }
      if (t.asks.includes(id!)) sp.lastAsk = i
      else { if (sp.first < 0) sp.first = i; sp.last = i }
      span.set(t.key, sp)
    })
    const starts = new Map<number, string>()
    const after = new Map<number, string>()
    for (const [k, sp] of span) {
      if (sp.first >= 0) {
        // Never round another turn's message (a filter can hide lines): then it is drawn as before.
        if (ids.slice(sp.first, sp.last + 1).every(id => !id || (turnInfo.of.get(id)?.key ?? k) === k)) starts.set(sp.first, k)
      } else if (sp.lastAsk >= 0 && turnViews.has(k)) after.set(sp.lastAsk, k)
    }
    const block = (k: string, children: ReactNode[] | null) => {
      const tv = turnViews.get(k)
      if (!tv) return <TurnBlock key={`turn-${k}`} view={null}>{children}</TurnBlock>
      const lastLine = timelineLines.find(l => l.id === tv.turn.answers[tv.turn.answers.length - 1])
      const lastText = lastLine ? lineText(lastLine) : undefined
      placedTurns.add(k)
      return (
        <TurnBlock key={`turn-${k}`} wide={wide} view={tv.view} turn={tv.turn} label={botLabel} action={statusRow?.kind === 'permission' ? statusRow.text : undefined} onOpen={setViewing}
          rows={madeRows(tv.view.made, bot, lastText)}>
          {children}
        </TurnBlock>
      )
    }
    const out: ReactNode[] = []
    for (let i = 0; i < nodes.length; i++) {
      const k = starts.get(i)
      if (k) {
        const last = span.get(k)!.last
        // The harness's own "it failed" line is the block's reason: not said twice.
        const tv = turnViews.get(k)
        const said = tv?.view.state === 'stopped' ? tv.turn.failure?.id : undefined
        out.push(block(k, nodes.slice(i, last + 1).filter((_, n) => !said || ids[i + n] !== said)))
        i = last
        continue
      }
      out.push(nodes[i])
      const a = after.get(i)
      if (a) out.push(block(a, null))
    }
    return out
  }

  return (
    <div ref={rootRef} className={`chat-thread min-w-0 max-w-full${fit ? ' fit' : ''}${wide ? ' chat-wide' : ''}${dropping ? ' drop-hot' : ''}${className ? ` ${className}` : ''}`}>
      {dropping && <div className="chat-drop" aria-hidden="true">Drop to attach</div>}
      <div className="chat-scroll-wrap min-w-0">
      <div className="chat-scroll min-w-0 overflow-x-hidden" ref={scrollRef} onScroll={onScroll} onWheel={touched} onTouchMove={touched} onPointerDown={touched} onKeyDown={touched}>
        {history && more === 'more' && (
          <Button type="button" variant="ghost" size="sm" className="self-center" disabled={history.loading} onClick={loadOlder}>
            {history.loading ? <><LoaderCircleIcon className="animate-spin" aria-hidden="true" /> Loading earlier messages</>
              : history.failed ? 'Could not load. Tap to try again' : 'Load earlier messages'}
          </Button>
        )}
        {history && more === 'start' && lines.length > 0 && (
          <div className="chat-start self-center text-xs text-muted-foreground" data-testid="chat-start">Start of the conversation</div>
        )}
        {rows.length === 0 && <div className="chat-empty small muted">{emptyText}</div>}
        {foldTurns(dayRows, dayRows.map(d => {
          if (d.kind === 'day') {
            return <div key={d.key} className="chat-day self-center rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground" role="separator">{d.label}</div>
          }
          if (isNote(d.row)) return <PermissionOutcome key={`perm:${d.row.note.pid}`} text={d.row.note.text} />
          const r = d.row
          const unread = r.kind === 'bubble' && r.line?.id === unreadId && unreadId !== null
          const row = (() => {
          if (r.kind === 'fold') return <FoldRow key={r.key} bot={bot} items={r.items} you={youLabel} />
          if (r.kind === 'runs') return <ScheduleRow key={r.key} bot={bot} items={r.items} />
          if (r.kind === 'event') return <EventRow key={r.key} bot={bot} item={r.item} you={youLabel} />
          if (r.item) return <TelegramBubble key={r.key} bot={bot} item={r.item} youLabel={youLabel} botLabel={botLabel} onOpen={setViewing} onBroken={markBroken} onLoad={onImgLoad} wide={wide} />
          const l = r.line!
          const marked = l as CloneMarkedLine
          if (marked.cloneSystem) return <StartedRow key={r.key} text={lineText(l)} ts={l.ts} id={l.id} />
          if (l.side) return <CloneSideRow key={r.key} original={clone?.original ?? bot} clone={clone ? botLabel : undefined} side={l.side} ask={l.ask === true} text={lineText(l)} time={timeOf(l.ts)} />
          const decision = l.direction === 'out' ? parseDecision(l.decision) : null
          if (decision) {
            return (
              <div key={r.key} className="chat-row out chat-decision" data-line-id={l.id}>
                <BotPicture bot={bot} size="sm" className="mr-2 mt-0.5" />
                <div className="chat-col">
                  <DecisionCard decision={decision} state={cardState(shown, l.id)} readOnly={readOnly || !(composer || attach)}
                    onAnswer={choice => api.chatAnswer(bot, thread, l.id, choice).then(() => { pinned.current = true; botWork.ask() })}
                    onSomethingElse={() => setReplyFocus(n => n + 1)} />
                  {wide
                    ? <UnderMessage direction="out" state={timeOf(l.ts)} more={<span>{botLabel}</span>} />
                    : <div className="chat-meta tiny faint">{botLabel}{timeOf(l.ts) ? ` · ${timeOf(l.ts)}` : ''}</div>}
                </div>
              </div>
            )
          }
          // A tap on a card: the card shows it; only when the card is not loaded does a slim row say it.
          if (l.direction === 'in' && l.replyTo && tappedChoice(l, l.replyTo) !== null) {
            if (held.has(l.replyTo)) return null
            const words = answerWords(lineText(l))
            if (words) return <TapRow key={r.key} source="Card" text={`Answered: ${words}`} ts={l.ts} />
          }
          const tap = l.direction === 'in' ? parseTap(lineText(l)) : null
          if (tap) return <TapRow key={r.key} text={tapRowText(tap, canvasMessages)} ts={l.ts} />
          const note = l.direction === 'in' ? parseNote(lineText(l)) : null
          if (note) return <TapRow key={r.key} source={`Note ${note.n}`} text={note.text} ts={l.ts} whole />
          if (l.direction === 'in' && isRefreshMessage(lineText(l))) return <TapRow key={r.key} text="Asked for a refresh" ts={l.ts} />
          const canOwn = l.direction === 'in' && !readOnly && !pendingOf(l.id) && composer && ownEdits
          const after = rowAfter?.(l)
          const message = (
            <MessageRow key={r.key} bot={bot} line={l} text={lineText(l)}
              reactions={shownReactions(l)} canReact={reactionsOn && !pendingOf(l.id)} picking={picker === l.id} links={links}
              canReply={replies && !readOnly && !pendingOf(l.id) && !!(composer || attach)} onReply={() => { setEditing(null); setReplyingTo(l); setReplyFocus(n => n + 1) }}
              canEdit={canOwn} onEdit={() => { setReplyingTo(null); setEditing({ id: l.id, text: lineText(l) }); setReplyFocus(n => n + 1) }}
              canDelete={canOwn} onDelete={() => setConfirmDelete(l)}
              quote={quoteOf(l)} onQuote={l.replyTo && onJumpTo ? () => goToQuote(l.replyTo!) : undefined}
              youLabel={whoOf?.(l) ?? youLabel} botLabel={botLabel} tags={others ? r.channels : undefined}
              pending={pendingOf(l.id)} found={focus?.id === l.id} onRetry={() => retry(l.id)} onDiscard={() => dropPending(l.id)} onOpen={setViewing} onBroken={markBroken} onLoad={onImgLoad}
              onReact={e => react(l, e)} onPicker={open => setPicker(open ? l.id : null)} footer={lineFooter?.(l)} cloneBadge={!!clone} wide={wide} whoShown={whoOf?.(l) !== undefined} />
          )
          return after ? <Fragment key={r.key}>{message}{after}</Fragment> : message
          })()
          if (!unread) return row
          return (
            <Fragment key={`unread-${r.key}`}>
              <div ref={unreadRef} className="chat-new flex items-center gap-2 text-xs font-semibold text-primary" role="separator" data-testid="chat-new-line">
                <span className="h-px flex-1 bg-primary/40" /> New messages <span className="h-px flex-1 bg-primary/40" />
              </div>
              {row}
            </Fragment>
          )
        }))}
        {!readOnly && statusRow && !placedTurns.has(latestView?.state === 'working' ? latestTurn?.key ?? '' : '') && <WorkingRow bot={bot} label={botLabel} text={statusRow.text} kind={statusRow.kind} />}
        {tail}
      </div>
      {away && (
        <Button type="button" variant="outline" size="icon-lg" className="chat-jump border-primary text-foreground absolute right-3 bottom-3 rounded-full shadow-md" aria-label={missed ? `Jump to the newest message, ${missed} new` : 'Jump to the newest message'} onClick={jump}>
          <ArrowDownIcon aria-hidden="true" />
          {missed > 0 && <Badge className="absolute -top-2 -left-2 min-w-5 justify-center px-1" data-testid="chat-jump-count">{jumpCount(missed)}</Badge>}
        </Button>
      )}
      </div>
      {reactErr && <div className="chat-err small" role="alert">{reactErr}</div>}
      {live !== undefined && (
        <div className={`chat-status tiny faint${live ? ' is-live' : ''}`}>{live ? '● live' : '○ reconnecting'}</div>
      )}
      {/* The note and the composer stay together: in `fit` this dock is what sticks to the screen's
          bottom, so a note (a permission prompt, Stop speaking) is never under the composer. */}
      <div className="chat-dock">
      {!readOnly && composerNote && <div className="chat-note-slot">{composerNote}</div>}
      {!readOnly && editing && (
        <div className="chat-replying chat-editing" role="status">
          <div className="chat-replying-text">
            <span className="chat-replying-who">Editing message</span>
            <span className="chat-replying-snippet">{quoteLine(editing.text) || '[empty]'}</span>
          </div>
          <Button type="button" variant="ghost" size="icon-lg" className={`chat-replying-x ${ROUND} size-11 min-w-11 [&_svg]:size-5`} onClick={() => setEditing(null)} aria-label="Cancel edit" title="Cancel edit">
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      )}
      {replies && !readOnly && !editing && replyingTo && (
        <div className="chat-replying" role="status">
          <div className="chat-replying-text">
            <span className="chat-replying-who">Replying to {replyingTo.direction === 'in' ? 'yourself' : nameOf(replyingTo)}</span>
            <span className="chat-replying-snippet">{quoteLine(lineText(replyingTo)) || '[empty]'}</span>
          </div>
          <Button type="button" variant="ghost" size="icon-lg" className={`chat-replying-x ${ROUND} size-11 min-w-11 [&_svg]:size-5`} onClick={() => setReplyingTo(null)} aria-label="Cancel reply" title="Cancel reply">
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      )}
      {!readOnly && stopNote && <div className="chat-note-slot"><p className={`m-0 px-1 text-xs ${stopNote.error ? 'text-destructive' : 'text-muted-foreground'}`} role="status" data-testid="chat-interrupted">{stopNote.text}</p></div>}
      <ChatComposer
        bot={bot}
        {...(stopRun && stopWorking && !readOnly && !(stopNote && !stopNote.error) ? { stop: doStop } : {})}
        replyTo={replies && !readOnly && !editing ? replyingTo?.id : undefined}
        editing={!readOnly ? editing : null}
        onSaveEdit={saveEdit}
        onCancelEdit={() => setEditing(null)}
        focusKey={replyFocus}
        thread={thread}
        composer={composer && !readOnly}
        attach={attach && !readOnly && !editing}
        {...(noFiles && !readOnly ? { noFiles } : {})}
        placeholder={openCard(shown) ? ANSWER_HINT : 'Message'}
        label={`Message ${botLabel}`}
        onSent={(id, text) => { pinned.current = true; markRead(); onSent?.(id, text) }}
        sender={sender}
        outbox={outbox}
        mic={readOnly ? undefined : composerMic}
        dropRef={rootRef}
        onDragging={setDropping}
      />
      </div>
      <MediaViewer items={media} index={viewIndex >= 0 ? viewIndex : null} onIndex={i => setViewing(media[i]?.url ?? null)}
        onClose={() => setViewing(null)} over={viewerOver} />
      <Dialog open={!!confirmDelete} onOpenChange={o => { if (!o && !deleteBusy) setConfirmDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>
              It is removed from the chat, and {botLabel} is told you deleted it.
              {confirmDelete && quoteLine(lineText(confirmDelete)) ? ` “${quoteLine(lineText(confirmDelete))}”` : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={deleteBusy} onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={deleteBusy} onClick={() => void runDelete()}>
              {deleteBusy ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
