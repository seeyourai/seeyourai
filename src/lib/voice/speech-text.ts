// What a reply sounds like — pure, no DOM, so it is unit-tested.
//
// Used by the talk SDK for BOTH voices (the browser's speechSynthesis and the host's Piper via
// api.speak), and by the app talk API for a reply's `speech`: whatever this returns is exactly
// what is read out.

import { stripMarkers } from '../channels/chat-markers.ts'

/** A marker inside a line. The chat shows it as text, but a file path is never read aloud. The
 *  shape of chat-markers' MARKER_RE, unanchored. */
const INLINE_MARKER_RE = /\[attached (?:image|file|audio): [^\]\n]*\]/g

/** Strip markdown noise, so it is not read out. Attachment markers say NOTHING, and a reply
 *  that is only markers is ''. */
export function speakable(text: string): string {
  return stripMarkers(text)
    .replace(INLINE_MARKER_RE, ' ')
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/[*_#>]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Chrome silently stops a long utterance after ~15 s; speak sentence-sized pieces. */
export function chunkForSpeech(text: string): string[] {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*\s*/g) ?? [text]
  const out: string[] = []
  let cur = ''
  for (const p of parts) {
    if ((cur + p).length > 220 && cur) { out.push(cur.trim()); cur = '' }
    cur += p
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
