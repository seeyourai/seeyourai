// Which surface of the web channel a message was typed on. The channel stays ONE
// ("web": same threads, same reply tool); this is one more label on each message
// line, so the bot (and the chat) can tell the phone app from a desktop browser.
//
// A HINT, NOT A SECURITY FACT: the page states it and nothing checks it. Never use
// it for an access decision. A closed set; anything else is dropped, never stored.

export const SURFACES = ['android-app', 'phone-browser', 'computer'] as const
export type Surface = (typeof SURFACES)[number]

/** How the person sees it, in the chat's chip row. */
export const SURFACE_LABEL: Record<Surface, string> = {
  'android-app': 'phone app',
  'phone-browser': 'phone browser',
  computer: 'computer',
}

/** The value if it is one of the known surfaces, else undefined (unset = unknown; never guess). */
export function parseSurface(v: unknown): Surface | undefined {
  return typeof v === 'string' && (SURFACES as readonly string[]).includes(v) ? (v as Surface) : undefined
}
