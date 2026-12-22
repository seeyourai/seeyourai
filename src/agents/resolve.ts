// Pure bot-name resolution, shared between the backend (agents/username.ts) and the dashboard
// (ui/chat-mentions.ts); zero runtime imports so it runs in both Node/Bun and the browser.

export interface BotNames {
  /** The current name: the declaration's file name (or bare ID). */
  name: string
  id?: string
  username: string
  /** Optional display name (populated by the UI registry for mention autocomplete). */
  displayName?: string
  /** Optional page key when used by the UI registry. */
  bot?: string
  /** This computer's Steward (host/role.ts): reached by its owner only. */
  maintainer?: true
  /** Older automatic usernames the Steward still answers to. Matched last, so anyone who holds one now wins. */
  also?: string[]
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The bot a reference means, or null: its ID, current name, or current username. */
export function resolveBotFromList<T extends BotNames>(ref: string, bots: readonly T[]): T | null {
  const r = String(ref ?? '').trim()
  if (!r) return null
  return bots.find(b => b.id === r) ?? bots.find(b => b.name === r) ?? bots.find(b => same(b.name, r)) ?? bots.find(b => same(b.username, r)) ?? bots.find(b => b.also?.some(a => same(a, r))) ?? null
}
