// What to say about the text of a held change (untrusted, from outside input) before and while it is read:
// its size, and any character that cannot be seen but changes how text reads or what a model does with it.
// Pure, so the server (list metadata) and the page (the box) use the same rule.

/** Zero-width, bidirectional, tag and other control characters, apart from newline and tab. */
// Ranges of code points, as numbers (no literal invisible characters in this file).
const RANGES: [number, number][] = [
  [0x00, 0x08], [0x0b, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5],
  [0x180b, 0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff],
  [0xffa0, 0xffa0], [0xfff9, 0xfffb], [0xe0000, 0xe0fff],
]
const hex = (n: number) => `\\u{${n.toString(16)}}`
const HIDDEN = new RegExp(`[${RANGES.map(([a, b]) => `${hex(a)}-${hex(b)}`).join('')}]`, 'gu')

export const hiddenCount = (text: string): number => text.match(HIDDEN)?.length ?? 0

/** The text with each hidden character spelled out as ⟨U+202E⟩, so it can be seen. */
export const showHidden = (text: string): string =>
  text.replace(HIDDEN, c => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`)

export function heldStats(text: string): { bytes: number; lines: number; hidden: number } {
  return { bytes: new TextEncoder().encode(text).length, lines: text === '' ? 0 : text.replace(/\n$/, '').split('\n').length, hidden: hiddenCount(text) }
}
