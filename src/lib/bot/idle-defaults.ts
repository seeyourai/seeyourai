// Shared by the idle check (commands/idle-clear.ts) and the Settings page (ui/components/IdleClearPanel.tsx).

/** IDLE_CLEAR_MINUTES written into every new agent's .env. */
export const DEFAULT_IDLE_CLEAR_MINUTES = 30

/** Context size at which an idle session is compacted rather than cleared. */
export const DEFAULT_COMPACT_TOKENS = 100_000

export const minutesLabel = (m: number): string => (m % 60 === 0 && m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`)

/** What an agent does when idle, from its .env values: the line Settings opens with. */
export function idleSummary(minutesRaw: string | undefined, tokensRaw: string | undefined): string {
  const m = Number(minutesRaw)
  if (!Number.isFinite(m) || m <= 0) return 'Clear when idle: off'
  const t = Number(tokensRaw)
  const tokens = Number.isFinite(t) && t > 0 ? t : DEFAULT_COMPACT_TOKENS
  return `Clear when idle: ${minutesLabel(m)} (compact instead when over ${Math.round(tokens / 1000)}k tokens)`
}
