// The canvas on a phone, as pure rules (no DOM, no store), so tests read them directly:
//   which layer is up (the canvas, or the conversation with a chip back to the canvas)
//   the chip's words
//   a canvas tap in the chat: parsed from the exact message the bot is sent (lib/channels/canvas.ts
//   formatTap), and the slim row's words.
// Only the layer is a phone matter; a wide screen shows the canvas beside the chat whatever it says.

import { BROWSER_CONTROL_EVENT } from '../../lib/channels/canvas.ts'

export type Layer = 'none' | 'canvas' | 'chat'

/**
 * Which layer a phone shows. `shown` is the store's rule (something is up and the person has not
 * closed it). `chatRev` is the canvas rev at which the person chose Chat (0: never). A canvas the bot
 * changes since has a higher rev, which takes the person back to it.
 */
export function phoneLayer(shown: boolean, rev: number, chatRev: number): Layer {
  if (!shown) return 'none'
  return chatRev >= rev && chatRev > 0 ? 'chat' : 'canvas'
}

/** The chip over the chat. */
export const chipLabel = (title: string | undefined): string => `Show canvas: ${title?.trim() || 'canvas'}`

/**
 * What a closed canvas leaves for the person to bring it back: the words of the button, or null when there is
 * nothing to offer (no canvas, one still showing, or the call's own chip handles it). Closing hides a canvas until the
 * agent changes it; this is the person's way back before that.
 */
export function reopenOffer(held: boolean, closed: boolean, title: string | undefined): { label: string; short: string } | null {
  if (!held || !closed) return null
  return { label: chipLabel(title), short: 'Show canvas' }
}

/** A message as one short line: markers named, whitespace folded. */
export function oneLine(text: string): string {
  return text
    .replace(/\[attached image: [^\]]*\]/g, '📷 photo')
    .replace(/\[attached (?:file|audio|video)[^\]]*\]/g, '📎 file')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface TapMessage {
  name: string
  componentId: string
  /** Absent when the message had none (or it was cut short). */
  context?: Record<string, unknown>
}

const TAP = /^\[canvas tap: (.+?) on (\S+?)(?: — (.+))?\]$/

/**
 * The tap in a message that is EXACTLY what the canvas sends: `[canvas tap: <name> on <id>]` or
 * `[canvas tap: <name> on <id> — <context as JSON>]`, on one line. A message a person typed that
 * only looks like it (other spacing, other JSON spelling, text around it) is null and stays a bubble.
 */
export function parseTap(text: string): TapMessage | null {
  const m = TAP.exec(text)
  if (!m) return null
  const [, name, componentId, ctx] = m as unknown as [string, string, string, string | undefined]
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text)) return null
  if (ctx === undefined) return { name, componentId }
  // A context the sender had to cut ends in an ellipsis: still a tap, its context lost.
  if (ctx.startsWith('{') && ctx.endsWith('…')) return { name, componentId }
  try {
    const v = JSON.parse(ctx) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.keys(v).length || JSON.stringify(v) !== ctx) return null
    return { name, componentId, context: v as Record<string, unknown> }
  } catch {
    return null
  }
}

const NOTE = /^\[canvas note #(\d+): ("(?:[^"\\]|\\.)*")\]\n\[page data for note #(\d+), quoted from a website [^\n]+\]$/

/** The note in a message that is EXACTLY what the live browser view sends (lib/browser/page-notes.ts formatNote): its number and the person's words. */
export function parseNote(text: string): { n: number; text: string } | null {
  const m = NOTE.exec(text)
  if (!m || m[1] !== m[3]) return null
  try { return { n: Number(m[1]), text: JSON.parse(m[2]!) as string } } catch { return null }
}

/** A component of the stored A2UI messages, by id (a later message of the same id wins). */
function componentsOf(messages: readonly unknown[]): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>()
  for (const m of messages) {
    const list = (m as { updateComponents?: { components?: unknown } } | null)?.updateComponents?.components
    if (!Array.isArray(list)) continue
    for (const c of list) {
      const id = (c as { id?: unknown } | null)?.id
      if (typeof id === 'string') out.set(id, c as Record<string, unknown>)
    }
  }
  return out
}

/** What the tapped Button says (its Text child's own words), when the current canvas has that Button. */
export function buttonLabel(messages: readonly unknown[] | undefined, tap: TapMessage): string | null {
  if (!messages) return null
  const all = componentsOf(messages)
  const b = all.get(tap.componentId)
  if (!b || b.component !== 'Button') return null
  const event = (b.action as { event?: { name?: unknown } } | undefined)?.event
  if (event?.name !== tap.name) return null
  const t = typeof b.child === 'string' ? all.get(b.child) : undefined
  const label = t && t.component === 'Text' && typeof t.text === 'string' ? oneLine(t.text) : ''
  return label || null
}

/** The slim row's words: "Tapped: Confirm the dentist", or "Tapped: open" when the label is not known. */
export const tapRowText = (tap: TapMessage, messages?: readonly unknown[]): string =>
  `Tapped: ${buttonLabel(messages, tap) ?? (tap.name === BROWSER_CONTROL_EVENT ? tap.componentId : tap.name)}`
