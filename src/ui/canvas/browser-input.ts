// What a typed character, a soft-keyboard edit or a paste on the live browser becomes on the wire.
// Pure, so the tests read it directly. Printable text goes as `text` (Input.insertText); editing keys go
// as keyDown/keyUp pairs (Input.dispatchKeyEvent). A phone's keyboard reports Backspace and Enter only as
// beforeinput edits (no keydown), so they are mapped here too.

export type BrowserKeyMsg = { t: 'key'; type: 'keyDown' | 'keyUp'; key: string; code: string; keyCode: number; modifiers: number }
export type BrowserTextMsg = { t: 'text'; text: string }

const BACKSPACE = { key: 'Backspace', code: 'Backspace', keyCode: 8 }
const ENTER = { key: 'Enter', code: 'Enter', keyCode: 13 }
const DELETE = { key: 'Delete', code: 'Delete', keyCode: 46 }

const pair = (k: { key: string; code: string; keyCode: number }): BrowserKeyMsg[] => [
  { t: 'key', type: 'keyDown', ...k, modifiers: 0 },
  { t: 'key', type: 'keyUp', ...k, modifiers: 0 },
]

/** The messages for one `beforeinput` event (its inputType and data); empty when it is not ours to send. */
export function messagesForInput(inputType: string, data: string | null | undefined): (BrowserKeyMsg | BrowserTextMsg)[] {
  switch (inputType) {
    case 'insertText':
    case 'insertFromPaste':
    case 'insertFromDrop':
    case 'insertReplacementText':
      return data ? [{ t: 'text', text: data }] : []
    case 'insertLineBreak':
    case 'insertParagraph':
      return pair(ENTER)
    case 'deleteContentBackward':
    case 'deleteWordBackward':
      return pair(BACKSPACE)
    case 'deleteContentForward':
      return pair(DELETE)
    default:
      return []
  }
}

/** The address of the pop-out window for a bot (owner-only, like the socket it opens). */
export const browserPopoutHref = (bot: string): string => `/browser?bot=${encodeURIComponent(bot)}`

/** Desktop-width: where a second window makes sense. A phone gets no pop-out. */
export const POPOUT_MIN_WIDTH = 768
export const canPopOut = (innerWidth: number, coarsePointer: boolean): boolean => innerWidth >= POPOUT_MIN_WIDTH && !coarsePointer

/** Pop-out window and in-chat pane tell each other over a BroadcastChannel, so only one streams the picture. */
export const POPOUT_CHANNEL = 'sya-browser-popout'
export type PopoutMsg = { t: 'open' | 'closed' | 'ping'; bot: string }

/** Whether the in-chat pane should step aside, given a message from the channel. Other agents' windows are ignored. */
export function paneHidden(hidden: boolean, msg: PopoutMsg, bot: string): boolean {
  if (msg.bot !== bot) return hidden
  if (msg.t === 'open') return true
  if (msg.t === 'closed') return false
  return hidden
}

/** The label shown while the agent holds the page at a size, or null when the page follows the window. */
export function pinnedLabel(pinned: { width: number; height: number } | null | undefined): string | null {
  return pinned ? `${pinned.width}×${pinned.height} set by the agent` : null
}
