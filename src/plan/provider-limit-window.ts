export interface ProviderLimitWindow {
  /** Model group or tier as reported by the tool, e.g. `Gemini Models`, `SuperGrok`, `Grok`. */
  group: string
  /** Window name as reported by the tool, e.g. `Weekly Limit Remaining`, `Monthly`. */
  window: string
  /** Short window label for display, e.g. `5-hour`, `7-day`, `Monthly`. */
  windowLabel: string
  /** Percent of the window used, 0–100. */
  pct: number
  /** Percent of the window remaining, 0–100. */
  remainingPct: number
  /** ISO timestamp when the window resets, or null if absent/unparseable. */
  resetsAt: string | null
}
