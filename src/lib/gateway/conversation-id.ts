import { createHash } from 'crypto'

/**
 * The mail `conversation_id` of gateway mail: a hash of `<connection>:<Conversation.key>`,
 * so every message of one chat or thread shares it. Stable across processes and releases.
 */
export function gatewayConversationId(connection: string, conversationKey: string): string {
  return createHash('sha256').update(`${connection}:${conversationKey}`).digest('hex').slice(0, 16)
}
