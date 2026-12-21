// Which session is the agent's own. The launcher puts SEEYOURAI_AGENT_SESSION=<agent name> in the
// environment of the session it starts (the watchdog's launch, and a clone's). Plain `claude` run by
// the owner in the same folder reads the same .mcp.json and settings, but has no such marker, so the
// agent's channel servers and its session-start hooks stay quiet there: that session is not the agent's.

export const AGENT_SESSION_ENV = 'SEEYOURAI_AGENT_SESSION'
/** The path of the file holding this session's brain token (brain-api/session-token.ts); the token itself is never in the environment. */
export const BRAIN_TOKEN_FILE_ENV = 'SEEYOURAI_BRAIN_TOKEN_FILE'

type Env = Record<string, string | undefined>

/** Inside any agent's session or a coding tool's (BOT_NAME, or the tool's own marker): not the owner at their own terminal. */
export function inAgentSession(env: Readonly<Record<string, string | undefined>>): boolean {
  return Boolean(env.BOT_NAME || env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT || env.CODEX_SANDBOX || env.GEMINI_CLI)
}

/** True only when the marker names this same agent (BOT_NAME): absent, empty or another agent's is not its own session. */
export function isAgentSession(env: Env = process.env): boolean {
  const marker = (env[AGENT_SESSION_ENV] ?? '').trim()
  return marker !== '' && marker === (env.BOT_NAME ?? '').trim()
}

/** For a channel server, first thing at start: outside the agent's own session, say so once and exit cleanly. */
export function exitIfNotAgentSession(server: string, env: Env = process.env, exit: (code: number) => void = process.exit): boolean {
  if (isAgentSession(env)) return false
  process.stderr.write(`${server}: not the agent's own session (no ${AGENT_SESSION_ENV} for this agent), so this channel stays quiet\n`)
  exit(0)
  return true
}
