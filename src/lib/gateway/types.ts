/**
 * The messaging gateway's primitives (docs/design/messaging-gateway.md). Every name takes a
 * `Gateway` prefix so none shadows an existing type. Pure: no I/O, no side effects.
 */

/** A reference to a file a plugin can fetch after the policy allows the message. */
export interface GatewayFileRef {
  ref: string
  name: string
  mime: string
  size: number
}

/** Somewhere a plugin can deliver a reply: a DM, a group, a channel, a thread, a schedule run. */
export interface GatewayConversation {
  /** Stable and opaque; only the plugin reads it. E.g. "chat:-100…/topic:7". */
  key: string
  kind: GatewayConversationKind
  /** Shown to the agent as-is (chat_id, thread …). */
  attrs?: Record<string, string>
  /** For the UI only. */
  label?: string
}

export const GATEWAY_CONVERSATION_KINDS = ['dm', 'group', 'channel', 'thread', 'other'] as const
export type GatewayConversationKind = (typeof GATEWAY_CONVERSATION_KINDS)[number]

export const GATEWAY_SENDER_PROOFS = ['platform', 'signed', 'session', 'none'] as const
export type GatewaySenderProof = (typeof GATEWAY_SENDER_PROOFS)[number]

/** Who wrote the message, as strongly as the platform can prove it. */
export interface GatewaySender {
  /** Stable on the platform: user id, public key, device id. */
  id: string
  proof: GatewaySenderProof
  /** Set only when the platform proves this is the owner. */
  owner?: boolean
  /** A label; never used for a decision. */
  name?: string
}

/** One inbound message, in the same shape for every source. Facts only. */
export interface GatewayMessage {
  /** The Connection it arrived on. */
  connection: string
  /** The platform's message id, unique within the Connection. */
  id: string
  conversation: GatewayConversation
  sender: GatewaySender
  text: string
  files?: GatewayFileRef[]
  /** The platform id of the message it answers, if any. */
  replyTo?: string
  /** ISO time from the platform. */
  at: string
  /** Opaque bookmark; see "Cursor and ack". */
  cursor?: string
  /** Extra tag attributes for the agent (message_id, user …), passed through. */
  attrs?: Record<string, string>
}

export const GATEWAY_CAPABILITIES = ['send', 'edit', 'react', 'typing', 'files', 'threads', 'pairing', 'permission-prompts'] as const
/** One thing a plugin can do on its platform. */
export type GatewayCapability = (typeof GATEWAY_CAPABILITIES)[number]

/** One configured copy of a plugin: one bot token, one community, one web chat. */
export interface GatewayConnection {
  /** E.g. "telegram-helperbot"; never made from the secret. */
  id: string
  /** The manifest's name. */
  plugin: string
  config: Record<string, unknown>
  /** Secret store references, e.g. { token: "secret:telegram-helperbot" }. */
  secrets: Record<string, string>
}

/** Connects one connection to one agent. Carries no policy. */
export interface GatewayBinding {
  connection: string
  agent: string
  /** Only these Conversation keys go to this agent. */
  conversations?: string[]
}

export const GATEWAY_OUTBOX_OPS = ['send', 'edit', 'react', 'typing', 'prompt'] as const
export type GatewayOutboxOp = (typeof GATEWAY_OUTBOX_OPS)[number]

/** One action on a Conversation, written by the agent's reply tools. */
export interface GatewayOutboxItem {
  id: string
  connection: string
  conversation: GatewayConversation
  op: GatewayOutboxOp
  text?: string
  /** Local file paths to upload. */
  files?: string[]
  /** Platform id of the message to edit or react to. */
  target?: string
  emoji?: string
}

export const GATEWAY_STATES = ['starting', 'running', 'degraded', 'conflict', 'error', 'stopped', 'incompatible'] as const
/** The health of one connection. */
export interface GatewayStatus {
  connection: string
  state: (typeof GATEWAY_STATES)[number]
  since: string
  detail?: string
  lastInbound?: string
  lastSend?: string
}

/** The optional block on a MailRecord that marks it as gateway mail (not peer mail). */
export interface GatewayMailSource {
  /** The plugin name; becomes the tag's `source`. */
  plugin: string
  connection: string
  conversation: GatewayConversation
  sender: GatewaySender
  /** The ledger key, `<connection>:<message id>`. */
  key: string
  files: GatewayFileRef[]
  /** Message-level tag attributes (message_id, user …), passed through. */
  attrs?: Record<string, string>
}

// ---- validators: small, pure, strict about shape, never throw.

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const nonEmpty = (v: unknown): v is string => isStr(v) && v.length > 0
const isStrMap = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every(isStr)
/** Tag attribute names are written into the tag as-is, so a name must be a plain identifier. */
const ATTR_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/
/** `source` is the plugin tag; `ts` is set by the renderer. */
export const GATEWAY_RESERVED_ATTRS = ['source', 'ts'] as const
const isAttrMap = (v: unknown): v is Record<string, string> =>
  isStrMap(v) && Object.keys(v).every(k => ATTR_KEY.test(k) && !(GATEWAY_RESERVED_ATTRS as readonly string[]).includes(k))

export function isGatewayConversation(v: unknown): v is GatewayConversation {
  if (!isObj(v)) return false
  if (!nonEmpty(v.key)) return false
  if (!(GATEWAY_CONVERSATION_KINDS as readonly unknown[]).includes(v.kind)) return false
  if (v.attrs !== undefined && !isAttrMap(v.attrs)) return false
  if (v.label !== undefined && !isStr(v.label)) return false
  return true
}

/** Returns the Conversation, or null for a bad shape. */
export function parseGatewayConversation(v: unknown): GatewayConversation | null {
  return isGatewayConversation(v) ? v : null
}

export function isGatewaySender(v: unknown): v is GatewaySender {
  if (!isObj(v)) return false
  if (!nonEmpty(v.id)) return false
  if (!(GATEWAY_SENDER_PROOFS as readonly unknown[]).includes(v.proof)) return false
  if (v.owner !== undefined && typeof v.owner !== 'boolean') return false
  if (v.name !== undefined && !isStr(v.name)) return false
  return true
}

export function isGatewayFileRef(v: unknown): v is GatewayFileRef {
  return isObj(v) && nonEmpty(v.ref) && isStr(v.name) && isStr(v.mime) && typeof v.size === 'number' && Number.isFinite(v.size) && v.size >= 0
}

export function isGatewayMailSource(v: unknown): v is GatewayMailSource {
  if (!isObj(v)) return false
  if (!isStr(v.plugin) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v.plugin) || !nonEmpty(v.connection) || !nonEmpty(v.key)) return false
  if (!isGatewayConversation(v.conversation) || !isGatewaySender(v.sender)) return false
  if (!Array.isArray(v.files) || !v.files.every(isGatewayFileRef)) return false
  if (v.attrs !== undefined && !isAttrMap(v.attrs)) return false
  return true
}

/** Returns the source block, or null for a bad shape (a reader then treats the mail as peer mail). */
export function parseGatewayMailSource(v: unknown): GatewayMailSource | null {
  return isGatewayMailSource(v) ? v : null
}
