// The agent's change queue over the dashboard's own API (brain/brain-changes.ts):
//
//   GET  /api/brain-changes?bot=<agent>[&state=queued]    the queue, without the content
//   GET  /api/brain-changes/<c-id>?bot=<agent>            one change, with its content
//   POST /api/brain-changes/<c-id>/accept {bot, force?, contentHash?}   write it (one path), never commit; contentHash: the sha256 of the text that was read, any other is refused
//   POST /api/brain-changes/<c-id>/decline {bot, reason}  say no; the job is told
//   POST /api/brain-changes/<c-id>/promote {bot}          OWNER'S signed-in session only: a QUARANTINED change (outside input) into the brain, stamped
//   POST /api/brain-changes/<c-id>/flag {bot, reason?}    OWNER'S signed-in session only, from this dashboard: take back an accepted rule or note (a rule is undone; a note's file moves to data/<agent>/flagged-notes, outside the brain)
//   POST /api/brain-changes/<c-id>/restore {bot}          OWNER'S signed-in session only, from this dashboard: put a flagged rule or note back (a note's file moves back unless the name is taken)
//   POST /api/brain-changes/<c-id>/generalize {bot}       OWNER'S signed-in session only, from this dashboard: {bot, ask?}: ask the Steward to rewrite a line that is already learned the way the owner says (a card on its board); the line shows "Rewriting…"
//   POST /api/brain-changes/<c-id>/generalize-revise {bot, ask}   OWNER'S signed-in session only, from this dashboard: <c-id> is a waiting rewrite; ask the Steward for a new revision of it (it gets the ORIGINAL, the proposed text and every request so far); the answer replaces the same card
//   POST /api/brain-changes/<c-id>/generalize-result {bot, card, nonce, text}   the Steward's answer (the nonce is on its card only), from this computer: a before/after rewrite waiting on the owner (accept / decline as for any change); for a revision it replaces the waiting rewrite in place
//   POST /api/brain-changes/<c-id>/drop {bot}             a quarantined change: delete its text
//   POST /api/brain-changes/<c-id>/keep {bot}             the AGENT's own session only (never a job, a clone or a browser): a short new note its own job wrote (held as `agent`) or the nightly read took from its own day (`dream-own`), into its brain; 5 a day (brain/quarantine.ts keepOwnHeld)
//   POST /api/brain-changes/<c-id>/withdraw {bot}         a QUEUED taught rule taken back by whoever proposed it: the agent named by `bot` (its own only) or the owner; kept as withdrawn
//   POST /api/brain-changes/<c-id>/replace {bot, text}    the AGENT's main session only (never a job, a clone or a browser): a new text for a proposal of its own that still waits, on the same card (brain/new-version.ts)
//   GET  /api/brain-changes/held?bot=<agent>             the owner's session: the held (quarantined) changes, metadata only (canRead says if sign-in is on)
//   GET  /api/brain-changes/held?bot=<agent>&id=<c-id>   the signed-in OWNER's session only: that one held text
//   GET  /api/brain-changes/growth?bot=<agent>[&list=1]   the growth log; with list, instead: the rules in force from learn and the proposals that wait
//   GET  /api/brain-changes/review?bot=<agent>           everything waiting on the owner (queued + held) with why and from, and what was learned (brain/learning-review.ts)
//   GET  /api/brain-changes/feed[?days=7]                Home's feed: every agent's learning and started / finished cards, day by day (lib/bot/home-feed.ts).
//                                                         The owner (or this computer) reads every agent; a member, only the agents they may reach.
//   (list with ?state=quarantined; drop is the agent's or the owner's, like decline)
//
// Who may: the owner's signed-in session, or the agent itself at this computer (`bot`, self-declared like `job answer`: it
// stops mistakes, not a hostile local caller). "At this computer" is the gate's loopback with sign-in on, and a direct
// loopback call with sign-in off (route-kit fromThisComputer): a fresh install with no PIN yet works the same, while a
// LAN, tailnet or proxied caller is refused either way. A job is refused before it gets here (job-routes.ts traces the
// calling process on writes); an instance is refused at accept and decline (traced to its pane, workers/job-caller.ts).
// That trace stops MISTAKES (a copy that reaches for `brain changes accept`), not a hostile instance: it runs as the same
// user, so it can start a process outside its own tree (`tmux run-shell`, setsid or a double fork reparented to launchd)
// or type into the agent's own pane with `tmux send-keys`, and then it is the agent as far as this route can tell.
// `force` (accept a stale change) is the owner's session only.

import { botRefs, resolveBotRef } from '../agents/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { readHomeFeed } from '../lib/bot/home-feed.ts'
import { markAnnounced, partOf, queueNotice, whoOf } from '../brain/brain-notice.ts'
import { isNotePrivate } from '../brain/note-rules.ts'
import { heldMarks } from '../brain/own-held.ts'
import { dropChange, keepOwnHeld, promoteChange } from '../brain/quarantine.ts'
import { acceptTaught, diffOf, learnedList, logDeclined, logRefused, proposeRule, proposeUndo, readGrowth, settleTaught, sha256, withdrawTaught } from '../brain/teach.ts'
import { acceptChange, ChangeError, targetOf, CHANGE_ID_RE, declineChange, inTurn, listChanges, readChange, type ChangeRecord, type Git } from '../brain/brain-changes.ts'
import { mailAt } from '../mail/index.ts'
import { declaredHosts, fromThisComputer, isOwnerSession, isOwnOrigin, ownerSessionRefusal, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { callerIsInstance, type JobService } from '../workers/index.ts'
import { newVersion } from '../brain/new-version.ts'
import { flagChange, restoreChange } from '../brain/flag.ts'
import {
  acceptGeneralized, DEFAULT_ASK, cardBody, cardTitle, currentText, declineGeneralized, livePending, makeProposal, newNonce, nonceOk, readPending, setPending,
  threadMessage,
} from '../brain/generalize.ts'
import { BoardError, boardOf } from '../board/index.ts'
import { isDone } from '../lib/core/board-model.ts'
import { maintainerOf } from '../host/index.ts'
import { chatOf } from '../chat/index.ts'
import { flagOwnEdit, OWN_EDIT_ID_RE, ownEditRows, frameworkWrites, scanOwnEdits, undoOwnEdit } from '../brain/own-edits.ts'
import { readDigest } from '../brain/learning-digest.ts'
import { learnedRows, localDay, reviewRows } from '../brain/learning-review.ts'
import { heldStats } from '../brain/held-text.ts'
import { homeOf, knownBots } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { autoAcceptRule, learnAutoFor } from './learn-auto.ts'
import type { OwnerRuleDeps } from './learn-owner.ts'
import { NOT_FINISHED, NOT_NAMED } from '../brain/owner-rule.ts'

/** Why promote is refused to anyone but the owner's signed-in dashboard session. */
export const PROMOTE_OWNER_ONLY = 'only the owner, signed in, can promote held memory into the brain, and only from the dashboard (Held for you): look at it with `brain changes show`. The agent may drop it.'

export interface BrainChangeOpts {
  botsDir?: string
  seeyouraiHome?: string
  jobs: JobService
  now?: () => number
  brainGit?: Git
  log?: (line: string) => void
  /** Is this request made from inside an instance (workers/job-caller.ts)? Tests pass a fake. */
  fromInstance?: (req: Request) => Promise<boolean>
  /** How an agent's rule is checked against its owner's words (learn-owner.ts). Tests pass fakes. */
  ownerRule?: OwnerRuleDeps
}

/** Mail the proposing instance (its address comes from the record's source, `instance:<id>`) what the agent decided. */
async function tellInstance(home: string, botsDir: string | undefined, agent: string, rec: ChangeRecord, text: string): Promise<void> {
  const m = /^instance:(i-[a-f0-9]{8})$/.exec(rec.source)
  if (!m) return
  const address = `${agent}+${m[1]}`
  try {
    const mail = mailAt(home, { botsDir })
    await mail.openMailbox(address)
    await mail.tellAgent(address, text, { from: agent, subject: `Change ${rec.id} ${rec.state}`, conversationId: m[1]! })
  } catch { /* the instance may be gone; the record keeps the decision */ }
}

/** Why accept of a change to the agent's own instructions is refused to anyone but the owner's signed-in dashboard session. */
export const TEACH_OWNER_ONLY = 'only the owner, signed in, can accept a change to the agent\'s own instructions, and only from the dashboard card: the agent proposes, the owner decides'

/** Why flag is refused to anyone but the owner's signed-in dashboard session. */
export const FLAG_OWNER_ONLY = 'only the owner, signed in, can flag what the agent learned, and only from the dashboard (Memory & learning, Day by day)'

/** Why restore is refused to anyone but the owner's signed-in dashboard session. */
export const RESTORE_OWNER_ONLY = 'only the owner, signed in, can restore what the agent learned, and only from the dashboard (Memory & learning, Day by day)'

/** Why generalize is refused to anyone but the owner's signed-in dashboard session. */
export const GENERALIZE_OWNER_ONLY = 'only the owner, signed in, can ask for a learned line to be made general, and only from the dashboard (Memory & learning)'

/** Why flag and undo of the agent's own direct edits are refused to anyone but the owner's signed-in dashboard session. */
export const OWN_EDIT_OWNER_ONLY = 'only the owner, signed in, can flag or undo what the agent wrote into its own brain, and only from the dashboard (Memory & learning, Changed by the agent)'

/** Why the feed is refused: it is the owner's (or this computer's), or a member's own agents. */
export const FEED_REFUSED = 'only the owner signed in, this computer, or a person for their own agents can read the feed'

/** Home's feed. Who sees which agents is decided here, from the gate's facts, never from the request. */
async function homeFeedRoute(url: URL, ctx: RouteCtx, o: BrainChangeOpts): Promise<Response> {
  const owner = ownerSessionRefusal(ctx) === null
  const member = ctx.person
  if (!owner && !member && !fromThisComputer(ctx)) return no(FEED_REFUSED, 403)
  const home = homeOf(o)
  const refs = await botRefs(knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
  // A member sees only the agents the owner chose for them (ctx.person.agents, from the gate), whoever else asks.
  const agents = member ? refs.filter(r => member.agents.includes(r.name)) : refs
  const days = Number(url.searchParams.get('days'))
  const feed = await readHomeFeed({ home, agents, now: (o.now ?? Date.now)(), ...(Number.isFinite(days) && days > 0 ? { days } : {}), canReadHeld: owner && !member })
  return Response.json(feed, nostore)
}

export const NO_MAINTAINER = 'no Steward on this computer: set one up (docs/STEWARD.md)'

const AGENT = /^[A-Za-z0-9._-]{1,64}$/

const view = (r: ChangeRecord, withContent: boolean) => ({ ...r, ...heldMarks(r), ...(withContent ? {} : { content: undefined, bytes: Buffer.byteLength(r.content), texts: undefined, ...(r.revised ? { revised: { ...r.revised, before: undefined } } : {}) }) })

export async function brainChangeRoutes(req: Request, url: URL, ctx: RouteCtx, o: BrainChangeOpts): Promise<Response> {
  const m = /^\/api\/brain-changes(?:\/([^/]+)(?:\/(accept|decline|promote|keep|drop|undo|flag|restore|generalize|generalize-revise|generalize-result|withdraw|replace))?)?$/.exec(url.pathname)
  if (!m) return no('not found', 404)
  const [, id, verb] = m
  const post = req.method === 'POST'
  if (id === 'learn' && !verb) { if (!post) return no('POST only', 405) } else if (id === 'growth' && !verb) { if (req.method !== 'GET') return no('GET only', 405) } else
  if (verb ? !post : req.method !== 'GET') return no(verb ? 'POST only' : 'GET only', 405)
  if (id === 'feed' && !verb) return homeFeedRoute(url, ctx, o)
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
    return Response.json({ agent: ref.name, canRead: signedIn, held: held.map(r => ({ id: r.id, kind: r.kind, name: r.name, op: r.op, source: r.source, outside: r.outside ?? null, ...heldMarks(r), createdAt: r.createdAt, ...heldStats(r.content) })) }, nostore)
  }
  if (!owner && !fromThisComputer(ctx)) return no('only the agent on this computer or the owner signed in may do this', 403)
  const home = homeOf(o)
  const now = (o.now ?? Date.now)()
  await settleTaught(home, ref.name, ref.dir)
  /** One decision at a time for this agent, apart from the jobs: nothing below reads or writes a job inside it. */
  const turn = <T>(fn: () => Promise<T>): Promise<T> => inTurn(home, ref.name, fn)
  const botRefs = () => knownBots({ botsDir: o.botsDir, seeyouraiHome: home })
  const closeCard = async (g: { card: string; by: string }, why: string): Promise<void> => {
    try {
      const m = await resolveBotRef(g.by, botRefs())
      if (m) await boardOf(m).change({ action: 'done', id: g.card, why }, { now: new Date(now), by: 'person' })
    } catch (e) { (o.log ?? (() => {}))(`daemon: generalize: could not close card ${g.card}: ${e instanceof Error ? e.message : String(e)}`) }
  }
  /** The requests still out: a marker whose card is done or gone, or whose line was taken back, is dropped here. */
  const prunePending = (agent: string) => livePending(home, agent, {
    close: closeCard,
    cardState: async (by, card) => {
      const m = await resolveBotRef(by, botRefs())
      if (!m) return 'missing'
      const b = await boardOf(m).read()
      const t = b.tasks.find(x => x.id === card)
      return !t ? 'missing' : isDone(t.status, b.statuses) ? 'done' : 'open'
    },
  })
  if (id === 'review') {
    // Held text is outside input: it is shown only to the signed-in owner session, like the held route.
    const all = await listChanges(home, ref.name, now)
    const pendingNow = await prunePending(ref.name)
    scanOwnEdits({ home, agent: ref.name, agentDir: ref.dir, now, framework: frameworkWrites(all) })
    return Response.json({ agent: ref.name, canReadHeld: owner, ownEdits: ownEditRows(home, ref.name), auto: await learnAutoFor(o.botsDir ?? botsDirOf(home), ref.name), review: reviewRows(all, owner, pendingNow, now), learned: learnedRows(all, await readGrowth(home, ref.name), pendingNow), digest: readDigest(home, ref.name, localDay(now)), digests: [localDay(now), localDay(new Date(new Date(now).setDate(new Date(now).getDate() - 1)).getTime())].map(d => readDigest(home, ref.name, d)).filter((d): d is NonNullable<typeof d> => !!d) }, nostore)
  }
  if (id === 'growth') return Response.json(url.searchParams.has('list') ? { agent: ref.name, list: await learnedList(home, ref.name, ref.dir, now) } : { agent: ref.name, growth: await readGrowth(home, ref.name) }, nostore)
  if (id === 'learn') {
    // The agent proposes a rule (or the owner, from /learn in chat). A copy (instance) does not. `said`: the owner's words the agent names;
    // found in the owner's own message, the rule may take effect at once (learn-owner.ts). Without them it waits.
    // `trigger` is never read from the body: owner, agent, or undo, decided here.
    if (!owner && await (o.fromInstance ?? (r => callerIsInstance(r, home, { log: o.log ?? (() => {}) })))(req)) return no('an instance cannot propose changes to the agent\'s instructions', 403, { reason: 'from-instance' })
    const undoing = typeof b.undo === 'string'
    const base = { home, agent: ref.name, agentDir: ref.dir, now, ...(typeof b.why === 'string' ? { why: b.why } : {}), trigger: undoing ? 'undo' : owner ? 'owner:/learn' : 'agent', source: owner ? 'owner' : `agent:${ref.name}` }
    try {
      // The cap check and the save are one turn, so two proposals cannot both pass the cap.
      const said = !owner && !undoing && typeof b.said === 'string' && b.said.trim() ? b.said : null
      let rec = await turn(() => undoing ? proposeUndo({ ...base, id: String(b.undo) }) : proposeRule({ ...base, rule: String(b.rule ?? ''), ...(owner ? {} : { waits: said ? NOT_FINISHED : NOT_NAMED }) }))
      // Loaded when it is needed: the machine tick loads this file every minute.
      if (said) rec = await (await import('./learn-owner.ts')).learnFromOwner(rec, said, { home, botsDir: o.botsDir ?? botsDirOf(home), agent: ref.name, agentDir: ref.dir, now: o.now ?? Date.now, log: o.log ?? (() => {}), ...o.ownerRule })
      // The owner's own rule is saved at once when BOT_LEARN_AUTO is on; the diff then shows the file as it now is.
      let auto = rec.state === 'accepted'
      // Saved on its own only from the owner's signed-in session on this dashboard (the checks accept and flag make).
      const site = req.headers.get('sec-fetch-site')
      const fromDashboard = req.headers.get('origin') !== null && isOwnOrigin(req, ctx.peerIp, declaredHosts()) && (site === null || site === 'same-origin')
      if (owner && fromDashboard && !undoing && await learnAutoFor(o.botsDir ?? botsDirOf(home), ref.name)) {
        const r = await turn(async () => { const live = await readChange(home, ref.name, rec.id); return live ? autoAcceptRule(live, { home, agentDir: ref.dir, now }) : null })
        if (r?.ok) { rec = r.rec; auto = true }
      }
      return Response.json({ change: view(rec, true), ...(auto ? { saved: true } : { diff: await diffOf(rec, ref.dir, now) }) }, nostore)
    } catch (e) {
      if (e instanceof ChangeError) return no(e.message, e.status)
      throw e
    }
  }
  if (!id) {
    const state = url.searchParams.get('state')
    const all = (await listChanges(home, ref.name, now)).filter(r => !state || r.state === state)
    return Response.json({ agent: ref.name, changes: all.map(r => view(r, false)) }, nostore)
  }
  if (OWN_EDIT_ID_RE.test(id) && (verb === 'flag' || verb === 'undo')) {
    // The agent's own direct edits: only the owner's tap from this dashboard, never the agent or the command line.
    if (req.headers.get('origin') === null) return no(OWN_EDIT_OWNER_ONLY, 403, { reason: 'owner-only' })
    const site = req.headers.get('sec-fetch-site')
    if (!isOwnOrigin(req, ctx.peerIp, declaredHosts()) || (site !== null && site !== 'same-origin')) return no('not from this dashboard', 403)
    if (!owner) return no(OWN_EDIT_OWNER_ONLY, 403, { reason: 'owner-only' })
    const r = await turn(async () => verb === 'flag' ? flagOwnEdit({ home, agent: ref.name, id, now }) : undoOwnEdit({ home, agent: ref.name, agentDir: ref.dir, id, now }))
    if (!r.ok) return no(r.error, r.status)
    ;(o.log ?? (() => {}))(`daemon: own edit ${id} ${verb === 'flag' ? 'flagged' : 'undone'} for ${ref.name}`)
    return Response.json({ edit: r.entry }, nostore)
  }
  if (!CHANGE_ID_RE.test(id)) return no('not a change id (c-xxxxxxxx)', 400)
  if (!verb) {
    const one = await readChange(home, ref.name, id)
    return one ? Response.json({ change: one, ...(one.kind === 'instructions' ? { diff: await diffOf(one, ref.dir, now).catch(() => null) } : {}) }, nostore) : no(`no change ${id} for ${ref.name}`, 404)
  }
  const log = o.log ?? ((l: string) => console.error(l))
  // An instance is a copy told not to write the brain: it neither takes nor turns down a change to it (a guard against
  // mistakes, not a boundary: see the top of this file).
  if (!owner && await (o.fromInstance ?? (r => callerIsInstance(r, home, { log })))(req)) {
    log(`daemon: brain change ${id} ${verb} refused: from inside an instance (or a caller that could not be traced while one runs)`)
    return no('an instance cannot accept or decline the agent\'s brain changes: the agent does', 403, { reason: 'from-instance' })
  }
  if (verb === 'keep') {
    // The agent's own hand only, by the check its accept uses: a job (job-routes.ts) and a copy (above) are refused. A
    // browser sends Origin, and the owner's keep is `promote`, so the record never says `agent` for a person's tap.
    if (owner || req.headers.get('origin') !== null) return no('keep is the agent\'s own; on the dashboard, press Keep', 403, { reason: 'agent-only' })
    // Who started the job is on its record (read outside the turn). No record, no keep.
    const seen = await readChange(home, ref.name, id)
    if (!seen) return no(`no change ${id} for ${ref.name}`, 404)
    const jobId = seen.source.startsWith('job:') ? seen.source.slice(4) : ''
    const job = jobId ? await o.jobs.get(jobId) : null
    if (jobId && (!job || job.agent !== ref.name)) return no(`the record of the job that wrote ${id} cannot be read: only the owner can keep it, from the dashboard`, 409)
    const r = await turn(async () => {
      const rec = await readChange(home, ref.name, id)
      return rec ? keepOwnHeld(rec, { home, agentDir: ref.dir, now: () => now, startedBy: job?.startedBy, ...(o.brainGit ? { git: o.brainGit } : {}) }) : null
    })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status)
    const pp = partOf(targetOf(r.rec).rel)
    if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now })
    await tellInstance(home, o.botsDir, ref.name, r.rec, `${ref.name} kept your proposed note '${r.rec.name}' (${r.rec.id}).`)
    log(`daemon: held note ${r.rec.id} kept by ${ref.name} (${r.rec.source}): ${r.path}`)
    return Response.json({ change: view(r.rec, false), path: r.path, ...(r.say ? { say: r.say } : {}) }, nostore)
  }
  if (verb === 'replace') {
    // The agent's own hand only, by keep's check: a job and a clone are refused above, and so is a caller that cannot be traced
    // while one runs. The owner changes a text on the card itself.
    if (owner || req.headers.get('origin') !== null) return no('a new version is the agent\'s own to send; on the dashboard, press Change, or Ask for changes', 403, { reason: 'agent-only' })
    if (typeof b.text !== 'string') return no('send the new text', 400)
    const text = b.text
    try {
      const rec = await turn(async () => { const live = await readChange(home, ref.name, id); return live ? newVersion(live, { home, agentDir: ref.dir, text, now }) : null })
      if (!rec) return no(`no change ${id} for ${ref.name}`, 404)
      log(`daemon: brain change ${id} of ${ref.name}: version ${rec.revised?.n ?? '?'}`)
      return Response.json({ change: view(rec, false) }, nostore)
    } catch (e) { if (e instanceof ChangeError) return no(e.message, e.status); throw e }
  }
  if (verb === 'withdraw') {
    // Who asks is what this route already knows: the owner's session, else the agent named by `bot` at this computer.
    const by = owner ? 'owner' : `agent:${ref.name}`
    const r = await turn(async () => { const rec = await readChange(home, ref.name, id); return rec ? withdrawTaught(home, rec, by, now) : null })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status)
    await prunePending(ref.name)
    log(`daemon: taught change ${r.rec.id} withdrawn for ${ref.name} by ${by}`)
    return Response.json({ change: view(r.rec, true) }, nostore)
  }
  // The owner's tap from this dashboard: a browser sends Origin, it is one of our own pages, and the session is the owner's. The command line sends no Origin.
  const dashboardOwner = (only: string): Response | null => {
    if (req.headers.get('origin') === null) return no(only, 403, { reason: 'owner-only' })
    if (!isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
    const site = req.headers.get('sec-fetch-site')
    if (site !== null && site !== 'same-origin') return no('not from this dashboard', 403)
    if (!owner) return no(only, 403, { reason: 'owner-only' })
    return null
  }
  if (verb === 'generalize') {
    const refused = dashboardOwner(GENERALIZE_OWNER_ONLY)
    if (refused) return refused
    const r = await turn(async (): Promise<Response> => {
      const orig = await readChange(home, ref.name, id)
      if (!orig) return no(`no change ${id} for ${ref.name}`, 404)
      if (orig.kind === 'skill' || orig.undoes || orig.generalizes || orig.flagged || orig.replacedBy || orig.already || (orig.state !== 'accepted' && orig.state !== 'queued' && orig.state !== 'quarantined')) return no(`${id} cannot be made general`, 409)
      // One that still waits is its agent's to change: Ask for changes, on its card. A rewrite asked for before that still comes back.
      if (orig.state === 'queued') return no(`${id} still waits: ask the agent for changes on its card`, 409)
      // Held text is outside input: it is never sent to the Steward. The owner keeps it first.
      if (orig.state === 'quarantined') return no(`${id} is held outside text: keep it first, then rewrite it`, 409)
      const all = await listChanges(home, ref.name)
      if ((await prunePending(ref.name))[id] || all.some(x => x.generalizes?.of === id && (x.state === 'queued' || x.state === 'quarantined'))) return no(`a request to make ${id} general is already out`, 409)
      const mt = maintainerOf(home)
      if (!mt) return no(NO_MAINTAINER, 409)
      const mref = await resolveBotRef(mt.name, knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
      if (!mref) return no(NO_MAINTAINER, 409)
      const text = (await currentText(orig, ref.dir)).trim()
      if (!text) return no(`${id} has no text to rewrite`, 409)
      // What the owner asked for, in their words (their own signed-in session, so it is an instruction, not data). The usual ask when none.
      const ask = (typeof b.ask === 'string' ? b.ask : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 500) || DEFAULT_ASK
      const nonce = newNonce()
      let card = ''
      try {
        const done = await boardOf(mref).change({
          action: 'add', title: cardTitle(text), assignee: [mref.name], why: 'The owner asked to rewrite a learned line',
          description: cardBody({ agent: ref.name, id, kind: orig.kind, text, nonce, ask, outside: orig.outside }),
        }, { now: new Date(now), by: 'person' })
        card = /^added (\S+) /.exec(done.summary)?.[1] ?? ''
      } catch (e) { return no(e instanceof Error ? e.message : String(e), e instanceof BoardError ? e.status : 500) }
      if (!card) return no('the Steward\'s board did not give the card an id', 500)
      await chatOf(home, mref.name).hear('main', threadMessage(ref.name, card)).catch(() => {})
      await setPending(home, ref.name, id, { card, by: mref.name, at: now, nonce, ask })
      log(`daemon: rewrite asked for ${id} of ${ref.name}: card ${card} on ${mref.name}`)
      return Response.json({ ok: true, card, maintainer: mref.name }, nostore)
    })
    return r
  }
  if (verb === 'generalize-revise') {
    const refused = dashboardOwner(GENERALIZE_OWNER_ONLY)
    if (refused) return refused
    return turn(async (): Promise<Response> => {
      const rw = await readChange(home, ref.name, id)
      const g = rw?.generalizes
      if (!rw || !g) return no(`${id} is not a rewrite waiting on you`, 404)
      if (rw.state !== 'queued') return no(`${id} is ${rw.state === 'quarantined' ? 'held outside text: keep it first' : rw.state}: it cannot be revised`, 409)
      if ((await prunePending(ref.name))[g.of]) return no(`the Steward is already working on ${id}`, 409)
      const orig = await readChange(home, ref.name, g.of)
      if (!orig || orig.flagged || orig.replacedBy) return no(`the line ${g.of} was taken back or replaced: decline this rewrite`, 409)
      const ask = (typeof b.ask === 'string' ? b.ask : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 500)
      if (!ask) return no('say what should change', 400)
      const mt = maintainerOf(home)
      if (!mt) return no(NO_MAINTAINER, 409)
      const mref = await resolveBotRef(mt.name, knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
      if (!mref) return no(NO_MAINTAINER, 409)
      const text = (await currentText(orig, ref.dir)).trim()
      const asks = [...(g.asks ?? []), ask]
      const nonce = newNonce()
      let card = ''
      try {
        const done = await boardOf(mref).change({
          action: 'add', title: cardTitle(text), assignee: [mref.name], why: 'The owner asked for another revision of a rewrite',
          description: cardBody({ agent: ref.name, id: g.of, kind: orig.kind, text, nonce, ask, revise: { proposed: rw.content, asks } }),
        }, { now: new Date(now), by: 'person' })
        card = /^added (\S+) /.exec(done.summary)?.[1] ?? ''
      } catch (e) { return no(e instanceof Error ? e.message : String(e), e instanceof BoardError ? e.status : 500) }
      if (!card) return no('the Steward\'s board did not give the card an id', 500)
      await chatOf(home, mref.name).hear('main', threadMessage(ref.name, card)).catch(() => {})
      await setPending(home, ref.name, g.of, { card, by: mref.name, at: now, nonce, ask, revise: id })
      log(`daemon: rewrite revision asked for ${id} of ${ref.name}: card ${card} on ${mref.name}`)
      return Response.json({ ok: true, card, maintainer: mref.name }, nostore)
    })
  }
  if (verb === 'generalize-result') {
    // The Steward's answer. Only for a request that is out, named by its card; it becomes a proposal the owner decides.
    const card = typeof b.card === 'string' ? b.card : ''
    const out = await turn(async (): Promise<Response> => {
      const p = (await readPending(home, ref.name))[id]
      if (!p || p.card !== card) return no(`no request to make ${id} general is out for card ${card || '(none given)'}`, 409)
      // Only the Steward's card holds the nonce: a caller that merely knows the card id cannot answer for it.
      if (!nonceOk(p, b.nonce)) return no('the nonce on the Steward\'s card is missing or wrong: run the command the card gives', 403, { reason: 'bad-nonce' })
      const orig = await readChange(home, ref.name, id)
      if (!orig) return no(`no change ${id} for ${ref.name}`, 404)
      const revising = p.revise ? await readChange(home, ref.name, p.revise) : null
      if (p.revise && (!revising || revising.generalizes?.of !== id || revising.state !== 'queued')) return no(`the rewrite ${p.revise} is not waiting any more`, 409)
      const made = await makeProposal({ home, agent: ref.name, orig, card, by: p.by, text: typeof b.text === 'string' ? b.text : '', now, ...(p.ask ? { ask: p.ask } : {}), ...(revising ? { revising } : {}) })
      if (!made.ok) return no(made.error, made.status)
      log(`daemon: rewrite: ${revising ? 'revision' : 'proposal'} ${made.rec.id} for ${id} of ${ref.name}`)
      return Response.json({ change: view(made.rec, false), ...(revising ? { revised: true } : {}) }, nostore)
    })
    return out
  }
  if (verb === 'accept' || verb === 'decline' || verb === 'promote' || verb === 'drop') {
    const cur = await readChange(home, ref.name, id)
    if (cur?.generalizes) {
      // A rewrite of a learned line: the owner's tap from this dashboard decides, whatever the line's kind.
      const deciding = verb === 'accept' || verb === 'promote'
      const refused = dashboardOwner(deciding ? 'only the owner, signed in, can accept a rewrite of what the agent learned, and only from the dashboard' : 'only the owner, signed in, can decline a rewrite of what the agent learned, and only from the dashboard')
      if (refused) return refused
      const g = cur.generalizes
      if (deciding) {
        if ((await prunePending(ref.name))[g.of]) return no('the Steward is revising this rewrite: wait for it, or decline', 409)
        const r = await turn(async () => { const live = await readChange(home, ref.name, id); return live?.generalizes ? acceptGeneralized(live, { home, agent: ref.name, agentDir: ref.dir, now }) : null })
        if (!r) return no(`no change ${id} for ${ref.name}`, 404)
        if (!r.ok) return no(r.error, r.status)
        await closeCard(g, 'owner accepted')
        // The running agent learns its note changed, like any accepted change.
        const pp = partOf(targetOf(r.rec).rel)
        if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: 'owner, made more general', commit: '', at: now })
        const was = await readChange(home, ref.name, g.of)
        if (was) await tellInstance(home, o.botsDir, ref.name, was, `${ref.name} made your ${was.kind} '${was.name}' (${was.id}) more general: ${r.rec.id} replaces it.`)
        log(`daemon: rewrite ${id} accepted for ${ref.name}`)
        return Response.json({ change: view(r.rec, false), path: r.path }, nostore)
      }
      const out = (await readPending(home, ref.name))[g.of]
      const is = await turn(async (): Promise<string | null> => {
        const live = await readChange(home, ref.name, id)
        if (live && live.state !== 'queued' && live.state !== 'quarantined') return live.state
        // A rewrite has no record of its own any more once it is declined, or its rule is accepted: the line it was for says which.
        if (!live) return (await readChange(home, ref.name, g.of))?.replacedBy ? 'accepted' : 'declined'
        await declineGeneralized(live, { home, agent: ref.name, now })
        return null
      })
      if (is !== null) return no(`${id} is already ${is}`, 409)
      await closeCard(g, 'owner declined')
      if (out && out.card !== g.card) await closeCard(out, 'owner declined')
      return Response.json({ ok: true }, nostore)
    }
  }
  if (verb === 'flag' || verb === 'restore') {
    // Flag takes a learned line back; Restore puts it back. Like promote: the owner's signed-in session, from this dashboard, never the agent or the command line.
    const only = verb === 'flag' ? FLAG_OWNER_ONLY : RESTORE_OWNER_ONLY
    const refused = dashboardOwner(only)
    if (refused) return refused
    if (verb === 'restore') {
      const back = await turn(() => restoreChange({ home, agent: ref.name, agentDir: ref.dir, id, now }))
      if (!back.ok) return no(back.error, back.status)
      log(`daemon: brain change ${id} restored for ${ref.name}`)
      return Response.json({ change: view(back.rec, false) }, nostore)
    }
    const r = await turn(() => flagChange({ home, agent: ref.name, agentDir: ref.dir, id, now, ...(typeof b.reason === 'string' ? { reason: b.reason } : {}) }))
    if (!r.ok) return no(r.error, r.status)
    await prunePending(ref.name)
    log(`daemon: brain change ${id} flagged for ${ref.name}`)
    return Response.json({ change: view(r.rec, false) }, nostore)
  }
  if (verb === 'undo') {
    try {
      const rec = await turn(() => proposeUndo({ home, agent: ref.name, agentDir: ref.dir, now, id, trigger: 'undo', source: owner ? 'owner' : `agent:${ref.name}` }))
      return Response.json({ change: view(rec, true), diff: await diffOf(rec, ref.dir, now) }, nostore)
    } catch (e) { if (e instanceof ChangeError) return no(e.message, e.status); throw e }
  }
  if ((verb === 'accept' || verb === 'decline') && (await readChange(home, ref.name, id))?.kind === 'instructions' && verb === 'accept') {
    // The agent's own instructions: only the owner's signed-in tap from this dashboard, never 'always allow', never the agent itself.
    const rec0 = (await readChange(home, ref.name, id))!
    const refuse = async (why: string, res: Response): Promise<Response> => { await logRefused(home, rec0, owner ? 'owner' : 'agent', why, now); return res }
    if (!owner) return refuse('not the owner\'s session', no(TEACH_OWNER_ONLY, 403, { reason: 'owner-only' }))
    if (req.headers.get('origin') === null) return refuse('no dashboard origin', no(TEACH_OWNER_ONLY, 403, { reason: 'owner-only' }))
    if (!isOwnOrigin(req, ctx.peerIp, declaredHosts())) return refuse('not from this dashboard', no('not from this dashboard', 403))
    const site = req.headers.get('sec-fetch-site')
    if (site !== null && site !== 'same-origin') return refuse('not from this dashboard', no('not from this dashboard', 403))
    const contentHash = typeof b.contentHash === 'string' ? b.contentHash : ''
    const shownFile = typeof b.fileHash === 'string' ? b.fileHash : ''
    const r = await turn(async () => { const rec = await readChange(home, ref.name, id); return rec ? acceptTaught(rec, { home, agentDir: ref.dir, now, by: 'owner', contentHash, fileHash: shownFile }) : null })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status, r.rec.state === 'stale' ? { reason: 'stale' } : undefined)
    log(`daemon: taught change ${r.rec.id} accepted for ${ref.name}: ${r.path}`)
    return Response.json({ change: view(r.rec, true), path: r.path, check: r.rec.check, ...(r.already ? { already: true } : {}) }, nostore)
  }
  if (verb === 'accept') {
    if (b.force === true && !owner) return no('--force is the owner\'s: sign in as the owner to take a stale change', 403)
    // In this agent's turn, re-reading the record inside: a second accept sees the first.
    const r = await turn(async () => {
      const rec = await readChange(home, ref.name, id)
      // A yes is to the text that was read. The owner's, from a page or the command line, says which text that was once there is a new version.
      const unread = typeof b.contentHash === 'string' ? b.contentHash !== sha256(rec?.content ?? '') : !!rec?.revised && (owner || req.headers.get('origin') !== null)
      if (rec && (rec.state === 'queued' || rec.state === 'stale') && unread) return { ok: false as const, error: 'this proposal changed since you read it: read it again, then answer', status: 409, rec }
      return rec ? acceptChange(rec, { home, agentDir: ref.dir, force: b.force === true, now: () => now, ...(o.brainGit ? { git: o.brainGit } : {}) }) : null
    })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status, r.rec.state === 'stale' ? { reason: 'stale' } : undefined)
    const pp = partOf(targetOf(r.rec).rel)
    // The clones are not told of a private note, nor is the commit that saves it read as news.
    if (pp && r.rec.kind === 'note' && isNotePrivate(r.rec.content)) await markAnnounced(home, ref.name, pp.path, now)
    else if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now })
    await tellInstance(home, o.botsDir, ref.name, r.rec, `${ref.name} accepted your proposed ${r.rec.kind} '${r.rec.name}' (${r.rec.id}).`)
    log(`daemon: brain change ${r.rec.id} accepted for ${ref.name} (${r.rec.source}): ${r.path}`)
    return Response.json({ change: view(r.rec, false), path: r.path, ...(r.say ? { say: r.say } : {}) }, nostore)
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
    const r = await turn(async () => {
      const rec = await readChange(home, ref.name, id)
      if (!rec) return null
      return verb === 'promote'
        ? promoteChange(rec, { home, agentDir: ref.dir, now: () => now, ...(typeof b.shownHash === 'string' ? { shownHash: b.shownHash } : {}), ...(o.brainGit ? { git: o.brainGit } : {}) })
        // A browser with no owner session (sign-in is off) may be anyone's hand: then who dropped it is not said.
        : dropChange(rec, { home, now, ...(owner ? { by: 'owner' as const } : req.headers.get('origin') === null ? { by: 'agent' as const } : {}) })
    })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status)
    if (verb === 'drop') await prunePending(ref.name)
    if (verb === 'promote' && r.rec.state === 'accepted') { const pp = partOf(targetOf(r.rec).rel); if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now }) }
    log(`daemon: quarantined brain change ${r.rec.id} ${verb === 'promote' ? 'promoted' : 'dropped'} for ${ref.name} (${r.rec.source})`)
    return Response.json({ change: view(r.rec, false), ...(r.path ? { path: r.path } : {}), ...('say' in r && r.say ? { say: r.say } : {}) }, nostore)
  }
  const d = await turn(async () => {
    const rec = await readChange(home, ref.name, id)
    if (!rec) return null
    // The agent's own hand cannot quietly decline a rule the owner proposed with /learn.
    if (rec.kind === 'instructions' && rec.source === 'owner' && !owner) return { forbidden: rec }
    return { result: await declineChange(home, rec, typeof b.reason === 'string' ? b.reason : '', now) }
  })
  if (!d) return no(`no change ${id} for ${ref.name}`, 404)
  if ('forbidden' in d && d.forbidden) {
    await logRefused(home, d.forbidden, 'agent', 'an agent cannot decline the owner\'s proposal', now)
    return no(TEACH_OWNER_ONLY, 403, { reason: 'owner-only' })
  }
  if (!d.result.ok) return no(d.result.error, d.result.status)
  const rec = d.result.rec
  await prunePending(ref.name)
  if (rec.kind === 'instructions') await logDeclined(home, rec, owner ? 'owner' : 'agent', now)
  await tellInstance(home, o.botsDir, ref.name, rec, `${ref.name} declined your proposed ${rec.kind} '${rec.name}' (${rec.id}). Reason: ${rec.reason ?? ''}`)
  const jobId = rec.source.startsWith('job:') ? rec.source.slice(4) : ''
  const told = jobId ? await o.jobs.declined(jobId, rec.id, rec.reason ?? '') : { ok: false as const, error: 'no job', status: 404 }
  return Response.json({ change: view(rec, false), told: told.ok ? told.delivered : 'nobody' }, nostore)
}
