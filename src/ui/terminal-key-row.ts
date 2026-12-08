// The on-screen key row under the full terminal (components/FullTerminal.tsx): the keys a phone's
// soft keyboard does not have, as the bytes a real terminal sends for them. (The line view's key
// buttons are lib/system/terminal-keys.ts: tmux key names over HTTP, not bytes.) Ctrl is sticky, as in
// Termux and Blink: tap it, and it applies to the next key, from the row or the keyboard.

export type RowKey = 'Esc' | 'Tab' | 'Up' | 'Down' | 'Left' | 'Right' | 'Enter'

const ARROW: Record<'Up' | 'Down' | 'Right' | 'Left', string> = { Up: 'A', Down: 'B', Right: 'C', Left: 'D' }

/**
 * The bytes for a key of the row. `appCursor`: the program asked for application cursor keys
 * (DECCKM; xterm.js says so in `modes.applicationCursorKeysMode`), which send ESC O A, not ESC [ A.
 */
export function keyBytes(key: RowKey, o: { ctrl?: boolean; appCursor?: boolean } = {}): string {
  switch (key) {
    case 'Esc': return '\x1b'
    case 'Tab': return '\t'
    case 'Enter': return '\r'
    default:
      // Ctrl+arrow is CSI 1;5 <letter> whatever the cursor mode, as xterm sends it.
      if (o.ctrl) return `\x1b[1;5${ARROW[key]}`
      return `${o.appCursor ? '\x1bO' : '\x1b['}${ARROW[key]}`
  }
}

/**
 * What the keyboard typed, with a sticky Ctrl applied: a letter (either case) and @ [ \ ] ^ _ ?
 * become their control code (Ctrl+C = 0x03, Ctrl+[ = Esc, Ctrl+? = DEL); a space is NUL. Anything
 * else, and more than one character (a paste, a word from autocorrect), goes as it came.
 */
export function withCtrl(data: string): string {
  if (data.length !== 1) return data
  if (data === ' ') return '\x00'
  if (data === '?') return '\x7f'
  const c = data.toUpperCase().charCodeAt(0)
  return c >= 0x40 && c <= 0x5f ? String.fromCharCode(c & 0x1f) : data
}
