// Changing a bot's schedules from the dashboard. Reading them is insight-routes.ts; this is what writes.
//
//   POST /api/schedules/change   { bot, action, name?, title?, cron? | at? | repeat?, until?, prompt? }
//        action: create | update | pause | resume | delete | run
//   GET  /api/schedules/source?bot=&name=    the file's time and prompt as written, unmasked, for the edit form
//   GET  /api/schedules/preview?cron=|at=|repeat=   the time in words and its next three times, on this computer's clock
//   GET  /api/schedules/checks-waiting   enabled schedules whose when: check waits for the owner's OK, command in full,
//        and `refusal`: why THIS device may not approve (null = it may)
//   POST /api/schedules/check-approval { bot, name, hash, decision }   the owner's own signed-in session only; refuses
//        (409, with the new version) when the check changed since `hash` was shown
//
// All of it needs full access (a signed-in person on a device they approved), like the board: a
// schedule's prompt is what the bot is told to do, and the source route returns it unmasked. Only
// this computer's bots are known here, so a bot on another computer is "unknown bot" (404); the
// page does not offer the actions for one. The file name is made from the title and the file is
// written by lib/bot/schedule-edit.ts, which never takes a path from the request. The bot is
// mailed one short line about each change, from the dashboard, as the board does.

import { resolveBotContext } from '../lib/bot/config.ts'
import { botEnvPath, botRefs, botsDirOf, resolveBotRef, type BotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { createSchedule, readSource, ScheduleError, setPaused, trashSchedule, updateSchedule } from '../lib/bot/schedule-edit.ts'
import { parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, parseWhen, scheduleBody, whenTimeoutSec } from '../lib/bot/schedule-file.ts'
import { checkCommandHash, isCheckApproved, recordCheckDecision } from '../lib/bot/schedule-check-approval.ts'
import { markWaitingTold, waitingChecksOf } from '../lib/bot/schedule-check-waiting.ts'
import { atProblem, boundedNextRuns, boundsProblem, boundsWords, cronProblem, cronWords, endsPastProblem, normalizeAt, normalizeEnds, onceWords, parseAtDate, parseCountValue, parseRunsValue } from '../lib/bot/schedule-when.ts'
import { boundedRepeatNextRuns, normalizeRepeat, normalizeUntil, parseRepeat, repeatProblem, repeatWords, singleStartClock, untilClockWords, untilProblem, windowEnd, windowOverlapProblem } from '../lib/bot/schedule-repeat.ts'
import { makeLogger } from '../lib/core/log.ts'
import { messageBot } from './mail.ts'
import { runSchedule } from './run-schedule.ts'
import { errorText, homeOf, knownBots, no, nostore, ownerSessionRefusal, requireFull, requireOwnerSession, type RouteCtx } from './route-kit.ts'
import { computerZone } from '../lib/jobs/local-time.ts'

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
  o: { cron?: string | null; at?: string | null; repeat?: string | null; until?: string | null; starts?: string | null; ends?: string | null; count?: number | null; what?: string; checkPending?: boolean } = {},
): string {
  const atDate = o.at ? parseAtDate(o.at) : null
  const rule = o.repeat ? parseRepeat(o.repeat) : null
  const untilBit = o.until && untilClockWords(o.until) ? `, until ${untilClockWords(o.until)}` : ''
  const bounds = boundsWords({ starts: o.starts, ends: o.ends, count: o.count })
  const when = o.cron
    ? `${cronWords(o.cron)}${bounds}${untilBit}`
    : rule
      ? `${repeatWords(rule)}${bounds}${untilBit}`
      : atDate
        ? `${onceWords(atDate)}${untilBit}`
        : ''
  const wait = o.checkPending ? " It is saved, but NOT running: its when: check waits for the owner's OK, and nothing in it runs until they approve that exact command (Home, under Waiting on you)." : ''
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
  if (!(await Bun.file(env).exists())) throw new ScheduleError(`${ref.name} is not a declared agent, so it cannot be sent a schedule from here.`, 409)
  const ctx = await resolveBotContext({ selfHarnessDir: o.harnessDir, botEnvPath: env, botNameOverride: ref.name })
  await runSchedule(ctx, name, makeLogger(ctx.logFile, false))
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** A same-clock window is refused. A trigger with several hours is left alone. */
function windowProblem(trigger: { cron?: string | null; at?: string | null; repeat?: string | null }, until: string | null | undefined): string | null {
  if (!until) return null
  const overlap = windowOverlapProblem(trigger, until)
  if (overlap) return overlap
  const clock = singleStartClock(trigger)
  if (!clock) return null
  const start = new Date(2026, 0, 1, clock.hour, clock.minute, 0, 0)
  return windowEnd(start, until) ? null : 'That end time is the same as the start. A window is under 24 hours.'
}

export async function scheduleRoutes(req: Request, url: URL, ctx: RouteCtx, o: ScheduleRouteOpts): Promise<Response | null> {
  const path = url.pathname
  if (path !== '/api/schedules/change' && path !== '/api/schedules/source' && path !== '/api/schedules/preview' && path !== '/api/schedules/check-approval' && path !== '/api/schedules/checks-waiting') return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  const now = (o.now ?? (() => new Date()))()
  const bots = knownBots(o)

  try {
    if (path === '/api/schedules/checks-waiting') {
      if (req.method !== 'GET') return no('GET only', 405)
      const home = homeOf(o)
      const waiting = (await botRefs(bots)).flatMap(ref => waitingChecksOf(home, ref.name, ref.dir).map(w => ({
        bot: w.agent, name: w.schedule, purpose: w.purpose, command: w.command, timeoutSec: w.timeoutSec, hash: w.hash, since: w.since,
      })))
      return Response.json({ waiting, refusal: ownerSessionRefusal(ctx) }, nostore)
    }

    if (path === '/api/schedules/preview') {
      if (req.method !== 'GET') return no('GET only', 405)
      const atParam = url.searchParams.get('at')
      const cronParam = url.searchParams.get('cron')
      const repeatParam = url.searchParams.get('repeat')
      if (atParam !== null && cronParam !== null && repeatParam === null) return no('Give either cron or at, not both.', 400)
      if (repeatParam !== null && (atParam !== null || cronParam !== null)) return no('Give one of cron, at, or repeat, not more than one.', 400)
      const label = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      const zone = computerZone()
      const untilParam = url.searchParams.get('until')
      let until: string | null = null
      if (untilParam !== null && untilParam.trim() !== '') {
        const badUntil = untilProblem(untilParam)
        if (badUntil) return no(badUntil, 400)
        until = normalizeUntil(untilParam)
      }
      const untilBit = until ? `, until ${untilClockWords(until)}` : ''
      if (atParam !== null) {
        const raw = atParam.trim()
        const bad = atProblem(raw, now)
        if (bad) return no(bad, 400)
        const at = normalizeAt(raw)!
        const badWindow = windowProblem({ at }, until)
        if (badWindow) return no(badWindow, 400)
        const d = parseAtDate(raw)!
        return Response.json({
          at,
          ...(until ? { until } : {}),
          human: `${onceWords(d)}${untilBit}`,
          next: [{ iso: d.toISOString(), label: label.format(d) }],
          zone,
        }, nostore)
      }
      const starts = url.searchParams.get('starts')?.trim() || null
      const endsParam = url.searchParams.get('ends')?.trim() || null
      const ends = endsParam ? normalizeEnds(endsParam) ?? endsParam : null
      const countParam = url.searchParams.get('count')
      let count: number | null = null
      if (countParam !== null && countParam.trim() !== '') {
        count = parseCountValue(countParam)
        if (count === null) return no('Run count must be at least 1.', 400)
      }
      const badBounds = boundsProblem({ starts, ends, count })
      if (badBounds) return no(badBounds, 400)
      const bounds = { ...(starts ? { starts } : {}), ...(ends ? { ends } : {}), ...(count !== null ? { count } : {}) }
      if (repeatParam !== null) {
        const bad = repeatProblem(repeatParam, { starts })
        if (bad) return no(bad, 400)
        const repeat = normalizeRepeat(repeatParam)!
        const badWindow = windowProblem({ repeat }, until)
        if (badWindow) return no(badWindow, 400)
        const rule = parseRepeat(repeat)!
        return Response.json({
          repeat,
          ...bounds,
          ...(until ? { until } : {}),
          human: `${repeatWords(rule)}${boundsWords({ starts, ends, count })}${untilBit}`,
          next: boundedRepeatNextRuns(repeat, now, 3, { starts, ends, limit: count }).map(d => ({ iso: d.toISOString(), label: label.format(d) })),
          zone,
        }, nostore)
      }
      const cron = (cronParam ?? '').trim()
      const bad = cronProblem(cron, now)
      if (bad) return no(bad, 400)
      const badWindow = windowProblem({ cron }, until)
      if (badWindow) return no(badWindow, 400)
      return Response.json({
        cron,
        ...bounds,
        ...(until ? { until } : {}),
        human: `${cronWords(cron)}${boundsWords({ starts, ends, count })}${untilBit}`,
        next: boundedNextRuns(cron, now, 3, { starts, ends, limit: count }).map(d => ({ iso: d.toISOString(), label: label.format(d) })),
        zone,
      }, nostore)
    }

    if (path === '/api/schedules/source') {
      if (req.method !== 'GET') return no('GET only', 405)
      const ref = await resolveBotRef(url.searchParams.get('bot') ?? '', bots)
      if (!ref) return no(`unknown agent: ${url.searchParams.get('bot') ?? ''} (unknown bot)`, 404)
      const name = url.searchParams.get('name') ?? ''
      const { text, size } = await readSource(ref.dir, name)
      const at = parseAtFrontmatter(text)
      const repeat = parseRepeatFrontmatter(text)
      const until = parseUntilFrontmatter(text)
      const starts = parseStartsFrontmatter(text)
      const ends = parseEndsFrontmatter(text)
      const count = parseCountValue(parseCountFrontmatter(text))
      const runs = parseRunsValue(parseRunsFrontmatter(text))
      return Response.json({
        bot: ref.name,
        name,
        cron: parseCronFrontmatter(text),
        ...(at ? { at } : {}),
        ...(repeat ? { repeat } : {}),
        ...(until ? { until } : {}),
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
      // The owner's own hand only: a signed-in Owner session where sign-in is required. Never this computer alone
      // (every agent, job and clone is a local process), a member, or another computer. The CLI refuses agent sessions.
      const notOwner = requireOwnerSession(ctx)
      if (notOwner) return notOwner
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
      const bot = str(body?.bot) ?? ''
      const name = str(body?.name) ?? ''
      const hash = str(body?.hash) ?? ''
      const decision = str(body?.decision)
      if (!bot || !name || !hash || (decision !== 'approved' && decision !== 'declined')) {
        return no('agent, name, hash and decision (approved or declined) are required', 400)
      }
      const ref = await resolveBotRef(bot, bots)
      if (!ref) return no(`unknown agent: ${bot} (unknown bot)`, 404)
      const { text } = await readSource(ref.dir, name)
      const cmd = parseWhen(text)
      if (!cmd) return no('This schedule has no when: check.', 400)
      const timeoutSec = whenTimeoutSec(text)
      const currentHash = checkCommandHash(cmd, timeoutSec)
      if (hash !== currentHash) {
        // Nothing is approved: what the owner saw is not what would run. The new version is sent back to be shown.
        return no('The check command changed since you loaded this page. Nothing was approved: review the new command.', 409, { reason: 'changed', current: { command: cmd, timeoutSec, hash: currentHash } })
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
    if (!ref) return no(`unknown agent: ${bot} (unknown bot)`, 404)
    const cron = str(body.cron)?.trim()
    const atRaw = str(body.at)?.trim()
    const repeatRaw = str(body.repeat)?.trim()
    if (cron !== undefined && atRaw !== undefined && repeatRaw === undefined) return no('Give either cron or at, not both.', 400)
    if (repeatRaw !== undefined && (cron !== undefined || atRaw !== undefined)) return no('Give one of cron, at, or repeat, not more than one.', 400)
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
    let untilIn: string | null | undefined
    if ('until' in body) {
      if (body.until === null || str(body.until)?.trim() === '') untilIn = null
      else if (str(body.until) === undefined) return no('End time must be a time of day, like 17:00.', 400)
      else {
        const bad = untilProblem(str(body.until)!)
        if (bad) return no(bad, 400)
        untilIn = normalizeUntil(str(body.until)!)
      }
    }

    let repeat: string | undefined
    if (repeatRaw !== undefined) {
      repeat = normalizeRepeat(repeatRaw) ?? undefined
      if (!repeat) return no(repeatProblem(repeatRaw) ?? 'That repeat rule is not one this calendar understands. Weekly or monthly, with a time: FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00.', 400)
    }

    let name = str(body.name) ?? ''
    let change: ScheduleChange
    let what: string | undefined
    let nowCron: string | null = cron ?? null
    let nowAt: string | null = at ?? null
    let nowRepeat: string | null = repeat ?? null
    let nowUntil: string | null = untilIn ?? null
    let nowStarts: string | null = null
    let nowEnds: string | null = null
    let nowCount: number | null = null

    const hasStarts = 'starts' in body
    const hasEnds = 'ends' in body
    const hasCount = 'count' in body
    const startsIn = hasStarts ? (body.starts === null ? null : str(body.starts)?.trim() || null) : undefined
    const endsRaw = hasEnds ? (body.ends === null ? null : str(body.ends)?.trim() || null) : undefined
    const endsIn = endsRaw ? normalizeEnds(endsRaw) ?? endsRaw : endsRaw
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
        if (cron === undefined && at === undefined && repeat === undefined) return no('A schedule needs a time.', 400)
        if (at !== undefined && (startsIn || endsIn || countIn !== undefined && countIn !== null)) {
          return no('Start date, end date, and run count only apply to repeating schedules.', 400)
        }
        const badBounds = boundsProblem({ starts: startsIn, ends: endsIn, count: countIn })
        if (badBounds) return no(badBounds, 400)
        const pastEnd = endsPastProblem(endsIn, now)
        if (pastEnd) return no(pastEnd, 400)
        if (repeat !== undefined) {
          const bad = repeatProblem(repeat, { starts: startsIn ?? null })
          if (bad) return no(bad, 400)
        }
        const badWindow = windowProblem({ cron, at, repeat }, untilIn)
        if (badWindow) return no(badWindow, 400)
        const bounds = {
          ...(startsIn ? { starts: startsIn } : {}),
          ...(endsIn ? { ends: endsIn } : {}),
          ...(countIn !== undefined && countIn !== null ? { count: countIn } : {}),
          ...(untilIn ? { until: untilIn } : {}),
        }
        name = (await createSchedule(ref.dir, {
          title: str(body.title) ?? '',
          ...(repeat !== undefined ? { repeat, ...bounds } : cron !== undefined ? { cron, ...bounds } : { at: at!, ...(untilIn ? { until: untilIn } : {}) }),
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
        if (cron === undefined && at === undefined && repeat === undefined && prompt === undefined && startsIn === undefined && endsIn === undefined && countIn === undefined && untilIn === undefined) {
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
        const pastEnd = endsIn ? endsPastProblem(endsIn, now) : null
        if (pastEnd) return no(pastEnd, 400)
        const mergedRepeat = repeat !== undefined ? repeat : (cron !== undefined || at !== undefined ? null : parseRepeatFrontmatter(existingSrc))
        if (mergedRepeat && at === undefined) {
          const bad = repeatProblem(mergedRepeat, { starts: mergedStarts })
          if (bad) return no(bad, 400)
        }
        const mergedUntil = untilIn !== undefined ? untilIn : parseUntilFrontmatter(existingSrc)
        const mergedCron = cron !== undefined ? cron : (at !== undefined || repeat !== undefined ? null : parseCronFrontmatter(existingSrc))
        const mergedAt = at !== undefined ? at : (cron !== undefined || repeat !== undefined ? null : parseAtFrontmatter(existingSrc))
        const badWindow = windowProblem({ cron: mergedCron, at: mergedAt, repeat: mergedRepeat }, mergedUntil)
        if (badWindow) return no(badWindow, 400)
        await updateSchedule(ref.dir, name, { cron, at, repeat, starts: startsIn, ends: endsIn, count: countIn, until: untilIn, prompt })
        if (cron === undefined && at === undefined && repeat === undefined) {
          nowCron = parseCronFrontmatter(existingSrc)
          nowAt = parseAtFrontmatter(existingSrc)
          nowRepeat = parseRepeatFrontmatter(existingSrc)
        } else {
          nowCron = cron ?? null
          nowAt = at ?? null
          nowRepeat = repeat ?? null
        }
        nowUntil = mergedUntil
        nowStarts = mergedStarts
        nowEnds = mergedEnds
        nowCount = mergedCount
        change = 'changed'
        const timeChanged = cron !== undefined || at !== undefined || repeat !== undefined || startsIn !== undefined || endsIn !== undefined || countIn !== undefined || untilIn !== undefined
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
        nowRepeat = parseRepeatFrontmatter(src)
        nowUntil = parseUntilFrontmatter(src)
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

    let pendingHash: string | null = null
    if (change === 'created' || change === 'changed') {
      const { text: saved } = await readSource(ref.dir, name)
      const cmd = parseWhen(saved)
      if (cmd && !isCheckApproved(homeOf(o), ref.name, name, cmd, whenTimeoutSec(saved))) pendingHash = checkCommandHash(cmd, whenTimeoutSec(saved))
    }
    const text = scheduleNotice(change, name, { cron: nowCron, at: nowAt, repeat: nowRepeat, until: nowUntil, starts: nowStarts, ends: nowEnds, count: nowCount, what, checkPending: pendingHash !== null })
    const tell = o.tell ?? (async (b: string, t: string) => { await messageBot(homeOf(o), botsDirOf(homeOf(o)), b, t, { from: 'dashboard', subject: 'Schedule update' }) })
    const mailed = await tell(ref.name, text).then(() => true, () => false) // the change is made either way
    // The agent was just told this version waits: the tick does not tell it again.
    if (mailed && pendingHash) {
      try { markWaitingTold(homeOf(o), ref.name, name, pendingHash, now.getTime()) } catch { /* the tick tells it instead */ }
    }
    return Response.json({ ok: true, bot: ref.name, name, change, mailed, ...(change === 'removed' ? { kept: `schedules/.trash/` } : {}) }, nostore)
  } catch (err) {
    return no(errorText(err), err instanceof ScheduleError ? err.status : 500)
  }
}
