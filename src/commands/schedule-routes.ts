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
import { createSchedule, readSource, ScheduleError, setPaused, trashSchedule, updateSchedule } from '../lib/bot/schedule-edit.ts'
import { parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseWhen, scheduleBody, whenTimeoutSec } from '../lib/bot/schedule-file.ts'
import { checkCommandHash, isCheckApproved, recordCheckDecision } from '../lib/bot/schedule-check-approval.ts'
import { atProblem, boundedNextRuns, boundsProblem, boundsWords, cronProblem, cronWords, normalizeAt, onceWords, parseAtDate, parseCountValue, parseRunsValue } from '../lib/bot/schedule-when.ts'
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
export function scheduleNotice(
  change: ScheduleChange,
  name: string,
  o: { cron?: string | null; at?: string | null; starts?: string | null; ends?: string | null; count?: number | null; what?: string; checkPending?: boolean } = {},
): string {
  const atDate = o.at ? parseAtDate(o.at) : null
  const when = o.cron ? `${cronWords(o.cron)}${boundsWords({ starts: o.starts, ends: o.ends, count: o.count })}` : atDate ? onceWords(atDate) : ''
  const wait = o.checkPending ? " Its when: check waits for the owner's OK before it runs." : ''
  switch (change) {
    case 'created': return `The human added a schedule "${name}"${when ? `: ${when}` : ''}. The file is schedules/${name}.md.${wait}`
    case 'changed': return `The human changed your schedule "${name}" (${o.what ?? 'it'})${when ? `; it now runs: ${when}` : ''}. The file is schedules/${name}.md.${wait}`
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
  if (path !== '/api/schedules/change' && path !== '/api/schedules/source' && path !== '/api/schedules/preview' && path !== '/api/schedules/check-approval') return null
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
      const starts = url.searchParams.get('starts')?.trim() || null
      const ends = url.searchParams.get('ends')?.trim() || null
      const countParam = url.searchParams.get('count')
      let count: number | null = null
      if (countParam !== null && countParam.trim() !== '') {
        count = parseCountValue(countParam)
        if (count === null) return no('Run count must be at least 1.', 400)
      }
      const badBounds = boundsProblem({ starts, ends, count })
      if (badBounds) return no(badBounds, 400)
      return Response.json({
        cron,
        ...(starts ? { starts } : {}),
        ...(ends ? { ends } : {}),
        ...(count !== null ? { count } : {}),
        human: `${cronWords(cron)}${boundsWords({ starts, ends, count })}`,
        next: boundedNextRuns(cron, now, 3, { starts, ends, limit: count }).map(d => ({ iso: d.toISOString(), label: label.format(d) })),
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
      const starts = parseStartsFrontmatter(text)
      const ends = parseEndsFrontmatter(text)
      const count = parseCountValue(parseCountFrontmatter(text))
      const runs = parseRunsValue(parseRunsFrontmatter(text))
      return Response.json({
        bot: ref.name,
        name,
        cron: parseCronFrontmatter(text),
        ...(at ? { at } : {}),
        ...(starts ? { starts } : {}),
        ...(ends ? { ends } : {}),
        ...(count !== null ? { count } : {}),
        ...(runs !== null ? { runs } : {}),
        prompt: scheduleBody(text),
        size,
      }, nostore)
    }

    if (path === '/api/schedules/check-approval') {
      if (req.method !== 'POST') return no('POST only', 405)
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
      const bot = str(body?.bot) ?? ''
      const name = str(body?.name) ?? ''
      const hash = str(body?.hash) ?? ''
      const decision = str(body?.decision)
      if (!bot || !name || !hash || (decision !== 'approved' && decision !== 'declined')) {
        return no('bot, name, hash and decision (approved or declined) are required', 400)
      }
      const ref = await resolveBotRef(bot, bots)
      if (!ref) return no(`unknown bot: ${bot}`, 404)
      const { text } = await readSource(ref.dir, name)
      const cmd = parseWhen(text)
      if (!cmd) return no('This schedule has no when: check.', 400)
      const timeoutSec = whenTimeoutSec(text)
      const currentHash = checkCommandHash(cmd, timeoutSec)
      if (hash !== currentHash) {
        return no('The check command changed since you loaded this page. Reload to review the new command.', 409)
      }
      recordCheckDecision(homeOf(o), { agent: ref.name, schedule: name, command: cmd, timeoutSec, decision, decidedAt: now.getTime() })
      return Response.json({ ok: true, bot: ref.name, name, hash: currentHash, status: decision }, nostore)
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
    let nowStarts: string | null = null
    let nowEnds: string | null = null
    let nowCount: number | null = null

    const hasStarts = 'starts' in body
    const hasEnds = 'ends' in body
    const hasCount = 'count' in body
    const startsIn = hasStarts ? (body.starts === null ? null : str(body.starts)?.trim() || null) : undefined
    const endsIn = hasEnds ? (body.ends === null ? null : str(body.ends)?.trim() || null) : undefined
    let countIn: number | null | undefined
    if (hasCount) {
      if (body.count === null) countIn = null
      else {
        const parsed = parseCountValue(typeof body.count === 'number' || typeof body.count === 'string' ? body.count : NaN)
        if (parsed === null) return no('Run count must be at least 1.', 400)
        countIn = parsed
      }
    }

    switch (action) {
      case 'create': {
        if (cron === undefined && at === undefined) return no('A schedule needs a time.', 400)
        if (at !== undefined && (startsIn || endsIn || countIn !== undefined && countIn !== null)) {
          return no('Start date, end date, and run count only apply to repeating schedules.', 400)
        }
        const badBounds = boundsProblem({ starts: startsIn, ends: endsIn, count: countIn })
        if (badBounds) return no(badBounds, 400)
        name = (await createSchedule(ref.dir, {
          title: str(body.title) ?? '',
          ...(cron !== undefined
            ? { cron, ...(startsIn ? { starts: startsIn } : {}), ...(endsIn ? { ends: endsIn } : {}), ...(countIn !== undefined && countIn !== null ? { count: countIn } : {}) }
            : { at: at! }),
          prompt: str(body.prompt) ?? '',
        })).name
        nowStarts = startsIn ?? null
        nowEnds = endsIn ?? null
        nowCount = countIn ?? null
        change = 'created'
        break
      }
      case 'update': {
        const prompt = str(body.prompt)
        if (cron === undefined && at === undefined && prompt === undefined && startsIn === undefined && endsIn === undefined && countIn === undefined) {
          return no('Nothing to change.', 400)
        }
        if (at !== undefined && (startsIn || endsIn || (countIn !== undefined && countIn !== null))) {
          return no('Start date, end date, and run count only apply to repeating schedules.', 400)
        }
        const existingSrc = (await readSource(ref.dir, name)).text
        const mergedStarts = at !== undefined ? null : (startsIn !== undefined ? startsIn : parseStartsFrontmatter(existingSrc))
        const mergedEnds = at !== undefined ? null : (endsIn !== undefined ? endsIn : parseEndsFrontmatter(existingSrc))
        const mergedCount = at !== undefined ? null : (countIn !== undefined ? countIn : parseCountValue(parseCountFrontmatter(existingSrc)))
        const badBounds = boundsProblem({ starts: mergedStarts, ends: mergedEnds, count: mergedCount })
        if (badBounds) return no(badBounds, 400)
        await updateSchedule(ref.dir, name, { cron, at, starts: startsIn, ends: endsIn, count: countIn, prompt })
        if (cron === undefined && at === undefined) {
          nowCron = parseCronFrontmatter(existingSrc)
          nowAt = parseAtFrontmatter(existingSrc)
        }
        nowStarts = mergedStarts
        nowEnds = mergedEnds
        nowCount = mergedCount
        change = 'changed'
        const timeChanged = cron !== undefined || at !== undefined || startsIn !== undefined || endsIn !== undefined || countIn !== undefined
        what = [timeChanged && 'its time', prompt !== undefined && 'its prompt'].filter(Boolean).join(' and ')
        break
      }
      case 'pause':
      case 'resume': {
        await setPaused(ref.dir, name, action === 'pause')
        change = action === 'pause' ? 'paused' : 'resumed'
        const src = (await readSource(ref.dir, name)).text
        nowCron = parseCronFrontmatter(src)
        nowAt = parseAtFrontmatter(src)
        nowStarts = parseStartsFrontmatter(src)
        nowEnds = parseEndsFrontmatter(src)
        nowCount = parseCountValue(parseCountFrontmatter(src))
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

    let checkPending = false
    if (change === 'created' || change === 'changed') {
      const { text: saved } = await readSource(ref.dir, name)
      const cmd = parseWhen(saved)
      if (cmd && !isCheckApproved(homeOf(o), ref.name, name, cmd, whenTimeoutSec(saved))) checkPending = true
    }
    const text = scheduleNotice(change, name, { cron: nowCron, at: nowAt, starts: nowStarts, ends: nowEnds, count: nowCount, what, checkPending })
    const tell = o.tell ?? (async (b: string, t: string) => { await messageBot(homeOf(o), botsDirOf(homeOf(o)), b, t, { from: 'dashboard', subject: 'Schedule update' }) })
    const mailed = await tell(ref.name, text).then(() => true, () => false) // the change is made either way
    return Response.json({ ok: true, bot: ref.name, name, change, mailed, ...(change === 'removed' ? { kept: `schedules/.trash/` } : {}) }, nostore)
  } catch (err) {
    return no(errorText(err), err instanceof ScheduleError ? err.status : 500)
  }
}
