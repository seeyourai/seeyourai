// The canvas on a phone, as pure rules (no DOM, no store), so tests read them directly:
//   which layer is up (the canvas, or the conversation with a chip back to the canvas)
//   the chip's words, the bottom strip's one line
//   a canvas tap in the chat: parsed from the exact message the bot is sent (lib/channels/canvas.ts
//   formatTap), and the slim row's words.
// Only the layer is a phone matter; a wide screen shows the canvas beside the chat whatever it says.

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
export const chipLabel = (title: string | undefined): string => `Showing: ${title?.trim() || 'canvas'}`

/** A message as one short line: markers named, whitespace folded. */
export function oneLine(text: string): string {
  return text
    .replace(/\[attached image: [^\]]*\]/g, '📷 photo')
    .replace(/\[attached (?:file|audio|video)[^\]]*\]/g, '📎 file')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface StripLine { direction: 'in' | 'out'; text: string }

/** The bottom strip: who and what of the conversation's last message ("" when it has none). The strip is cut to one line by the page. */
export function stripText(last: StripLine | undefined, bot: string, messages?: readonly unknown[]): { who: string; text: string } | null {
  if (!last) return null
  const tap = last.direction === 'in' ? parseTap(last.text) : null
  const text = tap ? tapRowText(tap, messages) : oneLine(last.text)
  return text ? { who: last.direction === 'in' ? 'you' : bot, text } : null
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
export const tapRowText = (tap: TapMessage, messages?: readonly unknown[]): string => `Tapped: ${buttonLabel(messages, tap) ?? tap.name}`
