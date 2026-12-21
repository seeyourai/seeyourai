// How long a schedule's name, title and prompt may be. Pure: the form and the routes both use it.

/** Longest prompt saved: a session takes a schedule of about 16 KB at most (docs/SCHEDULES.md), so stay under it. */
export const MAX_PROMPT_BYTES_SAVED = 15_000
/** From here the form says the prompt is long. */
export const WARN_PROMPT_BYTES = 12_000
/** The longest file name's stem, and the longest title. */
export const MAX_NAME_CHARS = 48
export const MAX_TITLE_CHARS = 80
