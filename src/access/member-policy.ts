// WHAT A MEMBER MAY CALL. A member is a person the owner approved a device for (access/people):
// they talk with the agents the owner chose, in their own chats, and reach nothing else.
//
// This is the whole allowlist, as data (MEMBER_RULES), and one pure function over it (memberAllows).
// The gate asks it before any route runs. Default deny: a route that no rule matches is refused,
// including every route added later, until someone adds a rule here on purpose.
//
// Every rule that names an agent, a thread or an attachment has that name checked exactly:
//   - the agent: decoded once, then equal to one of the person's agents (an `@` = another computer: never);
//   - the thread: decoded, unchanged by sanitizeId (so `!!!`, which would become `main`, and the empty id
//     are refused), and the person's own id or the person's id and a dash first;
//   - the attachment: decoded, unchanged by cleanAttachmentId, and starting with the person's id and a dash
//     (an upload is `<thread>-<hex><ext>`, a file the agent sends back `<thread>-out-<hex><ext>`).
// The checks run on the same URL object the routes read.

import { cleanAttachmentId, sanitizeId } from '../chat/view.ts'

/** Who is asking: the person's id, and the names of the agents they may reach right now (this computer only). */
export type MemberCtx = { personId: string; agents: readonly string[] }

export type MemberRule = {
  methods: readonly string[]
  /** Named groups: `agent`, `thread`, `file`. Each one present is checked. */
  match: RegExp
  /** A query parameter that must name one of the person's agents (`bot` for transcribe). */
  agentQuery?: string
  label: string
}

const GET_HEAD = ['GET', 'HEAD'] as const

export const MEMBER_RULES: readonly MemberRule[] = [
  // The sign-in surface (the gate lets it through for every session; kept here so the list is complete).
  { methods: ['GET', 'HEAD', 'POST'], match: /^\/(?:login|auth\/state|auth\/logout|auth\/pin|auth\/password|auth\/login\/(?:begin|finish)|api\/devices\/(?:request|status)|manifest\.webmanifest)$/, label: 'sign-in surface' },
  // Static assets and the page shell. Safe on its own, not because the routes match case-sensitively: never a path that starts
  // with `//` (a proxy or router may read it as another path), one with a `%` (an encoded slash or dot), or one whose first
  // segment is api, ws, auth or mcp in any letter case.
  { methods: GET_HEAD, match: /^(?!\/\/)(?!.*%)\/(?!(?:api|ws|auth|mcp)(?:\/|$)).*$/i, label: 'static assets and SPA pages' },
  { methods: ['POST'], match: /^\/api\/devices\/app-version$/, label: 'device app version report' },
  { methods: ['POST'], match: /^\/api\/applog$/, label: 'client error log' },
  { methods: ['GET'], match: /^\/api\/me$/, label: 'who I am and my agents' },
  { methods: ['GET'], match: /^\/api\/notify\/feed$/, label: 'message feed (filtered for the person)' },
  // Their own threads with their own agents only, for themselves: the route checks each one named in the body (notify-routes.ts readRoute).
  { methods: ['POST'], match: /^\/api\/notify\/read$/, label: 'what I have read (their own marks)' },
  { methods: ['GET'], match: /^\/api\/access$/, label: 'access summary (trimmed)' },
  { methods: ['GET', 'POST'], match: /^\/api\/chat\/(?<agent>[^/]+)\/threads$/, label: 'chat thread list and create' },
  { methods: ['GET'], match: /^\/api\/chat\/(?<agent>[^/]+)\/threads\/(?<thread>[^/]+)$/, label: 'chat thread messages' },
  // Across the agent's threads: the route itself drops every thread that is not the person's own.
  { methods: ['GET'], match: /^\/api\/chat\/(?<agent>[^/]+)\/search$/, label: 'chat search across the person\'s threads' },
  { methods: ['GET'], match: /^\/api\/chat\/(?<agent>[^/]+)\/threads\/(?<thread>[^/]+)\/search$/, label: 'chat thread search' },
  { methods: ['POST'], match: /^\/api\/chat\/(?<agent>[^/]+)\/threads\/(?<thread>[^/]+)\/(?:send|attach|react|edit|delete|answer)$/, label: 'chat thread actions' },
  { methods: ['GET'], match: /^\/api\/chat\/(?<agent>[^/]+)\/attachments\/(?<file>[^/]+)$/, label: 'chat attachment' },
  { methods: ['GET'], match: /^\/ws\/chat\/(?<agent>[^/]+)\/(?<thread>[^/]+)$/, label: 'chat websocket' },
  { methods: ['GET'], match: /^\/api\/voice$/, label: 'voice availability' },
  { methods: ['POST'], match: /^\/api\/voice\/transcribe$/, agentQuery: 'bot', label: 'voice transcribe' },
  { methods: ['POST'], match: /^\/api\/voice\/speak$/, label: 'voice speak' },
  { methods: ['GET'], match: /^\/api\/speech$/, label: 'speech setup status' },
  { methods: ['GET'], match: /^\/api\/push\/key$/, label: 'push public key' },
  { methods: ['POST'], match: /^\/api\/push\/(?:subscribe|unsubscribe)$/, label: 'push subscription' },
  { methods: GET_HEAD, match: /^\/api\/bot\/(?<agent>[^/]+)\/picture-image$/, label: 'agent picture' },
]

function decoded(raw: string): string | null {
  try { return decodeURIComponent(raw) } catch { return null }
}

/** One of the person's agents, by exact name. `@` (an agent on another computer) is never one. */
function agentOk(p: MemberCtx, raw: string): boolean {
  const name = decoded(raw)
  return name !== null && !name.includes('@') && p.agents.includes(name)
}

/** The person's own thread: their id, or their id and `-` and a tail. */
export function threadOk(p: MemberCtx, raw: string): boolean {
  const id = decoded(raw)
  if (id === null || id === '' || sanitizeId(id) !== id) return false
  return id === p.personId || id.startsWith(p.personId + '-')
}

/** An attachment of one of the person's threads (its id starts with the thread id). */
export function fileOk(p: MemberCtx, raw: string): boolean {
  const id = decoded(raw)
  if (id === null || cleanAttachmentId(id) !== id) return false
  return id.startsWith(p.personId + '-')
}

/** May this person make this call? Pure; false for anything no rule names. */
export function memberAllows(p: MemberCtx, method: string, url: URL): boolean {
  if (!p.personId || !/^per_[a-z2-7]{26}$/.test(p.personId)) return false
  const m = method.toUpperCase()
  for (const rule of MEMBER_RULES) {
    if (!rule.methods.includes(m)) continue
    const hit = rule.match.exec(url.pathname)
    if (!hit) continue
    const g = hit.groups ?? {}
    if (g.agent !== undefined && !agentOk(p, g.agent)) return false
    if (g.thread !== undefined && !threadOk(p, g.thread)) return false
    if (g.file !== undefined && !fileOk(p, g.file)) return false
    if (rule.agentQuery) {
      const all = url.searchParams.getAll(rule.agentQuery)
      if (all.length !== 1 || !p.agents.includes(all[0]!) || all[0]!.includes('@')) return false
    }
    return true
  }
  return false
}

/** The one refusal a member gets: the same text whatever was asked for, so a name cannot be probed. */
export function memberDeniedResponse(): Response {
  return Response.json({ error: 'this device is signed in for a person, and cannot do this', reason: 'member-denied', scope: 'member' }, { status: 403, headers: { 'cache-control': 'no-store' } })
}
