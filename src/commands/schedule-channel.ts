// Schedule runs (SCHEDULE_DELIVERY=tracked or channel). A due schedule becomes a run,
// and each tick moves the runs of a bot one step on, without waiting for anything:
//
//   queued → (bot idle) → delivered → in-session → processed
//
// Delivered is a file in the channel's mailbox, or text typed into the pane with the run
// ID in its header. The rest is read from Claude Code's transcript (lib/bot/schedule-runs.ts).
// With `channel`, what cannot go by channel is typed, and the run says why.

import { DREAMING_NAME } from '../lib/bot/built-in-dreaming.ts'
import { IDLE_NUDGE_NAME } from '../lib/bot/idle-nudge.ts'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { isMailboxName } from '../../channels/mail/mail.ts'
import { alertClock, authWatchEnabled, isQuietHours } from '../lib/claude/auth-health.ts'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { tryMachineLock } from '../lib/system/machine-lock.ts'
import { checkOwnership } from '../lib/channels/mail-ownership.ts'
import { hasChannelFlag } from '../lib/channels/channel-setup.ts'
import { providerProjectsRoot, providerStateDir, sessionConfigDir, typeWithCare } from '../lib/bot/provider.ts'
import { deliveryOf, describeRun, isOpen, lastTurn, readRuns, readStore, runTag, scanRun, schedulerDir, schedulerRoot, transcriptOffsets, writePrivate, writeStore, type PendingAlert, type Proof, type ScheduleRun, type Store } from '../lib/bot/schedule-runs.ts'
import { capturePane, hasSession, panePids, serverEnv, sessionEnv, tmuxAvailable } from '../lib/system/tmux.ts'
import { escapeCwd, projectsRoot } from '../lib/claude/transcript.ts'
import { ON_A_TURN, past, readScreen, type Screen } from '../lib/claude/turn.ts'
import { statePath as authStatePath } from './auth-health-check.ts'
import { noteActive } from './idle-clear.ts'
import { injectText } from './inject.ts'
import { requestWake, sleepStateOf } from '../lib/bot/sleep-state.ts'
import { frontmatter } from '../lib/bot/inspect.ts'
import { launchFastExitsPath, notify } from './notify.ts'
import { opsAlert, resolveAlertContext } from './ops-alert.ts'
import { buildSchedulePrompt, keepImagePaths, tickStamp } from './run-schedule.ts'
import { parseAtFrontmatter, parseUntilFrontmatter, scheduleBody } from '../lib/bot/schedule-file.ts'
import { parseAtDate } from '../lib/bot/schedule-when.ts'
import { windowNote } from '../lib/bot/schedule-repeat.ts'
import { unfollowed } from './schedule-delivery.ts'

const MIN = 60_000
/** A run that could not be handed over for this long after it was last due is dropped, and said. */
export const DROP_MS = 12 * 60 * MIN
/** One that waits for this long is said, and again every 12 hours. */
export const WAIT_MS = 60 * MIN
/** Not in the session after this, and the bot is idle: nothing of it can still come. */
export const SEEN_MS = 5 * MIN
/** In Claude Code's queue, in the session of an idle bot without its turn finishing, or not seen while the bot is not idle. */
export const STUCK_MS = 60 * MIN
/** In the session, idle or not. */
export const RUN_MS = 3 * 60 * MIN
/** For `ack: required`, from when it reached the session. */
export const ACK_MS = 60 * MIN
/** One alert per bot in this time, with all there is to say. One that could not be sent is tried again after 5 minutes, then 10, 20, … */
export const ALERT_MS = 30 * MIN
/** A turn that the transcript shows as open, and that wrote nothing for longer, is for the screen to judge. */
const OPEN_MS = 10 * MIN
const DAY = 24 * 60 * MIN
const KEEP = 20

/** Only a declared bot has a tick that moves its runs on. */
export const followsRuns = (ctx: BotContext) => deliveryOf(ctx.raw) !== 'type' && !!ctx.botEnvPath

const dirOf = (ctx: BotContext) => schedulerDir(ctx.seeyouraiHome, ctx.botName)

/** Two pastes in one moment lose one. */
const justTyped = (r: ScheduleRun, now: number) => r.way === 'type' && now - past(r.lastSentAt ?? 0, now) < 30_000

/** A run was just handed over, or its typing refused, and it may be in the input box: no /clear now. */
export function runInFlight(ctx: BotContext): boolean {
  try {
    return readRuns(dirOf(ctx)).some(r => r.state === 'delivered' || (isOpen(r) && r.prompt) || justTyped(r, Date.now()))
  } catch {
    return false
  }
}

export interface RunDeps {
  now?: () => number
  screen?: () => Promise<Screen | null>
  /** Why the channel cannot be used now, or null. */
  disconnected?: () => Promise<string | null>
  /** Null = typed; else why not, and the same text is to be tried again. */
  type?: (prompt: string) => Promise<string | null>
  transcripts?: () => Promise<string | null> | string | null
  /** Names the launch of the bot that runs now; null = unknown. */
  session?: () => string | null
  /** The operator has been told that this bot's Claude does not answer, or will be. */
  authOutage?: () => boolean
  alert?: (message: string) => Promise<boolean>
}

function realDeps(ctx: BotContext, log: Logger): Required<RunDeps> {
  return {
    now: Date.now,
    screen: async () => (tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? readScreen(await capturePane(ctx.tmuxSession, { escapes: true })) : null),
    disconnected: async () => {
      const o = await checkOwnership(schedulerRoot(ctx.seeyouraiHome), ctx.botName, await panePids(ctx.tmuxSession))
      return o.verdict === 'owned' ? null : `the channel is not connected (${o.verdict}): the agent needs a restart?`
    },
    type: async prompt => {
      const r = await injectText(ctx.tmuxSession, prompt, providerStateDir(ctx.seeyouraiHome, ctx.botName), sessionConfigDir(ctx))
      return r.ok ? null : r.reason
    },
    transcripts: async () => {
      if (unfollowed(ctx.botCmd, ctx.botDir)) return null
      // The declaration was changed since the launch: the session writes somewhere else.
      if (!!ctx.provider !== existsSync(join(providerStateDir(ctx.seeyouraiHome, ctx.botName), 'running'))) return null
      // Claude Code names the folder after the resolved path. Only exact names: in
      // another bot's transcripts a run is never found, and would count as lost.
      const real = existsSync(ctx.botDir) ? realpathSync(ctx.botDir) : ctx.botDir
      const names = [...new Set([real, ctx.botDir].map(escapeCwd))]
      const root = providerProjectsRoot(ctx.provider) ?? (await sessionProjects(ctx.tmuxSession))
      return names.map(n => join(root, n)).find(d => existsSync(d)) ?? null
    },
    session: () => {
      const st = statSync(launchFastExitsPath(ctx.stateDir), { throwIfNoEntry: false }) // written by the watchdog at each launch
      return st ? String(st.mtimeMs) : null
    },
    authOutage: () => {
      try {
        const { outage } = JSON.parse(readFileSync(authStatePath(ctx), 'utf8'))
        return authWatchEnabled(ctx.raw) && !!outage && !outage.seeded // a seeded one is never told (auth-health.ts)
      } catch {
        return false
      }
    },
    alert: message =>
      opsAlert(ctx.seeyouraiHome, ctx.harnessDir, message, {
        dedupKey: `schedules_${ctx.botName}`,
        cooldownMs: 0, // kept here: what could not be sent is tried again
        log,
        send: async m => {
          const via = await resolveAlertContext(ctx.seeyouraiHome, ctx.harnessDir)
          return !!via && (await notify(via, m))
        },
      }),
  }
}

/** A session has the environment of its tmux server, not that of the tick. */
async function sessionProjects(session: string): Promise<string> {
  const env = tmuxAvailable() ? await serverEnv() : null
  if (!env) return projectsRoot()
  const dir = (await sessionEnv(session, 'CLAUDE_CONFIG_DIR')) ?? env.CLAUDE_CONFIG_DIR
  return join(dir || join(homedir(), '.claude'), 'projects')
}

function textOf(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return '' // none, or the settings themselves instead of a file
  }
}

/** Why this one is typed, or null. */
async function whyTyped(ctx: BotContext, body: string, disconnected: () => Promise<string | null>): Promise<string | null> {
  if (ctx.childEnv.BOT_CHANNEL_DELIVERY === 'inject' || typeWithCare(ctx)) return 'this agent takes no channel messages: they are typed into its session (typed delivery, docs/USING.md)'
  if (body.startsWith('/')) return 'it starts with a slash command'
  if (!isMailboxName(ctx.botName)) return 'the agent name is no mailbox name'
  if (!hasChannelFlag(ctx.botCmd, 'scheduler')) return 'BOT_CMD does not load server:scheduler'
  return unfollowed(ctx.botCmd, ctx.botDir) ?? disconnected()
}

/**
 * The last two that were handed over never showed in this launch of the bot: it takes no
 * channel messages, or its transcript is somewhere else. Until the next launch each one
 * is typed, once, and nothing about it is proven.
 */
function blind(runs: ScheduleRun[], session: string | null): boolean {
  const last = runs
    .filter(r => r.deliveredAt && !isOpen(r) && r.state !== 'typed')
    .sort((a, b) => a.deliveredAt! - b.deliveredAt!)
    .slice(-2)
  return last.length === 2 && last.every(r => r.unseen && r.session === session)
}

/** A damaged file is set aside: the schedules must go on, and somebody must hear of it. */
async function load(ctx: BotContext, log: Logger): Promise<Store> {
  const dir = dirOf(ctx)
  try {
    return readStore(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code) throw e // not read this time: that says nothing about the file
    renameSync(join(dir, 'runs.json'), join(dir, 'runs.json.bad'))
    const text = `its schedule runs could not be read (${says(e)}). Started afresh; runs that waited are gone. The old file: ${join(dir, 'runs.json.bad')}`
    await log(text)
    const store = { runs: [], alerts: [{ schedule: '', id: '', text }] }
    writeStore(dir, store)
    return store
  }
}

/** Said it is done, or may still. */
const ackOpen = (r: ScheduleRun, now: number) => !!r.ackRequired && r.way === 'channel' && !r.ackAt && !!r.inSessionAt && now - past(r.inSessionAt, now) < DAY

/** A due schedule: a file for the next pass. No lock, so that a slow pass does not lose it.
 *  `prepared` is a check that already found work: the same id and the short prompt. */
export async function queueRun(ctx: BotContext, name: string, log: Logger, deps: RunDeps = {}, prepared?: { id?: string; prompt: string }): Promise<string> {
  const now = (deps.now ?? Date.now)()
  // A blank id is none: a window wrap-up has no run id until one is made here.
  const id = prepared?.id || `${now.toString(36)}-${randomBytes(4).toString('hex')}`
  mkdirSync(join(dirOf(ctx), 'due'), { recursive: true, mode: 0o700 })
  writePrivate(join(dirOf(ctx), 'due', `${id}.json`), JSON.stringify({ schedule: name, at: now, ...(prepared ? { prompt: prepared.prompt } : {}) }))
  await log(`schedule ${name} is due (run ${id})`)
  return id
}

/** What is due becomes a run, unless one of that schedule still waits: then that one is due again. */
async function takeDue(dir: string, store: Store, now: number, log: Logger): Promise<void> {
  const files = list(join(dir, 'due')).filter(f => f.endsWith('.json')).sort()
  if (!files.length) return
  for (const f of files) {
    const id = f.slice(0, -5)
    try {
      const parsed = JSON.parse(readFileSync(join(dir, 'due', f), 'utf8')) as { schedule: string; at: number; prompt?: unknown }
      const { schedule, at } = parsed
      if (typeof schedule !== 'string' || !Number.isFinite(at)) throw new Error('no schedule in it')
      const prompt = typeof parsed.prompt === 'string' ? keepImagePaths(parsed.prompt) : undefined
      const opens = store.runs.filter(r => r.schedule === schedule && (r.state === 'queued' || r.state === 'delivered'))
      // No prompt means this schedule is due again: it stays the open run that came from the
      // file, even after that run has kept the text it typed. A due file that brings its own
      // prompt (a window wrap-up) is its own run, unless that same text is already waiting.
      const open = prompt === undefined ? opens.find(r => !r.prepared) : opens.find(r => r.prompt === prompt)
      if (!open) store.runs.push({ id, schedule, queuedAt: at, state: 'queued', attempts: 0, ...(prompt ? { prompt, prepared: true } : {}) })
      else {
        if (open.state === 'queued') open.dueAt = at
        open.skipped = (open.skipped ?? 0) + 1
        await log(`schedule ${schedule} skipped: the last one was still pending (run ${open.id})`)
      }
    } catch (e) {
      store.alerts.push({ schedule: '', id: '', text: `a due schedule could not be read (${f}): ${says(e)}` })
    }
  }
  const all = store.runs
  store.runs = all.filter(r => isOpen(r) || ackOpen(r, now) || all.filter(o => o.schedule === r.schedule && o.queuedAt > r.queuedAt).length < KEEP)
  writeStore(dir, store)
  for (const f of files) rmSync(join(dir, 'due', f), { force: true })
  tidy(dir, store.runs)
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Files of runs that are no longer kept. */
function tidy(dir: string, runs: ScheduleRun[]): void {
  const ids = new Set(runs.map(r => r.id))
  for (const sub of ['seen', 'acks']) {
    for (const f of list(join(dir, sub))) {
      const id = /^([a-z0-9]+-[a-f0-9]{8})[-.]/.exec(f)?.[1]
      if (id && !ids.has(id)) rmSync(join(dir, sub, f), { force: true })
    }
  }
}

const mailFile = (dir: string, r: ScheduleRun) => join(dir, 'inbox', `${r.id}-${r.attempts}.json`)

/** When the channel took the last copy: later than anything if it has not yet. */
const takenAt = (dir: string, r: ScheduleRun) =>
  statSync(join(dir, 'seen', basename(mailFile(dir, r))), { throwIfNoEntry: false })?.ctimeMs ?? Infinity // set by its rename

/** Take the last copy back. False = the channel has it already. */
function withdraw(dir: string, r: ScheduleRun): boolean {
  try {
    rmSync(mailFile(dir, r))
    return true
  } catch {
    return false
  }
}

const says = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** `[scheduled-tick STAMP]` becomes `[scheduled-tick STAMP, run ID]`, so the transcript can show which run this is. Text that has the tag, or no such header, stays as it is. */
export function withRunTag(prompt: string, id: string): string {
  const head = /^\[scheduled-tick [^\]\n]*\]/.exec(prompt)?.[0]
  if (!head || head.endsWith(` ${runTag(id)}]`)) return prompt
  return `${head.slice(0, -1)}, ${runTag(id)}]${prompt.slice(head.length)}`
}

const second = (r: ScheduleRun) => (r.attempts > 1 ? [`(Second copy of run ${r.id}. If you did this run already, or are on it, do nothing.)`] : [])

/** Alerts on their way. The tick waits for them once, after its last bot. */
const sending = new Set<Promise<unknown>>()
export async function alertsSent(): Promise<void> {
  await Promise.all(sending)
}

function alertText(bot: string, alerts: PendingAlert[]): string {
  const times = new Map<string, number>()
  for (const a of alerts) {
    const line = a.schedule ? `schedule "${a.schedule}": ${a.text}` : a.text
    times.set(line, (times.get(line) ?? 0) + 1)
  }
  const lines = [...times].map(([l, n]) => (n > 1 ? `${l} (${n} times)` : l))
  if (lines.length === 1) return `⚠️ ${bot}: ${lines[0]}`
  const more = lines.length > 12 ? [`and ${lines.length - 12} more: seeyourai schedules`] : []
  return [`⚠️ ${bot}: ${lines.length} schedule runs went wrong`, ...lines.slice(-12).map(l => `- ${l}`), ...more].join('\n')
}

const alertKey = (a: PendingAlert) => JSON.stringify([a.schedule, a.id, a.text])

/** Move this bot's runs one step on. Called each tick, and after queueing one. Never waits for the bot. */
export async function advanceRuns(ctx: BotContext, log: Logger, over: RunDeps = {}): Promise<void> {
  const dir = dirOf(ctx)
  const sentFile = join(dir, 'sent.json')
  if (!existsSync(join(dir, 'runs.json')) && !existsSync(join(dir, 'due'))) return
  // Asleep (idle-sleep.ts): nothing to hand a run to. An open one wakes it; it moves on once awake.
  if (sleepStateOf(ctx.botDir) !== 'awake') {
    try {
      if (list(join(dir, 'due')).some(f => f.endsWith('.json')) || readRuns(dir).some(isOpen)) requestWake(ctx.botDir, 'a schedule run is due')
    } catch { /* unreadable: the next tick looks again */ }
    return
  }
  const d = { ...realDeps(ctx, log), ...over }
  const release = tryMachineLock(join(dir, 'lock'))
  if (!release) return // another one is at it; the next tick comes
  let out: PendingAlert[] = []
  await pass().finally(release)
  if (!out.length) return

  // Not awaited: a slow send must not hold up the schedules of the next bot. And without
  // the lock: the next pass finds the note and clears what was sent.
  const job = (async () => {
    if (await d.alert(alertText(ctx.botName, out))) writePrivate(sentFile, out.map(alertKey).join('\n'))
  })().catch(e => log(`schedule alert: ${says(e)}`))
  sending.add(job)
  void job.finally(() => sending.delete(job))

  async function pass(): Promise<void> {
    const store = await load(ctx, log)
    let runs = store.runs
    let saved = JSON.stringify(store)
    const save = () => {
      const text = JSON.stringify(store)
      if (text !== saved) writeStore(dir, store)
      saved = text
    }
    if (existsSync(sentFile)) {
      const sent = textOf(sentFile).split('\n')
      store.alerts = store.alerts.filter(a => !sent.includes(alertKey(a)))
      delete store.tries
      save()
      rmSync(sentFile)
    }

    const settle = (r: ScheduleRun, state: ScheduleRun['state'], note?: string) => {
      r.state = state
      if (note) r.note = note
      delete r.offsets
      delete r.prompt
    }
    const tell = async (r: ScheduleRun, text = describeRun(r).text) => {
      store.alerts.push({ schedule: r.schedule, id: r.id, text })
      await log(`schedule ${r.schedule} (run ${r.id}): ${text}`)
    }
    const bad = async (r: ScheduleRun, state: ScheduleRun['state'], note: string) => {
      settle(r, state, note)
      await tell(r)
    }

    const opened = () => runs.filter(isOpen).sort((a, b) => a.queuedAt - b.queuedAt)
    let open = opened()
    // The clock was set back: what has not come yet has just been.
    for (const r of open) for (const k of ['lastSentAt', 'inSessionAt', 'goneAt', 'told'] as const) if (r[k]) r[k] = past(r[k], d.now()) || d.now()
    if (open.length || list(join(dir, 'due')).length) {
      const session = d.session()
      const tdir = await d.transcripts()
      const screen = await look()
      const idle = !!screen?.idle
      /** In Claude Code's queue, and the bot idle all the same: not to be waited for. */
      const stalled = new Set<ScheduleRun>()
      let active = false
      let connection: Promise<string | null> | undefined
      for (const r of open) if (r.state !== 'queued' || r.prompt) await trace(r)
      save()
      // After the tracing: one that has run since is not one that still waits.
      await takeDue(dir, store, d.now(), log)
      runs = store.runs
      open = opened()
      if (active) await noteActive(ctx)
      // One at a time: the next when the session has this one, and the bot is idle again.
      let busy = open.some(r => r.state === 'delivered' && !stalled.has(r)) || runs.some(r => justTyped(r, d.now()))
      for (const r of open.filter(r => r.state === 'queued')) {
        busy = busy || (await deliver(r))
        if (r.state === 'queued') await waits(r)
      }
      save()

      async function look(): Promise<Screen | null> {
        const s = await d.screen()
        if (!s?.idle || !tdir) return s
        try {
          const turn = lastTurn(tdir)
          // A turn from before this launch is nobody's now.
          if (turn?.open && d.now() - past(turn.at, d.now()) < OPEN_MS && !(turn.at < Number(session))) return ON_A_TURN
        } catch (e) {
          await log(`the transcript could not be read: ${says(e)}`)
        }
        return s
      }

      async function trace(r: ScheduleRun): Promise<void> {
        const now = d.now()
        const sent = now - (r.lastSentAt ?? now)
        const late = sent >= SEEN_MS
        // What the channel had not taken when the bot restarted is the new session's.
        if (r.state === 'delivered' && r.way === 'channel' && session && takenAt(dir, r) >= Number(session)) r.session = session
        const ended = r.session !== undefined && session !== null && r.session !== session
        // Taken back first, read after: what the transcript then does not show was not sent.
        const back = r.state === 'delivered' && r.way === 'channel' && late && withdraw(dir, r)
        let p: Proof | null = null
        let unreadable = ''
        try {
          p = tdir ? scanRun(tdir, r.id, r.offsets) : null
        } catch (e) {
          unreadable = says(e)
          await log(`schedule ${r.schedule} (run ${r.id}): the transcript could not be read: ${unreadable}`)
        }

        // Its typing was refused, and it was taken after all.
        if (r.state === 'queued' && (p?.arrival || p?.enqueued)) Object.assign(r, { state: 'delivered', attempts: r.attempts + 1, deliveredAt: r.deliveredAt ?? now, lastSentAt: now })
        if (p?.arrival && r.state !== 'in-session') {
          Object.assign(r, { state: 'in-session', inSessionAt: Math.min(p.arrival.at || now, now), how: p.arrival.how })
          delete r.note
          delete r.prompt
          active = true
          await log(`schedule ${r.schedule} is in the session (run ${r.id}, ${r.how})`)
        }
        if (r.state === 'in-session') {
          const has = now - r.inSessionAt!
          if (screen) delete r.goneAt
          else r.goneAt ??= now
          if (p && p.arrivals > 1) r.note = 'two copies reached the session'
          if (p?.end?.ok) {
            settle(r, 'processed')
            r.processedAt = Math.min(p.end.at || now, now)
            active = true
            await log(`schedule ${r.schedule} processed (run ${r.id})`)
          } else if (p?.end) await bad(r, 'failed', p.end.reason ?? '')
          else if (p?.bad && idle) await bad(r, 'failed', p.bad)
          else if (p?.arrival && (ended || (!screen && now - r.goneAt! >= 30_000))) await bad(r, 'failed', 'the session ended before the turn did')
          else if (p?.arrival && idle && has > STUCK_MS) await bad(r, 'unknown', 'the session has it, but no finished turn shows in the transcript')
          else if (has > RUN_MS) await bad(r, 'unknown', p?.arrival ? 'in the session, and no finished turn after 3 hours' : 'it was in the session; that transcript is gone')
          return
        }

        if (p?.odd) return bad(r, 'unknown', `the transcript shows it as something new: ${p.odd}`)
        if (p?.absorbed && ended) return bad(r, 'unknown', 'it went into a turn, as far as the transcript shows, and the session ended')
        if (r.state === 'queued') return
        if (p?.enqueued && !ended) {
          if (sent > STUCK_MS) return bad(r, 'unknown', "it is still in Claude Code's own queue, as far as the transcript shows")
          if (idle && late) stalled.add(r)
          return
        }
        if (unreadable) {
          if (sent > STUCK_MS) await bad(r, 'unknown', `the transcript could not be read: ${unreadable}`)
          return
        }
        if (!late && !ended) return
        // A second copy only where no first one can be: never claimed, or its session has ended without it.
        const why = back ? 'the channel did not pick it up' : ended && p ? 'the session it was sent to has ended' : ''
        if (why && r.attempts < 2) {
          Object.assign(r, { state: 'queued', note: why })
          delete r.offsets
          delete r.prompt
          await log(`schedule ${r.schedule} waits again (run ${r.id}): ${why}`)
        } else if (why || ended || idle || sent > STUCK_MS) {
          r.unseen = true
          settle(r, p || back ? 'lost' : 'unknown', why ? `${why}; sent twice` : p ? r.note : 'no transcript to look in')
          if (blind(runs, session)) r.note = `${r.note ?? 'sent once'}; the second in a row, so until the agent restarts schedules are typed, and not proven`
          await tell(r)
        }
      }

      /** True = something was handed over, or refused: no more in this pass. */
      async function deliver(r: ScheduleRun): Promise<boolean> {
        const s = read(r.schedule)
        if (!s) {
          await bad(r, r.attempts ? 'lost' : 'missed', `no schedule file ${r.schedule}.md`)
          return false
        }
        r.note = screen ? screen.why || 'other runs came first' : 'it is not running'
        if (!screen?.idle) return false
        const how = deliveryOf(ctx.raw)
        const unproven = blind(runs, session) ? 'the last two never showed in this session' : ''
        const typed = how === 'type' ? 'SCHEDULE_DELIVERY was switched off' : how === 'tracked' ? '' : unproven || (await whyTyped(ctx, s.body, () => (connection ??= d.disconnected())))
        // An Enter sends what is in the box, so unsent text holds only the typing.
        // Where it may be our own, injectText() knows.
        if (typed !== null && !screen.empty && !r.prompt && !typeWithCare(ctx)) return false
        try {
          r.offsets ??= tdir ? transcriptOffsets(tdir) : {}
        } catch (e) {
          r.note = `the transcript folder could not be read: ${says(e)}`
          return false
        }
        if (typed === null) await send(r, s)
        else await type(r, s, typed, how === 'type' ? '' : unproven || (tdir ? null : (unfollowed(ctx.botCmd, ctx.botDir) ?? 'no transcript to look in')))
        return true
      }

      /** It was not handed over in this pass. */
      async function waits(r: ScheduleRun): Promise<void> {
        r.note ??= 'other runs came first'
        if (d.now() - (r.dueAt ?? r.queuedAt) > DROP_MS) {
          settle(r, r.attempts ? 'lost' : 'missed', `for 12 hours: ${r.note}`)
          // A stopped bot is no news, as with typing.
          if (screen) await tell(r)
          else await log(`schedule ${r.schedule} NOT delivered (run ${r.id}): ${r.note}`)
        } else if (screen && d.now() >= (r.told ? r.told + DROP_MS : r.queuedAt + WAIT_MS) && !(d.now() - Number(session) < SEEN_MS)) { // a bot that just started is not at its input box yet
          r.told = d.now()
          const hours = Math.floor((r.told - r.queuedAt) / WAIT_MS)
          await tell(r, `has waited for ${hours > 1 ? `${hours} hours` : 'an hour'}: ${r.note}`)
        }
      }

      function handed(r: ScheduleRun, s: { ack: boolean }, way: 'channel' | 'type'): void {
        const now = d.now()
        r.deliveredAt ??= now
        Object.assign(r, { state: 'delivered', way, attempts: r.attempts + 1, lastSentAt: now, ackRequired: s.ack })
        if (session === null) delete r.session
        else r.session = session
        delete r.why
        delete r.note
      }

      /** `unproven`: why nothing about it can be proven; null = it can. */
      async function type(r: ScheduleRun, s: { body: string; ack: boolean; until: string | null; at: string | null }, why: string, unproven: string | null): Promise<void> {
        const followed = deliveryOf(ctx.raw) !== 'type'
        const text = () =>
          [buildSchedulePrompt(r.schedule, s.body, tickStamp(new Date(r.dueAt ?? r.queuedAt)), followed ? r.id : undefined, noteFor(r, s)), ...second({ ...r, attempts: r.attempts + 1 })].join('\n\n')
        // Kept: what was refused may be in the box, and only the same text again submits it.
        r.prompt ??= keepImagePaths(text())
        // A prompt that was written before the run had an id (the built-in dreaming pass, a window wrap-up) carries no
        // run tag, and the transcript could never show it: a pass that ran would be called lost. The same text each time.
        const prompt = followed ? withRunTag(r.prompt, r.id) : r.prompt
        const before = { ...r }
        handed(r, s, 'type')
        if (why) r.why = why
        if (unproven !== null) settle(r, 'typed', unproven)
        save() // before the typing: at worst it is seen as lost, never typed twice unnoticed
        let not: string | null = null
        try {
          not = await d.type(prompt)
        } catch (e) {
          r.note = `the typing failed: ${says(e)}`
          await log(`schedule ${r.schedule} (run ${r.id}): ${r.note}`)
        }
        if (not !== null) {
          Object.assign(r, { deliveredAt: undefined, lastSentAt: undefined }, before, { note: not, session: r.session })
          return
        }
        await log(`injecting schedule: ${r.schedule} (run ${r.id}, ${s.body.length}b body inline) → tmux(${ctx.tmuxSession})${why ? `: ${why}` : ''}`)
        const last = runs.filter(o => o.schedule === r.schedule && o !== r && o.deliveredAt).at(-1)
        if (s.ack && why && last?.way !== 'type') await tell(r, `typed (${why}), so it cannot say that it is done (ack: required). Said once`)
      }

      async function send(r: ScheduleRun, s: { body: string; ack: boolean; until: string | null; at: string | null }): Promise<void> {
        handed(r, s, 'channel')
        const content = [
          r.prompt ?? buildSchedulePrompt(r.schedule, s.body, tickStamp(new Date(r.dueAt ?? r.queuedAt)), undefined, noteFor(r, s)),
          ...(s.ack ? [`When it is finished, call schedule_done with id "${r.id}" and one line on the result.`] : []),
          ...second(r),
        ].join('\n\n')
        save() // before the file: at worst it is seen as lost, never sent twice unnoticed
        mkdirSync(join(dir, 'inbox'), { recursive: true, mode: 0o700 })
        writePrivate(mailFile(dir, r), JSON.stringify({ id: r.id, schedule: r.schedule, attempt: r.attempts, ts: new Date(r.queuedAt).toISOString(), expires: r.lastSentAt! + SEEN_MS * 2, content }))
        await log(`schedule ${r.schedule} → channel (run ${r.id}, copy ${r.attempts}, ${content.length}b)`)
      }
    }

    for (const r of runs) {
      if (!ackOpen(r, d.now())) continue
      const ack = readAck(dir, r.id)
      if (ack) Object.assign(r, { ackAt: ack.at, ackLine: ack.line })
      else if (!r.ackAlerted && d.now() - past(r.inSessionAt!, d.now()) > ACK_MS) {
        r.ackAlerted = true
        await tell(r, 'it has not said that it is done (ack: required)')
      }
    }
    store.alerts = store.alerts.slice(-200)
    const now = d.now()
    const every = store.tries ? Math.min(6 * 60 * MIN, SEEN_MS * 2 ** (store.tries - 1)) : ALERT_MS
    // While the bot's Claude does not answer there is an alert for that. These come after it.
    if (store.alerts.length && now - past(store.alertedAt ?? 0, now) >= every && !d.authOutage() && !isQuietHours(new Date(now), alertClock(ctx.raw))) {
      out = [...store.alerts]
      store.alertedAt = now
      store.tries = (store.tries ?? 0) + 1 // until it is seen as sent
    }
    save()
  }

  function read(name: string): { body: string; ack: boolean; until: string | null; at: string | null } | null {
    const text = textOf(join(ctx.schedulesDir, `${name}.md`))
    // The built-in dreaming run has no file; its run carries its own prompt.
    if (!text && (name === DREAMING_NAME || name === IDLE_NUDGE_NAME)) return { body: '', ack: false, until: null, at: null }
    return text
      ? { body: scheduleBody(text), ack: frontmatter(text).ack === 'required', until: parseUntilFrontmatter(text), at: parseAtFrontmatter(text) }
      : null
  }
}

/** The window sentence for a start. A run that already has its own prompt (the wrap-up) does not get one. */
function noteFor(r: { prompt?: string; dueAt?: number; queuedAt: number }, s: { until: string | null; at: string | null }): string | undefined {
  if (r.prompt) return undefined
  const due = new Date(r.dueAt ?? r.queuedAt)
  const at = s.at ? parseAtDate(s.at) : null
  return windowNote(s.until, at ?? due)
}

function readAck(dir: string, id: string): { at: number; line: string } | null {
  try {
    const f = join(dir, 'acks', `${id}.json`)
    const a = JSON.parse(readFileSync(f, 'utf8')) as { line?: unknown }
    return { at: statSync(f).mtimeMs, line: String(a.line ?? '').slice(0, 500) }
  } catch {
    return null
  }
}
