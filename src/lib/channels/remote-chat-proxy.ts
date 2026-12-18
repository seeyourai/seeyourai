// The PROXY half of remote bots (remote-bots.ts): `/api/chat/<bot>@<host>/…` forwarded to that
// peer's `/api/chat/<bot>/…`. Routes are a whitelist, path segments are charset-checked, bodies
// are capped, calls time out, and only the few headers a route needs are forwarded.
// Beside it, read-only routes: the Chat tab's other channels
// (`GET /api/bot/<bot>@<host>/activity?limit=` → the peer's `/api/bot/<bot>/activity`, activity()),
// and the Board, Schedules and Activity tabs (readRemote(): board, boardFeed, calendar,
// scheduleRuns, events), each a GET to the peer's own route for the bare bot. And the still of a
// bot's own avatar (`GET /api/bot/<bot>@<host>/avatar-still`, still()), the picture every page draws for it.

import { contentDisposition, MAX_WAIT_MS, replyAfter, type ChatMessage } from '../../commands/chat.ts'
import { parseSurface, type Surface } from './surface.ts'
import { parseSource, SourceError, sourceThreadId, type MessageSource } from './message-source.ts'
import { RELAY_USER_AGENT, senderHeader, type Sender } from './sender.ts'
import { isReplyTo } from './chat-reply.ts'
import { HTML_ATTACHMENT_HEADERS, HTML_ATTACHMENT_QUERY, isHtmlAttachment, isHtmlAttachmentFrame } from './html-attachment.ts'
import { foldMessages, isReactionEmoji } from './chat-reactions.ts'
import { normalizeQuery, SEARCH_LIMIT, SNIPPET_CHARS, type SearchHit } from './chat-search.ts'
import { HOST_CALL } from '../access/host-credential.ts'
import { sleep as realSleep } from '../system/proc.ts'
import { readBodyUpTo } from '../core/read-body.ts'
import { type Fetch, peerBase, type RemotePeer } from './remote-bots.ts'
import { MAX_STILL_BYTES, stillType } from '../bot/avatar.ts'
import type { ChannelItem } from '../claude/channel-activity.ts'
import { reachLine, reachProblem, remoteBoard, remoteCalendar, remoteEvents, remoteFeed, remoteScheduleRuns } from './remote-reads.ts'

/** A page cursor we forward: opaque to us, so only its charset and size are checked. */
const CURSOR_RE = /^[A-Za-z0-9_.~:-]{1,400}$/

/** A thread id we forward: the charset chat.ts sanitizeId() keeps. */
const THREAD_RE = /^[A-Za-z0-9_-]{1,64}$/
/** A stored attachment name (what saveAttachment() and the web channel write). */
const ATTACHMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}(\.[A-Za-z0-9]{1,8})?$/
/** A message id: chat.ts ids are short hex/base36 tokens. */
const MSG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** Request-body caps, per route. */
export const PROXY_LIMITS = {
  /** POST …/send and …/threads: a JSON `{ text }`. */
  jsonBytes: 256 * 1024,
  /** POST …/attach: the dashboard's own cap is 25MB of files; allow the multipart overhead. */
  attachBytes: 26 * 1024 * 1024,
  /** GET …/attachments/<id>: what we will relay back. */
  downloadBytes: 50 * 1024 * 1024,
  /** GET /api/bot/<bot>@<host>/activity: the peer's answer (at most 300 items of at most 2000 characters). */
  activityBytes: 4 * 1024 * 1024,
  /** …/activity?limit=: the most items asked for (the peer's own route caps at the same). */
  activityItems: 300,
} as const

/** What the read-only tabs relay back at most, per answer: each is read whole, so each is capped. */
export const REMOTE_READ_BYTES = {
  board: 8 * 1024 * 1024,
  feed: 2 * 1024 * 1024,
  calendar: 2 * 1024 * 1024,
  runs: 2 * 1024 * 1024,
  events: 4 * 1024 * 1024,
} as const

type RemoteAddr = { bot: string; host: string; address: string }

export interface ProxyOpts {
  /** Resolve an address's host to a discovered peer (null = not one we know). */
  resolvePeer: (host: string) => Promise<RemotePeer | null>
  fetch?: Fetch
  /** Ordinary request timeout. */
  timeoutMs?: number
  /** Upload / send timeout. */
  writeTimeoutMs?: number
  /** Short-poll interval when an older peer ignores ?waitMs. */
  pollMs?: number
  /** Largest attachment relayed back (default PROXY_LIMITS.downloadBytes). */
  maxDownloadBytes?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const nostore = { 'cache-control': 'no-store' }
const jsonError = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status, headers: nostore })

class ProxyError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

/** Read a request body, refusing more than `max` bytes (declared or actual) with a 413. */
const readCapped = (req: Request, max: number): Promise<Uint8Array> =>
  readBodyUpTo(req, max, declared =>
    new ProxyError(413, declared !== null ? `request body is ${declared} bytes; the limit is ${max}` : `request body exceeds the ${max}-byte limit`))

/** A remote's own words for a non-2xx: its `{error}`, else its text, made printable and short. */
async function remoteDetail(res: Response): Promise<string> {
  let detail = ''
  try {
    // Only the start is kept, so only the start is read: an error page cannot fill this computer's memory.
    const t = new TextDecoder().decode(await readBodyUpTo(res, 16 * 1024, () => new Error('long')))
    try { detail = String((JSON.parse(t) as { error?: unknown }).error ?? '') } catch { detail = t }
  } catch { /* no body */ }
  return detail.replace(/[^\x20-\x7e]/g, ' ').trim().slice(0, 300)
}

/** A remote's answer to a non-2xx, mapped to something the page can act on. */
async function mapRemoteFailure(res: Response, where: string): Promise<ProxyError> {
  return failureOf(res.status, await remoteDetail(res), where)
}

function failureOf(s: number, detail: string, where: string): ProxyError {
  if (s === 401 || s === 403) {
    return new ProxyError(502, `${where} refused this computer (HTTP ${s}) — ${detail || 'it must let this machine in'}`, { remoteStatus: s })
  }
  if (s >= 500) return new ProxyError(502, `${where} failed (HTTP ${s})${detail ? `: ${detail}` : ''}`, { remoteStatus: s })
  // 400 / 404 / 405 / 413 / 416 …: the caller's request was the problem; keep the status.
  return new ProxyError(s, `${where}: ${detail || `HTTP ${s}`}`, { remoteStatus: s })
}

/** Hits from a peer, cut to the shape and size this page draws (the peer's words are only text). */
function cleanHits(raw: unknown): SearchHit[] {
  if (!Array.isArray(raw)) return []
  const out: SearchHit[] = []
  for (const h of raw) {
    const r = h as Record<string, unknown> | null
    if (!r || typeof r.id !== 'string' || !MSG_ID_RE.test(r.id) || (r.direction !== 'in' && r.direction !== 'out')) continue
    out.push({ id: r.id, direction: r.direction, ts: String(r.ts ?? '').slice(0, 40), snippet: String(r.snippet ?? '').slice(0, SNIPPET_CHARS + 2) })
    if (out.length >= SEARCH_LIMIT) break
  }
  return out
}

/**
 * The chat proxy. `handle()` takes a request for `/api/chat/<bot>@<host>/<rest>`
 * (already split) and answers it from that peer. Routes are a whitelist:
 *   GET  threads                list           POST threads   create { id? }
 *   GET  threads/<tid>          read (?after=&waitMs= long-poll, emulated for older peers)
 *   POST threads/<tid>/send     send { text }  POST threads/<tid>/attach  multipart
 *   POST threads/<tid>/react    react { target, emoji, remove? }
 *   POST threads/<tid>/edit     edit { id, text }
 *   POST threads/<tid>/delete   delete { id }
 *   POST threads/<tid>/answer   a tap on a decision card { card, choice }
 *   GET  threads/<tid>/search   ?q=&limit= (an older peer answers 404: the page says search is not there yet)
 *   GET  search                 every thread at once: NOT relayed yet (404), the host credential has no such route
 *   GET  attachments/<id>       a stored file (Range passes through)
 *   GET  ''  / POST send        the "main" thread aliases
 */
export function createRemoteChatProxy(opts: ProxyOpts) {
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i))
  const timeoutMs = opts.timeoutMs ?? 10_000
  const writeTimeoutMs = opts.writeTimeoutMs ?? 60_000
  const pollMs = opts.pollMs ?? 1500
  const maxDownload = opts.maxDownloadBytes ?? PROXY_LIMITS.downloadBytes
  const now = opts.now ?? (() => Date.now())
  const sleep = opts.sleep ?? realSleep

  const target = async (host: string): Promise<RemotePeer> => {
    const peer = await opts.resolvePeer(host)
    if (!peer) throw new ProxyError(404, `no reachable seeyourai host named '${host}' on the tailnet`, { host })
    return peer
  }

  /** `api`: the peer's chat API (default), or its per-bot API (…/activity and the read-only tabs). */
  const call = (peer: RemotePeer, bot: string, segs: string[], init: RequestInit & { query?: URLSearchParams; timeout?: number; api?: 'chat' | 'bot' } = {}): Promise<Response> =>
    callPath(peer, `/api/${init.api === 'bot' ? 'bot' : 'chat'}/${[encodeURIComponent(bot), ...segs.map(s => encodeURIComponent(s))].join('/')}`, init)

  /** One call to the peer at `path` (already encoded), with this computer's mark and nothing of the caller's. */
  const callPath = async (peer: RemotePeer, path: string, init: RequestInit & { query?: URLSearchParams; timeout?: number } = {}): Promise<Response> => {
    const qs = init.query && [...init.query.keys()].length ? `?${init.query.toString()}` : ''
    const url = `${peerBase(peer)}${path}${qs}`
    const where = `remote host '${peer.name}'`
    try {
      return await doFetch(url, { method: init.method ?? 'GET', headers: { ...(init.headers as Record<string, string> | undefined), 'user-agent': RELAY_USER_AGENT, ...HOST_CALL }, body: init.body, signal: AbortSignal.timeout(init.timeout ?? timeoutMs), redirect: 'manual' })
    } catch (err) {
      const name = (err as { name?: string })?.name
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProxyError(504, `${where} did not answer in time`, { host: peer.name })
      throw new ProxyError(502, `${where} is unreachable: ${err instanceof Error ? err.message : String(err)}`, { host: peer.name })
    }
  }

  const json = async <T>(res: Response, where: string): Promise<T> => {
    if (res.status >= 300 && res.status < 400) throw new ProxyError(502, `${where} answered with a redirect, which is not followed`)
    if (!res.ok) throw await mapRemoteFailure(res, where)
    try {
      return (await res.json()) as T
    } catch {
      throw new ProxyError(502, `${where} sent a response that is not JSON`)
    }
  }

  /** Plain read of a remote thread. Also what the remote chat socket polls. */
  const readThread = async (peer: RemotePeer, bot: string, tid: string, query?: URLSearchParams, timeout?: number): Promise<ChatMessage[]> => {
    const body = await json<{ messages?: ChatMessage[] }>(await call(peer, bot, ['threads', tid], { query, timeout }), `remote host '${peer.name}'`)
    // Fold raw reaction lines from a peer that predates reactions, so they never show as messages.
    return Array.isArray(body?.messages) ? foldMessages<ChatMessage>(body.messages) : []
  }

  /**
   * ?after=<id>&waitMs=<n>: forward it, and if an older peer answers at once without
   * the reply, short-poll here so the page gets the same long-poll behaviour.
   */
  const longPoll = async (peer: RemotePeer, bot: string, tid: string, after: string, waitMs: number): Promise<ChatMessage[]> => {
    const started = now()
    const q = new URLSearchParams({ after, waitMs: String(waitMs) })
    let messages = await readThread(peer, bot, tid, q, waitMs + timeoutMs)
    while (!replyAfter(messages, after) && now() - started + pollMs < waitMs) {
      await sleep(pollMs)
      messages = await readThread(peer, bot, tid)
    }
    return messages
  }

  async function handle(req: Request, url: URL, addr: { bot: string; host: string; address: string }, rest: string, sender?: Sender): Promise<Response> {
    try {
      const m = req.method.toUpperCase()
      const segs = rest === '' ? [] : rest.split('/').map(s => {
        try { return decodeURIComponent(s) } catch { throw new ProxyError(400, 'bad path encoding') }
      })
      const attachment = segs.length === 2 && segs[0] === 'attachments'
      const page = attachment && url.search === `?${HTML_ATTACHMENT_QUERY}`
      if (page && !isHtmlAttachmentFrame(req.headers)) {
        throw new ProxyError(400, 'open this HTML attachment in the dashboard viewer')
      }
      const tidOk = (t: string | undefined): t is string => !!t && THREAD_RE.test(t)
      const peer = await target(addr.host)
      const where = `remote host '${peer.name}'`
      const relabel = <T extends Record<string, unknown>>(b: T) => ({ ...b, bot: addr.address, host: peer.name })

      // GET threads / POST threads
      if (segs.length === 1 && segs[0] === 'threads') {
        if (m === 'GET') return Response.json(relabel(await json<Record<string, unknown>>(await call(peer, addr.bot, ['threads']), where)), { headers: nostore })
        if (m === 'POST') {
          const raw = await readCapped(req, 4096)
          let id: string | undefined
          try { id = raw.length ? (JSON.parse(new TextDecoder().decode(raw)) as { id?: unknown }).id as string | undefined : undefined } catch { id = undefined }
          if (id !== undefined && (typeof id !== 'string' || !THREAD_RE.test(id))) throw new ProxyError(400, 'bad thread id')
          const res = await call(peer, addr.bot, ['threads'], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(id ? { id } : {}), timeout: writeTimeoutMs })
          return Response.json(await json<Record<string, unknown>>(res, where), { headers: nostore })
        }
        throw new ProxyError(405, 'GET or POST only')
      }
      // Search across every thread of the agent: not relayed yet. The other computer's host credential does not
      // list that route (lib/access/host-credential.ts), so the page is told it is not there and shows "not available yet".
      if (segs.length === 1 && segs[0] === 'search') throw new ProxyError(404, 'searching every thread is not available for agents on other computers yet', { host: peer.name })
      // threads/<tid>[/send|/attach|/react]
      if (segs[0] === 'threads' && (segs.length === 2 || segs.length === 3)) {
        const tid = segs[1]
        if (!tidOk(tid)) throw new ProxyError(400, 'bad thread id')
        const op = segs[2]
        if (op === undefined) {
          if (m !== 'GET') throw new ProxyError(405, 'GET only')
          const after = url.searchParams.get('after') ?? ''
          const waitMs = Math.min(MAX_WAIT_MS, Math.max(0, Math.floor(Number(url.searchParams.get('waitMs')) || 0)))
          if (after && !MSG_ID_RE.test(after)) throw new ProxyError(400, 'bad after= id')
          // A page (?before=<id>&limit=<n>) goes to the peer as asked. An older peer ignores it and
          // answers with its newest messages and no `hasMore`; the page then holds nothing new.
          const before = url.searchParams.get('before') ?? ''
          if (before && !MSG_ID_RE.test(before)) throw new ProxyError(400, 'bad before= id')
          const limit = Math.floor(Number(url.searchParams.get('limit')) || 0)
          // The page's opaque cursor (from the answer before) goes to the peer too; an older peer ignores it and uses before=.
          const cursor = url.searchParams.get('cursor') ?? ''
          if (cursor && !CURSOR_RE.test(cursor)) throw new ProxyError(400, 'bad cursor= value')
          if (!(after && waitMs > 0) && (before || limit > 0 || cursor)) {
            const q = new URLSearchParams()
            if (before) q.set('before', before)
            if (cursor) q.set('cursor', cursor)
            if (limit > 0) q.set('limit', String(Math.min(limit, 200)))
            const body = await json<{ messages?: ChatMessage[]; hasMore?: boolean; cursor?: unknown }>(await call(peer, addr.bot, ['threads', tid], { query: q }), `remote host '${peer.name}'`)
            const page = Array.isArray(body?.messages) ? foldMessages<ChatMessage>(body.messages) : []
            // The peer's cursor goes back to the page (checked like the one it sends), so its next page can use it.
            const next = typeof body?.cursor === 'string' && CURSOR_RE.test(body.cursor) ? { cursor: body.cursor } : {}
            return Response.json({ bot: addr.address, host: peer.name, thread: tid, messages: page, hasMore: body?.hasMore === true, ...next }, { headers: nostore })
          }
          const messages = after && waitMs > 0 ? await longPoll(peer, addr.bot, tid, after, waitMs) : await readThread(peer, addr.bot, tid)
          return Response.json({ bot: addr.address, host: peer.name, thread: tid, messages }, { headers: nostore })
        }
        // `return await`: a rejection must land in THIS try, not escape it.
        if (op === 'send') return await send(peer, addr, tid, req, sender)
        if (op === 'attach') return await attach(peer, addr, tid, req, sender)
        if (op === 'react') return await react(peer, addr, tid, req, sender)
        if (op === 'edit') return await editMsg(peer, addr, tid, req)
        if (op === 'delete') return await deleteMsg(peer, addr, tid, req)
        if (op === 'answer') return await answer(peer, addr, tid, req, sender)
        if (op === 'search') {
          if (m !== 'GET') throw new ProxyError(405, 'GET only')
          const q = normalizeQuery(url.searchParams.get('q'))
          const limit = Math.min(SEARCH_LIMIT, Math.max(0, Math.floor(Number(url.searchParams.get('limit')) || 0)))
          const query = new URLSearchParams({ q })
          if (limit > 0) query.set('limit', String(limit))
          const body = await json<{ hits?: unknown; more?: unknown }>(await call(peer, addr.bot, ['threads', tid, 'search'], { query }), `remote host '${peer.name}'`)
          return Response.json({ bot: addr.address, host: peer.name, thread: tid, hits: cleanHits(body?.hits), more: body?.more === true }, { headers: nostore })
        }
        throw new ProxyError(404, `unknown chat path '${rest}'`)
      }
      // attachments/<id>
      if (attachment) {
        if (m !== 'GET' && m !== 'HEAD') throw new ProxyError(405, 'GET only')
        const id = segs[1]!
        if (!ATTACHMENT_RE.test(id)) throw new ProxyError(400, 'bad attachment id')
        if (page && !isHtmlAttachment(id)) throw new ProxyError(400, 'bad HTML attachment id')
        const headers: Record<string, string> = {}
        const range = req.headers.get('range')
        if (!page && range && /^bytes=\d*-\d*$/.test(range.trim())) headers.range = range.trim()
        // Always GET upstream (the chat route there is GET-only); a HEAD just drops the body.
        const res = await call(peer, addr.bot, ['attachments', id], {
          headers, query: page ? new URLSearchParams(HTML_ATTACHMENT_QUERY) : undefined,
        })
        if (res.status >= 300 && res.status < 400) throw new ProxyError(502, `${where} answered with a redirect, which is not followed`)
        if (!res.ok && res.status !== 416) throw await mapRemoteFailure(res, where)
        if (page && (res.status !== 200 || res.headers.get('content-type') !== HTML_ATTACHMENT_HEADERS['content-type'] ||
            res.headers.get('content-security-policy') !== HTML_ATTACHMENT_HEADERS['content-security-policy'])) {
          await res.body?.cancel().catch(() => {})
          throw new ProxyError(502, `${where} did not serve a sandboxed HTML preview`)
        }
        const len = Number(res.headers.get('content-length'))
        if (Number.isFinite(len) && len > maxDownload) {
          await res.body?.cancel().catch(() => {})
          throw new ProxyError(413, `the attachment is larger than this computer relays (${maxDownload} bytes)`)
        }
        // Use this dashboard's policy for both the opaque page and the ordinary attachment.
        const out = new Headers(page ? HTML_ATTACHMENT_HEADERS : {
          'content-type': safeContentType(res.headers.get('content-type')),
          'x-content-type-options': 'nosniff',
          'content-security-policy': 'sandbox; default-src \'none\'; img-src \'self\' data:; media-src \'self\'; style-src \'unsafe-inline\'',
          'cache-control': 'private, max-age=300',
        })
        for (const h of ['content-length', 'content-range', 'accept-ranges']) {
          const v = res.headers.get(h)
          if (v) out.set(h, v)
        }
        const disp = contentDisposition(url.searchParams.get('name'))
        if (disp) out.set('content-disposition', disp)
        if (m === 'HEAD') await res.body?.cancel().catch(() => {})
        return new Response(m === 'HEAD' ? null : capStream(res.body, maxDownload), { status: res.status, headers: out })
      }
      // Aliases onto "main".
      if (segs.length === 0) {
        if (m !== 'GET') throw new ProxyError(405, 'GET only')
        return Response.json({ bot: addr.address, host: peer.name, thread: 'main', messages: await readThread(peer, addr.bot, 'main') }, { headers: nostore })
      }
      if (segs.length === 1 && segs[0] === 'send') return await send(peer, addr, 'main', req, sender, true)
      throw new ProxyError(404, `unknown chat path '${rest}'`)
    } catch (err) {
      if (err instanceof ProxyError) return jsonError(err.status, err.message, { remote: addr.address, ...err.extra })
      return jsonError(500, err instanceof Error ? err.message : String(err), { remote: addr.address })
    }
  }

  async function send(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request, sender?: Sender, perSource = false): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const raw = await readCapped(req, PROXY_LIMITS.jsonBytes)
    let source: MessageSource | undefined
    let text = ''
    let surface: Surface | undefined
    let replyTo: string | undefined
    let rawSource: unknown
    try {
      const b = JSON.parse(new TextDecoder().decode(raw)) as { text?: unknown; surface?: unknown; replyTo?: unknown; source?: unknown }
      text = String(b.text ?? '')
      rawSource = b.source
      surface = parseSurface(b.surface)
      // A malformed id is dropped, as the host would; a well-formed one the host checks against its thread.
      replyTo = isReplyTo(b.replyTo) ? b.replyTo : undefined
    } catch { throw new ProxyError(400, 'expected JSON { text }') }
    // Outside the try above, so the real reason comes back, not "expected JSON".
    try { source = parseSource(rawSource) } catch (err) {
      if (err instanceof SourceError) throw new ProxyError(400, err.message)
      throw err
    }
    if (!text) throw new ProxyError(400, 'text required')
    if (source && perSource) tid = sourceThreadId(source)
    // Re-serialised so only `text` (and a known surface, a well-formed replyTo, a clean source) crosses.
    const res = await call(peer, addr.bot, ['threads', tid, 'send'], {
      method: 'POST', headers: { 'content-type': 'application/json', ...senderHeader(sender) }, body: JSON.stringify({ text, ...(surface ? { surface } : {}), ...(replyTo ? { replyTo } : {}), ...(source ? { source } : {}) }), timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  async function react(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request, sender?: Sender): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const raw = await readCapped(req, 4096)
    let b: { target?: unknown; emoji?: unknown; remove?: unknown }
    try { b = JSON.parse(new TextDecoder().decode(raw)) as typeof b } catch { throw new ProxyError(400, 'expected JSON { target, emoji }') }
    if (typeof b?.target !== 'string' || !MSG_ID_RE.test(b.target)) throw new ProxyError(400, 'bad target message id')
    if (!isReactionEmoji(b.emoji)) throw new ProxyError(400, 'emoji must be a single emoji')
    if (b.remove !== undefined && typeof b.remove !== 'boolean') throw new ProxyError(400, 'remove must be true or false')
    // Re-serialised: only these three fields cross.
    const out: { target: string; emoji: string; remove?: boolean } = { target: b.target, emoji: b.emoji }
    if (b.remove !== undefined) out.remove = b.remove
    const res = await call(peer, addr.bot, ['threads', tid, 'react'], {
      method: 'POST', headers: { 'content-type': 'application/json', ...senderHeader(sender) }, body: JSON.stringify(out), timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  async function editMsg(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const raw = await readCapped(req, PROXY_LIMITS.jsonBytes)
    let b: { id?: unknown; text?: unknown }
    try { b = JSON.parse(new TextDecoder().decode(raw)) as typeof b } catch { throw new ProxyError(400, 'expected JSON { id, text }') }
    if (typeof b?.id !== 'string' || !MSG_ID_RE.test(b.id)) throw new ProxyError(400, 'bad message id')
    const text = String(b.text ?? '').trim()
    if (!text) throw new ProxyError(400, 'text required')
    const res = await call(peer, addr.bot, ['threads', tid, 'edit'], {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: b.id, text }), timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  async function deleteMsg(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const raw = await readCapped(req, 4096)
    let b: { id?: unknown }
    try { b = JSON.parse(new TextDecoder().decode(raw)) as typeof b } catch { throw new ProxyError(400, 'expected JSON { id }') }
    if (typeof b?.id !== 'string' || !MSG_ID_RE.test(b.id)) throw new ProxyError(400, 'bad message id')
    const res = await call(peer, addr.bot, ['threads', tid, 'delete'], {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: b.id }), timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  async function answer(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request, sender?: Sender): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const raw = await readCapped(req, 4096)
    let b: { card?: unknown; choice?: unknown; surface?: unknown }
    try { b = JSON.parse(new TextDecoder().decode(raw)) as typeof b } catch { throw new ProxyError(400, 'expected JSON { card, choice }') }
    if (typeof b?.card !== 'string' || !MSG_ID_RE.test(b.card)) throw new ProxyError(400, 'bad card message id')
    if (typeof b.choice !== 'number' || !Number.isInteger(b.choice) || b.choice < 0 || b.choice > 9) throw new ProxyError(400, 'choice must be a small whole number')
    const surface = parseSurface(b.surface)
    // Re-serialised: only these fields cross.
    const res = await call(peer, addr.bot, ['threads', tid, 'answer'], {
      method: 'POST', headers: { 'content-type': 'application/json', ...senderHeader(sender) }, body: JSON.stringify({ card: b.card, choice: b.choice, ...(surface ? { surface } : {}) }), timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  async function attach(peer: RemotePeer, addr: { bot: string; address: string }, tid: string, req: Request, sender?: Sender): Promise<Response> {
    if (req.method.toUpperCase() !== 'POST') throw new ProxyError(405, 'POST only')
    const ct = req.headers.get('content-type') ?? ''
    if (!/^multipart\/form-data;\s*boundary=[^\s;]{1,200}$/i.test(ct.trim())) throw new ProxyError(400, 'expected multipart/form-data with a `file` part')
    const raw = await readCapped(req, PROXY_LIMITS.attachBytes)
    const res = await call(peer, addr.bot, ['threads', tid, 'attach'], {
      method: 'POST', headers: { 'content-type': ct.trim(), ...senderHeader(sender) }, body: raw, timeout: writeTimeoutMs,
    })
    const body = await json<Record<string, unknown>>(res, `remote host '${peer.name}'`)
    return Response.json({ ...body, bot: addr.address, host: peer.name }, { headers: nostore })
  }

  /**
   * GET /api/bot/<bot>@<host>/activity?limit=: what the bot did on Telegram, mail and schedules,
   * read by its own host (`GET /api/bot/<bot>/activity` there). Read-only. `limit` is a whole
   * number, 1 to PROXY_LIMITS.activityItems (absent: the peer's default). The answer is size-capped,
   * and only the fields the Chat timeline draws are passed on (remoteActivityItems).
   */
  async function activity(req: Request, url: URL, addr: { bot: string; host: string; address: string }): Promise<Response> {
    try {
      if (req.method.toUpperCase() !== 'GET') throw new ProxyError(405, 'GET only')
      const raw = url.searchParams.get('limit')
      let limit: number | undefined
      if (raw !== null) {
        if (!/^\d{1,6}$/.test(raw) || Number(raw) < 1) throw new ProxyError(400, 'limit must be a whole number from 1')
        limit = Math.min(PROXY_LIMITS.activityItems, Number(raw))
      }
      const peer = await target(addr.host)
      const where = `remote host '${peer.name}'`
      const res = await call(peer, addr.bot, ['activity'], { api: 'bot', ...(limit ? { query: new URLSearchParams({ limit: String(limit) }) } : {}) })
      if (res.status >= 300 && res.status < 400) throw new ProxyError(502, `${where} answered with a redirect, which is not followed`)
      if (!res.ok) throw await mapRemoteFailure(res, where)
      const bytes = await readBodyUpTo(res, PROXY_LIMITS.activityBytes, () => new ProxyError(502, `${where} sent more activity than this computer relays (${PROXY_LIMITS.activityBytes} bytes)`))
      let body: { items?: unknown }
      try { body = JSON.parse(new TextDecoder().decode(bytes)) as { items?: unknown } } catch { throw new ProxyError(502, `${where} sent a response that is not JSON`) }
      return Response.json({ bot: addr.address, host: peer.name, items: remoteActivityItems(body?.items, limit ?? PROXY_LIMITS.activityItems) }, { headers: nostore })
    } catch (err) {
      if (err instanceof ProxyError) return jsonError(err.status, err.message, { remote: addr.address, ...err.extra })
      return jsonError(500, err instanceof Error ? err.message : String(err), { remote: addr.address })
    }
  }

  /**
   * The read-only tabs of a bot on another computer: one GET to that host's own route for the bare
   * bot. The query is checked and made again here (never copied), the answer is size-capped
   * (REMOTE_READ_BYTES) and cut to what the tab draws (remote-reads.ts). When it cannot be read,
   * the `error` is the page's own plain line (reachLine) and `reach` says which kind it is.
   */
  async function readRemote(req: Request, addr: RemoteAddr, path: string, query: URLSearchParams, cap: number, what: string, shape: (raw: unknown) => unknown): Promise<Response> {
    try {
      if (req.method.toUpperCase() !== 'GET') throw new ProxyError(405, 'GET only')
      const peer = await target(addr.host)
      const where = `remote host '${peer.name}'`
      const res = await callPath(peer, path, { query })
      if (res.status >= 300 && res.status < 400) throw new ProxyError(502, `${where} answered with a redirect, which is not followed`)
      if (!res.ok) {
        const detail = await remoteDetail(res)
        const e = failureOf(res.status, detail, where)
        e.extra.detail = detail
        throw e
      }
      const bytes = await readBodyUpTo(res, cap, () => new ProxyError(502, `${where} sent a larger ${what} than this computer relays (${cap} bytes)`))
      let body: unknown
      try { body = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new ProxyError(502, `${where} sent a response that is not JSON`) }
      return Response.json(shape(body), { headers: nostore })
    } catch (err) {
      if (!(err instanceof ProxyError)) return jsonError(500, err instanceof Error ? err.message : String(err), { remote: addr.address })
      // A request this computer refused itself says so; anything about the other host is one plain line.
      if (err.status === 400 || err.status === 405) return jsonError(err.status, err.message, { remote: addr.address })
      const remoteStatus = typeof err.extra.remoteStatus === 'number' ? err.extra.remoteStatus : undefined
      const reach = reachProblem(err.status, remoteStatus, String(err.extra.detail ?? err.message))
      return jsonError(err.status, reachLine(reach, addr.bot, addr.host), { remote: addr.address, reach, detail: err.message, ...(remoteStatus ? { remoteStatus } : {}) })
    }
  }

  /** A whole number from `min` to `max` in `url`'s `name`, or absent; anything else is a 400. */
  const whole = (url: URL, name: string, min: number, max: number): number | undefined => {
    const raw = url.searchParams.get(name)
    if (raw === null) return undefined
    if (!/^\d{1,6}$/.test(raw) || Number(raw) < min) throw new ProxyError(400, `${name} must be a whole number from ${min}`)
    return Math.min(max, Number(raw))
  }
  /** Run `f`, answering a bad query with its 400 (before any peer is asked). */
  const checked = async (addr: RemoteAddr, f: () => Promise<Response>): Promise<Response> => {
    try {
      return await f()
    } catch (err) {
      if (err instanceof ProxyError) return jsonError(err.status, err.message, { remote: addr.address })
      throw err
    }
  }
  const botPath = (addr: RemoteAddr, ...segs: string[]) => `/api/bot/${[addr.bot, ...segs].map(encodeURIComponent).join('/')}`

  /** GET /api/bot/<bot>@<host>/board → /api/bot/<bot>/board there: the Board tab and a card's page. */
  const board = (req: Request, _url: URL, addr: RemoteAddr) =>
    readRemote(req, addr, botPath(addr, 'board'), new URLSearchParams(), REMOTE_READ_BYTES.board, 'board', raw => remoteBoard(raw, addr.address))

  /** GET /api/bot/<bot>@<host>/board/feed?limit=&before=&id= → the same there: the board Timeline and a card's own lines. */
  const boardFeed = (req: Request, url: URL, addr: RemoteAddr) => checked(addr, async () => {
    const q = new URLSearchParams()
    const limit = whole(url, 'limit', 1, 200)
    if (limit) q.set('limit', String(limit))
    const before = url.searchParams.get('before')
    if (before !== null) {
      if (!/^[0-9TZ:.+-]{1,40}$/.test(before)) throw new ProxyError(400, 'bad before=')
      q.set('before', before)
    }
    const id = url.searchParams.get('id')
    if (id !== null) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) throw new ProxyError(400, 'bad id=')
      q.set('id', id)
    }
    return readRemote(req, addr, botPath(addr, 'board', 'feed'), q, REMOTE_READ_BYTES.feed, 'board feed', raw => remoteFeed(raw, addr.address))
  })

  /** GET /api/calendar?bot=<bot>@<host>&days= → /api/calendar?bot=<bot>&days= there: the Schedules tab's days ahead. */
  const calendar = (req: Request, url: URL, addr: RemoteAddr) => checked(addr, async () => {
    const q = new URLSearchParams({ bot: addr.bot })
    const days = whole(url, 'days', 1, 30)
    if (days) q.set('days', String(days))
    return readRemote(req, addr, '/api/calendar', q, REMOTE_READ_BYTES.calendar, 'calendar', raw => remoteCalendar(raw, addr.bot, addr.address))
  })

  /** GET /api/schedules/runs?bot=<bot>@<host>&days= → the same for the bare bot there: did its schedules run. */
  const scheduleRuns = (req: Request, url: URL, addr: RemoteAddr) => checked(addr, async () => {
    const q = new URLSearchParams({ bot: addr.bot })
    const days = whole(url, 'days', 1, 7)
    if (days) q.set('days', String(days))
    return readRemote(req, addr, '/api/schedules/runs', q, REMOTE_READ_BYTES.runs, 'run history', raw => remoteScheduleRuns(raw, addr.bot, addr.address))
  })

  /** GET /api/activity?bot=<bot>@<host>&limit= → the same for the bare bot there: the Activity tab's list. */
  const events = (req: Request, url: URL, addr: RemoteAddr) => checked(addr, async () => {
    const q = new URLSearchParams({ bot: addr.bot })
    const limit = whole(url, 'limit', 1, 1000)
    if (limit) q.set('limit', String(limit))
    return readRemote(req, addr, '/api/activity', q, REMOTE_READ_BYTES.events, 'activity log', raw => remoteEvents(raw, addr.bot, addr.address))
  })

  /**
   * GET /api/bot/<bot>@<host>/avatar-still → /api/bot/<bot>/avatar-still there: the still of the
   * bot's own avatar. Read whole (it is small, and capped at MAX_STILL_BYTES), and passed on only
   * when its bytes are a WebP or a PNG, as that type, inert here. A host without one (or older,
   * without the route) answers 404 and the page draws Eye-bot.
   */
  async function still(req: Request, _url: URL, addr: RemoteAddr): Promise<Response> {
    try {
      const m = req.method.toUpperCase()
      if (m !== 'GET' && m !== 'HEAD') throw new ProxyError(405, 'GET only')
      const peer = await target(addr.host)
      const where = `remote host '${peer.name}'`
      const res = await callPath(peer, botPath(addr, 'avatar-still'))
      if (res.status >= 300 && res.status < 400) throw new ProxyError(502, `${where} answered with a redirect, which is not followed`)
      if (!res.ok) throw await mapRemoteFailure(res, where)
      const bytes = await readBodyUpTo(res, MAX_STILL_BYTES, () => new ProxyError(502, `${where} sent a still larger than this computer relays (${MAX_STILL_BYTES} bytes)`))
      const type = stillType(bytes)
      if (!type) throw new ProxyError(502, `${where} sent a still that is not a WebP or PNG picture`)
      return new Response(m === 'HEAD' ? null : bytes, {
        headers: {
          'content-type': type,
          'x-content-type-options': 'nosniff',
          'content-security-policy': 'sandbox; default-src \'none\'',
          // Its address carries its version (?v=), so a new still is asked for anew.
          'cache-control': 'private, max-age=3600',
        },
      })
    } catch (err) {
      if (err instanceof ProxyError) return jsonError(err.status, err.message, { remote: addr.address, ...err.extra })
      return jsonError(500, err instanceof Error ? err.message : String(err), { remote: addr.address })
    }
  }

  return {
    handle,
    activity,
    still,
    board,
    boardFeed,
    calendar,
    scheduleRuns,
    events,
    /** For the remote chat socket: resolve + read, throwing a plain Error on failure. */
    async read(addr: { bot: string; host: string }, tid: string, opts: { limit?: number } = {}): Promise<ChatMessage[]> {
      if (!THREAD_RE.test(tid)) throw new Error('bad thread id')
      try {
        const limit = Math.floor(opts.limit ?? 0)
        return await readThread(await target(addr.host), addr.bot, tid, limit > 0 ? new URLSearchParams({ limit: String(Math.min(limit, 200)) }) : undefined)
      } catch (err) {
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  }
}

export type RemoteChatProxy = ReturnType<typeof createRemoteChatProxy>

const SOURCES = new Set(['telegram', 'buzz', 'mail', 'schedule'])
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)

/** A peer's Telegram files, checked: an id the attachments route would accept, a short name, plain sizes and kinds. */
function cleanMedia(raw: unknown): NonNullable<ChannelItem['media']> {
  if (!Array.isArray(raw)) return []
  const out: NonNullable<ChannelItem['media']> = []
  for (const v of raw.slice(0, 20)) {
    const m = v as Record<string, unknown> | null
    const name = m && typeof m === 'object' ? str(m.name, 200) : undefined
    if (!m || !name) continue
    const e: NonNullable<ChannelItem['media']>[number] = { name }
    if (typeof m.id === 'string' && ATTACHMENT_RE.test(m.id)) e.id = m.id
    if (typeof m.size === 'number' && Number.isSafeInteger(m.size) && m.size >= 0) e.size = m.size
    if (m.kind === 'image' || m.kind === 'video' || m.kind === 'file') e.kind = m.kind
    if (m.note === 'missing' || m.note === 'skipped') e.note = m.note
    if (!e.id && !e.note) e.note = 'skipped'
    out.push(e)
  }
  return out
}

/**
 * A peer's activity items, checked: each one the shape channel-activity.ts makes, cut to its
 * sizes, with only the fields the Chat timeline draws (no chat numbers, nothing else). Anything
 * else is dropped. At most `max`, the newest kept (the list is oldest first).
 */
export function remoteActivityItems(raw: unknown, max: number): ChannelItem[] {
  if (!Array.isArray(raw)) return []
  const out: ChannelItem[] = []
  for (const v of raw.slice(-max)) {
    const o = v as Record<string, unknown> | null
    if (!o || typeof o !== 'object') continue
    const key = str(o.key, 200)
    const ts = str(o.ts, 40)
    const text = str(o.text, 4000)
    if (!key || !ts || text === undefined || !SOURCES.has(o.source as string) || (o.direction !== 'in' && o.direction !== 'out')) continue
    const item: ChannelItem = { key, ts, source: o.source as ChannelItem['source'], direction: o.direction, text }
    for (const k of ['from', 'to', 'subject'] as const) {
      const s = str(o[k], 300)
      if (s) item[k] = s
    }
    if (Array.isArray(o.files)) {
      const files = o.files.filter((f): f is string => typeof f === 'string').slice(0, 20).map(f => f.slice(0, 200))
      if (files.length) item.files = files
    }
    const media = cleanMedia(o.media)
    if (media.length) item.media = media
    if (o.operator === true) item.operator = true
    out.push(item)
  }
  return out
}

/** A remote's content type, reduced to one we are willing to serve from this origin. */
function safeContentType(raw: string | null): string {
  const t = String(raw ?? '').split(';')[0]!.trim().toLowerCase()
  if (/^(image\/(png|jpeg|gif|webp)|audio\/[a-z0-9.+-]+|video\/(mp4|webm)|application\/pdf|text\/plain)$/.test(t)) return t
  return 'application/octet-stream'
}

/** A body that errors (and cancels upstream) once more than `max` bytes have passed — for a peer that sends no length. */
function capStream(body: ReadableStream<Uint8Array> | null, max: number): ReadableStream<Uint8Array> | null {
  if (!body) return null
  let n = 0
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      n += chunk.byteLength
      if (n > max) ctl.error(new Error(`attachment exceeds the ${max}-byte relay limit`))
      else ctl.enqueue(chunk)
    },
  }))
}
