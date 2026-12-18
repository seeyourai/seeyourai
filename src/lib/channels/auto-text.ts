// The `auto` mark on an inbound chat line: the text was not typed or spoken by the person, but made by a program for
// them (a canvas tap, a note on a web page, a /learn, a button that sends a fixed message, a harness notice). The
// line is still theirs to the agent; what the mark says is that its WORDS are not theirs, so nothing that needs the
// owner's own words (a commitment, lib/bot/commitment-owner.ts) takes it.
//
// The server sets it at each place that writes an inbound line. A page may ask for one too (a button that sends a
// fixed message says so), and that can only ever make a line LESS trusted: any value the page sends marks the line,
// an unknown one as 'page', and nothing the page sends can take a mark off. Pure: the page imports the names.

/** Every mark, a closed set. */
export const AUTO_KINDS = [
  'canvas tap', 'page note', 'learn', 'canvas refresh', 'picture picker', 'attachment', 'command line', 'app', 'harness', 'page',
] as const
export type AutoKind = (typeof AUTO_KINDS)[number]

/** The marks a page may ask for, for the fixed messages its buttons send. */
export const PAGE_AUTO_KINDS: readonly AutoKind[] = ['canvas refresh', 'picture picker']

/** A mark as stored on a line, or undefined when it is not one. */
export function readAuto(v: unknown): AutoKind | undefined {
  return typeof v === 'string' && (AUTO_KINDS as readonly string[]).includes(v) ? (v as AutoKind) : undefined
}

/**
 * The mark a page's send asks for. Anything present marks the line: a known page mark as itself, anything else
 * (another kind, a number, an object) as 'page'. Absent (undefined or null) = no mark from the page.
 */
export function pageAuto(v: unknown): AutoKind | undefined {
  if (v === undefined || v === null) return undefined
  return typeof v === 'string' && (PAGE_AUTO_KINDS as readonly string[]).includes(v) ? (v as AutoKind) : 'page'
}

/**
 * The fixed messages the dashboard's buttons send, known by their words too, so a page too old to mark them is
 * still marked (ui/canvas/fresh.ts refreshMessage, ui/bot-picture.ts letItChooseMessage; a test ties them).
 */
export function knownAutoText(text: string): AutoKind | undefined {
  if (text.startsWith('[canvas] Please refresh the canvas')) return 'canvas refresh'
  if (text.startsWith('Please pick a picture that fits you.')) return 'picture picker'
  return undefined
}

/** The first mark that is set: the server's own first, so a page's mark never replaces it. */
export const firstAuto = (...marks: (AutoKind | undefined)[]): AutoKind | undefined => marks.find(m => m !== undefined)
