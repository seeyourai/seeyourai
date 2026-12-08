// Changing a bot's schedules from the dashboard. Reading them is insight-routes.ts; this is what writes.
//
//   POST /api/schedules/change   { bot, action, name?, title?, cron?, prompt? }
//        action: create (title, cron, prompt) | update (name, cron?, prompt?) | pause | resume | delete | run (name)
//   GET  /api/schedules/source?bot=&name=    the file's cron and prompt as written, unmasked, for the edit form
//   GET  /api/schedules/preview?cron=        the cron in words and its next three times, on this computer's clock
//
// All of it needs full access (a signed-in person on a device they approved), like the board: a
// schedule's prompt is what the bot is told to do, and the source route returns it unmasked. Only
// this computer's bots are known here, so a bot on another computer is "unknown bot" (404); the
// page does not offer the actions for one. The file name is made from the title and the file is
// written by lib/bot/schedule-edit.ts, which never takes a path from the request. The bot is
// mailed one short line about each change, from the dashboard, as the board does.

import { resolveBotContext } from '../lib/bot/config.ts'
import { botEnvPath, botsDirOf, resolveBotRef, type BotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { nextRuns } from '../lib/bot/cron.ts'
import { createSchedule, readSource, ScheduleError, setPaused, trashSchedule, updateSchedule } from '../lib/bot/schedule-edit.ts'
import { parseAtFrontmatter, parseCronFrontmatter, scheduleBody } from '../lib/bot/schedule-file.ts'
import { atProblem, cronProblem, cronWords, normalizeAt, onceWords, parseAtDate } from '../lib/bot/schedule-when.ts'
import { makeLogger } from '../lib/core/log.ts'
import { messageBot } from './mail.ts'
import { runSchedule } from './run-schedule.ts'
import { errorText, homeOf, knownBots, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface ScheduleRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  harnessDir: string
  hasSession: RosterOpts['hasSession']
  now?: () => Date
  /** Tell the bot. Default: mail from the dashboard. A test passes its own. */
  tell?: (bot: string, text: string) => Promise<void>
  /** Send the schedule to the bot now. Default: the same run as `seeyourai schedule <bot> <name>`. A test passes its own. */
  run?: (ref: BotRef, name: string) => Promise<void>
}

export type ScheduleChange = 'created' | 'changed' | 'paused' | 'resumed' | 'removed' | 'ran'

/** The one line the bot is told. */
export function scheduleNotice(change: ScheduleChange, name: string, o: { cron?: string | null; at?: string | null; what?: string } = {}): string {
  const atDate = o.at ? parseAtDate(o.at) : null
  const when = o.cron ? cronWords(o.cron) : atDate ? onceWords(atDate) : ''
  switch (change) {
    case 'created': return `The human added a schedule "${name}"${when ? `: ${when}` : ''}. The file is schedules/${name}.md.`
    case 'changed': return `The human changed your schedule "${name}" (${o.what ?? 'it'})${when ? `; it now runs: ${when}` : ''}. The file is schedules/${name}.md.`
    case 'paused': return `The human paused your schedule "${name}": it will not run by itself until it is resumed. The file says enabled: false.`
    case 'resumed': return `The human resumed your schedule "${name}"${when ? `: ${when}` : ''}.`
    case 'removed': return `The human removed your schedule "${name}". The file was moved to schedules/.trash/.`
    case 'ran': return `The human ran your schedule "${name}" now, from the dashboard.`
  }
}

const ACTIONS = new Set(['create', 'update', 'pause', 'resume', 'delete', 'run'])

/** The same run as `seeyourai schedule <bot> <name>`: the bot must be a declared one. */
async function runNow(o: ScheduleRouteOpts, ref: BotRef, name: string): Promise<void> {
  const env = botEnvPath(botsDirOf(homeOf(o)), ref.name)
  if (!(await Bun.file(env).exists())) throw new ScheduleError(`${ref.name} is not a declared bot, so it cannot be sent a schedule from here.`, 409)
  const ctx = await resolveBotContext({ selfHarnessDir: o.harnessDir, botEnvPath: env, botNameOverride: ref.name })
  await runSchedule(ctx, name, makeLogger(ctx.logFile, false))
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

export async function scheduleRoutes(req: Request, url: URL, ctx: RouteCtx, o: ScheduleRouteOpts): Promise<Response | null> {
  const path = url.pathname
  if (path !== '/api/schedules/change' && path !== '/api/schedules/source' && path !== '/api/schedules/preview') return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  const now = (o.now ?? (() => new Date()))()
  const bots = knownBots(o)

  try {
    if (path === '/api/schedules/preview') {
      if (req.method !== 'GET') return no('GET only', 405)
      const atParam = url.searchParams.get('at')
      const cronParam = url.searchParams.get('cron')
      if (atParam !== null && cronParam !== null) return no('Give either cron or at, not both.', 400)
      const label = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (atParam !== null) {
        const raw = atParam.trim()
        const bad = atProblem(raw, now)
        if (bad) return no(bad, 400)
        const d = parseAtDate(raw)!
        return Response.json({
          at: normalizeAt(raw)!,
          human: onceWords(d),
          next: [{ iso: d.toISOString(), label: label.format(d) }],
          zone,
        }, nostore)
      }
      const cron = (cronParam ?? '').trim()
      const bad = cronProblem(cron, now)
      if (bad) return no(bad, 400)
      return Response.json({
        cron,
        human: cronWords(cron),
        next: nextRuns(cron, now, 3).map(d => ({ iso: d.toISOString(), label: label.format(d) })),
        zone,
      }, nostore)
    }

    if (path === '/api/schedules/source') {
      if (req.method !== 'GET') return no('GET only', 405)
      const ref = await resolveBotRef(url.searchParams.get('bot') ?? '', bots)
      if (!ref) return no(`unknown bot: ${url.searchParams.get('bot') ?? ''}`, 404)
      const name = url.searchParams.get('name') ?? ''
      const { text, size } = await readSource(ref.dir, name)
      const at = parseAtFrontmatter(text)
      return Response.json({ bot: ref.name, name, cron: parseCronFrontmatter(text), ...(at ? { at } : {}), prompt: scheduleBody(text), size }, nostore)
    }

    if (req.method !== 'POST') return no('POST only', 405)
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const action = str(body?.action)
    if (!body || !action || !ACTIONS.has(action)) return no('action must be create, update, pause, resume, delete or run', 400)
    const bot = str(body.bot) ?? ''
    const ref = await resolveBotRef(bot, bots)
    if (!ref) return no(`unknown bot: ${bot}`, 404)
    const cron = str(body.cron)?.trim()
    const atRaw = str(body.at)?.trim()
    if (cron !== undefined && atRaw !== undefined) return no('Give either cron or at, not both.', 400)
    if (cron !== undefined) {
      const bad = cronProblem(cron, now)
      if (bad) return no(bad, 400)
    }
    let at: string | undefined
    if (atRaw !== undefined) {
      const bad = atProblem(atRaw, now)
      if (bad) return no(bad, 400)
      at = normalizeAt(atRaw)!
    }

    let name = str(body.name) ?? ''
    let change: ScheduleChange
    let what: string | undefined
    let nowCron: string | null = cron ?? null
    let nowAt: string | null = at ?? null
    switch (action) {
      case 'create':
        if (cron === undefined && at === undefined) return no('A schedule needs a time.', 400)
        name = (await createSchedule(ref.dir, { title: str(body.title) ?? '', ...(cron !== undefined ? { cron } : { at }), prompt: str(body.prompt) ?? '' })).name
        change = 'created'
        break
      case 'update': {
        const prompt = str(body.prompt)
        if (cron === undefined && at === undefined && prompt === undefined) return no('Nothing to change.', 400)
        await updateSchedule(ref.dir, name, { cron, at, prompt })
        change = 'changed'
        what = [(cron !== undefined || at !== undefined) && 'its time', prompt !== undefined && 'its prompt'].filter(Boolean).join(' and ')
        break
      }
      case 'pause':
      case 'resume': {
        await setPaused(ref.dir, name, action === 'pause')
        change = action === 'pause' ? 'paused' : 'resumed'
        const src = (await readSource(ref.dir, name)).text
        nowCron = parseCronFrontmatter(src)
        nowAt = parseAtFrontmatter(src)
        break
      }
      case 'delete':
        await trashSchedule(ref.dir, name, now)
        change = 'removed'
        break
      default:
        // run: needs a running bot, and says so when it is not.
        await readSource(ref.dir, name) // the name is a file the folder lists
        if (!(await o.hasSession(ref.session))) return no(`${ref.name} is not running, so it cannot be sent this now. Start it, then try again.`, 409)
        await (o.run ?? ((r, n) => runNow(o, r, n)))(ref, name)
        change = 'ran'
    }

    const text = scheduleNotice(change, name, { cron: nowCron, at: nowAt, what })
    const tell = o.tell ?? (async (b: string, t: string) => { await messageBot(homeOf(o), botsDirOf(homeOf(o)), b, t, { from: 'dashboard', subject: 'Schedule update' }) })
    const mailed = await tell(ref.name, text).then(() => true, () => false) // the change is made either way
    return Response.json({ ok: true, bot: ref.name, name, change, mailed, ...(change === 'removed' ? { kept: `schedules/.trash/` } : {}) }, nostore)
  } catch (err) {
    return no(errorText(err), err instanceof ScheduleError ? err.status : 500)
  }
}
