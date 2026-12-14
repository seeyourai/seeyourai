// The agent's change queue over the dashboard's own API (lib/jobs/brain-changes.ts):
//
//   GET  /api/brain-changes?bot=<agent>[&state=queued]    the queue, without the content
//   GET  /api/brain-changes/<c-id>?bot=<agent>            one change, with its content
//   POST /api/brain-changes/<c-id>/accept {bot, force?}   write it (one path), never commit
//   POST /api/brain-changes/<c-id>/decline {bot, reason}  say no; the job is told
//   POST /api/brain-changes/<c-id>/promote {bot}          OWNER'S signed-in session only: a QUARANTINED change (outside input) into the brain, stamped
//   POST /api/brain-changes/<c-id>/drop {bot}             a quarantined change: delete its text
//   GET  /api/brain-changes/held?bot=<agent>             the owner's session: the held (quarantined) changes, metadata only (canRead says if sign-in is on)
//   GET  /api/brain-changes/held?bot=<agent>&id=<c-id>   the signed-in OWNER's session only: that one held text
//   (list with ?state=quarantined; drop is the agent's or the owner's, like decline)
//
// Who may: the owner's signed-in session, or the agent itself at this computer (`bot`, self-declared like `job answer`: it
// stops mistakes, not a hostile local caller). "At this computer" is the gate's loopback with sign-in on, and a direct
// loopback call with sign-in off (route-kit fromThisComputer): a fresh install with no PIN yet works the same, while a
// LAN, tailnet or proxied caller is refused either way. A job is refused before it gets here (job-routes.ts traces the
// calling process on writes); an instance is refused at accept and decline (traced to its pane, lib/jobs/job-caller.ts).
// That trace stops MISTAKES (a copy that reaches for `brain changes accept`), not a hostile instance: it runs as the same
// user, so it can start a process outside its own tree (`tmux run-shell`, setsid or a double fork reparented to launchd)
// or type into the agent's own pane with `tmux send-keys`, and then it is the agent as far as this route can tell.
// `force` (accept a stale change) is the owner's session only.

import { botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { partOf, queueNotice, whoOf } from '../lib/jobs/brain-notice.ts'
import { dropChange, promoteChange } from '../lib/jobs/quarantine.ts'
import { acceptChange, targetOf, CHANGE_ID_RE, declineChange, listChanges, readChange, type ChangeRecord, type Git } from '../lib/jobs/brain-changes.ts'
import { messageBot, registerMailbox } from './mail.ts'
import type { JobService } from '../lib/jobs/job-files.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { heldStats } from '../lib/jobs/held-text.ts'
import { callerIsInstance } from '../lib/jobs/job-caller.ts'
import { fromThisComputer, homeOf, knownBots, no, nostore, ownerSessionRefusal, requireOwnerSession, isOwnerSession, type RouteCtx } from './route-kit.ts'

/** Why promote is refused to anyone but the owner's signed-in dashboard session. */
export const PROMOTE_OWNER_ONLY = 'only the owner, signed in, can promote held memory into the brain, and only from the dashboard (Held for you): look at it with `brain changes show`. The agent may drop it.'

export interface BrainChangeOpts {
  botsDir?: string
  seeyouraiHome?: string
  jobs: JobService
  now?: () => number
  brainGit?: Git
  log?: (line: string) => void
  /** Is this request made from inside an instance (lib/jobs/job-caller.ts)? Tests pass a fake. */
  fromInstance?: (req: Request) => Promise<boolean>
}

/** Mail the proposing instance (its address comes from the record's source, `instance:<id>`) what the agent decided. */
async function tellInstance(home: string, botsDir: string | undefined, agent: string, rec: ChangeRecord, text: string): Promise<void> {
  const m = /^instance:(i-[a-f0-9]{8})$/.exec(rec.source)
  if (!m) return
  const address = `${agent}+${m[1]}`
  try {
    await registerMailbox(home, address)
    await messageBot(home, botsDir ?? botsDirOf(home), address, text, { from: agent, subject: `Change ${rec.id} ${rec.state}`, conversationId: m[1]! })
  } catch { /* the instance may be gone; the record keeps the decision */ }
}

export const isBrainChangePath = (p: string): boolean => p === '/api/brain-changes' || p.startsWith('/api/brain-changes/')

const AGENT = /^[A-Za-z0-9._-]{1,64}$/

const view = (r: ChangeRecord, withContent: boolean) => ({ ...r, ...(withContent ? {} : { content: undefined, bytes: Buffer.byteLength(r.content) }) })

export async function brainChangeRoutes(req: Request, url: URL, ctx: RouteCtx, o: BrainChangeOpts): Promise<Response> {
  const m = /^\/api\/brain-changes(?:\/([^/]+)(?:\/(accept|decline|promote|drop))?)?$/.exec(url.pathname)
  if (!m) return no('not found', 404)
  const [, id, verb] = m
  const post = req.method === 'POST'
  if (verb ? !post : req.method !== 'GET') return no(verb ? 'POST only' : 'GET only', 405)
  const b = post ? ((await req.json().catch(() => null)) as Record<string, unknown> | null) ?? {} : {}
  const named = String(post ? (b.bot ?? '') : (url.searchParams.get('bot') ?? ''))
  if (!AGENT.test(named)) return no('which agent? send bot', 400)
  const owner = ownerSessionRefusal(ctx) === null
  // The agent's own hand or the owner's; `bot` names the agent whose queue it is, so the two are the same name here.
  const ref = await resolveBotRef(named, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return no(`no agent called '${named}' on this computer; add one with: seeyourai agent add`, 404)
  if (id === 'held') {
    // Held memory is untrusted and the agent is the party an injection aims at, so the dashboard reads it with the OWNER's
    // session, never fromThisComputer. The LIST is metadata only (no text): the owner whose sign-in is off still sees that
    // something is held and cannot read or keep it. The TEXT of one item (?id=) needs the signed-in owner session.
    if (req.method !== 'GET') return no('GET only', 405)
    const signedIn = ownerSessionRefusal(ctx) === null
    const want = url.searchParams.get('id')
    if (want !== null) {
      const refused = requireOwnerSession(ctx)
      if (refused) return refused
      if (!CHANGE_ID_RE.test(want)) return no('not a change id (c-xxxxxxxx)', 400)
      const one = await readChange(homeOf(o), ref.name, want)
      if (!one || one.state !== 'quarantined') return no(`nothing held as ${want} for ${ref.name}`, 404)
      return Response.json({ id: one.id, content: one.content }, nostore)
    }
    if (!signedIn && !isOwnerSession(ctx)) return requireOwnerSession(ctx)!
    const held = (await listChanges(homeOf(o), ref.name, (o.now ?? Date.now)())).filter(r => r.state === 'quarantined')
    return Response.json({ agent: ref.name, canRead: signedIn, held: held.map(r => ({ id: r.id, kind: r.kind, name: r.name, op: r.op, source: r.source, outside: r.outside ?? null, createdAt: r.createdAt, ...heldStats(r.content) })) }, nostore)
  }
  if (!owner && !fromThisComputer(ctx)) return no('only the agent on this computer or the owner signed in may do this', 403)
  const home = homeOf(o)
  const now = (o.now ?? Date.now)()
  if (!id) {
    const state = url.searchParams.get('state')
    const all = (await listChanges(home, ref.name, now)).filter(r => !state || r.state === state)
    return Response.json({ agent: ref.name, changes: all.map(r => view(r, false)) }, nostore)
  }
  if (!CHANGE_ID_RE.test(id)) return no('not a change id (c-xxxxxxxx)', 400)
  if (!verb) {
    const one = await readChange(home, ref.name, id)
    return one ? Response.json({ change: one }, nostore) : no(`no change ${id} for ${ref.name}`, 404)
  }
  const log = o.log ?? ((l: string) => console.error(l))
  // An instance is a copy told not to write the brain: it neither takes nor turns down a change to it (a guard against
  // mistakes, not a boundary: see the top of this file).
  if (!owner && await (o.fromInstance ?? (r => callerIsInstance(r, home, { log })))(req)) {
    log(`daemon: brain change ${id} ${verb} refused: from inside an instance (or a caller that could not be traced while one runs)`)
    return no('an instance cannot accept or decline the agent\'s brain changes: the agent does', 403, { reason: 'from-instance' })
  }
  if (verb === 'accept') {
    if (b.force === true && !owner) return no('--force is the owner\'s: sign in as the owner to take a stale change', 403)
    // One at a time with everything else the job service does, re-reading the record inside: a second accept sees the first.
    const r = await o.jobs.exclusive(async () => {
      const rec = await readChange(home, ref.name, id)
      return rec ? acceptChange(rec, { home, agentDir: ref.dir, force: b.force === true, now: () => now, ...(o.brainGit ? { git: o.brainGit } : {}) }) : null
    })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status, r.rec.state === 'stale' ? { reason: 'stale' } : undefined)
    const pp = partOf(targetOf(r.rec).rel)
    if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now })
    await tellInstance(home, o.botsDir, ref.name, r.rec, `${ref.name} accepted your proposed ${r.rec.kind} '${r.rec.name}' (${r.rec.id}).`)
    log(`daemon: brain change ${r.rec.id} accepted for ${ref.name} (${r.rec.source}): ${r.path}`)
    return Response.json({ change: view(r.rec, false), path: r.path }, nostore)
  }
  if (verb === 'promote' || verb === 'drop') {
    // Promote is the owner's signed-in session only: the agent may have read the held text (it is the party an injection aims
    // at) and its name is self-declared. The agent may drop.
    if (verb === 'promote') {
      // A browser always sends Origin on a POST, and it must be one of our own pages (as permission-routes.ts does).
      // The command line sends no Origin, so it lands here: say the real reason.
      if (req.headers.get('origin') === null) return no(PROMOTE_OWNER_ONLY, 403, { reason: 'owner-only' })
      if (!isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
      const site = req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin') return no('not from this dashboard', 403)
    }
    if (verb === 'promote' && !owner) return no(PROMOTE_OWNER_ONLY, 403, { reason: 'owner-only' })
    const r = await o.jobs.exclusive(async () => {
      const rec = await readChange(home, ref.name, id)
      if (!rec) return null
      return verb === 'promote'
        ? promoteChange(rec, { home, agentDir: ref.dir, now: () => now, ...(o.brainGit ? { git: o.brainGit } : {}) })
        : dropChange(rec, { home, now })
    })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status)
    if (verb === 'promote' && r.rec.state === 'accepted') { const pp = partOf(targetOf(r.rec).rel); if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now }) }
    log(`daemon: quarantined brain change ${r.rec.id} ${verb === 'promote' ? 'promoted' : 'dropped'} for ${ref.name} (${r.rec.source})`)
    return Response.json({ change: view(r.rec, false), ...(r.path ? { path: r.path } : {}) }, nostore)
  }
  const d = await o.jobs.exclusive(async () => {
    const rec = await readChange(home, ref.name, id)
    return rec ? declineChange(home, rec, typeof b.reason === 'string' ? b.reason : '', now) : null
  })
  if (!d) return no(`no change ${id} for ${ref.name}`, 404)
  if (!d.ok) return no(d.error, d.status)
  const rec = d.rec
  await tellInstance(home, o.botsDir, ref.name, rec, `${ref.name} declined your proposed ${rec.kind} '${rec.name}' (${rec.id}). Reason: ${rec.reason ?? ''}`)
  const jobId = rec.source.startsWith('job:') ? rec.source.slice(4) : ''
  const told = jobId ? await o.jobs.declined(jobId, rec.id, d.rec.reason!) : { ok: false as const, error: 'no job', status: 404 }
  return Response.json({ change: view(d.rec, false), told: told.ok ? told.delivered : 'nobody' }, nostore)
}
