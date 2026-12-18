// The read-only insight routes: the schedules and the calendar, what is in a bot's
// folder, the links bots declare, usage and telemetry from their transcripts, the
// fleet and recent activity, and what one bot did on its other channels.

import { isMaintainerBot, maintainerOf } from '../lib/bot/maintainer-store.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { leadBot, leadHasFullScope } from '../lib/bot/lead-bot.ts'
import { botEnvPath, botRefs, botsDirOf, resolveBotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { gatherCapacity, isCapacityWindow } from '../lib/claude/capacity.ts'
import { helperSteps, listHelpers } from '../lib/claude/helpers.ts'
import { planLimits } from '../lib/claude/plan-limits.ts'
import { browseBotDir, fileBrowserPolicy, readBotAsset, readBotFile } from '../lib/bot/botfiles.ts'
import { DEFAULT_PORT } from '../lib/system/daemon-unit.ts'
import { gatherLinks, LINKS_FILE } from '../lib/bot/bot-links.ts'
import { inventoryBot } from '../lib/bot/inspect.ts'
import { parseWhySources } from '../lib/bot/why-parse.ts'
import { verifyWhySources } from '../lib/bot/why-verify.ts'
import { mergeRemoteFleet } from '../lib/channels/remote-fleet.ts'
import { parseRemoteBot, RemoteAddressError } from '../lib/channels/remote-bots.ts'
import { gatherTelemetry } from '../lib/claude/telemetry.ts'
import { ACTIVITY_LIMIT, readChannelActivity } from '../lib/claude/channel-activity.ts'
import { clearSwitchRecord } from './harness-switch-watch.ts'
import { declaredProjectsRoot, providerStateDir, providerUrl } from '../lib/bot/provider.ts'
import { ollamaModels, isOllamaModel } from '../lib/harness/ollama-models.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { readTelegramLog } from '../lib/channels/telegram-log.ts'
import { telegramStateDirOf } from '../lib/bot/config.ts'
import { attachTelegramMedia } from '../lib/channels/telegram-media.ts'
import { attachmentsDir } from './chat.ts'
import { resolveOperator } from '../lib/channels/operator.ts'
import { gatherActivity } from './activity.ts'
import { gatherBriefs, gatherFleet } from './fleet.ts'
import type { RemoteServices } from './remote-services.ts'
import { errorText, failed, hasFullAccess, homeOf, knownBots, no, nostore, ownerSessionRefusal, remoteBotIn, requireFull, type RouteCtx } from './route-kit.ts'
import { gatherScheduleDetail, gatherScheduleRuns, gatherSchedules } from './schedules.ts'
import { firedPayload } from '../lib/bot/schedule-check.ts'
import { buildCalendar } from '../lib/bot/schedule-view.ts'
import { parseLocalDate } from '../lib/bot/schedule-when.ts'
import { observedModel } from '../lib/claude/observed-model.ts'
import { readEffort } from '../lib/bot/effort.ts'
import { modelOf, withFlagValue } from '../lib/bot/bot-cmd.ts'
import { ANTIGRAVITY, CODEX, GROK, harnessOf } from '../lib/harness/harness.ts'
import { AGY_STATE, parseAgyState } from '../lib/harness/antigravity.ts'
import { CODEX_STATE, codexModelOf } from '../lib/harness/codex.ts'
import { codexEffortOf, codexModels, isCodexEffort, withCodexEffort, withCodexModel } from '../lib/harness/codex-models.ts'
import { codexLimits } from '../lib/harness/codex-limits.ts'
import { GROK_STATE, grokModelOf } from '../lib/harness/grok.ts'
import { agyModels } from '../lib/harness/agy-models.ts'
import { agyLimits } from '../lib/harness/agy-limits.ts'
import { grokLimits } from '../lib/harness/grok-limits.ts'
import type { ProviderLimitsOpts } from '../lib/harness/provider-limits.ts'
import { grokModels, withGrokModel } from '../lib/harness/grok-models.ts'
import { isModelId, withModelFlag, type ModelList } from '../lib/harness/model-choices.ts'
import { MODEL_CHOICES } from '../ui/botcmd.ts'
import { configSet } from './bots.ts'
import { join } from 'node:path'
import { skillSourcesForBot } from '../lib/bot/skill-sources.ts'
import { gatherUsage } from './usage.ts'
import { gatherPlanMeter } from './plan-meter-run.ts'
import { computerZone } from '../lib/jobs/local-time.ts'

export interface InsightOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  remote: RemoteServices
  /** The models `agy models` lists (tests pass their own). */
  agyModels?: typeof agyModels
  /** The models `grok models` lists (tests pass their own). */
  grokModels?: typeof grokModels
  codexModels?: typeof codexModels
  /** Where the plan readers look for provider CLIs (tests use an isolated path and home). */
  providerLimits?: Pick<ProviderLimitsOpts, 'pathEnv' | 'userHome' | 'timeoutMs'>
  /** The models installed in an Ollama, by its address (tests pass their own). */
  ollamaModels?: typeof ollamaModels
}

/** Claude Code takes aliases it knows itself; no call is made to list them (ui/botcmd.ts). */
const claudeModels: ModelList = { models: MODEL_CHOICES.map(c => ({ id: c.value, label: c.label })), at: null }

/** BOT_CMD with --model set (or taken out for '': the user's own settings apply), the rest kept as written. */
function withClaudeModel(botCmd: string, model: string): string {
  return model ? withFlagValue(botCmd, '--model', model) : withModelFlag(botCmd, '--model', '')
}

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
 * computer (`?bot=`, lib/access/host-credential.ts), for its own dashboard's read-only tabs.
 * Anything else a host asks of them is refused here too, not only by the gate.
 */
function hostRead(ctx: RouteCtx, url: URL, home: string): Response | null {
  if (ctx.access !== 'host' && ctx.via !== 'host') return null
  const bot = url.searchParams.get('bot') ?? ''
  if (!(ctx.host?.chat === true && /^[A-Za-z0-9._-]{1,64}$/.test(bot))) return no('not allowed from this device', 403)
  return isMaintainerBot(home, bot) ? no('this is a computer\'s Host: only its owner reads it, on that computer\'s own dashboard', 403) : null
}

export async function insightRoutes(req: Request, url: URL, ctx: RouteCtx, o: InsightOpts): Promise<Response | null> {
  const bots = knownBots(o)
  const running = { ...bots, hasSession: o.hasSession }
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
      const data = await gatherSchedules(running)
      if (url.pathname === '/api/calendar') {
        const days = Math.min(42, Math.max(1, Number(url.searchParams.get('days')) || 7))
        // ?bot=: one bot's (another computer's Schedules tab for it). Its instruction text stays
        // here when another computer asks: that page does not draw it.
        // ?from=YYYY-MM-DD is the first day to draw (local midnight). A bad date is ignored.
        const bot = url.searchParams.get('bot')
        const now = new Date()
        const fromRaw = url.searchParams.get('from')
        // Clamped to a year either side of now: the schedules' look-back scans cost by how far they go.
        const asked = (fromRaw && parseLocalDate(fromRaw)?.date) || now
        const YEAR = 366 * 86_400_000
        const from = new Date(Math.min(now.getTime() + YEAR, Math.max(now.getTime() - YEAR, asked.getTime())))
        const cal = buildCalendar(bot ? data.filter(d => d.bot === bot) : data, from, days, now)
        if (ctx.access === 'host') for (const d of cal.days) for (const e of d.events) e.body = ''
        return Response.json({ ...cal, zone: computerZone() }, nostore)
      }
      return Response.json(data, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Did the schedules run: each one's last run, and its runs and missed slots over the last
  // ?days= days (1-7, default 7), read from the transcripts (lib/bot/schedule-history.ts). ?bot= for one.
  if (url.pathname === '/api/schedules/runs') {
    try {
      const days = Number(url.searchParams.get('days')) || undefined
      const bot = url.searchParams.get('bot') || undefined
      return Response.json(await gatherScheduleRuns({ ...running, days, bot }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // One schedule in full: GET /api/schedules/detail?bot=&name= (lib/bot/schedule-detail.ts). The
  // name is checked against the files the list shows, and the prompt goes out size-capped and
  // with secrets masked. Read-only; nothing here writes a schedule.
  if (url.pathname === '/api/schedules/detail') {
    if (req.method !== 'GET') return no('GET only', 405)
    const bot = url.searchParams.get('bot') ?? ''
    const name = url.searchParams.get('name') ?? ''
    if (!bot || !name) return no('missing ?bot= or ?name=', 400)
    try {
      const found = await gatherScheduleDetail({ ...running, bot, name })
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
      const path = ref && firedPayload(homeOf(o), ref.name, id)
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
  // Links each bot declares in its own links.json (lib/bot/bot-links.ts). `?bot=` for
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
        if (ctx.via === 'host' && isMaintainerBot(homeOf(o), ref.name)) return no('this is a computer\'s Host: only its owner reads it, on that computer\'s own dashboard', 403)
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
  // The last N hours by what started each turn, by card and by where it ran (commands/usage-window.ts). ?hours= (default 24, at most 720).
  if (url.pathname === '/api/usage/window') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const hours = Math.min(720, Math.max(0.1, Number(url.searchParams.get('hours')) || 24))
      const { gatherWindow } = await import('./usage-window.ts')
      const { allJobsReader } = await import('../lib/jobs/clone-jobs.ts')
      return Response.json(await gatherWindow({ hours, bots: known, jobs: allJobsReader(homeOf(o)) }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  if (url.pathname === '/api/usage') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const { buckets: _buckets, ...usage } = await gatherUsage({ bots: known })
      return Response.json(usage, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // The 7-day plan meter per Claude account, its burn rate and pace, and what a dollar of work is
  // worth in meter points: all estimates (lib/claude/plan-meter.ts).
  if (url.pathname === '/api/plan-meter') {
    try {
      return Response.json(await gatherPlanMeter({ home: homeOf(o), bots }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Tool, MCP and per-model token/cost telemetry read from the bots' transcripts
  // (lib/claude/telemetry.ts). Read-only, credential values masked. ?bot=, ?sinceHours= (default 24).
  if (url.pathname === '/api/telemetry') {
    try {
      const known = (await botRefs(bots)).map(b => ({ name: b.name, dir: b.dir }))
      const bot = url.searchParams.get('bot') ?? undefined
      const sinceHours = Math.min(720, Math.max(1, Number(url.searchParams.get('sinceHours')) || 24))
      return Response.json(await gatherTelemetry({ bots: known, bot, sinceHours }), nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // How many agents and sub-agents ran, on which models, how deep, and their tokens
  // (lib/claude/capacity.ts), beside the plan meter. ?window=now|hour|today|week (default today).
  // The meter is the cached reading only (lib/claude/plan-limits.ts): bot sessions keep it warm.
  // POST /api/capacity/plan below is the only live read.
  if (url.pathname === '/api/capacity') {
    const window = url.searchParams.get('window') ?? 'today'
    if (!isCapacityWindow(window)) return Response.json({ error: 'window must be now, hour, today or week' }, { status: 400, ...nostore })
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
      const cached = { ...o.providerLimits, cacheOnly: true, ttlMs: Number.POSITIVE_INFINITY, home }
      const [capacity, plan, agyPlan, grokPlan, codexPlan] = await Promise.all([
        gatherCapacity({ bots: list, window }),
        planLimits({ cacheOnly: true, ttlMs: Number.POSITIVE_INFINITY, home }),
        agyLimits(cached),
        grokLimits(cached),
        codexLimits(cached),
      ])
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
    const fresh = { ...o.providerLimits, fresh: true, home }
    const [plan, agyPlan, grokPlan, codexPlan] = await Promise.all([
      planLimits({ fresh: true, home }),
      agyLimits(fresh),
      grokLimits(fresh),
      codexLimits(fresh),
    ])
    return Response.json({ ...plan, agyPlan, grokPlan, codexPlan }, nostore)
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
      // The lead bot (lib/bot/lead-bot.ts) is one of THIS computer's bots, flagged on its row.
      const lead = leadBot(homeOf(o), o.botsDir ?? botsDirOf(homeOf(o)))
      const full = lead !== null && leadHasFullScope(homeOf(o), o.botsDir ?? botsDirOf(homeOf(o)))
      if (lead) for (const b of list.bots as { bot: string; lead?: boolean; leadFullScope?: boolean; remote?: unknown }[]) if (b.bot === lead && !b.remote) { b.lead = true; if (full) b.leadFullScope = true }
      // This computer's Host (lib/bot/maintainer-role.ts), flagged on its row as the lead is.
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
      if (!hasFullAccess(ctx.access)) {
        for (const b of list.bots as { lastChat?: unknown; lastActivity?: unknown; permissionsWaiting?: unknown }[]) {
          delete b.lastChat
          delete b.permissionsWaiting
          if (!chatHost) delete b.lastActivity
        }
      }
      return Response.json(list, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // GET /api/bot/<name>/activity?limit=: what the bot did on Telegram, mail and schedules, read
  // from the tails of its transcripts (lib/claude/channel-activity.ts) for the Chat timeline.
  // The text is the people's own, so a full-access device only, or another seeyourai computer listed
  // here to read this computer's chats (`auth hosts add <name> --chat`: lib/access/host-credential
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
  // lib/harness/model-choices.ts). POST {model} sets the flag in its BOT_CMD ('' = the tool's own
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
      const wantChoices = url.searchParams.get('choices') === '1'
      const refresh = url.searchParams.get('refresh') === '1'
      // A bot on a provider (Ollama) keeps its model in BOT_PROVIDER_MODEL, not in BOT_CMD.
      const provider = kind === 'claude-code' && !!raw.BOT_PROVIDER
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
        const launchCmd = botCmd || (kind === 'grok' ? GROK.defaultCmd : kind === 'codex' ? CODEX.defaultCmd : kind === 'antigravity' ? ANTIGRAVITY.defaultCmd : '')
        if (!launchCmd) return no('this agent has no launch command (BOT_CMD) to set a model in', 400)
        const effort = body?.effort
        if (kind === 'codex' && effort !== undefined && effort !== '' && !isCodexEffort(effort)) return no('Choose a Codex reasoning effort or use the default', 400)
        let next = kind === 'grok' ? withGrokModel(launchCmd, model) : kind === 'codex' ? withCodexModel(launchCmd, model) : kind === 'antigravity' ? withModelFlag(launchCmd, '--model', model) : withClaudeModel(launchCmd, model)
        if (kind === 'codex' && typeof effort === 'string') next = withCodexEffort(next, effort)
        await configSet(botsDir, ref.name, 'BOT_CMD', next)
        clearSwitchRecord(providerStateDir(homeOf(o), ref.name)) // a model change with no restart is not a switch to check
        return Response.json({ ok: true, configured: kind === 'grok' ? grokModelOf(next) : kind === 'codex' ? codexModelOf(next) : modelOf(next), restart: true }, nostore)
      }
      // ?harness=<tool>: the models a tool would offer this bot, to choose from before switching to it.
      const forTool = url.searchParams.get('harness')
      if (req.method === 'GET' && wantChoices && forTool) {
        if (forTool === 'claude-code' || forTool === 'claude-agent-sdk') return Response.json({ bot: ref.name, choices: claudeModels }, nostore)
        const choices = forTool === 'grok' ? await (o.grokModels ?? grokModels).get(refresh)
          : forTool === 'codex' ? await (o.codexModels ?? codexModels).get(true)
          : forTool === 'antigravity' ? await (o.agyModels ?? agyModels).get(refresh)
          : forTool === 'ollama' ? await (async () => {
            const endpoint = providerUrl(raw)
            return endpoint.error ? { models: [], at: null, error: endpoint.error } : await (o.ollamaModels ?? ollamaModels)(endpoint.url).get(refresh)
          })()
          : null
        if (!choices) return no('harness: claude-code, claude-agent-sdk, antigravity, grok, codex or ollama', 400)
        return Response.json({ bot: ref.name, choices }, nostore)
      }
      if (kind === 'codex') {
        const st = parseAgyState(await readFile(join(ref.dir, '.watchdog', CODEX_STATE), 'utf8').catch(() => null))
        const effort = codexEffortOf(botCmd)
        return Response.json({
          bot: ref.name,
          harness: 'codex',
          observed: st?.model ? { model: st.model, at: new Date(st.at).toISOString() } : null,
          configured: codexModelOf(botCmd || CODEX.defaultCmd),
          effort: { level: effort, source: effort ? 'BOT_CMD' : 'Codex default' },
          ...(wantChoices ? { choices: await (o.codexModels ?? codexModels).get(refresh) } : {}),
        }, nostore)
      }
      if (kind === 'grok') {
        // A Grok Build bot: what its hooks last saw, and the -m its launch command names.
        const st = parseAgyState(await readFile(join(ref.dir, '.watchdog', GROK_STATE), 'utf8').catch(() => null))
        const choices = wantChoices ? await (o.grokModels ?? grokModels).get(refresh) : undefined
        return Response.json({
          bot: ref.name,
          harness: 'grok',
          observed: st?.model ? { model: st.model, at: new Date(st.at).toISOString() } : null,
          configured: grokModelOf(botCmd || GROK.defaultCmd),
          effort: { level: '', source: 'grok chooses its own' },
          ...(choices ? { choices } : {}),
        }, nostore)
      }
      if (kind === 'antigravity') {
        const launchCmd = botCmd || ANTIGRAVITY.defaultCmd
        const st = parseAgyState(await readFile(join(ref.dir, '.watchdog', AGY_STATE), 'utf8').catch(() => null))
        const choices = wantChoices ? await (o.agyModels ?? agyModels).get(refresh) : undefined
        return Response.json({
          bot: ref.name,
          harness: 'antigravity',
          observed: st?.model ? { model: st.model, at: new Date(st.at).toISOString() } : null,
          configured: modelOf(launchCmd),
          effort: { level: '', source: 'part of the model name' },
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
          : await (o.ollamaModels ?? ollamaModels)(endpoint.url).get(refresh)
        return Response.json({ bot: ref.name, observed, configured: raw.BOT_PROVIDER_MODEL?.trim() || null, effort, provider: true, ...(choices ? { choices } : {}) }, nostore)
      }
      return Response.json({ bot: ref.name, observed, configured: modelOf(botCmd), effort, ...(kind === 'claude-agent-sdk' ? { harness: 'claude-agent-sdk' } : {}), ...(wantChoices ? { choices: claudeModels } : {}) }, nostore)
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
      if (ctx.via === 'host' && isMaintainerBot(homeOf(o), ref.name)) return no('this is a computer\'s Host: only its owner reads it, on that computer\'s own dashboard', 403)
      const limit = Math.min(300, Math.max(1, Number(url.searchParams.get('limit')) || ACTIVITY_LIMIT))
      const home = homeOf(o)
      const raw = await readFile(botEnvPath(o.botsDir ?? botsDirOf(home), ref.name), 'utf8')
        .then(t => parseEnvFile(t), () => null) // a folder bot has no .env
      // A provider bot keeps its transcripts in its own config folder.
      const root = raw ? declaredProjectsRoot(raw, home, ref.name) : undefined
      // Its Telegram messages with the operator are told apart from everyone else's (the chat id stays here).
      const operatorChatId = resolveOperator(raw ?? {}, home).chatId
      // An agent on Antigravity, Grok Build or Codex has no Claude transcript: its Telegram messages come from
      // the log our telegram channel keeps (lib/channels/telegram-log.ts); its mail and schedules are not read here.
      const hookHarness = raw && harnessOf(raw).harness.kind !== 'claude-code'
      const items = hookHarness
        ? readTelegramLog(telegramStateDirOf(home, ref.name, raw), { limit, ...(operatorChatId ? { operatorChatId } : {}) })
        : readChannelActivity(ref.dir, { limit, keepPaths: true, ...(root ? { root } : {}), ...(operatorChatId ? { operatorChatId } : {}) }).items
      // Telegram's pictures and files are copied into the bot's chat store, so the page shows them like web attachments.
      return Response.json({ bot: ref.name, items: attachTelegramMedia(items, attachmentsDir(home, ref.name)) }, nostore)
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
        await gatherActivity({ botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, hasSession: o.hasSession, limit, sinceHours, bot }),
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  return null
}
