// Text inside the XML of the launchd plists the harness writes and reads. Enough for element
// text and double-quoted attributes; an apostrophe is left as it is.

export const xmlEscape = (s: string): string => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** The inverse, for any of the five named entities. */
export const xmlUnescape = (s: string): string =>
  s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&')
