// WHO a web-channel message came from: the device, the computer's dashboard it came
// through, and how that device got in. Worked out on the SERVER from the request (its
// session, its User-Agent, which computer relayed it), never from anything the page
// says in the message body. Stored on the message line and given to the bot as
// attributes next to `surface`, so the bot can weigh them above the message text.
//
// This only READS who is signed in. It decides nothing about who is let in.
// Pure: the dashboard page imports it too. Reading the request is sender-request.ts.

/** How a device got in: a closed set, so nothing else can ride in on the envelope. */
export const AUTH_METHODS = ['passkey', 'password', 'PIN', 'recovery code', 'approved device', 'trusted network', 'this computer'] as const
export type AuthMethod = (typeof AUTH_METHODS)[number]

export interface Sender {
  /** "Pixel phone · Chrome on Android": the approved name when there is one, then the browser and system. */
  device?: string
  /** The computer whose dashboard it came through: "this computer", or the name of the one that relayed it. */
  via?: string
  /** How the device got in. */
  auth?: AuthMethod
  /**
   * The approved device's record id ("dev_" + 26 base32 characters), issued by the server when
   * the device was approved (lib/access/devices.ts). An identifier, never a credential. Absent =
   * not an approved device. Relayed from another computer it is qualified with that computer:
   * "dev_…@<computer>", because it is that computer's id, not one of ours.
   */
  device_id?: string
  /** The person this message is from ("per_…"), from the session's person record. Never from the page. Absent = no person known (do not assume the owner). */
  person_id?: string
  /** That person's display name, cleaned (plain(…, 40)). A label; compare person_id. */
  person?: string
  /** 'owner' or 'member'. */
  role?: PersonRole
  /** For a member: 'full' = the owner trusts them as their own (the agent acts on their asks as on the owner's); 'talk' = conversation only. From the person record on the server, never the page. */
  trust?: PersonTrust
  /** For a member: the names of the agents on their person record, the only ones the agent may message or hand work to on their behalf. From the record on the server, never the page or a relay header. Absent = none given (or not a member). */
  agents?: string[]
  /**
   * 'owner' when the session had the Owner level at the moment it wrote, as the gate worked it out (lib/access/gate.ts
   * may lower a session: a stale sign-in at this computer, a device below Owner). Set by the server only, never carried
   * across computers. Absent = not an Owner-level session (or a line written before this field existed).
   */
  level?: 'owner'
}

/** The role of a person: the one who runs this computer, or someone the owner lets talk with some agents. A closed set. */
export const PERSON_ROLES = ['owner', 'member'] as const
export type PersonRole = (typeof PERSON_ROLES)[number]
/** A person's id: "per_" and 26 base32 characters (lib/access/people.ts is the generator; this is the shape only, for the page too). */
export const PERSON_ID_SHAPE = /^per_[a-z2-7]{26}$/
export const PERSON_NAME_MAX = 40

/** How far the agent trusts a member's asks: a closed set. Missing = 'talk'. */
export const PERSON_TRUSTS = ['talk', 'full'] as const
export type PersonTrust = (typeof PERSON_TRUSTS)[number]

export function parsePersonTrust(v: unknown): PersonTrust | undefined {
  return typeof v === 'string' && (PERSON_TRUSTS as readonly string[]).includes(v) ? (v as PersonTrust) : undefined
}

export function parsePersonRole(v: unknown): PersonRole | undefined {
  return typeof v === 'string' && (PERSON_ROLES as readonly string[]).includes(v) ? (v as PersonRole) : undefined
}

/** Most agent names carried for one person (the same cap as the person record). */
export const MAX_PERSON_AGENTS = 20
const AGENT_NAME_SHAPE = /^[a-z0-9][a-z0-9_-]{0,63}$/i

/** An agent list from a stored line (an array) or an envelope (comma-separated): names of the agent shape only, no repeats, at most MAX_PERSON_AGENTS. */
export function parsePersonAgents(v: unknown): string[] | undefined {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  const out: string[] = []
  for (const n of list) {
    if (typeof n !== 'string') continue
    const name = n.trim()
    if (AGENT_NAME_SHAPE.test(name) && !out.includes(name)) out.push(name)
    if (out.length >= MAX_PERSON_AGENTS) break
  }
  return out.length ? out : undefined
}

export const THIS_COMPUTER = 'this computer'
/** The device text for a message another computer relayed but that computer is not a listed host here: its header is unverified, so nothing in it is used. */
export const RELAYED_UNLISTED = 'relayed by another computer'
/** The User-Agent a relaying computer sends; summarizes as "a program", never "a browser". */
export const RELAY_USER_AGENT = 'seeyourai-relay'
/** The header one computer sends another with a relayed message (a listed computer's calls only). */
export const SENDER_HEADER = 'x-seeyourai-sender'

export const DEVICE_MAX = 80
export const VIA_MAX = 60

/** Text from outside, made fit for an envelope attribute and a chip: letters, digits and a few marks. */
export function plain(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.normalize('NFKC').replace(/[^\p{L}\p{N} .,·()'+/_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
  return s || undefined
}

/** An approved device's id: "dev_" and 26 base32 characters (128 random bits). The shape only. */
export const DEVICE_ID_RE = /^dev_[a-z2-7]{26}$/

/**
 * A device id, cleaned: a bare one, or (when `qualified` is allowed) one qualified with the
 * computer it belongs to, "dev_…@<computer>". Anything else is dropped whole.
 */
export function parseDeviceId(v: unknown, qualified = true): string | undefined {
  if (typeof v !== 'string' || v.length > 120) return undefined
  const at = v.indexOf('@')
  const id = at < 0 ? v : v.slice(0, at)
  if (!DEVICE_ID_RE.test(id)) return undefined
  if (at < 0) return id
  if (!qualified) return undefined
  const computer = v.slice(at + 1)
  return plain(computer, VIA_MAX) === computer ? v : undefined
}

/** "dev_k3j9q2…", plus "@computer" when it is another one's: for a tooltip. */
export function shortDeviceId(id: string): string {
  const at = id.indexOf('@')
  return `${id.slice(0, 10)}…${at < 0 ? '' : id.slice(at)}`
}

export function parseAuthMethod(v: unknown): AuthMethod | undefined {
  return typeof v === 'string' && (AUTH_METHODS as readonly string[]).includes(v) ? (v as AuthMethod) : undefined
}

/** Whatever shape arrives, a Sender with only clean fields, or undefined when nothing is left. */
export function parseSender(v: unknown): Sender | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const out: Sender = {}
  const device = plain(o.device, DEVICE_MAX)
  const via = plain(o.via, VIA_MAX)
  const auth = parseAuthMethod(o.auth)
  const deviceId = parseDeviceId(o.device_id)
  const personId = typeof o.person_id === 'string' && PERSON_ID_SHAPE.test(o.person_id) ? o.person_id : undefined
  const person = plain(o.person, PERSON_NAME_MAX)
  const role = parsePersonRole(o.role)
  const trust = parsePersonTrust(o.trust)
  if (person && personId) out.person = person
  if (personId) out.person_id = personId
  if (personId && role) out.role = role
  if (personId && role === 'member' && trust) out.trust = trust
  const agents = parsePersonAgents(o.agents)
  if (personId && role === 'member' && agents) out.agents = agents
  if (device) out.device = device
  if (via) out.via = via
  if (auth) out.auth = auth
  if (deviceId) out.device_id = deviceId
  if (o.level === 'owner') out.level = 'owner'
  return Object.keys(out).length ? out : undefined
}

/**
 * The header a relaying computer adds. Only the clean fields; the receiver cleans them again. A person never rides in it:
 * a person is this computer's own record (carrying one across computers is a later slice), so `person_id`, `person`,
 * `role`, `trust` and `agents` are left out here and ignored by readSenderHeader.
 */
export function senderHeader(s: Sender | undefined): Record<string, string> {
  const clean = parseSender(s)
  // Only our own (bare) device id crosses; one already qualified with another computer is not ours to vouch for.
  const deviceId = parseDeviceId(clean?.device_id, false)
  return clean ? { [SENDER_HEADER]: encodeURIComponent(JSON.stringify({ device: clean.device, auth: clean.auth, ...(deviceId ? { device_id: deviceId } : {}) })) } : {}
}

/** What a relaying computer said about the device. Absent or damaged (an older peer sends none) = nothing. Rebuilt from a fixed set of fields: never a person. */
export function readSenderHeader(req: Request): Sender | undefined {
  const raw = req.headers.get(SENDER_HEADER)
  if (!raw || raw.length > 1000) return undefined
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw))
    const s = parseSender(parsed)
    // `via` is never taken from the header: it is the computer that signed the call, known here.
    // A device id must come bare: the caller qualifies it with that computer (sender-request.ts).
    const deviceId = parseDeviceId((parsed as Record<string, unknown> | null)?.device_id, false)
    const out: Sender = { ...(s?.device ? { device: s.device } : {}), ...(s?.auth ? { auth: s.auth } : {}), ...(deviceId ? { device_id: deviceId } : {}) }
    return Object.keys(out).length ? out : undefined
  } catch {
    return undefined
  }
}

/** The one short line for the chat: "Pixel phone · Chrome on Android", plus the computer when relayed. */
export function senderLabel(s: Sender | undefined): string {
  if (!s) return ''
  const via = s.via && s.via !== THIS_COMPUTER ? `via ${s.via}` : ''
  return [s.device, via].filter(Boolean).join(' ')
}
