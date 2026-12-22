// The brain's MCP server as a program's config names it (brain-api/mcp-server.ts is the server). Here, because both the
// agent's own Codex setup (harness/codex) and a linked folder (link/codex-adapter.ts) write the same entry.

import type { McpServerEntry } from './mcp-toml.ts'

export const BRAIN_MCP_NAME = 'seeyourai-brain'

/** The environment claims that only ever take access away: a job, a clone, a locked-down agent. */
export const NARROWING_CLAIMS: readonly string[] = ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE', 'BOT_RESTRICTED']

/**
 * The entry. `agent`: whose brain it is about when a call names none (a linked folder; an agent's own session says BOT_NAME
 * in `env`). The claims are always handed on, so a job or a clone that starts this server is refused as its commands are.
 */
export function brainMcpEntry(o: { launcher: string; agent?: string; env?: Record<string, string>; envVars?: readonly string[] }): McpServerEntry {
  return {
    command: o.launcher,
    args: ['internal', 'brain-mcp', ...(o.agent ? ['--agent', o.agent] : [])],
    ...(o.env ? { env: o.env } : {}),
    envVars: [...(o.envVars ?? []), ...NARROWING_CLAIMS].filter(n => !(n in (o.env ?? {}))),
  }
}
