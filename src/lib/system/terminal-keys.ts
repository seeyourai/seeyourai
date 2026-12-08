// The bare keys the Terminal page may send to a session: a fixed allow-list of names, each mapped to
// the tmux key it stands for. A name outside the list is refused, so no raw string ever reaches tmux
// as a key. Ctrl-C is left out on purpose: a stray tap would kill what a bot is working on; Esc
// already interrupts Claude Code.

export const TERMINAL_KEYS = {
  Enter: 'Enter',
  Esc: 'Escape',
  Up: 'Up',
  Down: 'Down',
  Space: 'Space',
  Tab: 'Tab',
} as const

export type TerminalKey = keyof typeof TERMINAL_KEYS

export function isTerminalKey(name: unknown): name is TerminalKey {
  return typeof name === 'string' && Object.hasOwn(TERMINAL_KEYS, name)
}
