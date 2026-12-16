import { channelEnvelope } from '../../../channels/web/inject.ts'
import { parseGatewayMailSource, type GatewayMailSource } from './types.ts'
import { bodyOf, type MailRecord } from '../../../channels/mail/mail.ts'

/**
 * The source block of a record, only when the record also carries the marker writeGatewayMail
 * sets (`gateway: true`). Without it a source block is ignored and the mail renders as peer mail.
 * Processes running as the same user are inside the trust boundary (they can already write any
 * inbox file), so the marker guards against remote mail and accidents, not local malice.
 */
export function gatewaySourceOf(rec: Partial<MailRecord>): GatewayMailSource | null {
  return rec.gateway === true ? parseGatewayMailSource(rec.source) : null
}

/**
 * The tag attributes of a gateway mail, in the order today's per-source servers write them:
 * the Conversation's attrs, then the Message's, then `ts` unless one of them set it.
 * Null for peer mail (no valid source block).
 */
export function sourceMailMeta(rec: Partial<MailRecord>): Record<string, string> | null {
  const src = gatewaySourceOf(rec)
  if (!src) return null
  const meta: Record<string, string> = { ...(src.conversation.attrs ?? {}), ...(src.attrs ?? {}) }
  if (!('ts' in meta) && rec.ts) meta.ts = String(rec.ts)
  return meta
}

/**
 * The typed/inject form: `<channel source="<plugin>" …>`, byte for byte what the per-source servers
 * type today. Only this form matches. On the channel push path Claude Code names the tag after the
 * MCP server (source="mail"), so the plugin name is lost there; a later PR must handle that.
 * Null for peer mail.
 */
export function renderSourceMailEnvelope(rec: Partial<MailRecord>): string | null {
  const src = gatewaySourceOf(rec)
  const meta = sourceMailMeta(rec)
  if (!src || !meta) return null
  return channelEnvelope(bodyOf(rec), meta, src.plugin)
}
