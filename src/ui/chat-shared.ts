// Everything shared in a web-chat thread: pictures/videos, files, and links, newest first.
// Pure, no DOM, so the tests compile it.

import { splitMarkers } from '../lib/channels/chat-markers.ts'
import { replySnippet } from '../lib/channels/chat-reply.ts'
import { stripSuffix } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { splitCode, splitInlineCode } from './chat-code.ts'
import { splitLinks } from './chat-links.ts'
import type { MediaItem } from './chat-media.ts'

/** Minimal shape of a chat message needed to extract shared items. */
export interface SharedSourceLine {
  id: string
  direction: 'in' | 'out'
  text: string
  ts: string
}

export interface SharedMedia extends MediaItem {
  lineId: string
  ts: string
  direction: 'in' | 'out'
  size?: number
}

export interface SharedFile {
  lineId: string
  ts: string
  direction: 'in' | 'out'
  url: string
  kind: 'file' | 'audio'
  name: string
  label?: string
  size?: number
}

export interface SharedLink {
  lineId: string
  ts: string
  direction: 'in' | 'out'
  href: string
  host: string
  /** Short snippet of the message the link came from. */
  snippet: string
}

export interface SharedItems {
  media: SharedMedia[]
  files: SharedFile[]
  links: SharedLink[]
}

/** The host of an http(s) URL without a leading `www.`, or '' if unparseable. */
export function linkHost(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

/**
 * Extract every photo/video, downloadable file, and http(s) link from `lines`, ordered newest
 * message first (and within a single message, in the order they appear).
 * Links inside fenced/shell code blocks or `inline code` spans are skipped, matching MessageBody.
 */
export function extractShared(
  bot: string,
  lines: readonly SharedSourceLine[],
  broken: ReadonlySet<string> = new Set(),
): SharedItems {
  // Sort messages newest first by timestamp; ties break by later position in `lines`.
  const ordered = lines
    .map((line, index) => ({ line, index, ms: Date.parse(line.ts) }))
    .sort((a, b) => {
      const aOk = Number.isFinite(a.ms)
      const bOk = Number.isFinite(b.ms)
      if (aOk && bOk && a.ms !== b.ms) return b.ms - a.ms
      if (aOk !== bOk) return bOk ? 1 : -1
      return b.index - a.index
    })

  const media: SharedMedia[] = []
  const files: SharedFile[] = []
  const links: SharedLink[] = []

  for (const { line } of ordered) {
    const clean = stripSuffix(line.text)
    const parts = splitMarkers(bot, clean)
    const snippet = replySnippet(clean)
    const seenHrefs = new Set<string>()

    for (const part of parts) {
      if (part.kind === 'image' || part.kind === 'video') {
        if (broken.has(part.url)) continue
        media.push({
          lineId: line.id,
          ts: line.ts,
          direction: line.direction,
          url: part.url,
          kind: part.kind,
          name: part.name,
          ...(part.label ? { label: part.label } : {}),
          ...(part.size !== undefined ? { size: part.size } : {}),
        })
      } else if (part.kind === 'file' || part.kind === 'audio') {
        files.push({
          lineId: line.id,
          ts: line.ts,
          direction: line.direction,
          url: part.url,
          kind: part.kind,
          name: part.name,
          ...(part.label ? { label: part.label } : {}),
          ...(part.size !== undefined ? { size: part.size } : {}),
        })
      } else {
        for (const codePart of splitCode(part.text)) {
          if (codePart.kind !== 'text') continue
          for (const inlinePart of splitInlineCode(codePart.text)) {
            if (inlinePart.kind !== 'text') continue
            for (const linkPart of splitLinks(inlinePart.text)) {
              if (linkPart.kind !== 'link') continue
              if (seenHrefs.has(linkPart.href)) continue
              seenHrefs.add(linkPart.href)
              const host = linkHost(linkPart.href)
              if (!host) continue
              links.push({
                lineId: line.id,
                ts: line.ts,
                direction: line.direction,
                href: linkPart.href,
                host,
                snippet,
              })
            }
          }
        }
      }
    }
  }

  return { media, files, links }
}
