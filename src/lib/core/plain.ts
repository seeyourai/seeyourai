// Text safe to print in a terminal.

/** A bot's words cannot move the cursor or retitle the terminal. */
export const plain = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
