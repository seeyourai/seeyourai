// The agent's change queue over the dashboard's own API (lib/jobs/brain-changes.ts):
//
//   GET  /api/brain-changes?bot=<agent>[&state=queued]    the queue, without the content
//   GET  /api/brain-changes/<c-id>?bot=<agent>            one change, with its content
//   POST /api/brain-changes/<c-id>/accept {bot, force?}   write it (one path), never commit
//   POST /api/brain-changes/<c-id>/decline {bot, reason}  say no; the job is told
//   POST /api/brain-changes/<c-id>/promote {bot}          OWNER'S signed-in session only: a QUARANTINED change (outside input) into the brain, stamped
//   POST /api/brain-changes/<c-id>/flag {bot, reason?}    OWNER'S signed-in session only, from this dashboard: take back an accepted rule or note (a rule is undone; a note's file moves to memory/.flagged)
//   POST /api/brain-changes/<c-id>/restore {bot}          OWNER'S signed-in session only, from this dashboard: put a flagged rule or note back (a note's file moves back from memory/.flagged unless the name is taken)
//   POST /api/brain-changes/<c-id>/generalize {bot}       OWNER'S signed-in session only, from this dashboard: {bot, ask?}: ask the Host to rewrite a learned line the way the owner says (a card on its board); the line shows "Rewriting…"
//   POST /api/brain-changes/<c-id>/generalize-revise {bot, ask}   OWNER'S signed-in session only, from this dashboard: <c-id> is a waiting rewrite; ask the Host for a new revision of it (it gets the ORIGINAL, the proposed text and every request so far); the answer replaces the same card
//   POST /api/brain-changes/<c-id>/generalize-result {bot, card, nonce, text}   the Host's answer (the nonce is on its card only), from this computer: a before/after rewrite waiting on the owner (accept / decline as for any change); for a revision it replaces the waiting rewrite in place
//   POST /api/brain-changes/<c-id>/request-changes {bot, note, kind?}   OWNER'S signed-in session only, from this dashboard: the owner's
//                                                         Request changes on something waiting. kind 'rewrite' (the default) asks the Host for a new
//                                                         version (generalize, or generalize-revise for a waiting rewrite); a skill, an undo, or no
//                                                         Host here: it is declined with the note instead. 'not-needed' declines it (a rewrite: the
//                                                         line it rewrites is taken back too); 'keep-original' (a rewrite) declines the rewrite only.
//                                                         Either way the agent that proposed it gets the note as guidance (mail), and the note is
//                                                         kept on the record (`asked`) for the feed.
//   POST /api/brain-changes/<c-id>/drop {bot}             a quarantined change: delete its text
//   GET  /api/brain-changes/held?bot=<agent>             the owner's session: the held (quarantined) changes, metadata only (canRead says if sign-in is on)
//   GET  /api/brain-changes/held?bot=<agent>&id=<c-id>   the signed-in OWNER's session only: that one held text
//   GET  /api/brain-changes/review?bot=<agent>           everything waiting on the owner (queued + held) with why and from, and what was learned (lib/jobs/learning-review.ts)
//   GET  /api/brain-changes/feed[?days=7]                Home's feed: every agent's learning and started / finished cards, day by day (lib/jobs/home-feed.ts).
//                                                         The owner (or this computer) reads every agent; a member, only the agents they may reach.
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

import { botRefs, botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { readHomeFeed } from '../lib/jobs/home-feed.ts'
import { partOf, queueNotice, whoOf } from '../lib/jobs/brain-notice.ts'
import { dropChange, promoteChange } from '../lib/jobs/quarantine.ts'
import { acceptTaught, diffOf, logDeclined, logRefused, proposeRule, proposeUndo, readGrowth, rootInstructions, sha256 } from '../lib/jobs/teach.ts'
import { acceptChange, ChangeError, targetOf, CHANGE_ID_RE, declineChange, deleteChange, listChanges, readChange, saveChange, type ChangeRecord, type Git } from '../lib/jobs/brain-changes.ts'
import { secretKinds } from '../lib/core/mask-secrets.ts'
import { messageBot, registerMailbox } from './mail.ts'
import type { JobService } from '../lib/jobs/job-files.ts'
import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { autoAcceptRule, learnAutoFor } from '../lib/jobs/learn-auto.ts'
import { applyWaiting } from '../lib/jobs/auto-apply.ts'
import { flagChange, restoreChange } from '../lib/jobs/flag.ts'
import { acceptGeneralized, DEFAULT_ASK, cardBody, cardTitle, currentText, declineGeneralized, livePending, makeProposal, newNonce, nonceOk, readPending, setPending, threadMessage } from '../lib/jobs/generalize.ts'
import { BoardError, changeBoard, HUMAN, loadBoard } from '../lib/bot/board.ts'
import { isDone } from '../lib/bot/board-model.ts'
import { maintainerOf } from '../lib/bot/maintainer-store.ts'
import { appendMessage } from './chat.ts'
import { flagOwnEdit, OWN_EDIT_ID_RE, ownEditRows, frameworkWrites, scanOwnEdits, undoOwnEdit } from '../lib/jobs/own-edits.ts'
import { readDigest } from '../lib/jobs/learning-digest.ts'
import { learnedRows, localDay, reviewRows } from '../lib/jobs/learning-review.ts'
import { heldStats } from '../lib/jobs/held-text.ts'
import { callerIsAgentSession, callerIsInstance, callerIsJob } from '../lib/jobs/job-caller.ts'
import { botEnvPath, sessionOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { readFile } from 'node:fs/promises'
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
  /** Is this request made from inside a job (lib/jobs/job-caller.ts callerIsJob)? Tests pass a fake. */
  fromJob?: (req: Request) => Promise<boolean>
  /** Is this request made from inside the agent's own session (its tmux pane, lib/jobs/job-caller.ts)? Tests pass a fake. */
  fromAgentSession?: (req: Request, agent: string) => Promise<boolean>
  /** Mail the agent itself (Request changes: the owner's note as guidance). Tests pass a fake; the default is the agent's inbox, from the dashboard. */
  tell?: (agent: string, text: string) => Promise<void>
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

/** Why Request changes is refused to anyone but the owner's signed-in dashboard session. */
export const REQUEST_CHANGES_OWNER_ONLY = 'only the owner, signed in, can request changes on what the agent learned, and only from the dashboard'

/** What the owner's Request changes asks for: a new version, nothing at all, or (a rewrite) the original as it was. */
export type RequestKind = 'rewrite' | 'not-needed' | 'keep-original'
const REQUEST_KINDS: readonly RequestKind[] = ['rewrite', 'not-needed', 'keep-original']
const KIND_WORD: Record<string, string> = { instructions: 'rule', note: 'memory note', skill: 'skill' }

/** What the agent that proposed it is told: the owner's note, what became of the change, and that it is a lesson. */
export function feedbackText(rec: Pick<ChangeRecord, 'kind' | 'name' | 'id'>, note: string, outcome: string): string {
  return `Your owner asked for changes on your ${KIND_WORD[rec.kind] ?? rec.kind} '${rec.name}' (${rec.id}): ${note.replace(/[.\s]+$/, '')}. ${outcome} Take this as guidance on what you should and should not learn or do.`
}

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

/** An agent's declared env (for its tmux session name); empty when it cannot be read. */
const declaredEnv = async (botsDir: string, agent: string): Promise<Record<string, string>> => {
  try { return parseEnvFile(await readFile(botEnvPath(botsDir, agent), 'utf8')) } catch { return {} }
}

export const NO_MAINTAINER = 'no Host on this computer: set one up (docs/HOST.md)'

export const isBrainChangePath = (p: string): boolean => p === '/api/brain-changes' || p.startsWith('/api/brain-changes/')

const AGENT = /^[A-Za-z0-9._-]{1,64}$/

// A held record's title is outside input too: never sent.
const view = (r: ChangeRecord, withContent: boolean) => ({ ...r, ...(r.state === 'quarantined' || r.outside ? { title: undefined } : {}), ...(withContent ? {} : { content: undefined, bytes: Buffer.byteLength(r.content) }) })

export async function brainChangeRoutes(req: Request, url: URL, ctx: RouteCtx, o: BrainChangeOpts): Promise<Response> {
  const m = /^\/api\/brain-changes(?:\/([^/]+)(?:\/(accept|decline|promote|drop|undo|flag|restore|generalize|generalize-revise|generalize-result|request-changes))?)?$/.exec(url.pathname)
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
    return Response.json({ agent: ref.name, canRead: signedIn, held: held.map(r => ({ id: r.id, kind: r.kind, name: r.name, op: r.op, source: r.source, outside: r.outside ?? null, createdAt: r.createdAt, ...heldStats(r.content) })) }, nostore)
  }
  if (!owner && !fromThisComputer(ctx)) return no('only the agent on this computer or the owner signed in may do this', 403)
  const home = homeOf(o)
  const now = (o.now ?? Date.now)()
  const botRefs = () => knownBots({ botsDir: o.botsDir, seeyouraiHome: home })
  const closeCard = async (g: { card: string; by: string }, why: string): Promise<void> => {
    try {
      const m = await resolveBotRef(g.by, botRefs())
      if (m) await changeBoard(m.dir, { action: 'done', id: g.card, why }, new Date(now), HUMAN, { bot: m.name, by: 'person' })
    } catch (e) { (o.log ?? (() => {}))(`daemon: generalize: could not close card ${g.card}: ${e instanceof Error ? e.message : String(e)}`) }
  }
  /** The requests still out: a marker whose card is done or gone, or whose line was taken back, is dropped here. */
  const prunePending = (agent: string) => livePending(home, agent, {
    close: closeCard,
    cardState: async (by, card) => {
      const m = await resolveBotRef(by, botRefs())
      if (!m) return 'missing'
      const b = await loadBoard(m.dir, m.name)
      const t = b.tasks.find(x => x.id === card)
      return !t ? 'missing' : isDone(t.status, b.statuses) ? 'done' : 'open'
    },
  })
  if (id === 'review') {
    // Held text is outside input: it is shown only to the signed-in owner session, like the held route.
    const all = await listChanges(home, ref.name, now)
    const pendingNow = await prunePending(ref.name)
    scanOwnEdits({ home, agent: ref.name, agentDir: ref.dir, now, framework: frameworkWrites(all) })
    return Response.json({ agent: ref.name, canReadHeld: owner, ownEdits: ownEditRows(home, ref.name), auto: await learnAutoFor(o.botsDir ?? botsDirOf(home), ref.name), review: reviewRows(all, owner, pendingNow), learned: learnedRows(all, await readGrowth(home, ref.name), pendingNow), digest: readDigest(home, ref.name, localDay(now)), digests: [localDay(now), localDay(new Date(new Date(now).setDate(new Date(now).getDate() - 1)).getTime())].map(d => readDigest(home, ref.name, d)).filter((d): d is NonNullable<typeof d> => !!d) }, nostore)
  }
  if (id === 'growth') return Response.json({ agent: ref.name, growth: await readGrowth(home, ref.name) }, nostore)
  if (id === 'learn') {
    // The agent proposes a rule (or the owner, from /learn in chat); nothing is written to its files. A copy (instance) does not.
    // `trigger` is never read from the body: owner, agent, or undo, decided here.
    if (!owner && await (o.fromInstance ?? (r => callerIsInstance(r, home, { log: o.log ?? (() => {}) })))(req)) return no('an instance cannot propose changes to the agent\'s instructions', 403, { reason: 'from-instance' })
    // A job never proposes the agent's own rules (it proposes notes and skills through its tools); an untraceable caller while one runs is refused too.
    if (!owner && await (o.fromJob ?? (r => callerIsJob(r, home)))(req)) return no('a job cannot propose changes to the agent\'s instructions', 403, { reason: 'from-job' })
    const undoing = typeof b.undo === 'string'
    const base = { home, agent: ref.name, agentDir: ref.dir, now, ...(typeof b.why === 'string' ? { why: b.why } : {}), trigger: undoing ? 'undo' : owner ? 'owner:/learn' : 'agent', source: owner ? 'owner' : `agent:${ref.name}`, ...(typeof b.title === 'string' ? { title: b.title } : {}) }
    try {
      // The cap check and the save share the job lock, so two proposals cannot both pass the cap.
      let rec = await o.jobs.exclusive(() => undoing ? proposeUndo({ ...base, id: String(b.undo) }) : proposeRule({ ...base, rule: String(b.rule ?? '') }))
      // The owner's own rule is saved at once when BOT_LEARN_AUTO is on; the diff then shows the file as it now is.
      let auto = false
      // Saved on its own only from the owner's signed-in session on this dashboard (the checks accept and flag make).
      const site = req.headers.get('sec-fetch-site')
      const fromDashboard = req.headers.get('origin') !== null && isOwnOrigin(req, ctx.peerIp, declaredHosts()) && (site === null || site === 'same-origin')
      if (owner && fromDashboard && !undoing && await learnAutoFor(o.botsDir ?? botsDirOf(home), ref.name)) {
        const r = await o.jobs.exclusive(async () => { const live = await readChange(home, ref.name, rec.id); return live ? autoAcceptRule(live, { home, agentDir: ref.dir, now }) : null })
        if (r?.ok) { rec = r.rec; auto = true }
      }
      // The owner's rule or undo from outside the dashboard (the command line) is the owner's own words: BOT_LEARN_AUTO
      // decides, as for /learn, and it is saved in the owner's name.
      if (!auto && owner && await learnAutoFor(o.botsDir ?? botsDirOf(home), ref.name)) {
        const r = await o.jobs.exclusive(async () => {
          const live = await readChange(home, ref.name, rec.id)
          if (!live || live.source !== 'owner') return null
          if (!undoing) return autoAcceptRule(live, { home, agentDir: ref.dir, now })
          const f = await rootInstructions(ref.dir)
          return acceptTaught(live, { home, agentDir: ref.dir, now, by: 'owner', auto: true, contentHash: sha256(live.content), fileHash: sha256(f.text) })
        })
        if (r?.ok) { rec = r.rec; auto = true }
      }
      // The agent's own rule or undo, when the call comes from the agent's OWN session (traced to its tmux pane), goes
      // through apply, then review's checks (lib/jobs/auto-apply.ts: LEARN_OWN_WORK_AUTO, an undo only of a rule the agent
      // itself saved on its own, the day's caps). Any other caller at this computer: it waits for the owner.
      const fromSession = !owner && !auto && await (o.fromAgentSession ?? (async (r, agent) => callerIsAgentSession(r, sessionOf(agent, await declaredEnv(o.botsDir ?? botsDirOf(home), agent)))))(req, ref.name)
      if (!auto && fromSession) {
        const [a] = await o.jobs.exclusive(() => applyWaiting({ home, botsDir: o.botsDir ?? botsDirOf(home), agent: ref.name, agentDir: ref.dir, now, only: rec.id, log: o.log ?? (() => {}) }))
        if (a) { rec = a; auto = true }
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
    const r = await o.jobs.exclusive(async () => verb === 'flag' ? flagOwnEdit({ home, agent: ref.name, id, now }) : undoOwnEdit({ home, agent: ref.name, agentDir: ref.dir, id, now }))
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
  // The owner's tap from this dashboard: a browser sends Origin, it is one of our own pages, and the session is the owner's. The command line sends no Origin.
  const dashboardOwner = (only: string): Response | null => {
    if (req.headers.get('origin') === null) return no(only, 403, { reason: 'owner-only' })
    if (!isOwnOrigin(req, ctx.peerIp, declaredHosts())) return no('not from this dashboard', 403)
    const site = req.headers.get('sec-fetch-site')
    if (site !== null && site !== 'same-origin') return no('not from this dashboard', 403)
    if (!owner) return no(only, 403, { reason: 'owner-only' })
    return null
  }
  /** The owner's own words (their signed-in session, so an instruction, not data): control characters out, at most 500. */
  const cleanAsk = (v: unknown): string => (typeof v === 'string' ? v : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 500)
  /** Ask the Host to rewrite a line (Rewrite…, or Request changes on a waiting change): a card on its board. */
  const askRewrite = (id: string, ask0: string): Promise<Response> => o.jobs.exclusive(async (): Promise<Response> => {
    const orig = await readChange(home, ref.name, id)
    if (!orig) return no(`no change ${id} for ${ref.name}`, 404)
    if (orig.kind === 'skill' || orig.undoes || orig.generalizes || orig.flagged || orig.replacedBy || (orig.state !== 'accepted' && orig.state !== 'queued' && orig.state !== 'quarantined')) return no(`${id} cannot be made general`, 409)
    // Held text is outside input: it is never sent to the Host. The owner keeps it first.
    if (orig.state === 'quarantined') return no(`${id} is held outside text: keep it first, then rewrite it`, 409)
    const all = await listChanges(home, ref.name)
    if ((await prunePending(ref.name))[id] || all.some(x => x.generalizes?.of === id && (x.state === 'queued' || x.state === 'quarantined'))) return no(`a request to make ${id} general is already out`, 409)
    const mt = maintainerOf(home)
    if (!mt) return no(NO_MAINTAINER, 409)
    const mref = await resolveBotRef(mt.name, knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
    if (!mref) return no(NO_MAINTAINER, 409)
    const text = (await currentText(orig, ref.dir)).trim()
    if (!text) return no(`${id} has no text to rewrite`, 409)
    // What the owner asked for, in their words. The usual ask when none.
    const ask = ask0 || DEFAULT_ASK
    const nonce = newNonce()
    let card = ''
    try {
      const done = await changeBoard(mref.dir, {
        action: 'add', title: cardTitle(text), assignee: [mref.name], why: 'The owner asked to rewrite a learned line',
        description: cardBody({ agent: ref.name, id, kind: orig.kind, text, nonce, ask, outside: orig.outside }),
      }, new Date(now), HUMAN, { bot: mref.name, by: 'person' })
      card = /^added (\S+) /.exec(done.summary)?.[1] ?? ''
    } catch (e) { return no(e instanceof Error ? e.message : String(e), e instanceof BoardError ? e.status : 500) }
    if (!card) return no('the Host\'s board did not give the card an id', 500)
    await appendMessage(home, mref.name, 'main', 'in', threadMessage(ref.name, card)).catch(() => {})
    await setPending(home, ref.name, id, { card, by: mref.name, at: now, nonce, ask })
    log(`daemon: rewrite asked for ${id} of ${ref.name}: card ${card} on ${mref.name}`)
    return Response.json({ ok: true, card, maintainer: mref.name }, nostore)
  })
  /** Ask the Host for another revision of a waiting rewrite (it gets the original, the proposed text and every request so far). */
  const askRevision = (id: string, ask: string): Promise<Response> => o.jobs.exclusive(async (): Promise<Response> => {
    const rw = await readChange(home, ref.name, id)
    const g = rw?.generalizes
    if (!rw || !g) return no(`${id} is not a rewrite waiting on you`, 404)
    if (rw.state !== 'queued') return no(`${id} is ${rw.state === 'quarantined' ? 'held outside text: keep it first' : rw.state}: it cannot be revised`, 409)
    if ((await prunePending(ref.name))[g.of]) return no(`the Host is already working on ${id}`, 409)
    const orig = await readChange(home, ref.name, g.of)
    if (!orig || orig.flagged || orig.replacedBy) return no(`the line ${g.of} was taken back or replaced: decline this rewrite`, 409)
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
      const done = await changeBoard(mref.dir, {
        action: 'add', title: cardTitle(text), assignee: [mref.name], why: 'The owner asked for another revision of a rewrite',
        description: cardBody({ agent: ref.name, id: g.of, kind: orig.kind, text, nonce, ask, revise: { proposed: rw.content, asks } }),
      }, new Date(now), HUMAN, { bot: mref.name, by: 'person' })
      card = /^added (\S+) /.exec(done.summary)?.[1] ?? ''
    } catch (e) { return no(e instanceof Error ? e.message : String(e), e instanceof BoardError ? e.status : 500) }
    if (!card) return no('the Host\'s board did not give the card an id', 500)
    await appendMessage(home, mref.name, 'main', 'in', threadMessage(ref.name, card)).catch(() => {})
    await setPending(home, ref.name, g.of, { card, by: mref.name, at: now, nonce, ask, revise: id })
    log(`daemon: rewrite revision asked for ${id} of ${ref.name}: card ${card} on ${mref.name}`)
    return Response.json({ ok: true, card, maintainer: mref.name }, nostore)
  })
  /** Decline a waiting rewrite: it is removed and the original stays; the Host's cards close. */
  const dropRewrite = async (cur: ChangeRecord): Promise<void> => {
    const g = cur.generalizes!
    const out = (await readPending(home, ref.name))[g.of]
    await o.jobs.exclusive(async () => { const live = await readChange(home, ref.name, cur.id); if (live?.generalizes && (live.state === 'queued' || live.state === 'quarantined')) await declineGeneralized(live, { home, agent: ref.name, now }) })
    await closeCard(g, 'owner declined')
    if (out && out.card !== g.card) await closeCard(out, 'owner declined')
  }
  /** Decline a waiting change with a reason; a job that proposed it is told (on its card once it has ended). */
  const declineOne = async (id: string, reason: string): Promise<{ ok: true; rec: ChangeRecord; told: 'job' | 'card' | 'nobody' } | { ok: false; res: Response }> => {
    const d = await o.jobs.exclusive(async () => {
      const rec = await readChange(home, ref.name, id)
      if (!rec) return null
      // The agent's own hand cannot quietly decline a rule the owner proposed with /learn.
      if (rec.kind === 'instructions' && rec.source === 'owner' && !owner) return { forbidden: rec }
      return { result: await declineChange(home, rec, reason, now) }
    })
    if (!d) return { ok: false, res: no(`no change ${id} for ${ref.name}`, 404) }
    if ('forbidden' in d && d.forbidden) {
      await logRefused(home, d.forbidden, 'agent', 'an agent cannot decline the owner\'s proposal', now)
      return { ok: false, res: no(TEACH_OWNER_ONLY, 403, { reason: 'owner-only' }) }
    }
    if (!d.result.ok) return { ok: false, res: no(d.result.error, d.result.status) }
    const rec = d.result.rec
    await prunePending(ref.name)
    if (rec.kind === 'instructions') await logDeclined(home, rec, owner ? 'owner' : 'agent', now)
    const jobId = rec.source.startsWith('job:') ? rec.source.slice(4) : ''
    const told = jobId ? await o.jobs.declined(jobId, rec.id, rec.reason ?? '') : { ok: false as const }
    return { ok: true, rec, told: told.ok ? told.delivered : 'nobody' }
  }
  /**
   * Request changes: the owner's one answer besides Accept. A new version comes back on the same card for Accept or Request
   * changes again, or the change is declined; either way the agent that proposed it is told, as a lesson, and the note is kept.
   */
  const requestChanges = async (id: string): Promise<Response> => {
    const note = cleanAsk(b.note)
    if (!note) return no('say what should change', 400)
    if (secretKinds(note).length) return no('the note looks like it holds a secret: say it without', 422)
    const kind: RequestKind = REQUEST_KINDS.includes(b.kind as RequestKind) ? b.kind as RequestKind : 'rewrite'
    const cur = await readChange(home, ref.name, id)
    if (!cur) return no(`no change ${id} for ${ref.name}`, 404)
    const g = cur.generalizes
    if (cur.state === 'accepted') return requestOnSaved(cur, note, kind)
    if (cur.state !== 'queued' && !(g && cur.state === 'quarantined')) return no(cur.state === 'quarantined' ? `${id} is held outside text: keep it or drop it` : `${id} is already ${cur.state}`, 409)
    // The proposal the agent made: for a rewrite, the line it rewrites (the rewrite itself is the Host's).
    const about = g ? await readChange(home, ref.name, g.of) : cur
    let outcome: 'revising' | 'declined' | 'kept-original'
    let said: string
    let job: 'job' | 'card' | 'nobody' = 'nobody'
    let card: string | undefined
    const hostHere = async (): Promise<boolean> => { const mt = maintainerOf(home); return !!mt && !!(await resolveBotRef(mt.name, knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))) }
    if (g) {
      if (kind === 'rewrite') {
        const r = await askRevision(id, note)
        if (!r.ok) return r
        card = ((await r.json()) as { card: string }).card
        outcome = 'revising'; said = 'The Host is writing a new version for them to review.'
      } else {
        await dropRewrite(cur)
        outcome = kind === 'keep-original' ? 'kept-original' : 'declined'
        said = kind === 'keep-original' ? 'They kept the original wording and declined the rewrite.' : 'They do not want it: the rewrite is declined and the line is taken back.'
        if (kind === 'not-needed' && about) {
          // "We don't need this" means the line itself: a waiting one is declined, a saved one is taken back (Restore puts it back).
          if (about.state === 'queued') { const d = await declineOne(about.id, note); if (d.ok) job = d.told }
          else if (about.state === 'accepted' && !about.flagged && !about.replacedBy) {
            const f = await o.jobs.exclusive(() => flagChange({ home, agent: ref.name, agentDir: ref.dir, id: about.id, now, reason: note }))
            if (f.ok) await prunePending(ref.name)
          }
        }
      }
    } else {
      // A skill, an undo, or no Host on this computer cannot be rewritten here: it is declined with the note, and the agent proposes again.
      const canRewrite = kind === 'rewrite' && cur.kind !== 'skill' && !cur.undoes && cur.trigger !== 'undo' && await hostHere()
      if (canRewrite) {
        const r = await askRewrite(id, note)
        if (!r.ok) return r
        card = ((await r.json()) as { card: string }).card
        outcome = 'revising'; said = 'The Host is writing a new version for them to review.'
      } else {
        const d = await declineOne(id, note)
        if (!d.ok) return d.res
        job = d.told
        outcome = 'declined'
        said = kind === 'rewrite' ? 'It is declined: propose it again only in the form they asked for.' : 'They do not want it, so it is declined.'
      }
    }
    // Kept on the proposal the agent made, so the feed shows it (a declined rewrite is deleted; the line it rewrote is not).
    const keep = about ?? cur
    await o.jobs.exclusive(async () => { const live = await readChange(home, ref.name, keep.id); if (live) await saveChange(home, { ...live, asked: [...(live.asked ?? []), { at: now, note, kind }] }) })
    const told = await tellProposer(keep, feedbackText(keep, note, said))
    if (job !== 'nobody') told.push(job)
    log(`daemon: changes requested on ${id} of ${ref.name}: ${outcome}`)
    return Response.json({ ok: true, outcome, told, ...(card ? { card } : {}) }, nostore)
  }
  /** The owner's note, as a lesson, to the agent (mail from the dashboard) and to the copy that proposed it, if one did. */
  const tellProposer = async (rec: ChangeRecord, text: string): Promise<string[]> => {
    const told: string[] = []
    const tell = o.tell ?? (async (agent: string, t: string) => { await messageBot(home, o.botsDir ?? botsDirOf(home), agent, t, { from: 'dashboard', subject: 'Changes requested on something you learned' }) })
    if (await tell(ref.name, text).then(() => true, () => false)) told.push('agent')
    if (whoOf(rec.source).author) { await tellInstance(home, o.botsDir, ref.name, rec, text); told.push('instance') }
    return told
  }
  /**
   * Request changes on something already saved (applied, then reviewed). "We don't need this" (or keep the original) takes it
   * back, as Flag does (Restore puts it back); any other note asks the Host for a new version, which is saved on its own in
   * turn. A skill, or no Host here: the agent is asked to make the new version itself. The agent is told either way.
   */
  const requestOnSaved = async (cur: ChangeRecord, note: string, kind: RequestKind): Promise<Response> => {
    if (cur.flagged || cur.replacedBy) return no(`${cur.id} was already taken back or replaced`, 409)
    let outcome: 'taken-back' | 'revising' | 'told' | 'put-back'
    let said: string
    let card: string | undefined
    const hostHere = !!maintainerOf(home)
    if (cur.undoes && cur.kind === 'instructions' && cur.op === 'archive') {
      // A rule the agent removed: "we don't need this" (the removal) puts the rule back, in the owner's name.
      if (kind !== 'rewrite') {
        const r = await o.jobs.exclusive(async () => {
          const back = await proposeUndo({ home, agent: ref.name, agentDir: ref.dir, now, id: cur.id, source: 'owner', trigger: 'owner:/learn', why: 'You put it back' })
          const f = await rootInstructions(ref.dir)
          const a = await acceptTaught(back, { home, agentDir: ref.dir, now, by: 'owner', contentHash: sha256(back.content), fileHash: sha256(f.text) })
          if (!a.ok) await deleteChange(home, ref.name, back.id).catch(() => {})
          return a
        }).catch((e: unknown) => (e instanceof ChangeError ? { ok: false as const, error: e.message, status: e.status } : Promise.reject(e)))
        if (!r.ok) return no(r.error, r.status)
        outcome = 'put-back'; said = 'The rule is back. Do not remove it again.'
      } else { outcome = 'told'; said = 'Take this as guidance before removing a rule again.' }
    } else if (cur.undoes || cur.trigger === 'undo') {
      return no(`${cur.id} was already taken back or replaced`, 409)
    } else if (kind !== 'rewrite') {
      const f = await o.jobs.exclusive(() => flagChange({ home, agent: ref.name, agentDir: ref.dir, id: cur.id, now, reason: note }))
      if (!f.ok) return no(f.error, f.status)
      await prunePending(ref.name)
      outcome = 'taken-back'; said = 'It is taken back (they can restore it).'
    } else if (kind === 'rewrite' && cur.kind !== 'skill' && hostHere) {
      const r = await askRewrite(cur.id, note)
      if (!r.ok) return r
      card = ((await r.json()) as { card: string }).card
      outcome = 'revising'; said = 'The Host is writing a new version; it replaces this one.'
    } else {
      outcome = 'told'
      said = 'Make a new version that follows this and propose it.'
    }
    await o.jobs.exclusive(async () => { const live = await readChange(home, ref.name, cur.id); if (live) await saveChange(home, { ...live, asked: [...(live.asked ?? []), { at: now, note, kind }] }) })
    const told = await tellProposer(cur, feedbackText(cur, note, said))
    log(`daemon: changes requested on saved ${cur.id} of ${ref.name}: ${outcome}`)
    return Response.json({ ok: true, outcome, told, ...(card ? { card } : {}) }, nostore)
  }
  if (verb === 'generalize') {
    const refused = dashboardOwner(GENERALIZE_OWNER_ONLY)
    if (refused) return refused
    return askRewrite(id, cleanAsk(b.ask))
  }
  if (verb === 'generalize-revise') {
    const refused = dashboardOwner(GENERALIZE_OWNER_ONLY)
    if (refused) return refused
    return askRevision(id, cleanAsk(b.ask))
  }
  if (verb === 'request-changes') {
    const refused = dashboardOwner(REQUEST_CHANGES_OWNER_ONLY)
    if (refused) return refused
    return requestChanges(id)
  }
  if (verb === 'generalize-result') {
    // The Host's answer. Only for a request that is out, named by its card; it becomes a proposal the owner decides.
    const card = typeof b.card === 'string' ? b.card : ''
    const out = await o.jobs.exclusive(async (): Promise<Response> => {
      const p = (await readPending(home, ref.name))[id]
      if (!p || p.card !== card) return no(`no request to make ${id} general is out for card ${card || '(none given)'}`, 409)
      // Only the Host's card holds the nonce: a caller that merely knows the card id cannot answer for it.
      if (!nonceOk(p, b.nonce)) return no('the nonce on the Host\'s card is missing or wrong: run the command the card gives', 403, { reason: 'bad-nonce' })
      const orig = await readChange(home, ref.name, id)
      if (!orig) return no(`no change ${id} for ${ref.name}`, 404)
      const revising = p.revise ? await readChange(home, ref.name, p.revise) : null
      if (p.revise && (!revising || revising.generalizes?.of !== id || revising.state !== 'queued')) return no(`the rewrite ${p.revise} is not waiting any more`, 409)
      const made = await makeProposal({ home, agent: ref.name, orig, card, by: p.by, text: typeof b.text === 'string' ? b.text : '', ...(typeof b.title === 'string' ? { title: b.title } : {}), now, ...(p.ask ? { ask: p.ask } : {}), ...(revising ? { revising } : {}) })
      if (!made.ok) return no(made.error, made.status)
      log(`daemon: rewrite: ${revising ? 'revision' : 'proposal'} ${made.rec.id} for ${id} of ${ref.name}`)
      return Response.json({ change: view(made.rec, false), ...(revising ? { revised: true } : {}) }, nostore)
    })
    if (!out.ok) return out
    // Apply, then review: the Host's rewrite of a trusted line is saved now (the owner asked for it, and can request changes
    // again in the feed). A rewrite of outside text stays held. The Host's card is closed as on the owner's accept.
    const answered = (await out.clone().json()) as { change: ChangeRecord; revised?: boolean }
    const [a] = await o.jobs.exclusive(() => applyWaiting({ home, botsDir: o.botsDir ?? botsDirOf(home), agent: ref.name, agentDir: ref.dir, now, only: answered.change.id, log }))
    if (!a) return out
    await closeCard(a.generalizes!, 'saved on its own')
    log(`daemon: rewrite ${a.id} saved on its own for ${ref.name}`)
    return Response.json({ change: view(a, false), saved: true, ...(answered.revised ? { revised: true } : {}) }, nostore)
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
        if ((await prunePending(ref.name))[g.of]) return no('the Host is revising this rewrite: wait for it, or decline', 409)
        const r = await o.jobs.exclusive(async () => { const live = await readChange(home, ref.name, id); return live?.generalizes ? acceptGeneralized(live, { home, agent: ref.name, agentDir: ref.dir, now }) : null })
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
      await dropRewrite(cur)
      return Response.json({ ok: true }, nostore)
    }
  }
  if (verb === 'flag' || verb === 'restore') {
    // Flag takes a learned line back; Restore puts it back. Like promote: the owner's signed-in session, from this dashboard, never the agent or the command line.
    const only = verb === 'flag' ? FLAG_OWNER_ONLY : RESTORE_OWNER_ONLY
    const refused = dashboardOwner(only)
    if (refused) return refused
    if (verb === 'restore') {
      const back = await o.jobs.exclusive(() => restoreChange({ home, agent: ref.name, agentDir: ref.dir, id, now }))
      if (!back.ok) return no(back.error, back.status)
      log(`daemon: brain change ${id} restored for ${ref.name}`)
      return Response.json({ change: view(back.rec, false) }, nostore)
    }
    const r = await o.jobs.exclusive(() => flagChange({ home, agent: ref.name, agentDir: ref.dir, id, now, ...(typeof b.reason === 'string' ? { reason: b.reason } : {}) }))
    if (!r.ok) return no(r.error, r.status)
    await prunePending(ref.name)
    log(`daemon: brain change ${id} flagged for ${ref.name}`)
    return Response.json({ change: view(r.rec, false) }, nostore)
  }
  if (verb === 'undo') {
    try {
      const rec = await o.jobs.exclusive(() => proposeUndo({ home, agent: ref.name, agentDir: ref.dir, now, id, trigger: 'undo', source: owner ? 'owner' : `agent:${ref.name}` }))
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
    const r = await o.jobs.exclusive(async () => { const rec = await readChange(home, ref.name, id); return rec ? acceptTaught(rec, { home, agentDir: ref.dir, now, by: 'owner', contentHash, fileHash: shownFile }) : null })
    if (!r) return no(`no change ${id} for ${ref.name}`, 404)
    if (!r.ok) return no(r.error, r.status, r.rec.state === 'stale' ? { reason: 'stale' } : undefined)
    log(`daemon: taught change ${r.rec.id} accepted for ${ref.name}: ${r.path}`)
    return Response.json({ change: view(r.rec, true), path: r.path, check: r.rec.check }, nostore)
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
    if (verb === 'drop') await prunePending(ref.name)
    if (verb === 'promote' && r.rec.state === 'accepted') { const pp = partOf(targetOf(r.rec).rel); if (pp) await queueNotice(home, ref.name, { part: pp.part, path: pp.path, source: whoOf(r.rec.source).label, ...(whoOf(r.rec.source).author ? { author: whoOf(r.rec.source).author! } : {}), commit: '', at: now }) }
    log(`daemon: quarantined brain change ${r.rec.id} ${verb === 'promote' ? 'promoted' : 'dropped'} for ${ref.name} (${r.rec.source})`)
    return Response.json({ change: view(r.rec, false), ...(r.path ? { path: r.path } : {}) }, nostore)
  }
  const d = await declineOne(id, typeof b.reason === 'string' ? b.reason : '')
  if (!d.ok) return d.res
  const rec = d.rec
  await tellInstance(home, o.botsDir, ref.name, rec, `${ref.name} declined your proposed ${rec.kind} '${rec.name}' (${rec.id}). Reason: ${rec.reason ?? ''}`)
  return Response.json({ change: view(rec, false), told: d.told }, nostore)
}
