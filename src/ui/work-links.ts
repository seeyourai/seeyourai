// Where the lines of "Working on now" and "Queue" lead, and how a bot is reached from them. Pure,
// so the tests compile it. A bot on this computer has its pages here; a bot on another computer
// has them on THAT computer's dashboard, at the same path, at the address discovery found for it
// (the peer's https `url` when it reports one, else its `ip` and `port`, as /api/peers lists them). With no such address, nothing is
// linked: a link is never made up.

import { botChat } from './bot-chat.ts'
import { botTabHref, taskHref } from '../lib/core/bot-tabs.ts'
import { peerDashboardUrl } from '../access/view.ts'
import { callHref } from '../lib/core/links.ts'

/** The part of a peer (GET /api/peers) an address is made from. */
export interface PeerAddr {
  name: string; ip: string; port: number; self?: boolean; reachable?: boolean
  /** The https address that computer reports for its dashboard; absent on an older one. */
  url?: string
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/

/** `path` on the dashboard of the computer `host` (a bot's `host`; none = this computer: the path as it is). Undefined when that computer's address is not known. */
export function dashboardUrl(host: string | undefined, path: string, peers: readonly PeerAddr[] | undefined): string | undefined {
  if (!host) return path
  const p = peers?.find(x => !x.self && x.name.toLowerCase() === host.toLowerCase())
  if (!p) return undefined
  const https = peerDashboardUrl(p.url)
  if (https) return `${https}${path}`
  if (!IPV4.test(p.ip) || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535) return undefined
  return `http://${p.ip}:${p.port}${path}`
}

/** A card's page. */
export const cardUrl = (b: { bot: string; host?: string }, id: string, peers?: readonly PeerAddr[]): string | undefined =>
  id ? dashboardUrl(b.host, taskHref(b.bot, id), peers) : undefined

/** A bot's page (its Board tab). */
export const botUrl = (b: { bot: string; host?: string }, peers?: readonly PeerAddr[]): string | undefined =>
  dashboardUrl(b.host, botTabHref(b.bot, 'board'), peers)

/**
 * The two ways to reach a bot from here: "Call" is Talk with it, opened with the call marker so
 * Live starts as the page opens (links.ts callHref; Talk consumes it), "Text" its chat. A bot here has its chat on its own page; one on
 * another computer is chatted with through this dashboard as `bot@host`, in Talk, so both lead
 * there. Null when it cannot be reached (its computer is not answering).
 */
export function reachOf(b: { bot: string; host?: string }, peers?: readonly PeerAddr[]): { call: string; text: string } | null {
  if (!b.host) return { call: callHref(b.bot), text: botTabHref(b.bot, 'chat') }
  const peer = peers?.find(x => !x.self && x.name.toLowerCase() === b.host!.toLowerCase())
  const go = botChat({ bot: b.bot, host: b.host.toLowerCase(), local: false, reachable: peer ? peer.reachable !== false : true }).href
  return go ? { call: callHref(`${b.bot}@${b.host}`), text: go } : null
}
