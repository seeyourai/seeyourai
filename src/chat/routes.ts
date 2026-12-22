// Chat with a bot: its threads, messages sent and read back, files shared to it and
// reactions, in the JSONL logs channels/web/server.ts shares. A bot on another computer
// is proxied to that host.

import { botRefs, resolveBotRef } from '../agents/index.ts'
import { parseRemoteBot, RemoteAddressError, type RemoteServices } from '../computers/index.ts'
import { appendMessage, appendThreadLine, type ChatMessage, appendReaction, answerCard, createThread, deleteMessage, editMessage, listThreads, ReactionError, readThread, readThreadPage } from './store.ts'
import { attachmentMessage, attachmentPath, htmlAttachmentResponse, attachmentResponse, saveAttachment, type StoredAttachment } from './attachments.ts'
import { waitForReply } from './wait.ts'
import { searchThread, searchAllThreads, SearchCursorError } from './search-threads.ts'
import { searchEveryAgent } from './search-agents.ts'
import { HTML_ATTACHMENT_QUERY, isHtmlAttachmentFrame } from './html-attachment.ts'
import { parseSurface } from './surface.ts'
import { parseSource, SourceError, sourceThreadId, type MessageSource } from './message-source.ts'
import { fileOk, isHostCall, isOwnerSession, isTailnet, memberAllows, memberDeniedResponse, normalizeIp, ownerSessionRefusal, requireFullDevice, type RouteCtx, scopeBelow, threadOk, accessAt } from '../access/index.ts'
import { INSTANCE_ID_RE, type InstanceService } from '../instances/index.ts'
import { randomBytes } from 'node:crypto'
import { reactionNote } from '../../channels/web/reactions.ts'
import { LEARN_RE, learnFromChat } from '../brain-care/index.ts'
import { failed, homeOf, knownBots } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { hostClosedTo, MAINTAINER_NEEDS_SCOPE, MAINTAINER_ONLY_OWNER, isMaintainerBot } from '../host/index.ts'
import { proposalAnswerRefusal, proposalCard, ProposalError, settleProposal } from '../host/proposals.ts'

/** A clone's thread takes text only from a signed-in Full or Owner session (requireFullDevice, before each send), so a person typed it: no agent has such a session. */
const TYPED = { typed: true } as const

/** A Steward is its owner's alone (docs/STEWARD.md): never a person's device, never another computer. */

export interface ChatOpts {
  botsDir?: string
  seeyouraiHome?: string
  remote: RemoteServices
  /** An instance's thread (named by its id) is typed into its pane, not read by the agent. */
  instances?: InstanceService
  /** The job lock: /learn takes it around the proposal, as the brain-changes routes do. */
  jobs?: { exclusive<T>(fn: () => Promise<T>): Promise<T> }
}

/** Is `name` an agent of this computer by its name, not an address on another one (`<bot>@<host>`)? */
function isLocalName(name: string): boolean {
  try { return !parseRemoteBot(name) } catch { return false }
}

/**
 * GET /api/chat/search: one search across every agent on this computer. A reader gets here exactly what
 * each agent's own search (/api/chat/<bot>/search) would give them. A person let in with some agents, and
 * another computer, are refused. Other computers are not searched.
 */
async function searchHere(req: Request, url: URL, ctx: RouteCtx, o: ChatOpts): Promise<Response> {
  // A person's device has no Home page to search from: it keeps each agent's own search.
  if (ctx.scope === 'member' || ctx.person) return memberDeniedResponse()
  const home = homeOf(o)
  try {
    const agents = (await botRefs({ ...knownBots(o), seeyouraiHome: home })).map(r => r.name).filter(name =>
      // The Steward, as below: only its owner.
      isLocalName(name) && !(hostClosedTo(ctx) && isMaintainerBot(home, name)))
    const found = await searchEveryAgent(home, agents, {
      q: url.searchParams.get('q') ?? '', limit: Number(url.searchParams.get('limit')) || undefined,
      cursor: url.searchParams.get('cursor') ?? undefined, signal: req.signal,
    })
    return Response.json(found, nostore)
  } catch (err) {
    if (err instanceof SearchCursorError) return Response.json({ error: 'bad cursor' }, { status: 400 })
    return failed(err)
  }
}

export async function chatRoutes(req: Request, url: URL, ctx: RouteCtx, o: ChatOpts): Promise<Response | null> {
  // --- Chat: per-bot, per-thread JSONL logs shared with channels/web/server.ts
  // (contract in chat/store.ts). The dashboard appends "in" lines; the bot's
  // session appends "out" lines through its `reply` tool.
  //   GET  /api/chat/search?q=&limit=&cursor=  the same across every agent on this computer (searchHere; hits also say the agent)
  //   GET  /api/chat/<bot>/threads          list threads
  //   POST /api/chat/<bot>/threads          create a thread  ({ id? })
  //   GET  /api/chat/<bot>/threads/<tid>    messages in a thread (?before=<id>&limit=<n>: one page, older first)
  //   GET  /api/chat/<bot>/threads/<tid>/search?q=&limit=  messages that contain q, newest first ({ hits, more })
  //   GET  /api/chat/<bot>/search?q=&limit=&cursor=  the same across every thread the reader may open ({ hits (with thread and title), more, cursor, searchedBack })
  //   POST /api/chat/<bot>/threads/<tid>/send   send ({ text, source? })
  //   POST /api/chat/<bot>/threads/<tid>/attach multipart: file[] + optional text
  //   POST /api/chat/<bot>/threads/<tid>/edit   edit ({ id, text })
  //   POST /api/chat/<bot>/threads/<tid>/delete delete ({ id })
  //   POST /api/chat/<bot>/threads/<tid>/answer a tap on a decision card ({ card, choice })
  //   GET  /api/chat/<bot>/attachments/<id>     serve a stored attachment
  //   GET  /api/chat/<bot> and POST /api/chat/<bot>/send   aliases for the "main" thread (a send that names a `source` goes to that conversation's own thread instead)
  // Before the per-agent paths, which would read "search" as an agent's name. An agent really called that keeps its
  // bare GET /api/chat/search (no `q`).
  if (url.pathname === '/api/chat/search' && req.method === 'GET' && url.searchParams.has('q')) return searchHere(req, url, ctx, o)
  const chatMatch = url.pathname.match(/^\/api\/chat\/([^/]+)(?:\/(.*))?$/)
  if (chatMatch) {
    let botName: string
    try { botName = decodeURIComponent(chatMatch[1]!) } catch { return Response.json({ error: 'bad agent name encoding' }, { status: 400 }) }
    const rest = chatMatch[2] ?? ''
    const home = homeOf(o)
    // A member (a person's device): the gate has already held every path to the person's own agent, thread and files; this asks
    // the same question again, on the path this route reads, so a route-level mistake cannot widen it. No member reaches a
    // path the allowlist does not name (the `main` aliases among them).
    const person = ctx.scope === 'member' ? ctx.person : undefined
    if (ctx.scope === 'member' && (!person || !memberAllows({ personId: person.id, agents: person.agents }, req.method, url))) return memberDeniedResponse()
    const me = person ? { personId: person.id, agents: person.agents } : undefined
    // Not typed on this machine's dashboard: kept with the message (access/gate).
    const fromHost = ctx.via === 'host' ? ctx.host?.name : undefined
    // Who is typing: the device, the computer it came through, how it got in. From the request, never the body.
    const senderFor = async () => accessAt(o.seeyouraiHome).callerOf(req, ctx)
    // `<bot>@<host>`: proxied to that host's chat API (computers/peers).
    {
      let addr: ReturnType<typeof parseRemoteBot>
      try {
        addr = parseRemoteBot(botName)
      } catch (err) {
        return no(err instanceof RemoteAddressError ? err.message : String(err), 400)
      }
      if (addr) {
        // Another computer's Steward answers only its owner on that computer: not relayed from here.
        const listed = (await o.remote.fleet.list().catch(() => null))?.bots.find(b => b.bot === `${addr.bot}@${addr.host}`)
        if (listed?.maintainer) return no(MAINTAINER_ONLY_OWNER, 403)
        return o.remote.proxy.handle(req, url, addr, rest, req.method === 'POST' ? await senderFor() : undefined)
      }
    }
    try {
      const ref = await resolveBotRef(botName, { ...knownBots(o), seeyouraiHome: home })
      if (!ref) return Response.json({ error: `unknown agent '${botName}' (unknown bot)` }, { status: 404 })
      // The Steward: never a person's device and never another computer, whatever else lets them in.
      if (isMaintainerBot(home, ref.name) && hostClosedTo(ctx)) return no(MAINTAINER_ONLY_OWNER, 403)
      // Its allow list restarts and updates without asking: writing to it (messages, card answers, any POST/DELETE) needs No Terminal or above. Reading stays open to a Chat-only device.
      if (isMaintainerBot(home, ref.name) && req.method !== 'GET' && req.method !== 'HEAD' && ctx.scope && scopeBelow(ctx.scope, 'no-terminal')) return no(MAINTAINER_NEEDS_SCOPE, 403)
      // `perSource`: the "main" alias, where a message that names its source goes to that conversation's own thread.
      const sendInto = async (thread: string, perSource = false): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { text?: string; surface?: unknown; replyTo?: unknown; source?: unknown }
        const text = String(body.text ?? '')
        if (!text) return Response.json({ error: 'text required' }, { status: 400 })
        let source: MessageSource | undefined
        try { source = parseSource(body.source) } catch (err) {
          if (err instanceof SourceError) return Response.json({ error: err.message }, { status: 400 })
          throw err
        }
        // Where a message "came from" picks the thread it lands in (sourceThreadId): never for a member, who has their own threads.
        if (person && body.source !== undefined && body.source !== null) return no('a member cannot name a source', 400)
        if (source && perSource) thread = sourceThreadId(source)
        // An instance's thread types into a live process: a signed-in Full or Owner device on this computer, never a relayed call, and only on its own agent's thread.
        let instance: Awaited<ReturnType<InstanceService['get']>> = null
        if (INSTANCE_ID_RE.test(thread) && o.instances) {
          const refused = ctx.via === 'host' ? no('an instance takes typing only from a device signed in on this computer', 403) : requireFullDevice(ctx)
          if (refused) return refused
          instance = await o.instances.get(thread)
          if (!instance || instance.agent !== botName) return no('no such instance for this agent', 404)
        }
        // `/learn <rule>` and `/learn undo <c-id>`, typed by the signed-in owner on this computer: the daemon (not the model) makes the proposal and posts what will change; the agent is told it exists and not to edit its own files.
        let delivered = text
        if (thread === 'main' && !instance && !person && ctx.via !== 'host' && LEARN_RE.test(text) && isOwnerSession(ctx)) {
          const made = await learnFromChat(home, botName, text, o.botsDir, o.jobs ? o.jobs.exclusive : undefined, ownerSessionRefusal(ctx) === null)
          if (made) {
            await appendThreadLine(home, botName, thread, { direction: 'out', text: made.card, ts: new Date().toISOString(), id: randomBytes(4).toString('hex') } as ChatMessage)
            delivered = made.saved
              ? `[The owner typed /learn. The daemon saved it as a rule (${made.id}) and showed it on the dashboard: follow this rule from now on, keep working, do not edit your instruction files and do not propose it again. The owner can flag it on the Memory & learning tab if they change their mind.]\n\n${text}`
              : made.id !== 'none'
              ? `[The owner typed /learn. The daemon already made proposal ${made.id} and showed it on the dashboard: follow this rule for the rest of this session and keep working; it becomes permanent only if the owner accepts it later, so do not wait for that, do not edit your instruction files and do not propose it again.]\n\n${text}`
              : `[The owner typed /learn but the daemon could not make the proposal and told the owner why. Do not edit your instruction files directly and do not act on it.]\n\n${text}`
          }
        }
        const rec = await appendMessage(home, botName, thread, 'in', delivered, fromHost, parseSurface(body.surface), body.replyTo, await senderFor(), source)
        // A message in an instance's own thread goes to its pane; if it is not running the page is told.
        if (instance && o.instances) {
          const who = (await senderFor()).device ?? 'a signed-in device'
          const sent = await o.instances.say(thread, who, text, undefined, TYPED)
          return Response.json({ ok: true, id: rec.id, thread, ...(sent ? {} : { undelivered: 'the instance is not running' }) }, nostore)
        }
        return Response.json({ ok: true, id: rec.id, thread }, nostore)
      }

      // Share-to-bot: files plus an optional caption become ONE "in" message naming
      // each file by absolute path (see attachmentMessage() in chat.ts).
      const attachInto = async (thread: string): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        // Inferred: the ambient FormData is undici's, not assignable to lib.dom's.
        const form = await req.formData().catch(() => null)
        if (!form) {
          return Response.json({ error: 'expected multipart/form-data with a `file` part' }, { status: 400 })
        }
        const caption = String(form.get('text') ?? '')
        // Duck-typed: undici's File and lib.dom's File do not narrow each other.
        type UploadPart = { name: string; type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }
        const isUpload = (v: unknown): v is UploadPart =>
          typeof v === 'object' && v !== null && typeof (v as UploadPart).arrayBuffer === 'function'
        const parts = (form.getAll('file') as unknown[]).filter(isUpload)
        if (parts.length === 0) {
          return Response.json({ error: 'no `file` part in the upload' }, { status: 400 })
        }
        // A phone on a flaky link can retry a large upload forever; cap it so a
        // mis-share cannot fill the host's disk. 25MB covers any photo.
        const MAX_BYTES = 25 * 1024 * 1024
        const total = parts.reduce((n, f) => n + (f.size || 0), 0)
        if (total > MAX_BYTES) {
          return Response.json(
            { error: `upload is ${Math.round(total / 1048576)}MB; the limit is ${MAX_BYTES / 1048576}MB` },
            { status: 413 },
          )
        }
        // An instance's thread types into a live process: the same rule as sendInto (a signed-in Full or Owner device on this computer, its own agent's thread).
        let instance: Awaited<ReturnType<InstanceService['get']>> = null
        if (INSTANCE_ID_RE.test(thread) && o.instances) {
          const refused = ctx.via === 'host' ? no('an instance takes typing only from a device signed in on this computer', 403) : requireFullDevice(ctx)
          if (refused) return refused
          instance = await o.instances.get(thread)
          if (!instance || instance.agent !== botName) return no('no such instance for this agent', 404)
        }
        const saved: StoredAttachment[] = []
        const bytes: Uint8Array[] = []
        for (const f of parts) {
          bytes.push(new Uint8Array(await f.arrayBuffer()))
          saved.push(await saveAttachment(home, botName, thread, bytes.at(-1)!, { filename: f.name, contentType: f.type }))
        }
        const message = attachmentMessage(caption, saved)
        const rec = await appendMessage(home, botName, thread, 'in', message, fromHost, parseSurface(form.get('surface')), form.get('replyTo'), await senderFor())
        // A local clone is told the saved paths in its message; one on a worker gets the caption and the bytes, and the worker saves them in its job's folder.
        if (instance && o.instances) {
          const who = (await senderFor()).device ?? 'a signed-in device'
          const sent = instance.remote
            ? await o.instances.say(thread, who, caption, saved.map((a, i) => ({ name: a.name, type: a.contentType, bytes: bytes[i]! })), TYPED)
            : await o.instances.say(thread, who, message, undefined, TYPED)
          return Response.json({ ok: true, id: rec.id, thread, attachments: saved.map(a => ({ id: a.id, name: a.name, size: a.size, contentType: a.contentType })), ...(sent ? {} : { undelivered: 'the instance is not running' }) }, nostore)
        }
        return Response.json(
          { ok: true, id: rec.id, thread, attachments: saved.map(a => ({ id: a.id, name: a.name, size: a.size, contentType: a.contentType })) },
          nostore,
        )
      }

      // A human's reaction ({ target, emoji, remove? }), appended as one line (appendReaction() in chat.ts).
      const reactInto = async (thread: string): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { target?: unknown; emoji?: unknown; remove?: unknown }
        if (body.remove !== undefined && typeof body.remove !== 'boolean') {
          return Response.json({ error: 'remove must be true or false' }, { status: 400 })
        }
        // A clone's thread is typed into a live process, so a reaction there takes the same rules as a message (a signed-in Full or Owner device on this computer, its own agent's clone).
        let instance: Awaited<ReturnType<InstanceService['get']>> = null
        if (INSTANCE_ID_RE.test(thread) && o.instances) {
          const refused = ctx.via === 'host' ? no('an instance takes typing only from a device signed in on this computer', 403) : requireFullDevice(ctx)
          if (refused) return refused
          instance = await o.instances.get(thread)
          if (!instance || instance.agent !== botName) return no('no such instance for this agent', 404)
        }
        try {
          const r = await appendReaction(home, botName, thread, {
            target: String(body.target ?? ''),
            emoji: String(body.emoji ?? ''),
            by: 'human',
            remove: body.remove as boolean | undefined,
            fromHost,
            sender: await senderFor(),
          })
          // The main agent hears a reaction from its web channel; a clone has none, so the reaction (put on, not taken off) is typed to it like a message.
          if (instance && o.instances && r.on) {
            const target = (await readThread(home, botName, thread)).find(m => m.id === r.target)
            if (target) {
              const who = (await senderFor()).device ?? 'a signed-in device'
              const sent = await o.instances.say(thread, who, reactionNote(r.emoji, target), undefined, TYPED)
              return Response.json({ ok: true, thread, ...r, ...(sent ? {} : { undelivered: 'the instance is not running' }) }, nostore)
            }
          }
          return Response.json({ ok: true, thread, ...r }, nostore)
        } catch (err) {
          if (err instanceof ReactionError) return Response.json({ error: err.message }, { status: err.status })
          throw err
        }
      }

      // Edit one of the person's own messages ({ id, text }).
      const editInto = async (thread: string): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { id?: unknown; text?: unknown }
        try {
          const r = await editMessage(home, botName, thread, { id: String(body.id ?? ''), text: String(body.text ?? ''), fromHost, ...(person ? { personId: person.id } : {}) })
          return Response.json({ ok: true, thread, ...r }, nostore)
        } catch (err) {
          if (err instanceof ReactionError) return Response.json({ error: err.message }, { status: err.status })
          throw err
        }
      }

      // Delete (tombstone) one of the person's own messages ({ id }).
      const deleteInto = async (thread: string): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { id?: unknown }
        try {
          const r = await deleteMessage(home, botName, thread, { id: String(body.id ?? ''), fromHost, ...(person ? { personId: person.id } : {}) })
          return Response.json({ ok: true, thread, ...r }, nostore)
        } catch (err) {
          if (err instanceof ReactionError) return Response.json({ error: err.message }, { status: err.status })
          throw err
        }
      }

      // A tap on a decision card ({ card, choice }): the person's answer, appended once (answerCard() in chat.ts).
      const answerInto = async (thread: string): Promise<Response> => {
        if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
        const body = (await req.json().catch(() => ({}))) as { card?: unknown; choice?: unknown; surface?: unknown }
        try {
          // A Steward's proposed settings change: applied on Yes, by the dashboard, for whoever may change Settings (maintainer-proposals.ts).
          const proposed = isMaintainerBot(home, botName) ? await proposalCard(home, botName, thread, body.card) : null
          if (proposed) {
            const refused = proposalAnswerRefusal(ctx)
            if (refused) return refused
            const sender = await senderFor()
            let id = ''
            const settled = await settleProposal(home, botName, thread, proposed, body.choice, async () => {
              id = (await answerCard(home, botName, thread, { card: body.card, choice: body.choice, fromHost, surface: parseSurface(body.surface), sender })).id
            })
            // What the daemon did (the cleanup's size, the restart, an undo) is said in the thread, as the Steward's own line.
            if (settled.report) await appendThreadLine(home, botName, thread, { direction: 'out', text: settled.report, ts: new Date().toISOString(), id: randomBytes(4).toString('hex') } satisfies ChatMessage)
            return Response.json({ ok: true, id, thread, applied: settled.applied, proposal: settled.proposal.id, ...(settled.undone ? { undone: true } : {}) }, nostore)
          }
          // A tap in a clone's thread is typed into it like a message, under the same rules (a Full or Owner device on this computer, its own agent's clone).
          if (INSTANCE_ID_RE.test(thread) && o.instances) {
            const refused = ctx.via === 'host' ? no('an instance takes typing only from a device signed in on this computer', 403) : requireFullDevice(ctx)
            if (refused) return refused
            const instance = await o.instances.get(thread)
            if (!instance || instance.agent !== botName) return no('no such instance for this agent', 404)
            const sender = await senderFor()
            const rec = await answerCard(home, botName, thread, { card: body.card, choice: body.choice, fromHost, surface: parseSurface(body.surface), sender })
            const sent = await o.instances.say(thread, sender.device ?? 'a signed-in device', rec.text, undefined, TYPED)
            return Response.json({ ok: true, id: rec.id, thread, ...(sent ? {} : { undelivered: 'the instance is not running' }) }, nostore)
          }
          const rec = await answerCard(home, botName, thread, { card: body.card, choice: body.choice, fromHost, surface: parseSurface(body.surface), sender: await senderFor() })
          return Response.json({ ok: true, id: rec.id, thread }, nostore)
        } catch (err) {
          if (err instanceof ReactionError || err instanceof ProposalError) return Response.json({ error: err.message }, { status: err.status })
          throw err
        }
      }

      if (rest === 'threads') {
        if (req.method === 'POST') {
          const body = (await req.json().catch(() => ({}))) as { id?: string }
          if (me) {
            // A person's thread: the one the server makes (their id and 8 hex), or one they name that is theirs.
            if (body.id !== undefined && body.id !== null && (typeof body.id !== 'string' || !threadOk(me, encodeURIComponent(body.id)))) return no('that is not one of your threads', 400)
            return Response.json(await createThread(home, botName, typeof body.id === 'string' ? body.id : `${me.personId}-${randomBytes(4).toString('hex')}`), nostore)
          }
          return Response.json(await createThread(home, botName, body.id), nostore)
        }
        const all = await listThreads(home, botName)
        return Response.json({ bot: botName, threads: me ? all.filter(t => threadOk(me, encodeURIComponent(t.id))) : all }, nostore)
      }
      if (rest === 'search') {
        if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
        try {
          // Only threads this reader could open from the list: a person's own, for a member.
          const found = await searchAllThreads(home, botName, {
            q: url.searchParams.get('q') ?? '', limit: Number(url.searchParams.get('limit')) || undefined,
            cursor: url.searchParams.get('cursor') ?? undefined,
            allow: me ? t => threadOk(me, encodeURIComponent(t)) : undefined,
          })
          return Response.json({ bot: botName, ...found }, nostore)
        } catch (err) {
          if (err instanceof SearchCursorError) return Response.json({ error: 'bad cursor' }, { status: 400 })
          throw err
        }
      }
      const aMatch = rest.match(/^attachments\/(.+)$/)
      if (aMatch) {
        if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
        const id = decodeURIComponent(aMatch[1]!)
        if (me && !fileOk(me, aMatch[1]!)) return memberDeniedResponse()
        const abs = attachmentPath(home, botName, id)
        if (!abs) return Response.json({ error: 'bad attachment id' }, { status: 400 })
        if (url.search === `?${HTML_ATTACHMENT_QUERY}`) {
          // The proxy checks the browser request and sends a daemon call without Fetch Metadata.
          // With sign-in off (or in watch mode), the gate admits peers by their tailnet connection.
          const peerCall = (ctx.via === 'host' || (ctx.via === 'perimeter' && isTailnet(normalizeIp(ctx.peerIp)))) && isHostCall(req)
          if (!peerCall && !isHtmlAttachmentFrame(req.headers)) return no('open this HTML attachment in the dashboard viewer', 400)
          return htmlAttachmentResponse(home, botName, abs, id)
        }
        return attachmentResponse(abs, req.headers.get('range'), url.searchParams.get('name'))
      }

      const tMatch = rest.match(/^threads\/([^/]+)(?:\/(send|attach|react|edit|delete|answer|search))?$/)
      if (tMatch) {
        const tid = decodeURIComponent(tMatch[1]!)
        if (me && !threadOk(me, tMatch[1]!)) return memberDeniedResponse()
        if (tMatch[2] === 'send') return sendInto(tid)
        if (tMatch[2] === 'attach') return attachInto(tid)
        if (tMatch[2] === 'react') return reactInto(tid)
        if (tMatch[2] === 'edit') return editInto(tid)
        if (tMatch[2] === 'delete') return deleteInto(tid)
        if (tMatch[2] === 'answer') return answerInto(tid)
        if (tMatch[2] === 'search') {
          if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
          const found = await searchThread(home, botName, tid, {
            q: url.searchParams.get('q') ?? '', limit: Number(url.searchParams.get('limit')) || undefined,
          })
          return Response.json({ bot: botName, thread: tid, ...found }, nostore)
        }
        // ?after=<id>&waitMs=<n> holds the read open until the bot answers that message
        // (see waitForReply() in chat.ts).
        const after = url.searchParams.get('after') ?? undefined
        const waitMs = Number(url.searchParams.get('waitMs')) || 0
        // ?before=<id>&limit=<n> reads one page (readThreadPage) and adds `hasMore`; without
        // either, the answer is what it always was: the newest 500, no `hasMore`.
        const before = url.searchParams.get('before') ?? undefined
        const limit = Number(url.searchParams.get('limit')) || undefined
        // ?cursor=<opaque> (from the page before) reads from where that page ended; `before` is kept for clients that have no cursor.
        const cursor = url.searchParams.get('cursor') ?? undefined
        if (!(after && waitMs > 0) && (before !== undefined || limit !== undefined || cursor !== undefined)) {
          const page = await readThreadPage(home, botName, tid, { before, cursor, limit })
          return Response.json({ bot: botName, thread: tid, ...page }, nostore)
        }
        const messages = after && waitMs > 0
          ? await waitForReply(home, botName, tid, { after, waitMs })
          : await readThread(home, botName, tid)
        return Response.json({ bot: botName, thread: tid, messages }, nostore)
      }
      if (rest === 'send') return sendInto('main', true)
      if (rest === '') {
        return Response.json({ bot: botName, thread: 'main', messages: await readThread(home, botName, 'main') }, nostore)
      }
      return Response.json({ error: `unknown chat path '${rest}'` }, { status: 404 })
    } catch (err) {
      return failed(err)
    }
  }
  return null
}
