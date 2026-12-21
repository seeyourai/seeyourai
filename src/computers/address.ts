// An agent's address on another computer, `<agent>@<host>` (the mail address syntax): read and checked, with nothing looked up.
// Light, for the routes that refuse a bad one before they do anything.

import { parseBotAddress } from '../mail/address.ts'
import { BOT_NAME_RE } from '../agents/view.ts'

/** A peer's short name: one DNS label (the MagicDNS short name). No dots, so no IPs and no FQDNs. */
export const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export class RemoteAddressError extends Error {
  status = 400
}

/**
 * `<bot>@<host>` → its parts; a bare `<bot>` → null (it is local). Throws
 * RemoteAddressError for an address that has an `@` but is not one we would
 * ever route: a bad bot name, a host that is not a single DNS label (an IP, an
 * FQDN, a URL fragment), or more than one `@`.
 */
export function parseRemoteBot(raw: string): { bot: string; host: string; address: string } | null {
  if (!String(raw ?? '').includes('@')) return null
  let parsed: { bot: string; host: string | null }
  try {
    parsed = parseBotAddress(raw)
  } catch (err) {
    throw new RemoteAddressError(err instanceof Error ? err.message : String(err))
  }
  const { bot, host } = parsed
  if (!host) return null
  if (!BOT_NAME_RE.test(bot)) throw new RemoteAddressError(`not an agent name: '${bot}'`)
  if (!HOST_LABEL_RE.test(host)) throw new RemoteAddressError(`not a peer host name: '${host}' (expected a tailnet host's short name)`)
  return { bot, host: host.toLowerCase(), address: `${bot}@${host.toLowerCase()}` }
}
