// What the pre-flight list for a harness switch is made of. No imports of Node: the dashboard draws it too.

export type PreflightLevel = 'ok' | 'warn' | 'block'

export interface PreflightItem {
  key: string
  level: PreflightLevel
  text: string
  /** One plain line on what to do about it. */
  fix?: string
}

/** The answer of GET /api/bot/<b>/harness/preflight. */
export interface PreflightResult {
  bot: string
  to: string
  items: PreflightItem[]
  /** True when any item blocks: the switch stays off. */
  blocked: boolean
}
