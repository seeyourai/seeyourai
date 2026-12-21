// A bot's display name: what a person sees for it, free text, kept as BOT_DISPLAY_NAME in the bot's own
// declaration (bots/<id>.env). Its ID is the name it was created with (the folder, the .env, its mail
// address, its logs, its board cards), readable and never changed; the display name is the only thing a
// rename touches, so a rename moves no file and needs no restart. No BOT_DISPLAY_NAME = the ID, so a bot
// made before this needs nothing.
//
// Later (not built): changing the mail handle, forwarding the old address, and renaming the ID itself.
// Part of the dashboard's sources too (ui/bot-identity.ts), so it imports nothing.

export const DISPLAY_NAME_KEY = 'BOT_DISPLAY_NAME'
export const DISPLAY_NAME_MAX = 60

export type DisplayNameCheck = { ok: true; name: string | null } | { ok: false; error: string }

/**
 * A display name as typed, made safe to keep and to show: whitespace runs (newlines too) become one
 * space, control characters go, the ends are trimmed. Empty = no display name (null): the ID shows.
 */
export function checkDisplayName(raw: unknown): DisplayNameCheck {
  if (raw === null || raw === undefined) return { ok: true, name: null }
  if (typeof raw !== 'string') return { ok: false, error: 'a name is text' }
  const name = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!name) return { ok: true, name: null }
  if ([...name].length > DISPLAY_NAME_MAX) return { ok: false, error: `a name is at most ${DISPLAY_NAME_MAX} characters` }
  return { ok: true, name }
}

/**
 * The username a display name suggests: lowercase, apostrophes dropped, anything else outside a-z 0-9 _ -
 * turned into "-" (runs joined, ends trimmed), at most 64 characters. "Helper's Bot" gives "helpers-bot".
 */
export function usernameFromName(display: string): string {
  return display.toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[^a-z0-9]+/, '').replace(/-+$/, '').slice(0, 64).replace(/-+$/, '')
}

/** The display name a declaration holds, or '' when it has none (or one that does not check out, hand-edited). */
export function displayNameOf(env: Record<string, string | undefined>): string {
  const r = checkDisplayName(env[DISPLAY_NAME_KEY] ?? null)
  return r.ok && r.name ? r.name : ''
}

/** What a person sees for a bot: its display name, else its ID. */
export const labelOf = (id: string, displayName?: string | null): string => (displayName && displayName.trim()) || id
