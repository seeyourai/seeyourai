// Telegram for an agent on Antigravity, Grok Build or Codex. Their tools take no channel
// notifications, so mail and web reach them through the agent inbox and their hooks
// (channels/agent-inbox.ts). Telegram does the same: our own telegram channel server
// (channels/telegram) is one more server of the agent's plugin/project file, started with
// BOT_CHANNEL_DELIVERY=hook, so each allowed message is written to the inbox, and its `reply`,
// `react`, `edit_message` and `download_attachment` tools are the way back. Who may write is still
// decided by the agent's own access.json before a message gets anywhere.
//
// What keeps it safe:
//   - the token is the agent's own (its .env), and only our server sees it: it is written 0600 to
//     `$TELEGRAM_STATE_DIR/.env`, the file the server reads, never into the tool's config or env;
//   - the tool's own environment still has TELEGRAM_* removed (applyAgyEnv, applyGrokEnv,
//     applyCodexEnv), so Claude's Telegram plugin, were it ever started, finds no token;
//   - one poller per token on this computer (channels/telegram/poller-lock.ts), so two agents given
//     the same token, or a restart that overlaps, never both poll;
//   - no listener: the server polls out to Telegram, as for Claude Code agents.

export const HOOK_TELEGRAM_HARNESSES = ['antigravity', 'grok', 'codex'] as const

interface Agent {
  harness?: string
  raw: Readonly<Record<string, string | undefined>>
  telegramStateDir: string
}

/** The token this agent has saved for itself, if it runs on one of these tools. */
export function hookTelegramToken(a: Pick<Agent, 'harness' | 'raw'>): string | undefined {
  if (!(HOOK_TELEGRAM_HARNESSES as readonly string[]).includes(a.harness ?? '')) return undefined
  return a.raw.TELEGRAM_BOT_TOKEN?.trim() || undefined
}

export const hookTelegramOn = (a: Pick<Agent, 'harness' | 'raw'>): boolean => hookTelegramToken(a) !== undefined

/** The channel servers of a tool's fixed list, plus telegram when the agent has a token. */
export function hookChannels(base: readonly string[], a: Pick<Agent, 'harness' | 'raw'>): Array<'mail' | 'web' | 'telegram'> {
  return [...base, ...(hookTelegramOn(a) ? ['telegram'] : [])] as Array<'mail' | 'web' | 'telegram'>
}

/** The env only the telegram server gets on top of the tool's: where its token and access.json are (the real folder, not the empty one). */
export function hookServerEnv(name: string, a: Pick<Agent, 'telegramStateDir'>): Record<string, string> {
  return name === 'telegram' ? { TELEGRAM_STATE_DIR: a.telegramStateDir } : {}
}

/** A server entry for the tool's config: the telegram one carries its own state folder. */
export function hookServerEntry<S extends { env?: Record<string, string> }>(name: string, a: Pick<Agent, 'telegramStateDir'>, spec: S): S {
  const env = hookServerEnv(name, a)
  return Object.keys(env).length ? { ...spec, env: { ...spec.env, ...env } } : spec
}
