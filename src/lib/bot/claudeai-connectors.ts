// claude.ai connectors (Gmail, Calendar, Docs and the rest of the account's own connectors) are
// loaded into every Claude Code session signed in with a claude.ai account, and their server
// instructions and tool names are sent to the model each turn. CLAUDEAI_CONNECTORS=off in an
// agent's .env launches its Claude Code with ENABLE_CLAUDEAI_MCP_SERVERS=false (Claude Code's
// documented switch), so the agent starts without them. Unset or `on` = today's behaviour.
// Claude Code only; takes effect at the agent's next restart.

export const CLAUDEAI_CONNECTORS_KEY = 'CLAUDEAI_CONNECTORS'
export const CLAUDEAI_CONNECTORS_ENV = 'ENABLE_CLAUDEAI_MCP_SERVERS'

/** Throws a plain message for a value that is not on or off (nothing is written). */
export function parseClaudeaiConnectors(raw: string | undefined): 'on' | 'off' | null {
  const v = (raw ?? '').trim().toLowerCase()
  if (!v) return null
  if (v === 'on' || v === 'off') return v
  throw new Error(`${CLAUDEAI_CONNECTORS_KEY} must be on or off (got "${raw}")`)
}

/** Are the connectors turned off for this agent? An unusable value reads as unset. */
export function connectorsOff(raw: Readonly<Record<string, string | undefined>>): boolean {
  try { return parseClaudeaiConnectors(raw[CLAUDEAI_CONNECTORS_KEY]) === 'off' } catch { return false }
}

/** Sets the switch in the child env when the agent turns connectors off; otherwise leaves the env alone. */
export function applyConnectorsEnv(env: Record<string, string>, raw: Readonly<Record<string, string | undefined>>): void {
  if (connectorsOff(raw)) env[CLAUDEAI_CONNECTORS_ENV] = 'false'
}
