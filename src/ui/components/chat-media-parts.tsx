// The media pieces of a chat message: a picture, an album of pictures, a video, a file bubble.
// Presentational. A picture or video the browser cannot show (a HEIC in Chrome, a codec it lacks)
// becomes a file bubble with its name instead of a broken image, and says so through `onBroken` so
// the viewer's sequence skips it. A file name is untrusted text: only ever a React text child or
// a `download` attribute (safeDownloadName), never HTML.

import { useEffect, useRef, useState } from 'react'
import { ExternalLinkIcon, FileCodeIcon, PanelRightIcon, XIcon } from 'lucide-react'
import type { Attachment } from '../../lib/channels/chat-markers.ts'
import { HTML_ATTACHMENT_QUERY, HTML_ATTACHMENT_SANDBOX, htmlAttachmentWarning, htmlAttachmentWindowDoc, isHtmlAttachment } from '../../lib/channels/html-attachment.ts'
import { albumLayout, type ImagePart } from '../chat-media.ts'
import { attachmentDownloadUrl, capText, codeLang, collapsedText, extLabel, fileIcon, looksBinary, PREVIEW_MAX_BYTES, previewKind, safeDownloadName, type PreviewKind } from '../chat-files.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { CodeBlock } from './CodeBlock.tsx'
import { Markdown } from './Markdown.tsx'
import { bytes } from '../format.ts'
import { openPage, usePaneAvailable } from '../card-preview.ts'

type FilePart = Attachment<'image' | 'file' | 'audio' | 'video'>

/** What the sender called a file, or its stored name. */
export const labelOf = (p: { label?: string; name: string }) => p.label ?? p.name

/** A file as a bubble: icon by type, its own name, its size, tap to download. */
export function FileBubble({ part }: { part: FilePart }) {
  const label = labelOf(part)
  return (
    <a className="chat-fileb" href={attachmentDownloadUrl(part.url, part.label)} download={safeDownloadName(label, part.name)}
      onClick={e => e.stopPropagation()} title={`Download ${label}`}>
      <span className="chat-fileb-icon" aria-hidden="true">{fileIcon(label)}</span>
      <span className="chat-fileb-text">
        <span className="chat-fileb-name truncate">{label}</span>
        <span className="chat-fileb-size tiny faint">{part.size !== undefined ? bytes(part.size) : extLabel(label)}</span>
      </span>
      <span className="chat-fileb-dl" aria-hidden="true">⬇</span>
    </a>
  )
}

interface MediaCallbacks {
  onOpen?: (url: string) => void
  onLoad?: () => void
  onBroken?: (url: string) => void
}

/** One picture, tap to enlarge. */
export function PictureBlock({ part, onOpen, onLoad, onBroken }: { part: ImagePart } & MediaCallbacks) {
  const [bad, setBad] = useState(false)
  if (bad) return <FileBubble part={part} />
  return (
    <div className="chat-picture min-w-0 max-w-full overflow-x-auto rounded-card">
      <Button type="button" variant="ghost" className="chat-img inline-block h-auto min-h-0 max-desk:min-h-0 pointer-coarse:min-h-0 cursor-zoom-in rounded-[10px] border-0 p-0 hover:bg-transparent" onClick={e => { e.stopPropagation(); onOpen?.(part.url) }} title="Tap to enlarge">
        <img src={part.url} alt={labelOf(part)} loading="lazy" onLoad={onLoad} onError={() => { setBad(true); onBroken?.(part.url) }} />
      </Button>
    </div>
  )
}

/** Several pictures of one message as a grid; "+N" on the last tile when there are more than it shows. */
export function Album({ images, onOpen, onLoad, onBroken }: { images: readonly ImagePart[] } & MediaCallbacks) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const layout = albumLayout(images.length)
  return (
    <div className={`chat-album n${layout.tiles.length}`} role="group" aria-label={`${images.length} pictures`}>
      {layout.tiles.map((t, k) => {
        const p = images[t.index]!
        const last = k === layout.tiles.length - 1 && layout.extra > 0
        const bad = broken.has(p.url)
        return (
          <Button key={t.index} type="button" variant="ghost" className={`chat-album-tile${t.span === 2 ? ' wide' : ''} relative block h-auto min-h-0 max-desk:min-h-0 pointer-coarse:min-h-0 min-w-0 aspect-square cursor-zoom-in overflow-hidden rounded-none border-0 bg-surface p-0 text-foreground hover:bg-surface`}
            onClick={e => { e.stopPropagation(); onOpen?.(p.url) }} title={bad ? labelOf(p) : 'Tap to enlarge'}>
            {bad
              ? <span className="chat-album-bad tiny"><span aria-hidden="true">{fileIcon(labelOf(p))}</span> {labelOf(p)}</span>
              : <img src={p.url} alt={labelOf(p)} loading="lazy" onLoad={onLoad}
                  onError={() => { setBroken(cur => new Set(cur).add(p.url)); onBroken?.(p.url) }} />}
            {last && <span className="chat-album-more" aria-label={`${layout.extra} more`}>+{layout.extra}</span>}
          </Button>
        )
      })}
    </div>
  )
}

/** A video that plays in the bubble. ⤢ opens it in the viewer. One the browser cannot play is a file bubble. */
export function VideoBlock({ part, onOpen, onLoad, onBroken }: { part: Attachment<'video'> } & MediaCallbacks) {
  const [bad, setBad] = useState(false)
  // A .webm with no picture in it (a voice note) shrinks to a player bar.
  const [soundOnly, setSoundOnly] = useState(false)
  if (bad) return <FileBubble part={part} />
  return (
    <div className={`chat-video min-w-0 max-w-full overflow-x-auto${soundOnly ? ' sound-only' : ''}`} onClick={e => e.stopPropagation()}>
      <video controls playsInline preload="metadata" src={part.url} aria-label={labelOf(part)}
        onLoadedMetadata={e => { setSoundOnly(e.currentTarget.videoWidth === 0); onLoad?.() }}
        onError={() => { setBad(true); onBroken?.(part.url) }} />
      {!soundOnly && onOpen && (
        <Button type="button" variant="ghost" size="icon-lg" className="chat-video-open absolute top-1.5 right-1.5 size-10 min-h-10 min-w-10 rounded-full bg-[rgba(0,0,0,.6)] p-0 text-xl leading-10 text-[#fff] hover:bg-[rgba(0,0,0,.6)] hover:text-[#fff]" onClick={() => onOpen(part.url)} aria-label="Open full screen" title="Open full screen">⤢</Button>
      )}
    </div>
  )
}

/**
 * The inside of a text file's preview. Markdown goes through the chat's own safe renderer (no raw
 * HTML, only http/https/mailto links); anything else is a monospaced block drawn as text. `cut`: the
 * file was longer than what was fetched. Collapsed, only the first lines show.
 */
export function TextPreviewBody({ name, kind, text, cut, expanded, onToggle, ownBot }: {
  ownBot?: string; name: string; kind: PreviewKind; text: string; cut: boolean; expanded: boolean; onToggle?: () => void
}) {
  const short = collapsedText(text)
  const shown = expanded ? text : short.text
  const expandable = short.more
  return (
    <div className={`chat-textprev${expanded ? ' open' : ''}`}>
      <div className="chat-textprev-body min-w-0 max-w-full overflow-x-auto wrap-anywhere">
        {kind === 'markdown'
          ? <Markdown text={shown} compact remoteImages="tap" ownBot={ownBot} />
          : <CodeBlock code={shown} copy={text} lang={kind === 'code' ? codeLang(name) || undefined : undefined} wrap={kind === 'text'} />}
      </div>
      {expanded && cut ? <div className="chat-textprev-cut tiny faint">Only the first {Math.round(PREVIEW_MAX_BYTES / 1024)} KB is shown. Download the file for the rest.</div> : null}
      {expandable ? (
        <Button type="button" variant="link" className="chat-textprev-toggle mt-0.5 block h-auto min-h-9 w-full justify-start p-0 text-left text-sm font-semibold text-foreground underline underline-offset-[3px]" aria-expanded={expanded}
          onClick={e => { e.stopPropagation(); onToggle?.() }}>{expanded ? 'Show less' : 'Show more'}</Button>
      ) : null}
    </div>
  )
}

/** The start of a stored file as text: at most PREVIEW_MAX_BYTES of it (a Range request; a server that ignores it is cut off by the reader). */
export async function fetchText(url: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ text: string; cut: boolean; binary: boolean }> {
  const r = await fetcher(url, { signal, headers: { Range: `bytes=0-${PREVIEW_MAX_BYTES - 1}` } })
  if (!r.ok || !r.body) throw new Error(`status ${r.status}`)
  const chunks: Uint8Array[] = []
  let got = 0
  const reader = r.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.byteLength
    if (got > PREVIEW_MAX_BYTES) { void reader.cancel(); break }
  }
  const all = new Uint8Array(got)
  let at = 0
  for (const c of chunks) { all.set(c, at); at += c.byteLength }
  // A 206 says the file's whole size after the slash: more than was asked for means it was cut.
  const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1] ?? NaN)
  return { ...capText(all, PREVIEW_MAX_BYTES, Number.isFinite(total) && total > PREVIEW_MAX_BYTES), binary: looksBinary(all) }
}

/** A file in a message: a page card, a text preview, or a download bubble. */
export function FileOrPreview({ part, fromAgent }: { part: FilePart; fromAgent?: string }) {
  // The stored name's extension decides (the label is only what the sender called it).
  if (fromAgent !== undefined && isHtmlAttachment(part.name)) return <HtmlAttachmentCard part={part} agentName={fromAgent} />
  const kind = previewKind(part.name)
  if (!kind || part.size === 0) return <FileBubble part={part} />
  return <TextPreview part={part} kind={kind} />
}

/** Where an attachment's sandboxed page is served (the overlay, the side pane and the page's own window all use it). */
export const htmlPageUrl = (url: string): string => `${url}?${HTML_ATTACHMENT_QUERY}`

/** Opens the page in its own window, with no link back to the dashboard. False when the browser blocked it. */
export function openHtmlWindow(part: FilePart, agentName: string): boolean {
  const src = new URL(htmlPageUrl(part.url), window.location.href).href
  const doc = htmlAttachmentWindowDoc(src, labelOf(part), agentName)
  const blob = URL.createObjectURL(new Blob([doc], { type: 'text/html' }))
  const w = window.open(blob, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(blob), 60_000)
  return w !== null
}

export function HtmlAttachmentFrame({ part }: { part: FilePart }) {
  const loads = useRef(0)
  const [mode, setMode] = useState<'page' | 'closed' | 'source'>('page')
  if (mode !== 'page') {
    return (
      <div className="min-h-0 overflow-auto p-3">
        <p role="status" className="mb-2">This page tried to leave, so it was closed.</p>
        <Button type="button" variant="outline" aria-expanded={mode === 'source'}
          onClick={() => setMode(mode === 'source' ? 'closed' : 'source')}>
          {mode === 'source' ? 'Hide source' : 'View source'}
        </Button>
        {mode === 'source' && <TextPreview part={part} kind="code" />}
      </div>
    )
  }
  return <iframe className="block size-full min-h-0 border-0 bg-[#fff]" title={labelOf(part)}
    src={htmlPageUrl(part.url)} sandbox={HTML_ATTACHMENT_SANDBOX} referrerPolicy="no-referrer"
    onLoad={() => { if (++loads.current > 1) setMode('closed') }} />
}

function HtmlAttachmentCard({ part, agentName }: { part: FilePart; agentName: string }) {
  const [showSource, setShowSource] = useState(false)
  const [open, setOpen] = useState(false)
  const label = labelOf(part)
  const bot = botOfAttachmentUrl(part.url)
  const beside = usePaneAvailable(bot)
  return (
    <div className="min-w-0 max-w-full" onClick={e => e.stopPropagation()}>
      <div className="my-1 grid w-fit max-w-full gap-2 rounded-card border border-solid border-line bg-surface p-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileCodeIcon className="size-5 shrink-0 text-dim" aria-hidden="true" />
          <div className="min-w-0">
            <div className="truncate font-semibold" title={label}>{label}</div>
            <div className="text-xs text-dim">{part.size !== undefined ? bytes(part.size) : 'HTML'}</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline">Open page</Button>
            </DialogTrigger>
            <DialogContent showCloseButton={false}
              className="top-0 left-0 h-dvh w-full max-w-none sm:max-w-none translate-x-0 translate-y-0 grid-rows-[auto_minmax(0,1fr)] gap-0 rounded-none p-0">
              <div className="flex min-w-0 items-center justify-between gap-2 border-b border-solid border-line pt-[max(4px,var(--safe-top))] pr-[max(8px,var(--safe-right))] pb-1 pl-[max(12px,var(--safe-left))]">
                <div className="min-w-0">
                  <DialogTitle className="truncate" title={label}>{label}</DialogTitle>
                  <DialogDescription className="mt-1 text-xs">{htmlAttachmentWarning(agentName)}</DialogDescription>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                {beside && bot !== undefined && (
                  <Button type="button" variant="outline" onClick={() => { if (openPage(bot, { url: part.url, title: label, agent: agentName })) setOpen(false) }}>
                    <PanelRightIcon aria-hidden="true" /> Open beside
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => { if (openHtmlWindow(part, agentName)) setOpen(false) }}>
                  <ExternalLinkIcon aria-hidden="true" /> New window
                </Button>
                <DialogClose asChild>
                  <Button type="button" variant="ghost" size="icon-lg" aria-label="Close page">
                    <XIcon aria-hidden="true" />
                  </Button>
                </DialogClose>
                </div>
              </div>
              <HtmlAttachmentFrame part={part} />
            </DialogContent>
          </Dialog>
          <Button type="button" variant="ghost" aria-expanded={showSource} onClick={() => setShowSource(v => !v)}>
            {showSource ? 'Hide source' : 'View source'}
          </Button>
        </div>
      </div>
      {showSource && <TextPreview part={part} kind="code" />}
    </div>
  )
}

/** The bot in a stored attachment's address (`/api/chat/<bot>/...`), percent-decoded (a bot on another computer is `name%40host`). */
export function botOfAttachmentUrl(url: string): string | undefined {
  const raw = /^\/api\/chat\/([^/?#]+)\//.exec(url)?.[1]
  if (raw === undefined) return undefined
  try { return decodeURIComponent(raw) } catch { return raw }
}

function TextPreview({ part, kind }: { part: FilePart; kind: PreviewKind }) {
  const [got, setGot] = useState<{ text: string; cut: boolean; binary: boolean } | 'failed' | null>(null)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Fetched when it scrolls into view, not when the chat loads.
  useEffect(() => {
    const ctl = new AbortController()
    const load = () => { fetchText(part.url, ctl.signal).then(setGot, () => { if (!ctl.signal.aborted) setGot('failed') }) }
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') { load(); return () => ctl.abort() }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); load() } }, { rootMargin: '200px' })
    io.observe(el)
    return () => { io.disconnect(); ctl.abort() }
  }, [part.url])
  const label = labelOf(part)
  return (
    <div className="chat-textfile" ref={box}>
      {got && got !== 'failed' && !got.binary && got.text.trim()
        ? <TextPreviewBody name={isHtmlAttachment(part.name) ? part.name : label} kind={kind} text={got.text} cut={got.cut} expanded={open} onToggle={() => setOpen(o => !o)} ownBot={botOfAttachmentUrl(part.url)} />
        : null}
      <FileBubble part={part} />
    </div>
  )
}
