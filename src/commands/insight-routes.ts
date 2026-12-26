// The read-only insight routes: the schedules and the calendar, what is in a bot's
// folder, the links bots declare, usage and telemetry from their transcripts, the
// fleet and recent activity, and what one bot did on its other channels.

import { hiddenFrom, isMaintainerBot, maintainerOf, rosterFor } from '../host/index.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { leadBot, leadHasFullScope, botRefs, resolveBotRef, type RosterOpts, gatherLinks, LINKS_FILE, telegramStateDirOf, configSet } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { helperSteps, listHelpers } from '../lib/claude/helpers.ts'
import { browseBotDir, fileBrowserPolicy, readBotAsset, readBotFile } from '../lib/bot/botfiles.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import { inventoryBot } from '../lib/bot/inspect.ts'
import { parseWhySources } from '../lib/bot/why-parse.ts'
import { verifyWhySources } from '../lib/bot/why-verify.ts'
import { mergeRemoteFleet, parseRemoteBot, RemoteAddressError, type RemoteServices } from '../computers/index.ts'
import { ACTIVITY_LIMIT, readChannelActivity } from '../lib/claude/channel-activity.ts'
import { clearSwitchRecord } from '../session/app.ts'
import { declaredProjectsRoot, CLAUDE_MODEL_LIST, harnessNamed, type HarnessAdapter, isModelId, isOllamaModel, type ModelList, modelLists, providerUrl } from '../harness/index.ts'
import { aboutOf, harnessOf } from '../harness/which.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { chatOf } from '../chat/index.ts'
import { OWNER_READER, readMarksOf } from '../notifications/index.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { resolveOperator } from '../lib/core/operator.ts'
import { gatherActivity } from './activity.ts'
import { gatherBriefs, gatherFleet } from '../agents/app.ts'
import { errorText, failed, homeOf, knownBots, remoteBotIn } from './route-kit.ts'
import { hasFullAccess, ownerSessionRefusal, requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { schedulesOf, schedulesOnComputer } from '../schedules/index.ts'
import { parseLocalDate, computerZone } from '../lib/core/dates.ts'
import { observedModel } from '../lib/claude/observed-model.ts'
import { readEffort, modelOf } from '../agent-settings/launch.ts'
import { gatherPlanMeter, refreshAccountsHere, gatherSpend, gatherWindow, usageSources } from '../plan/app.ts'
import { planLeft, type ProviderLimitsOpts, providerPlans, planUsage } from '../plan/index.ts'
import { scopeAllows } from '../access/view.ts'
import { join } from 'node:path'
import { skillSourcesForBot } from '../skills/index.ts'
import { attachTelegramMedia, readTelegramLog } from '../telegram/index.ts'

export interface InsightOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  remote: RemoteServices
  /** The models `agy models` lists (tests pass their own). */
  agyModels?: typeof modelLists.antigravity
  /** The models `grok models` lists (tests pass their own). */
  grokModels?: typeof modelLists.grok
  codexModels?: typeof modelLists.codex
  /** Where the plan readers look for provider CLIs (tests use an isolated path and home). */
  providerLimits?: Pick<ProviderLimitsOpts, 'pathEnv' | 'userHome' | 'timeoutMs'>
  /** Adds the workers' Stewards to the agent list, for the owner's own session only (workers/steward-routes.ts). */
  withStewards?: (bots: { bot: string }[]) => Promise<{ bot: string }[]>
  /** The models installed in an Ollama, by its address (tests pass their own). */
  ollamaModels?: typeof modelLists.ollama
}

/** Claude Code takes aliases it knows itself; no call is made to list them (ui/botcmd.ts). */
const claudeModels: ModelList = CLAUDE_MODEL_LIST

/** May this caller use the plan's Refresh (POST /api/capacity/plan)? Only then may its page start a read. */
const mayRefreshPlan = (ctx: RouteCtx): boolean =>
  requireFull(ctx.access) === null && (!ctx.scope || scopeAllows(ctx.scope, 'POST', '/api/capacity/plan'))

const HELPERS_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/helpers$/
const MODEL_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/model$/
const ACTIVITY_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/activity$/
/** The same for a bot on another computer: `<bot>@<host>` (the `@` arrives as %40). */
const REMOTE_ACTIVITY_RE = /^\/api\/bot\/([^/]+)\/activity$/

/**
 * The three fleet reads a bot's Schedules and Activity tabs make with `?bot=`. With
 * `?bot=<bot>@<host>` they are read from that computer (remote-chat-proxy.ts: GET only, full
 * access only); without, they are this computer's.
 */
const BOT_READS = { '/api/calendar': 'calendar', '/api/schedules/runs': 'scheduleRuns', '/api/activity': 'events' } as const

/**
 * Another computer listed here with `--chat` may make those three reads for ONE bot of this
 * computer (`?bot=`, access/host-credential.ts), for its own dashboard's read-only tabs.
 * Anything else a host asks of them is refused here too, not only by the gate.
 */
function hostRead(ctx: RouteCtx, url: URL, home: string): Response | null {
  if (ctx.access !== 'host' && ctx.via !== 'host') return null
  const bot = url.searchParams.get('bot') ?? ''
  if (!(ctx.host?.chat === true && /^[A-Za-z0-9._-]{1,64}$/.test(bot))) return no('not allowed from this device', 403)
  return isMaintainerBot(home, bot) ? no('this is a computer\'s Steward: only its owner reads it, on that computer\'s own dashboard', 403) : null
}

export async function insightRoutes(req: Request, url: URL, ctx: RouteCtx, o: InsightOpts): Promise<Response | null> {
  // Lists of every agent leave the Steward out for a caller it never answers.
  const bots = { ...knownBots(o), ...rosterFor(ctx, homeOf(o)) }
  const running = { ...bots, hasSession: o.hasSession }
  const scheds = schedulesOnComputer(running)
  const read = BOT_READS[url.pathname as keyof typeof BOT_READS]
  if (read) {
    const addr = remoteBotIn(url.searchParams.get('bot'), { decoded: true })
    if (addr instanceof Response) return addr
    if (addr) {
      const denied = requireFull(ctx.access)
      if (denied) return denied
      return o.remote.proxy[read](req, url, addr)
    }
    const refused = hostRead(ctx, url, homeOf(o))
    if (refused) return refused
  }
  if (url.pathname === '/api/schedules' || url.pathname === '/api/calendar') {
    try {
      if (url.pathname === '/api/calendar') {
        const days = Math.min(42, Math.max(1, Number(url.searchParams.get('days')) || 7))
        // ?bot=: one bot's (another computer's Schedules tab for it). Its instruction text stays
        // here when another computer asks: that page does not draw it.
        // ?from=YYYY-MM-DD is the first day to draw (local midnight). A bad date is ignored.
        // Only a page that names its days (day, week, month) draws the past, so only it has its failed runs marked.
        const bot = url.searchParams.get('bot')
        const now = new Date()
        const fromRaw = url.searchParams.get('from')
        // Clamped to a year either side of now: the schedules' look-back scans cost by how far they go.
        const asked = (fromRaw && parseLocalDate(fromRaw)?.date) || now
        const YEAR = 366 * 86_400_000
        const from = new Date(Math.min(now.getTime() + YEAR, Math.max(now.getTime() - YEAR, asked.getTime())))
        const cal = await scheds.calendar({ from, days, now, ...(bot ? { bot } : {}), problems: !!fromRaw, waitMs: 700 })
        if (ctx.access === 'host') for (const d of cal.days) for (const e of d.events) e.body = ''
        return Response.json({ ...cal, zone: computerZone() }, nostore)
      }
      return Response.json(await scheds.list(), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Did the schedules run: each one's last run, and its runs and missed slots over the last
  // ?days= days (1-7, default 7), read from the transcripts (schedules/history.ts). ?bot= for one.
  if (url.pathname === '/api/schedules/runs') {
    try {
      const days = Number(url.searchParams.get('days')) || undefined
      const bot = url.searchParams.get('bot') || undefined
      return Response.json(await scheds.runs({ days, bot }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // One schedule in full: GET /api/schedules/detail?bot=&name= (schedules/detail.ts). The
  // name is checked against the files the list shows, and the prompt goes out size-capped and
  // with secrets masked. Read-only; nothing here writes a schedule.
  if (url.pathname === '/api/schedules/detail') {
    if (req.method !== 'GET') return no('GET only', 405)
    const bot = url.searchParams.get('bot') ?? ''
    const name = url.searchParams.get('name') ?? ''
    if (!bot || !name) return no('missing ?bot= or ?name=', 400)
    try {
      const found = await scheds.detail({ bot, name })
      if (found.ok && found.detail.check) found.detail.check.canApprove = ownerSessionRefusal(ctx) === null
      return found.ok ? Response.json(found.detail, nostore) : no(found.error, found.status)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  // The output of a check that found work. The id has to be one the check log lists as fired,
  // and the file is streamed, so a large one is not held in memory.
  if (url.pathname === '/api/schedules/payload') {
    if (req.method !== 'GET') return no('GET only', 405)
    const refused = hostRead(ctx, url, homeOf(o))
    if (refused) return refused
    const bot = url.searchParams.get('bot') ?? ''
    const id = url.searchParams.get('id') ?? ''
    try {
      const ref = await resolveBotRef(bot, bots)
      const path = ref && schedulesOf({ home: homeOf(o), agent: ref.name, dir: ref.dir }).firedPayload(id)
      if (!path) return no('not found', 404)
      const file = Bun.file(path)
      if (!(await file.exists())) return no('not found', 404)
      return new Response(file, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  // Per-bot inventory: skills, MCP servers, memories. Read-only scan of the bot's folder.
  if (url.pathname === '/api/bot-inventory') {
    const name = url.searchParams.get('bot') ?? ''
    if (!name) return Response.json({ error: 'missing ?bot=' }, { status: 400 })
    try {
      const ref = await resolveBotRef(name, bots)
      if (!ref) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
      const userHome = homedir()
      const inv = await inventoryBot(ref.name, ref.dir, userHome, homeOf(o))
      return Response.json({ ...inv, userHome }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Where each skill an agent will load comes from (built in, its brain, shared, user, synced, plugins).
  if (url.pathname === '/api/bot-skill-sources') {
    const name = url.searchParams.get('bot') ?? ''
    if (!name) return Response.json({ error: 'missing ?bot=' }, { status: 400 })
    try {
      const r = await skillSourcesForBot(name, { seeyouraiHome: homeOf(o), userHome: homedir(), botsDir: bots.botsDir })
      if (!r) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
      return Response.json(r, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // The sources an agent named under a /why answer, checked against its own folder: POST {bot, text} -> {sources}, each with
  // verified true / false / null (lib/bot/why-verify.ts). Reads only the named note, skill and instructions file. Owner's dashboard only.
  if (url.pathname === '/api/bot-why-sources') {
    if (req.method !== 'POST') return no('POST only', 405)
    const denied = requireFull(ctx.access)
    if (denied) return denied
    try {
      const body = (await req.json().catch(() => null)) as { bot?: unknown; text?: unknown } | null
      const name = typeof body?.bot === 'string' ? body.bot : ''
      if (!name) return no('missing bot', 400)
      if (typeof body?.text !== 'string') return no('missing text', 400)
      const ref = await resolveBotRef(name, bots)
      if (!ref) return no(`unknown agent: ${name} (unknown bot)`, 404)
      const block = parseWhySources(body.text.slice(0, 20_000))
      if (!block) return Response.json({ sources: [] }, nostore)
      const report = await skillSourcesForBot(ref.name, { seeyouraiHome: homeOf(o), userHome: homedir(), botsDir: bots.botsDir })
      const skills = new Set((report?.skills ?? []).map(k => k.name))
      return Response.json({ sources: await verifyWhySources(block.sources, { dir: ref.dir, skills }) }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Read-only file browsing in one bot's folder. Containment, denylist and size
  // rules live in lib/bot/botfiles.ts; this maps its error codes to HTTP statuses.
  if (url.pathname === '/api/bot-files' || url.pathname === '/api/bot-file') {
    const name = url.searchParams.get('bot') ?? ''
    const path = url.searchParams.get('path') ?? ''
    if (!name) return Response.json({ error: 'missing ?bot=' }, { status: 400 })
    try {
      const ref = await resolveBotRef(name, bots)
      if (!ref) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
      const data = url.pathname === '/api/bot-files'
        ? await browseBotDir(ref.name, ref.dir, path)
        : await readBotFile(ref.name, ref.dir, path)
      return Response.json({ ...data, policy: fileBrowserPolicy }, nostore)
    } catch (err) {
      const code = (err as { code?: string }).code
      const status = code === 'EACCES' ? 403 : code === 'ENOENT' ? 404 : code === 'EBINARY' || code === 'EISDIR' ? 415 : 500
      return failed(err, status)
    }
  }
  // Images a bot publishes about its own work (from links.json). Streams bytes,
  // which /api/bot-file refuses to do. Limits live in botfiles.ts.
  if (url.pathname === '/api/bot-asset') {
    const name = url.searchParams.get('bot') ?? ''
    const path = url.searchParams.get('path') ?? ''
    if (!name) return Response.json({ error: 'missing ?bot=' }, { status: 400 })
    try {
      const ref = await resolveBotRef(name, bots)
      if (!ref) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
      const asset = await readBotAsset(ref.name, ref.dir, path)
      return new Response(Bun.file(asset.abs), {
        headers: {
          'content-type': asset.contentType,
          'content-length': String(asset.size),
          // An SVG served from this origin could run script as the dashboard. This policy
          // makes it inert wherever it is opened and it still paints inside an <img>.
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        },
      })
    } catch (err) {
      const code = (err as { code?: string }).code
      const status = code === 'EACCES' ? 403 : code === 'ENOENT' ? 404
        : code === 'ETYPE' || code === 'EISDIR' ? 415 : code === 'E2BIG' ? 413 : 500
      return failed(err, status)
    }
  }
  // Links each bot declares in its own links.json (agents/links.ts). `?bot=` for
  // one bot; `?probe=1` also checks reachability (opt-in: real network calls).
  if (url.pathname === '/api/links') {
    const probe = url.searchParams.get('probe') === '1'
    const ownPort = Number(process.env.SEEYOURAI_PORT) || DEFAULT_PORT
    const name = url.searchParams.get('bot')
    const wantFleet = url.searchParams.get('fleet') === '1' && url.searchParams.get('local') !== '1'
    try {
      if (name) {
        const ref = await resolveBotRef(name, bots)
        if (!ref) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
        if (ctx.via === 'host' && isMaintainerBot(homeOf(o), ref.name)) return no('this is a computer\'s Steward: only its owner reads it, on that computer\'s own dashboard', 403)
        const [one] = await gatherLinks([{ name: ref.name, dir: ref.dir }], { probe, ownPort })
        return Response.json(one, nostore)
      }
      const [all, peer] = await Promise.all([
        gatherLinks((await botRefs(bots)).filter(b => !(ctx.via === 'host' && isMaintainerBot(homeOf(o), b.name))).map(b => ({ name: b.name, dir: b.dir })), { probe, ownPort }),
        // The other computers' links too: only when asked (`fleet=1`, one call per computer), and
        // never when a peer is the one asking (`local=1`), so hosts do not list each other's back.
        wantFleet ? o.remote.links.get({ probe }) : null,
      ])
      return Response.json(
        {
          generatedAt: new Date().toISOString(), file: LINKS_FILE, bots: all,
          ...(peer ? { remote: peer.bots, hosts: peer.hosts } : {}),
        },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  // The last N hours by what started each turn, by card and by where it ran (plan/usage-window-run.ts). ?hours= (default 24, at most 720).
  if (url.pathname === '/api/usage/window') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const hours = Math.min(720, Math.max(0.1, Number(url.searchParams.get('hours')) || 24))
      return Response.json(await gatherWindow({ hours, bots: known, ...await usageSources(homeOf(o), hiddenFrom(ctx, homeOf(o))) }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Tokens and cost from the transcripts here, and `spend`: the page's four numbers, jobs and clones on every computer included (plan/spend.ts).
  if (url.pathname === '/api/usage') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const { buckets: _buckets, ...usage } = await gatherSpend({ bots: known, ...await usageSources(homeOf(o), hiddenFrom(ctx, homeOf(o))) })
      return Response.json(usage, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // The 7-day plan meter per Claude account, its burn rate and pace, and what a dollar of work is
  // worth in meter points: all estimates (plan/meter.ts).
  if (url.pathname === '/api/plan-meter') {
    try {
      const home = homeOf(o)
      const [report, others] = await Promise.all([
        gatherPlanMeter({ home, bots }).finally(() => { if (mayRefreshPlan(ctx)) void refreshAccountsHere(home) }),
        providerPlans.cached({ ...o.providerLimits, home }, mayRefreshPlan(ctx)),
      ])
      const providers = others.filter(p => p.shown).map(({ id, name, meter }) => ({ id, name, meter }))
      return Response.json({ ...report, providers }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Tool, MCP and per-model token/cost telemetry read from the bots' transcripts
  // (plan/telemetry.ts). Read-only, credential values masked. ?bot=, ?sinceHours= (default 24).
  if (url.pathname === '/api/telemetry') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const bot = url.searchParams.get('bot') ?? undefined
      const sinceHours = Math.min(720, Math.max(1, Number(url.searchParams.get('sinceHours')) || 24))
      return Response.json(await planUsage.events({ bots: known, bot, sinceHours }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // How many agents and sub-agents ran, on which models, how deep, and their tokens
  // (plan/capacity.ts), beside the plan meter. ?window=now|hour|today|week (default today).
  // Claude's meter is the cached reading only (plan/limits.ts): bot sessions keep it warm, and
  // POST /api/capacity/plan below is its only live read. The other providers' old numbers are read
  // again in the background (plan/provider-refresh.ts), for a caller that may use Refresh.
  if (url.pathname === '/api/capacity') {
    const window = url.searchParams.get('window') ?? 'today'
    if (!planUsage.isCapacityWindow(window)) return Response.json({ error: 'window must be now, hour, today or week' }, { status: 400, ...nostore })
    try {
      const home = homeOf(o)
      const refs = await botRefs(bots)
      const list = await Promise.all(refs.map(async r => ({
        name: r.name,
        dir: r.dir,
        running: await o.hasSession(r.session),
        projectsRoot: await readFile(botEnvPath(botsDirOf(home), r.name), 'utf8')
          .then(t => declaredProjectsRoot(parseEnvFile(t), home, r.name)).catch(() => undefined),
      })))
      const [capacity, plan, others] = await Promise.all([
        planUsage.capacity({ bots: list, window }),
        planLeft.claude({ cacheOnly: true, ttlMs: Number.POSITIVE_INFINITY, home }),
        providerPlans.cached({ ...o.providerLimits, home }, mayRefreshPlan(ctx)),
      ])
      const meterOf = (id: string) => others.find(p => p.id === id)?.meter
      const [agyPlan, grokPlan, codexPlan] = [meterOf('antigravity'), meterOf('grok'), meterOf('codex')]
      return Response.json({ ...capacity, plan, agyPlan, grokPlan, codexPlan }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // The plan meter's Refresh: one live read (it reads Claude Code's credentials), which also
  // updates the cached reading every other caller serves. Only when asked, never on a poll, and
  // only for a device with full access.
  if (url.pathname === '/api/capacity/plan') {
    if (req.method !== 'POST') return Response.json({ error: 'POST to refresh the plan meter' }, { status: 405, ...nostore })
    const refused = requireFull(ctx.access)
    if (refused) return refused
    const home = homeOf(o)
    const [plan, others] = await Promise.all([
      planLeft.claude({ fresh: true, home }),
      providerPlans.fresh({ ...o.providerLimits, home }),
    ])
    return Response.json({ ...plan, agyPlan: others.antigravity, grokPlan: others.grok, codexPlan: others.codex }, nostore)
  }
  // Fleet status per bot. Bots on other computers are appended as `<bot>@<host>`
  // unless ?local=1, which peers send so hosts never list each other's lists back.
  // /api/bots is the same list, briefly: no transcripts, no usage, and it never waits on a
  // peer's own /api/fleet, so a page can draw from it at once (fleet.ts gatherBriefs).
  if (url.pathname === '/api/fleet' || url.pathname === '/api/bots') {
    try {
      const brief = url.pathname === '/api/bots'
      const wantRemote = url.searchParams.get('local') !== '1'
      // This computer and the others at the same time: a slow peer and a slow local read overlap.
      const [local, remote] = await Promise.all([
        brief ? gatherBriefs(running) : gatherFleet(running),
        wantRemote ? (brief ? o.remote.fleet.list() : o.remote.fleet.get()) : null,
      ])
      const list = remote ? mergeRemoteFleet(local, remote) : local
      // The lead bot (agents/lead.ts) is one of THIS computer's bots, flagged on its row.
      const lead = leadBot(homeOf(o), o.botsDir ?? botsDirOf(homeOf(o)))
      const full = lead !== null && leadHasFullScope(homeOf(o), o.botsDir ?? botsDirOf(homeOf(o)))
      if (lead) for (const b of list.bots as { bot: string; lead?: boolean; leadFullScope?: boolean; remote?: unknown }[]) if (b.bot === lead && !b.remote) { b.lead = true; if (full) b.leadFullScope = true }
      // This computer's Steward (host/role.ts), flagged on its row as the lead is.
      const maintainer = maintainerOf(homeOf(o))?.name
      if (maintainer) for (const b of list.bots as { bot: string; maintainer?: boolean; remote?: unknown }[]) if (b.bot === maintainer && !b.remote) b.maintainer = true
      // Another computer never sees it: only its owner reads it, on this computer's own dashboard.
      if (maintainer && (ctx.access === 'host' || ctx.via === 'host')) list.bots = (list.bots as { bot: string; remote?: unknown }[]).filter(b => b.remote || b.bot !== maintainer) as typeof list.bots
      // Each bot's last chat line is a person's words: only for a device with full access (a
      // peer host asking ?local=1 gets the list without them).
      // The newest line on any channel (lastActivity) also goes to a listed host that may read this
      // computer's chats, so its Home can show it on the bot's row.
      const chatHost = ctx.access === 'host' && ctx.host?.chat === true
      // Where a bot's code is on disk stays on this computer's own signed-in pages: not for a peer
      // (?local=1) and not for a device without full access.
      const ownPages = hasFullAccess(ctx.access) && wantRemote
      if (!ownPages) for (const b of list.bots as { startedPath?: unknown }[]) delete b.startedPath
      // How far the owner has read each chat, on any device: the unread counts use it. Never a peer's or a member's to see.
      if (ownPages && !ctx.person && ctx.scope !== 'member') {
        const marks = readMarksOf(homeOf(o))
        list.bots = (list.bots as { bot: string; remote?: unknown }[]).map(b => {
          const m = b.remote ? undefined : marks.of(OWNER_READER, b.bot, THREAD)
          return m ? { ...b, read: { id: m.id, ts: m.ts } } : b
        }) as typeof list.bots
      }
      if (!hasFullAccess(ctx.access)) {
        for (const b of list.bots as { lastChat?: unknown; lastActivity?: unknown; permissionsWaiting?: unknown }[]) {
          delete b.lastChat
          delete b.permissionsWaiting
          if (!chatHost) delete b.lastActivity
        }
      }
      if (wantRemote && o.withStewards) list.bots = await o.withStewards(list.bots as { bot: string }[]) as typeof list.bots
      return Response.json(list, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // GET /api/bot/<name>/activity?limit=: what the bot did on Telegram, mail and schedules, read
  // from the tails of its transcripts (lib/claude/channel-activity.ts) for the Chat timeline.
  // The text is the people's own, so a full-access device only, or another seeyourai computer listed
  // here to read this computer's chats (`auth hosts add <name> --chat`: access/host-credential
  // hostRoute), which already reads the web chats and each bot's newest line on any channel
  // (lastActivity in /api/fleet). A Telegram item is named by person (never by chat number) and
  // carries `operator: true` when it is the operator's own direct chat.
  // For `<bot>@<host>` the same list is read from that host (remote-chat-proxy.ts activity()): this
  // device needs full access, so a host calling in can never relay through here to a third.
  // GET /api/bot/<name>/helpers: what each sub-agent of its live session is doing (lib/claude/helpers.ts):
  // running first, then those that finished in the last two hours, each with its newest step as one
  // line. ?id=<helper> answers that helper's last steps instead. The same level as the sub-agent count
  // in /api/fleet and /api/capacity (a chat device): descriptions and tool names, never a tool's output.
  const helpersRoute = HELPERS_RE.exec(url.pathname)
  if (helpersRoute) {
    if (req.method !== 'GET') return no('GET only', 405)
    try {
      const ref = await resolveBotRef(helpersRoute[1]!, bots)
      if (!ref) return no(`unknown agent: ${helpersRoute[1]} (unknown bot)`, 404)
      const home = homeOf(o)
      const bot = {
        name: ref.name,
        dir: ref.dir,
        running: await o.hasSession(ref.session),
        projectsRoot: await readFile(botEnvPath(botsDirOf(home), ref.name), 'utf8')
          .then(t => declaredProjectsRoot(parseEnvFile(t), home, ref.name)).catch(() => undefined),
      }
      const id = url.searchParams.get('id')
      if (id !== null) {
        const steps = await helperSteps(bot, id)
        return steps ? Response.json({ id, steps }, nostore) : no(`no such helper: ${id}`, 404)
      }
      return Response.json({ helpers: await listHelpers(bot) }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // GET /api/bot/<name>/model: the model it last ran on (read off its transcript), the model its
  // launch command names if any, and the configured effort with where that comes from. A model
  // id and a level are no one's words, so no full access is needed. Cheap: one tail read.
  // An Antigravity or Grok Build bot (BOT_HARNESS) answers from its hooks' state file instead. With
  // ?choices=1 every bot lists the models it can take: Claude Code its aliases, the others what
  // `agy models` / `grok models` name (run again with &refresh=1, at most once a minute:
  // harness/shared/model-choices.ts). POST {model} sets the flag in its BOT_CMD ('' = the tool's own
  // default), full access only, applied at its next restart. A bot on a provider (Ollama) lists the models installed in its Ollama
  // (/api/tags) and POST sets BOT_PROVIDER_MODEL, which it reads at launch: also its next restart.
  const modelRoute = MODEL_RE.exec(url.pathname)
  if (modelRoute) {
    if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
    try {
      const ref = await resolveBotRef(modelRoute[1]!, bots)
      if (!ref) return no(`unknown agent: ${modelRoute[1]} (unknown bot)`, 404)
      const home = homeOf(o)
      const botsDir = o.botsDir ?? botsDirOf(home)
      const raw = await readFile(botEnvPath(botsDir, ref.name), 'utf8')
        .then(t => parseEnvFile(t), () => ({} as Record<string, string>)) // a folder bot has no .env
      const botCmd = raw.BOT_CMD ?? ''
      const kind = harnessOf(raw).harness.kind
      const tool = harnessNamed(kind)
      // A program's model list; a test's own list stands in for the program's.
      const injected: Partial<Record<string, { get(refresh: boolean): Promise<ModelList> }>> = { codex: o.codexModels, grok: o.grokModels, antigravity: o.agyModels }
      const modelsOf = (p: HarnessAdapter, refresh: boolean): Promise<ModelList> => injected[p.kind]?.get(refresh) ?? p.models!.list(refresh)
      const wantChoices = url.searchParams.get('choices') === '1'
      const refresh = url.searchParams.get('refresh') === '1'
      // A bot on a provider (Ollama) keeps its model in BOT_PROVIDER_MODEL, not in BOT_CMD.
      const provider = tool.takesClaudeSettings && !!raw.BOT_PROVIDER
      if (req.method === 'POST') {
        // One shape for every tool: {model} sets its flag in BOT_CMD ('' takes it out: the tool's own default).
        const denied = requireFull(ctx.access)
        if (denied) return denied
        const body = (await req.json().catch(() => null)) as { model?: unknown; effort?: unknown } | null
        const model = typeof body?.model === 'string' ? body.model.trim() : null
        if (provider) {
          // No System default here: launch refuses a provider bot without a model.
          if (!model || !isOllamaModel(model)) return no('model: the name of a model installed in Ollama', 400)
          await configSet(botsDir, ref.name, 'BOT_PROVIDER_MODEL', model)
          clearSwitchRecord(providerStateDir(homeOf(o), ref.name))
          return Response.json({ ok: true, configured: model, restart: true }, nostore)
        }
        if (model === null || (model && !isModelId(model))) return no('model: an id from the list, or "" for the default', 400)
        const launchCmd = botCmd || (tool.status && tool.bin ? tool.defaultCmd : '')
        if (!launchCmd) return no('this agent has no launch command (BOT_CMD) to set a model in', 400)
        const effort = body?.effort
        if (tool.effort?.valid && effort !== undefined && effort !== '' && !tool.effort.valid(effort)) return no(`Choose a ${tool.label} reasoning effort or use the default`, 400)
        let next = tool.model.with(launchCmd, model)
        if (tool.effort?.with && typeof effort === 'string') next = tool.effort.with(next, effort)
        await configSet(botsDir, ref.name, 'BOT_CMD', next)
        clearSwitchRecord(providerStateDir(homeOf(o), ref.name)) // a model change with no restart is not a switch to check
        return Response.json({ ok: true, configured: tool.model.of(next), restart: true }, nostore)
      }
      // ?harness=<tool>: the models a tool would offer this bot, to choose from before switching to it.
      const forTool = url.searchParams.get('harness')
      if (req.method === 'GET' && wantChoices && forTool) {
        const asked = forTool === 'ollama' ? undefined : aboutOf(forTool)
        const program = asked ? harnessNamed(asked.kind) : undefined
        const choices = program?.models ? await modelsOf(program, program.models.fresh || refresh)
          : forTool === 'ollama' ? await (async () => {
            const endpoint = providerUrl(raw)
            return endpoint.error ? { models: [], at: null, error: endpoint.error } : await (o.ollamaModels ?? modelLists.ollama)(endpoint.url).get(refresh)
          })()
          : null
        if (!choices) return no('harness: claude-code, claude-agent-sdk, antigravity, grok, codex or ollama', 400)
        return Response.json({ bot: ref.name, choices }, nostore)
      }
      if (tool.status && tool.effort) {
        // A program with hooks says itself which model it runs; its launch command says which one it was told to.
        const st = tool.status(join(ref.dir, '.watchdog'))
        const choices = wantChoices ? await modelsOf(tool, refresh) : undefined
        return Response.json({
          bot: ref.name,
          harness: kind,
          observed: st.model ? { model: st.model, at: new Date(st.at!).toISOString() } : null,
          configured: tool.model.of(botCmd || tool.defaultCmd),
          effort: tool.effort.of(botCmd),
          ...(choices ? { choices } : {}),
        }, nostore)
      }
      const root = declaredProjectsRoot(raw, home, ref.name)
      const observed = await observedModel(ref.dir, root)
      const effort = await readEffort({ botDir: ref.dir, botCmd, env: raw, observedModel: observed?.model ?? null })
      if (provider) {
        // Ollama's own list; an Ollama that does not answer comes back as `error`, the bot keeps its model.
        const endpoint = providerUrl(raw)
        const choices = !wantChoices ? undefined
          : endpoint.error ? { models: [], at: null, error: endpoint.error }
          : await (o.ollamaModels ?? modelLists.ollama)(endpoint.url).get(refresh)
        return Response.json({ bot: ref.name, observed, configured: raw.BOT_PROVIDER_MODEL?.trim() || null, effort, provider: true, ...(choices ? { choices } : {}) }, nostore)
      }
      return Response.json({ bot: ref.name, observed, configured: modelOf(botCmd), effort, ...(tool.model.setting ? { harness: kind } : {}), ...(wantChoices ? { choices: claudeModels } : {}) }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  const activity = ACTIVITY_RE.exec(url.pathname)
  const remoteActivity = activity ? null : REMOTE_ACTIVITY_RE.exec(url.pathname)
  if (remoteActivity) {
    const denied = requireFull(ctx.access)
    if (denied) return denied
    let addr: ReturnType<typeof parseRemoteBot>
    try {
      addr = parseRemoteBot(decodeURIComponent(remoteActivity[1]!))
    } catch (err) {
      return no(err instanceof RemoteAddressError ? err.message : 'bad agent name', 400)
    }
    if (!addr) return no('not an agent name', 400)
    return o.remote.proxy.activity(req, url, addr)
  }
  if (activity) {
    const chatHost = ctx.access === 'host' && ctx.host?.chat === true
    const denied = chatHost ? null : requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    try {
      const ref = await resolveBotRef(activity[1]!, bots)
      if (!ref) return no(`unknown agent: ${activity[1]} (unknown bot)`, 404)
      if (ctx.via === 'host' && isMaintainerBot(homeOf(o), ref.name)) return no('this is a computer\'s Steward: only its owner reads it, on that computer\'s own dashboard', 403)
      const limit = Math.min(300, Math.max(1, Number(url.searchParams.get('limit')) || ACTIVITY_LIMIT))
      const home = homeOf(o)
      const raw = await readFile(botEnvPath(o.botsDir ?? botsDirOf(home), ref.name), 'utf8')
        .then(t => parseEnvFile(t), () => null) // a folder bot has no .env
      // A provider bot keeps its transcripts in its own config folder.
      const root = raw ? declaredProjectsRoot(raw, home, ref.name) : undefined
      // Its Telegram messages with the operator are told apart from everyone else's (the chat id stays here).
      const operatorChatId = resolveOperator(raw ?? {}, home).chatId
      // An agent on Antigravity, Grok Build or Codex has no Claude transcript: its Telegram messages come from
      // the log our telegram channel keeps (telegram/log.ts); its mail and schedules are not read here.
      const hookHarness = raw && harnessOf(raw).harness.messages !== 'channels'
      const items = hookHarness
        ? readTelegramLog(telegramStateDirOf(home, ref.name, raw), { limit, ...(operatorChatId ? { operatorChatId } : {}) })
        : readChannelActivity(ref.dir, { limit, keepPaths: true, ...(root ? { root } : {}), ...(operatorChatId ? { operatorChatId } : {}) }).items
      // Telegram's pictures and files are copied into the bot's chat store, so the page shows them like web attachments.
      return Response.json({ bot: ref.name, items: attachTelegramMedia(items, chatOf(home, ref.name).paths.attachments) }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  if (url.pathname === '/api/activity') {
    try {
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 300))
      const sinceHours = Number(url.searchParams.get('sinceHours')) || undefined
      // ?bot=: one bot's (its page's Activity tab), so its events are not crowded out of `limit`.
      const bot = url.searchParams.get('bot') || undefined
      return Response.json(
        await gatherActivity({ ...bots, hasSession: o.hasSession, limit, sinceHours, bot }),
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  return null
}
