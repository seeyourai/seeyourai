// The media pieces of a chat message: a picture, an album of pictures, a video, a file bubble.
// Presentational. A picture or video the browser cannot show (a HEIC in Chrome, a codec it lacks)
// becomes a file bubble with its name instead of a broken image, and says so through `onBroken` so
// the viewer's sequence skips it. A file name is untrusted text: only ever a React text child or
// a `download` attribute (safeDownloadName), never HTML.

import { useState } from 'react'
import type { Attachment } from '../../lib/channels/chat-markers.ts'
import { albumLayout, type ImagePart } from '../chat-media.ts'
import { extLabel, fileIcon, safeDownloadName } from '../chat-files.ts'
import { bytes } from '../format.ts'

type FilePart = Attachment<'image' | 'file' | 'audio' | 'video'>

/** What the sender called a file, or its stored name. */
export const labelOf = (p: { label?: string; name: string }) => p.label ?? p.name

/** A file as a bubble: icon by type, its own name, its size, tap to download. */
export function FileBubble({ part }: { part: FilePart }) {
  const label = labelOf(part)
  return (
    <a className="chat-fileb" href={part.url} download={safeDownloadName(label, part.name)}
      onClick={e => e.stopPropagation()} title={`Download ${label}`}>
      <span className="chat-fileb-icon" aria-hidden="true">{fileIcon(label)}</span>
      <span className="chat-fileb-text">
        <span className="chat-fileb-name">{label}</span>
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
    <button type="button" className="chat-img" onClick={e => { e.stopPropagation(); onOpen?.(part.url) }} title="Tap to enlarge">
      <img src={part.url} alt={labelOf(part)} loading="lazy" onLoad={onLoad} onError={() => { setBad(true); onBroken?.(part.url) }} />
    </button>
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
          <button key={t.index} type="button" className={`chat-album-tile${t.span === 2 ? ' wide' : ''}`}
            onClick={e => { e.stopPropagation(); onOpen?.(p.url) }} title={bad ? labelOf(p) : 'Tap to enlarge'}>
            {bad
              ? <span className="chat-album-bad tiny"><span aria-hidden="true">{fileIcon(labelOf(p))}</span> {labelOf(p)}</span>
              : <img src={p.url} alt={labelOf(p)} loading="lazy" onLoad={onLoad}
                  onError={() => { setBroken(cur => new Set(cur).add(p.url)); onBroken?.(p.url) }} />}
            {last && <span className="chat-album-more" aria-label={`${layout.extra} more`}>+{layout.extra}</span>}
          </button>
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
    <div className={`chat-video${soundOnly ? ' sound-only' : ''}`} onClick={e => e.stopPropagation()}>
      <video controls playsInline preload="metadata" src={part.url} aria-label={labelOf(part)}
        onLoadedMetadata={e => { setSoundOnly(e.currentTarget.videoWidth === 0); onLoad?.() }}
        onError={() => { setBad(true); onBroken?.(part.url) }} />
      {!soundOnly && onOpen && (
        <button type="button" className="chat-video-open" onClick={() => onOpen(part.url)} aria-label="Open full screen" title="Open full screen">⤢</button>
      )}
    </div>
  )
}
