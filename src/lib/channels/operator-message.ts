// Terse operator messages in PLAIN TEXT: with HTML or MarkdownV2 one missed escape makes
// Telegram REJECT the message. A bare `http://…` URL is still linked.

// A bot's canonical ADDRESS — the one vocabulary used everywhere (mail AND
// operator notifications). `<host>` is resolved dynamically (tailnet name,
// hostname fallback) so a machine rename follows automatically; nothing hardcoded.
export function operatorIdentity(botName: string, host: string): string {
  return `${botName}@${host}`
}

// A dashboard URL WITH its scheme, so Telegram's auto-linkifier makes it tappable
// with no parse_mode — and the IP stays visible (the operator reads the address
// itself as debugging info).
function dashAddr(ip: string, port: number): string {
  return `http://${ip}:${port}`
}

export interface BackOnlineParts {
  botName: string
  /** Tailnet name (hostname fallback), resolved at render time — never persisted. */
  host: string
  /** HARNESS repo branch (e.g. 'main') — so a bot accidentally on a feature branch is obvious. */
  branch: string
  /** HARNESS short sha (e.g. '3f11761') — plain text; a full 40-char hash is useless on a phone. */
  shortSha: string
  /** HARNESS install dir, display form (e.g. '~/src/seeyourai') — catches a bot running from the wrong tree. */
  harnessDir: string
  /** Dashboard addresses, shown with the IPs visible (great for debugging). */
  lanIp?: string
  tailscaleIp?: string
  port: number
  /** >0 → note the bot recovered from N fast exits. */
  recovery?: number
}

// The back-online ping. Header is the bot's mail address (<bot>@<host>). It names
// the HARNESS repo explicitly (seeyourai), NOT the brain. Dashboard line shows
// LAN + Tailscale URLs (auto-linked, IPs visible) on one line.
export function buildBackOnlineMessage(p: BackOnlineParts): string {
  const lines = [
    `✅ ${operatorIdentity(p.botName, p.host)} back online`,
    `seeyourai ${p.branch}@${p.shortSha} · ${p.harnessDir}`,
  ]
  const dashes: string[] = []
  if (p.lanIp && p.lanIp !== '?') dashes.push(`LAN ${dashAddr(p.lanIp, p.port)}`)
  if (p.tailscaleIp && p.tailscaleIp !== '?') dashes.push(`Tailscale ${dashAddr(p.tailscaleIp, p.port)}`)
  if (dashes.length) lines.push(`Dashboard: ${dashes.join(' · ')}`)
  let msg = lines.join('\n')
  if (p.recovery && p.recovery > 0) {
    msg += `\n(recovered after ${p.recovery} fast exit${p.recovery === 1 ? '' : 's'})`
  }
  return msg
}
