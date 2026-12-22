// Mail, and how hosts find each other: every mailbox message and a peer delivering
// one, the operator's inbox, the mail graph and a send from the Mail tab; this
// daemon describing itself, and the peers it has found.

import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { botRoster, type RosterOpts } from '../agents/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { readStartedFrom } from '../session/index.ts'
import { parseBotAddress } from './address.ts'
import { bhNetworkInfo, shortHostName } from '../lib/system/system-info.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { computerIdOf } from '../lib/system/computer-id.ts'
import {
  gatherMail,
  MAIL_WINDOW_MS,
  ingestRemoteRecord,
  isRegisteredSender,
  MailValidationError,
  markOperatorRead,
  OPERATOR_MAILBOX,
  operatorConversation,
  operatorThreads,
  readOutbound,
  recordOutbound,
  registerMailbox,
  letterOf,
  routeMessage,
} from './store.ts'
import { gatherMailGraph } from './graph.ts'
import type { RemoteServices } from '../computers/index.ts'
import { failed, homeOf, knownBots } from '../commands/route-kit.ts'
import { hiddenFrom, rosterFor } from '../host/index.ts'
import { authDir, createHostVerifier, fromThisComputer, type HostVerifier, isDirectLocal, isLoopback, judgeMailSender, type MailSender, recordRefusedMail, refusedMail, requireFull, type RouteCtx, type Tailnet } from '../access/index.ts'
import { nostore } from '../lib/core/refusal.ts'
import { callerIsJob } from '../workers/job-caller.ts'
import { mailTrustedComputers, mailTrustedComputersWith, runMailTrustMigration } from '../migrations/004-mail-trusted-computers.ts'

export interface MailOpts {
  port: number
  /** Port other computers' daemons are probed on (remote-services.ts). */
  peerPort?: number
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  /** Harness version, surfaced on /api/identity so peers can compare builds. */
  version?: string
  /** This computer's https dashboard address (a cached value, never worked out per request). */
  ownUrl?: () => string | null
  /** The computers known here (remote-services.ts), for /api/peers. */
  remote: Pick<RemoteServices, 'computers'>
  /** Which other computer an address is (access/host-credential); the daemon shares its own. Default asks the local Tailscale. */
  verifyHost?: HostVerifier
  /** Kept for the default verifier only. */
  tailnet?: Tailnet
  /** The one-time mail-trust migration, retried before refusing while it has not run (tests pass a fake). */
  mailTrustMigration?: () => Promise<void>
  /** Is this request made from inside a job (workers/job-caller.ts)? Tests pass a fake. */
  fromJob?: (req: Request) => Promise<boolean>
}

let defaultVerifier: HostVerifier | null = null
const MIGRATION_RETRY_MS = 5 * 60 * 1000
const migrationTriedAt = new Map<string, number>()

/** The migration that keeps an existing fleet trusted (migrations/004), retried here when it has not run yet (Tailscale was down at start). */
async function migrateOnce(home: string, o: MailOpts): Promise<void> {
  const now = Date.now()
  if (now - (migrationTriedAt.get(home) ?? -Infinity) < MIGRATION_RETRY_MS) return
  migrationTriedAt.set(home, now)
  try {
    if (o.mailTrustMigration) return await o.mailTrustMigration()
    const [r] = await runMailTrustMigration(home, o.version ?? 'unknown', o.tailnet ? mailTrustedComputersWith(o.tailnet, () => true) : mailTrustedComputers)
    if (r) console.error(`mail: ${r.id} ${r.status}${r.error ? `: ${r.error}` : ''}${r.lines.length ? ` (${r.lines.join('; ')})` : ''}`)
  } catch (e) {
    console.error(`mail: could not run the mail-trust migration: ${e instanceof Error ? e.message : String(e)}`)
  }
}

async function judgeSender(home: string, o: MailOpts, ip: string): Promise<MailSender> {
  const verifyHost = o.verifyHost ?? (defaultVerifier ??= createHostVerifier(o.tailnet))
  const judge = async () => judgeMailSender(ip, { verifyHost, authDirPath: authDir(home), here: await shortHostName().catch(() => undefined) })
  const first = await judge()
  if (first.ok) return first
  // Not trusted (yet): if the one-time migration has not run, run it and look again, so an update never drops a fleet's mail.
  await migrateOnce(home, o)
  return judge()
}

/** Refused: said to the sender, written to the log (not every time), and counted for the owner (Computers page). */
async function refuse(home: string, req: Request, ip: string | undefined, s: Extract<MailSender, { ok: false }>): Promise<Response> {
  const body = (await req.clone().json().catch(() => null)) as { to?: unknown } | null
  const to = typeof body?.to === 'string' ? body.to : '?'
  const say = await recordRefusedMail(home, { ...(s.name ? { name: s.name } : {}), ip: ip ?? '', ...(s.nodeId ? { nodeId: s.nodeId } : {}), to }).catch(() => true)
  if (say) console.error(`mail: REFUSED mail for ${to.replace(/[^\x21-\x7e]/g, '?').slice(0, 80)} from ${s.name ? `'${s.name}' ` : ''}${ip || '<no address>'}: not a computer this one trusts (seeyourai auth hosts add <name> lets one in)`)
  return Response.json({ error: s.error, reason: 'mail-untrusted-computer' }, { status: 403, ...nostore })
}

export async function mailRoutes(req: Request, url: URL, ctx: RouteCtx, o: MailOpts): Promise<Response | null> {
  const running = { ...knownBots(o), ...rosterFor(ctx, homeOf(o)), hasSession: o.hasSession }
  // Every file-mailbox message, pending (in an inbox) or processed (in seen).
  if (url.pathname === '/api/mail') {
    const home = homeOf(o)
    // POST: a peer delivering a cross-machine mail message into our inbox. Taken only from a
    // computer this one trusts (access/mail-trust), named by the connection, never by the payload:
    // ingestRemoteRecord re-stamps `from` as <bot>@<host> and rejects a contradicting claim.
    if (req.method === 'POST') {
      try {
        const peerIp = ctx.peerIp
        const direct = isDirectLocal(req, peerIp)
        let originHost: string | undefined
        let originAliases: string[] = []
        let unverified = false
        if (ctx.via === 'host' && ctx.host) {
          // Sign-in required: the gate already checked the list (and the workers) and named it.
          originHost = ctx.host.name
          originAliases = ctx.host.aliases
        } else if (direct || ctx.via === 'loopback') {
          // A program on this computer: unchanged. With sign-in required it is nobody in particular.
          unverified = ctx.signIn === true
        } else {
          // Everyone else: the connection must be a computer this one trusts. With sign-in required that
          // is only a listed host (above), so a browser's session or a proxy here is refused too.
          const sender: MailSender = ctx.signIn === true || !peerIp || isLoopback(peerIp)
            ? { ok: false, error: 'mail refused: this computer takes mail only from the computers it trusts, called directly (not through a proxy or a browser session)' }
            : await judgeSender(home, o, peerIp)
          if (!sender.ok) return await refuse(home, req, peerIp, sender)
          originHost = sender.name
          originAliases = sender.aliases
        }
        const stored = await ingestRemoteRecord(home, await req.json().catch(() => null), {
          botsDir: o.botsDir,
          originHost,
          originAliases,
          unverified,
        })
        return Response.json({ ok: true, delivered: stored }, nostore)
      } catch (err) {
        const status = err instanceof MailValidationError ? 400 : 500
        return failed(err, status)
      }
    }
    try {
      return Response.json(await gatherMail(home, { hidden: hiddenFrom(ctx, home) }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // The operator's inbox, read from claude_dispatch's mailbox. No ?bot: a summary
  // per peer. ?bot=<name>: that conversation. GET never marks anything read; the UI
  // POSTs {bot} when the operator opens it, so "seen" means a human looked.
  if (url.pathname === '/api/inbox') {
    const home = homeOf(o)
    const me = (url.searchParams.get('me') || 'claude_dispatch').trim()
    const bot = url.searchParams.get('bot')?.trim()
    if (req.method === 'POST') {
      try {
        const body = (await req.json().catch(() => null)) as { bot?: string; me?: string } | null
        const markBot = String(body?.bot ?? '').trim()
        if (!markBot) return Response.json({ error: 'agent required' }, { status: 400 })
        const markMe = String(body?.me ?? me).trim()
        const moved = await markOperatorRead(home, markMe, markBot)
        return Response.json({ ok: true, moved }, nostore)
      } catch (err) {
        return failed(err)
      }
    }
    try {
      const hidden = hiddenFrom(ctx, home)
      const snap = await gatherMail(home, { limit: 0, windowMs: MAIL_WINDOW_MS, hidden }) // the last two weeks, not the whole history
      // Merge the local outbox so cross-host sends still show. Mailbox records come
      // first in the dedupe, so a same-host send keeps its real pending/seen state.
      const sent = (await readOutbound(home, me)).filter(m => !letterOf(m, hidden))
      const seen = new Set(snap.messages.map(m => m.id))
      const merged = [...snap.messages, ...sent.filter(m => !seen.has(m.id))]
      if (bot) {
        // Bot-authored text may hold a pasted secret: mask credential values first.
        const messages = operatorConversation(merged, me, bot).map(m => ({
          ...m, text: maskSecrets(m.text), subject: maskSecrets(m.subject),
        }))
        return Response.json({ me, bot, messages }, nostore)
      }
      return Response.json(
        { me, threads: operatorThreads(merged, me) },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  // This daemon describing itself; peers read it for discovery.
  if (url.pathname === '/api/identity') {
    try {
      const [net, known] = await Promise.all([bhNetworkInfo(), botRoster(running)])
      return Response.json(
        {
          service: 'seeyourai',
          version: o.version ?? 'unknown',
          os: process.platform,
          computerId: computerIdOf(homeOf(o)),
          hostname: net.hostname,
          lanIp: net.lanIp,
          tailscaleIp: net.tailscaleIp,
          port: o.port,
          ...(o.ownUrl?.() ? { url: o.ownUrl() } : {}),
          bots: known.map(b => {
            // The version it started from and its kind, for another computer's flag. Never the path.
            const started = readStartedFrom(join(b.dir, '.watchdog'))
            return { name: b.name, status: b.running ? 'RUNNING' : 'stopped', ...(started ? { startedVersion: started.version, startedKind: started.kind } : {}) }
          }),
        },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  if (url.pathname === '/api/peers') {
    try {
      // `mailRefused`: computers whose mail was refused here lately (access/mail-trust), for the Computers page.
      const home = homeOf(o)
      const mailRefused = await refusedMail(home, authDir(home)).catch(() => [])
      return Response.json({ ...(await o.remote.computers.get()), ...(mailRefused.length ? { mailRefused } : {}) }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // A remembered computer, by {name}: forget one retired for good (it is listed again if it
  // ever answers), or hide one this dashboard leaves alone until it is un-hidden. Full access only.
  const computerAction = url.pathname === '/api/peers/forget' ? 'forget' : url.pathname === '/api/peers/hide' ? 'hide' : url.pathname === '/api/peers/unhide' ? 'unhide' : null
  if (computerAction) {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const refused = requireFull(ctx.access)
    if (refused) return refused
    const name = String(((await req.json().catch(() => null)) as { name?: unknown } | null)?.name ?? '').trim()
    if (!name) return Response.json({ error: 'name required' }, { status: 400 })
    const unknown = () => Response.json({ error: `no computer called ${name} is remembered` }, { status: 404 })
    try {
      if (computerAction === 'forget') {
        const r = await o.remote.computers.forget(name)
        if (r === 'online') return Response.json({ error: `${name} is online right now, so it would be remembered again at once (hide it instead)` }, { status: 409 })
        if (r === 'unknown') return unknown()
        return Response.json({ ok: true, forgotten: name }, nostore)
      }
      const hidden = computerAction === 'hide'
      if ((await o.remote.computers.setHidden(name, hidden)) === 'unknown') return unknown()
      return Response.json({ ok: true, name, hidden }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  if (url.pathname === '/api/mailgraph') {
    try {
      return Response.json(await gatherMailGraph(homeOf(o), hiddenFrom(ctx, homeOf(o))), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  if (url.pathname === '/api/mailgraph/send') {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    try {
      const home = homeOf(o)
      const body = (await req.json().catch(() => ({}))) as {
        to?: string; text?: string; body?: string; subject?: string; from?: string
        conversation_id?: string; hops?: number; in_reply_to?: string
      }
      const to = String(body.to ?? '').trim()
      const messageBody = String(body.body ?? body.text ?? '')
      if (!to || !messageBody) return Response.json({ error: 'to + body required' }, { status: 400 })
      const subject = String(body.subject ?? '')
      const conversationId = String(body.conversation_id ?? '').trim() || undefined
      // Keep the conversation's reply depth from the in-session channel so the loop
      // ceiling survives the host boundary.
      const hops = typeof body.hops === 'number' && body.hops > 0 ? body.hops : undefined
      const inReplyTo = String(body.in_reply_to ?? '').trim() || undefined
      const from = String(body.from ?? 'dashboard').trim() || 'dashboard'
      // Sign-in proves the operator, never a bot: only a program on this machine
      // may send as one (and any program of this user could write the mail anyway).
      if (ctx.signIn && ctx.via !== 'loopback' && from !== 'dashboard' && from !== OPERATOR_MAILBOX) {
        return Response.json({ error: `only this machine may send as "${from.slice(0, 64)}"; a signed-in browser sends as "dashboard"` }, { status: 403 })
      }
      // An instance's address is typed into a live process: only a program on this machine may write to it, whoever is
      // signed in. With sign-in off that is a direct loopback call (route-kit fromThisComputer), never the network.
      if (/\+i-[a-f0-9]{8}(@.*)?$/.test(to) && !fromThisComputer(ctx)) {
        return Response.json({ error: 'an instance takes mail only from this machine' }, { status: 403 })
      }
      // ...and not from a job running here: a job does not drive a live copy of the agent. Traced by the calling process
      // (fails closed while a job runs and the caller cannot be traced), like the job routes.
      if (/\+i-[a-f0-9]{8}(@.*)?$/.test(to) && await (o.fromJob ?? (r => callerIsJob(r, home)))(req)) {
        return Response.json({ error: 'a job cannot write to an instance', reason: 'from-job' }, { status: 403 })
      }
      // The Mail tab's own mailbox: nobody has made it yet on a fresh install.
      if (from === OPERATOR_MAILBOX) await registerMailbox(home, from)
      if (!isRegisteredSender(home, botsDirOf(home), from)) {
        return Response.json({ error: `unregistered sender "${from}" — must be a declared agent, mail participant, or "dashboard"` }, { status: 400 })
      }
      const addr = parseBotAddress(to)
      // The mail channel refuses to deliver to a name with no mailbox, so make the
      // sender a real peer or replies to it are dropped.
      await mkdir(join(home, 'mail', from, 'inbox'), { recursive: true })
      await mkdir(join(home, 'mail', from, 'seen'), { recursive: true })
      // A cross-host send's `from` is stamped `<bot>@<host>` so the remote bot can reply home.
      const originHost = addr.host ? await shortHostName() : undefined
      const res = await routeMessage(home, botsDirOf(home), addr, messageBody, {
        from,
        conversationId,
        port: o.port,
        originHost,
        subject,
        hops,
        inReplyTo,
      })
      // Record the send in the local outbox; a cross-host send's only other copy is on the remote host.
      await recordOutbound(home, {
        from,
        to: addr.host ? `${addr.bot}@${addr.host}` : (res.to ?? addr.bot),
        text: messageBody,
        subject,
        id: res.id,
        ts: new Date().toISOString(),
        conversation_id: res.conversationId,
        remote: res.remote,
      }).catch(() => {}) // recording must never fail the send
      return Response.json({ ok: true, ...res }, nostore)
    } catch (err) {
      return failed(err, 400)
    }
  }
  return null
}
