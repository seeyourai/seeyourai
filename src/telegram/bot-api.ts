// Asking Telegram's Bot API who a token belongs to. Only getMe: it changes nothing and takes
// nothing, whereas getUpdates would take a running bot's messages (or 409 against its poller).
// The token is never in what this returns.

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type GetMe = { ok: true; username: string } | { ok: false; error: string }

/** A token Telegram could take: `<digits>:<letters>`. Anything else is not sent anywhere. */
export function looksLikeToken(token: string): boolean {
  return /^\d+:[A-Za-z0-9_-]+$/.test(token)
}

/** Who this token is (`username`, without the @), or why that could not be found out. */
export async function telegramGetMe(token: string, o: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<GetMe> {
  const t = token.trim()
  if (!t) return { ok: false, error: 'no token' }
  if (!looksLikeToken(t)) return { ok: false, error: 'that is not a bot token: it looks like 123456789:AAH… (from @BotFather)' }
  const hide = (s: string) => s.split(t).join('…')
  try {
    const res = await (o.fetch ?? fetch)(`https://api.telegram.org/bot${t}/getMe`, { signal: AbortSignal.timeout(o.timeoutMs ?? 8000) })
    const j = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; result?: { username?: string } } | null
    if (j?.ok && j.result?.username) return { ok: true, username: j.result.username }
    if (res.status === 401 || res.status === 404) return { ok: false, error: 'Telegram does not know this token (revoked, or mistyped)' }
    return { ok: false, error: hide(`Telegram said: ${j?.description ?? `HTTP ${res.status}`}`) }
  } catch (e) {
    return { ok: false, error: hide(`could not reach Telegram: ${e instanceof Error ? e.message : String(e)}`) }
  }
}
