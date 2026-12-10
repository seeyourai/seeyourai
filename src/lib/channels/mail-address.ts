// A mail address is `<bot>` (local) or `<bot>@<host>` (a bot on another
// seeyourai instance, reached over the tailnet). The CLI and the dashboard
// composer parse it here; the mail channel, which imports nothing from src/,
// keeps a copy in channels/mail/mail.ts, and tests/mail-address.test.ts
// holds the two to the same answers.
//
// Design rules baked in here:
//   - Bare `<bot>` → host:null → the existing local file-drop path, unchanged.
//     That is the backward-compatibility guarantee: no `@`, no behaviour change.
//   - `host` is a first-class, separate field — never a string the mailbox registry
//     or a delivery path receives by accident. Delivery keys off `bot` only, so a
//     remote address can NEVER create a ghost `mail/<bot>@<host>/` inbox dir.
//   - Split on the LAST `@` and be strict about the shape, so a stray `@` yields
//     a clean parse error rather than a half-valid address that routes nowhere.

/** The host half of a sender nobody could place. No machine, and no address, has it. */
export const UNVERIFIED = 'unverified'

export interface BotAddress {
  /** The bare bot name — what its inbox dir is keyed on, on whatever host it lives. */
  bot: string
  /** The host it lives on, or null for "this machine". A tailnet name or 100.x IP. */
  host: string | null
}

/**
 * Parse `<bot>` or `<bot>@<host>`. Throws on a malformed address (empty bot,
 * empty host, or more than one `@`) so callers fail loud instead of routing a
 * nonsense name into the mail dir.
 */
export function parseBotAddress(raw: string): BotAddress {
  const s = String(raw ?? '').trim()
  if (!s) throw new Error('empty agent address')

  const at = s.indexOf('@')
  if (at === -1) return { bot: s, host: null }

  // Exactly one `@`. A bot name never contains `@`; a second one is a typo, not
  // a "host with an @ in it", so reject rather than guess.
  if (s.indexOf('@', at + 1) !== -1) {
    throw new Error(`malformed agent address "${s}" (more than one '@')`)
  }
  const bot = s.slice(0, at).trim()
  const host = s.slice(at + 1).trim()
  if (!bot) throw new Error(`malformed agent address "${s}" (missing agent name before '@')`)
  if (!host) throw new Error(`malformed agent address "${s}" (missing host after '@')`)
  if (host.toLowerCase().replace(/\.$/, '').split('.')[0] === UNVERIFIED) {
    throw new Error(`"${s}" is not an address: that sender could not be verified, so there is nowhere to reply to`)
  }
  return { bot, host }
}

/**
 * A bot name that is safe as ONE path segment — it becomes a directory under the
 * mail dir, so `../elsewhere` must never reach delivery.
 */
export function isMailboxName(s: string): boolean {
  return /^[^./\\\0][^/\\\0]*$/.test(s)
}
