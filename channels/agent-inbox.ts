/**
 * Where a channel server hands an inbound message to its agent.
 *
 * Claude Code takes a `notifications/claude/channel` notification. A tool without channel
 * notifications (Antigravity, src/harness/antigravity/program.ts) is started with
 * BOT_CHANNEL_DELIVERY=hook and BOT_AGENT_INBOX=<dir>: each message is then written to that
 * directory as one JSON file, and the agent's own hooks take it from there. Written to a
 * temporary name and renamed, so a hook never reads half a message. Same content and meta
 * either way, so the agent sees the same envelope.
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'fs'
import { createHash, randomBytes } from 'crypto'
import { join } from 'path'

export interface ChannelMessage {
  content: string
  meta: Record<string, string>
}

export const DELIVERED = 'delivered'

interface Notifier {
  notification(n: { method: string; params: ChannelMessage }): Promise<void>
}

/** Hook delivery: the agent inbox to write to, or null for channel notifications. */
export function agentInboxOf(env: Record<string, string | undefined>): string | null {
  return env.BOT_CHANNEL_DELIVERY === 'hook' && env.BOT_AGENT_INBOX ? env.BOT_AGENT_INBOX : null
}

/**
 * A client known to drop `notifications/claude/channel`: Codex (its MCP client calls itself
 * `codex-mcp-client`). A server it started without hook delivery (an older launch's settings,
 * kept alive by Codex's app-server daemon) must not claim messages to push them to it: they would
 * be marked delivered and never shown. Only a positive match counts; an unknown client is pushed
 * to as before, since a server that never delivers is a deaf agent. Pure.
 */
export function clientDropsChannels(clientName: string | undefined): boolean {
  return !!clientName && /codex/i.test(clientName)
}

/** Write one message into the agent inbox; returns its file name. Names sort in arrival order. */
export function dropForAgent(dir: string, source: string, msg: ChannelMessage, now: number = Date.now(), key?: string): string {
  mkdirSync(dir, { recursive: true })
  const suffix = key === undefined ? randomBytes(6).toString('hex') : createHash('sha256').update(key).digest('hex')
  const name = `${String(now).padStart(15, '0')}-${source}-${suffix}.json`
  if (key !== undefined && (existsSync(join(dir, name)) || existsSync(join(dir, DELIVERED, name)))) return name
  const tmp = join(dir, `.${name}-${randomBytes(6).toString('hex')}.tmp`)
  writeFileSync(tmp, JSON.stringify({ source, content: msg.content, meta: msg.meta }))
  renameSync(tmp, join(dir, name))
  return name
}

/** Hand `msg` to the agent the way this launch takes it. */
export function pushToAgent(mcp: Notifier, source: string, msg: ChannelMessage, env: Record<string, string | undefined> = process.env): Promise<void> {
  const dir = agentInboxOf(env)
  if (!dir) return mcp.notification({ method: 'notifications/claude/channel', params: msg })
  try {
    dropForAgent(dir, source, msg)
    return Promise.resolve()
  } catch (e) {
    return Promise.reject(e)
  }
}
