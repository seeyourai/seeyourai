import { buildMail, type MailRecord } from '../../../channels/mail/mail.ts'
import { deliverRecord } from '../../commands/mail.ts'
import { gatewayConversationId } from './conversation-id.ts'
import { parseGatewayMailSource, type GatewayMailSource } from './types.ts'

/**
 * Builds a gateway mail: the only code that sets `source`, and the marker (`gateway: true`) a reader
 * needs before it honours one. Remote ingest strips both, so mail from another computer can never
 * claim to be a local source. Processes running as the same user are inside the trust boundary (they
 * could already write any inbox file), so the marker guards against remote mail and accidents, not
 * local malice. Throws on a bad source block.
 */
export function buildGatewayMail(opts: { to: string; body: string; source: GatewayMailSource; subject?: string; from?: string }): MailRecord {
  const source = parseGatewayMailSource(opts.source)
  if (!source) throw new Error('refusing gateway mail: the source block is not valid')
  return {
    ...buildMail({
      from: opts.from ?? 'gateway',
      to: opts.to,
      subject: opts.subject,
      body: opts.body,
      conversationId: gatewayConversationId(source.connection, source.conversation.key),
    }),
    source,
    gateway: true,
  }
}

/** Builds a gateway mail and drops it in the recipient's inbox. */
export async function writeGatewayMail(
  seeyouraiHome: string,
  opts: Parameters<typeof buildGatewayMail>[0],
  deliver: { botsDir?: string; requireKnown?: boolean } = {},
): Promise<MailRecord> {
  const rec = buildGatewayMail(opts)
  // The commands layer keeps its own looser MailRecord (it has no source block); deliverRecord only
  // reads to/id and writes the JSON as given.
  await deliverRecord(seeyouraiHome, rec as unknown as Parameters<typeof deliverRecord>[1], deliver)
  return rec
}
