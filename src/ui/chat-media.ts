// The pictures and videos of a chat, as things to draw. Pure, no DOM, so the tests compile it.
//
//   groupParts      a message's parts, with runs of two or more pictures made one album
//   albumLayout     how an album's tiles are set out (2 side by side, 3-4 a grid, more: "+N")
//   mediaSequence   every picture and video of the loaded conversation, in order: what the
//                   viewer pages through
//   moveIndex       one step through that sequence, stopping at either end

import { splitMarkers, type Attachment, type ChatPart } from '../lib/channels/chat-markers.ts'

export type ImagePart = Attachment<'image'>

/** One picture or video as the viewer needs it. */
export interface MediaItem {
  url: string
  kind: 'image' | 'video'
  /** The stored name. */
  name: string
  /** What the sender called it, when known. */
  label?: string
}

export type Block =
  | { kind: 'part'; part: ChatPart }
  | { kind: 'album'; images: ImagePart[] }

/** The parts of one message in order, with each run of 2+ pictures (nothing between them) one album. */
export function groupParts(parts: readonly ChatPart[]): Block[] {
  const out: Block[] = []
  let run: ImagePart[] = []
  const flush = () => {
    if (run.length === 1) out.push({ kind: 'part', part: run[0]! })
    else if (run.length > 1) out.push({ kind: 'album', images: run })
    run = []
  }
  for (const p of parts) {
    if (p.kind === 'image') { run.push(p); continue }
    flush()
    out.push({ kind: 'part', part: p })
  }
  flush()
  return out
}

/** Most tiles an album shows; the rest are "+N" on the last one. */
export const ALBUM_MAX_TILES = 4

export interface AlbumLayout {
  /** The columns of the grid. */
  cols: 2
  /** One entry per tile shown: the picture's index in the album and how many columns it spans. */
  tiles: { index: number; span: 1 | 2 }[]
  /** Pictures not shown (0 = none): drawn as "+N" over the last tile. */
  extra: number
}

/** 2 = side by side; 3 = one wide tile over two; 4 or more = a 2x2 grid, and "+N" on the fourth when there are more. */
export function albumLayout(count: number): AlbumLayout {
  const n = Math.max(0, Math.floor(count))
  const shown = Math.min(n, ALBUM_MAX_TILES)
  const tiles = Array.from({ length: shown }, (_, index) => ({ index, span: (shown === 3 && index === 0 ? 2 : 1) as 1 | 2 }))
  return { cols: 2, tiles, extra: n - shown }
}

/** The pictures and videos among these parts. */
export function mediaOf(parts: readonly ChatPart[]): MediaItem[] {
  const out: MediaItem[] = []
  for (const p of parts) {
    if (p.kind !== 'image' && p.kind !== 'video') continue
    out.push({ url: p.url, kind: p.kind, name: p.name, ...(p.label ? { label: p.label } : {}) })
  }
  return out
}

/**
 * Every picture and video in `texts` (the loaded messages, oldest first), in order. `broken`:
 * addresses the page could not show, left out so the viewer never lands on one.
 */
export function mediaSequence(bot: string, texts: readonly string[], broken: ReadonlySet<string> = new Set()): MediaItem[] {
  return texts.flatMap(t => mediaOf(splitMarkers(bot, t))).filter(m => !broken.has(m.url))
}

/** `index` moved by `step` through `count` items; unchanged when that would leave the ends. */
export function moveIndex(index: number, step: number, count: number): number {
  const next = index + step
  return next < 0 || next >= count ? index : next
}

/** What the page needs of a Telegram message's file (chat-activity.ts ChannelItem.media). */
type ItemMedia = { id?: string; name: string; size?: number; kind?: 'image' | 'video' | 'file'; note?: 'missing' | 'skipped' }

/**
 * The files of a Telegram message as chat parts, served by the same route as a web attachment
 * (a bot on another computer by its address, through the proxy). Only a file with a copy (an id)
 * is a part; the rest (`gone`) are only named.
 */
export function mediaParts(bot: string, media: readonly ItemMedia[] | undefined): { parts: ChatPart[]; gone: ItemMedia[] } {
  const parts: ChatPart[] = []
  const gone: ItemMedia[] = []
  for (const m of media ?? []) {
    if (!m.id) { gone.push(m); continue }
    const url = `/api/chat/${encodeURIComponent(bot)}/attachments/${encodeURIComponent(m.id)}`
    const base = { path: m.id, url, name: m.id, label: m.name, ...(m.size !== undefined ? { size: m.size } : {}) }
    parts.push(m.kind === 'image' ? { kind: 'image', ...base } : m.kind === 'video' ? { kind: 'video', ...base } : { kind: 'file', ...base })
  }
  return { parts, gone }
}

/** The note after a file's name that has no copy. */
export const goneNote = (m: { note?: 'missing' | 'skipped' }) => (m.note === 'missing' ? '(no longer on this computer)' : '(not shown)')
