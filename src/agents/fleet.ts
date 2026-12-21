// Fleet control room: every bot on this machine, its model, channels, uptime and cost. It
// only combines other modules' data (schedules, usage, each bot's .env, tmux).
//
// Two depths of the same list: gatherBriefs (declaration, folder, one `ps`; a page can wait on
// it) and gatherFleet (that, plus cost from every transcript, uptime and the live session's
// model; seconds on a big machine, so nothing waits on it to draw).

import { planUsage } from '../plan/index.ts'
import { isStale, sharedRestartQueue } from '../session/control.ts'
import { createWorkingCache, readStartedFrom, sleepNote, type SleepState, sleepStateOf } from '../session/index.ts'
import { sleepRefusal } from '../session/view.ts'
import { isDisabled } from './disabled.ts'
import { displayNameOf } from './display-name.ts'
import { descriptionOf } from '../lib/bot/about.ts'
import { USERNAME_KEY } from './username.ts'
import { readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { botRoster, sessionOf, type RosterOpts } from './roster.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { harnessNamed, hookChannels, providerProjectsRoot, resolveProvider } from '../harness/index.ts'
import { harnessOf, kindUnlessDefault } from '../harness/which.ts'
import { channelsFromCmd, effortOf, readEffort, type EffortSetting } from '../agent-settings/launch.ts'
import { createModelCache } from '../lib/claude/model-cache.ts'
import { statSync } from 'node:fs'
import { activeTranscript } from '../lib/core/transcript.ts'
import { readProcTable, type ProcRow } from '../lib/core/proc.ts'
import { capturePane, sessionCreated } from '../lib/system/tmux.ts'
import { countActiveSubagents } from '../lib/claude/subagents.ts'
import { observedModelCached, transcriptModel } from '../lib/claude/observed-model.ts'
import { schedulesOf, schedulesOnComputer, type GatherOpts } from '../schedules/index.ts'
import { readPermissionSummary, type PermissionSummary } from '../agent-settings/index.ts'
import { chatOf, type LastChat } from '../chat/index.ts'
import { permissionsAt } from '../permissions/index.ts'
import { formatPicture, parsePicture } from '../pictures/view.ts'
import { ownStill, pictureImage } from '../pictures/index.ts'
import { createLastActivityCache, newestActivity, readNewestChannelItem, type LastActivity } from '../lib/claude/last-activity.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { schedulesHeldForBox } from '../screen/index.ts'
import { readAuth } from '../ai-setup/index.ts'
import type { AuthInfo } from '../ai-setup/view.ts'
import { agentChannels, type ChannelState, deliveryOf, type DeliveryStatus, hasWebServer } from '../channels/index.ts'

/** What a bot is and whether it can hear: read from its declaration, its folder and one
 *  process-table read. No transcripts and no usage, so it is cheap enough for a page to wait
 *  on (GET /api/bots). FleetBot adds what costs more. */
/** Schedules kept waiting for the input box (0 when the hold is not for the box). */
function heldCount(home: string, bot: string, dir: string): number {
  if (!schedulesHeldForBox(join(dir, '.watchdog'))) return 0
  return schedulesOf({ home, agent: bot, dir }).waiting()
}

export interface BotBrief {
  bot: string
  dir: string
  running: boolean
  session: string
  /** DECLARED model from BOT_CMD's `--model` flag, or 'system-default' when
   *  unset. Almost nothing sets this, and it goes stale the instant the operator runs
   *  `/model` in the REPL — see `observedModel` for what's actually running. */
  model: string
  /** Reasoning effort from `--effort`, or 'session-default' when unset. */
  effort: string
  /** The effort in effect and where it comes from (agent-settings/effort.ts): configured, never observed. */
  effortSetting?: EffortSetting
  /** The model of its newest turn and when, from the daemon's cache (absent until the first refresh, and for a provider bot). */
  observedModel?: string
  observedModelAt?: string
  channels: string[] // e.g. ['telegram','mail','web','chrome','remote-control']
  /** OBSERVED per-channel state (live process under this bot's tmux subtree),
   *  as opposed to `channels` above, which is only what BOT_CMD DECLARES. The
   *  gap between the two is the whole point: a bot can be declared on Telegram and
   *  report RUNNING while inbound Telegram is dead. */
  channelStates: ChannelState[]
  /** Asleep, going to sleep or waking (session/idle-sleep.ts); absent = awake or not running. */
  sleep?: SleepState
  /** Disabled (agents/disabled.ts): declared and kept, and nothing starts it. Absent = enabled. */
  disabled?: true
  /** Why this agent may not be put to sleep (session/sleep-rules.ts sleepRefusal); absent = it may. */
  sleepRefusal?: string
  /** A caution for a sleep that is allowed (Remote Control: the Claude app can't reach it while asleep). */
  sleepNote?: string
  /** Web messages are typed into this bot's session (a model provider bot, which
   *  gets no channel pushes). `channels` reads BOT_CMD, so it can't see this. */
  typedWeb?: boolean
  /** Its .mcp.json declares the web server, so the Talk and Chat pages can reach it. */
  webServer?: boolean
  /** Runs on a model provider instead of Claude; `error` = its launch would refuse the declaration. */
  provider?: { name: string; error?: string }
  /** Runs another agent tool than Claude Code (BOT_HARNESS, harness/which.ts). Absent = Claude Code,
   *  and an older host never sends it. Its model and busy state come from that tool's hooks, not a transcript. */
  harness?: 'antigravity' | 'grok' | 'codex' | 'pi' | 'claude-agent-sdk'
  /** How messages reach it: pushed over channels or typed in, and why (channels/delivery.ts).
   *  `error`: they are being lost, or the launch command is wrong. */
  delivery?: DeliveryStatus
  /** Optional display glyph from BOT_EMOJI in the .env — '' when unset. The UI
   *  shows it in place of the computed colour dot (opt-in per bot). */
  emoji: string
  /** BOT_PICTURE from the .env: how the dashboard draws this bot (pictures/view.ts). '' when none is chosen or the value is not valid. */
  picture: string
  /** BOT_DISPLAY_NAME from the .env: what a person sees for it (agents/display-name.ts). Absent = none, so its ID (`bot`) shows. */
  displayName?: string
  /** BOT_DESCRIPTION from the .env: one-line description (lib/bot/about.ts). Absent = none. */
  description?: string
  /** What people @ and mail it (BOT_USERNAME); absent = its name. */
  username?: string
  /** The version of the still pages draw for an avatar or image picture (`/api/bot/<bot>/avatar-still?v=<this>`).
   *  An avatar's is its model's still (pictures/avatar.ts ownStill); an image picture's is the uploaded file
   *  (pictures/image.ts). Absent: none (or an older host). */
  avatarStill?: string
  /** It started before the last update, so it runs the old code until it restarts. */
  updateReady?: boolean
  /** The version its watchdog started from and whether that was the installed binary or a source checkout
   *  (session/started-from.ts). Absent: an older watchdog wrote no record, which is never read as a mismatch. */
  startedVersion?: string
  startedKind?: 'binary' | 'source'
  /** Where that binary or checkout is, on this computer. Only for this computer's own signed-in pages: the
   *  routes drop it for every other caller, and it never goes to another computer. */
  startedPath?: string
  /** How it answers permission prompts: what it launched with, what changes at its next restart, and a warning
   *  when it skips all checks only because auto mode would not work on what it runs (agent-settings/permissions.ts).
   *  Absent: no declaration, or an older host. */
  permissions?: PermissionSummary
  /** How its Claude Code pays: the plan or an API key; a label only, never a key (ai-setup/auth-kind.ts). Absent: unknown, another tool, or a local model. */
  auth?: AuthInfo
  /** "Restart when idle" is asked for: waiting for it to go idle, or restarting now. */
  restartWhenIdle?: 'waiting' | 'restarting'
  /** How many schedules are kept waiting because Claude Code's input box is not found (no-input-box.ts). Absent: none. */
  schedulesHeld?: number
  /** Its screen shows a turn under way right now (the busy test of the restart queue and idle-clear,
   *  session/working-cache.ts). Only ever `true`: absent = idle, not looked at yet, or unreadable, and
   *  an older host does not send it, so absent is never read as a verdict. */
  working?: true
  /** How many tool permission prompts wait for an answer (permissions/log.ts; ones the transcript shows
   *  answered elsewhere are not counted). Only ever a number above 0: absent = none, or an older host. */
  permissionsWaiting?: number
  /** The newest message of its web chat (the thread Chat and Talk share), from a 16 KB tail read.
   *  Absent when it has none. Words a person wrote: the routes drop it for a caller without full access. */
  lastChat?: LastChat
  /** The newest message on ANY channel (web chat, Telegram, mail, a schedule): what the Home row
   *  shows (lib/claude/last-activity.ts). Words a person wrote: dropped for a caller without full
   *  access, except a listed host allowed to chat. Absent: none, or an older host does not send it. */
  lastActivity?: LastActivity
}

export interface FleetBot extends BotBrief {
  uptimeSince: string | null // ISO — when the tmux session started
  costToday: number
  costMonth: number
  lastActive: string | null // ISO — newest Claude Code activity
  scheduleCount: number
  /** Sub-agents running under the live session right now. Sub-agents are
   *  in-process, so nothing in the process table sees them — a bot can be
   *  running four of them and still look like one idle session. See
   *  lib/claude/subagents.ts. Optional: 0 and "couldn't tell" are the same answer. */
  activeAgents?: number
  /** The model of the newest turn in the live transcript (lib/claude/observed-model.ts); `model` above
   *  is only the declared flag. Only for a running bot with a readable transcript. */
  observedModel?: string
  /** ISO timestamp of the transcript line `observedModel` was read from. */
  observedModelAt?: string
  /** TODAY's spend by model, biggest first, beside `costToday`. Empty without a turn today. */
  modelsToday?: FleetModelUse[]
}

/** One model's slice of a bot's day: what it cost, how many turns ran on it,
 *  and how much of that was SUB-AGENTS rather than the lead session — the lead
 *  and its builders routinely run different models, so "which models is this bot
 *  using" and "which models is it delegating to" are different questions. */
export interface FleetModelUse {
  model: string
  cost: number
  messages: number
  subCost: number
  subMessages: number
}

export interface Fleet {
  generatedAt: string
  totals: { bots: number; running: number; costToday: number; costMonth: number }
  bots: FleetBot[]
}

export interface FleetOpts extends GatherOpts {
  /** Where Claude Code keeps its transcripts. */
  claudeProjectsDir?: string
}

export interface BotBriefs {
  generatedAt: string
  bots: BotBrief[]
}

/** The Home list's model and effort per bot: refreshed off the request path, at most once a minute (lib/claude/model-cache.ts). */
export const modelCache = createModelCache({
  now: Date.now,
  locate: (dir, root) => activeTranscript(dir, root),
  stat: f => { try { const st = statSync(f); return { mtimeMs: st.mtimeMs, size: st.size } } catch { return null } },
  readModel: transcriptModel,
  effort: (c, model) => readEffort({ botDir: c.dir, botCmd: c.botCmd, env: c.env, observedModel: model }),
  defer: run => { setTimeout(run, 0) },
})

/** The Home list's newest non-web message per bot, refreshed off the request path (lib/claude/last-activity.ts). */
export const lastActivityCache = createLastActivityCache({
  now: Date.now,
  locate: (dir, root) => activeTranscript(dir, root),
  stat: f => { try { const st = statSync(f); return { mtimeMs: st.mtimeMs, size: st.size } } catch { return null } },
  read: readNewestChannelItem,
  defer: run => { setTimeout(run, 0) },
})

/** Which running bots are on a turn, looked at off the request path and at most every 10 s each. */
export const workingCache = createWorkingCache({ now: Date.now, capture: s => capturePane(s).catch(() => null) })

/** One bot's brief, and where its transcripts are (for the fleet's costlier reads). */
async function readBrief(
  s: { bot: string; dir: string; running: boolean },
  home: string,
  procRows: ProcRow[],
  claudeProjectsDir: string | undefined,
): Promise<{ brief: BotBrief; projects: string | undefined }> {
  // Read the bot's declaration for model/channels/session.
  let botCmd = ''
  let session = s.bot
  let emoji = ''
  let picture = ''
  let displayName = ''
  let description = ''
  let username = ''
  let providerModel: string | undefined
  let projects: string | undefined = claudeProjectsDir
  let provider: BotBrief['provider']
  let raw: Record<string, string> = {}
  try {
    raw = parseEnvFile(await readFile(botEnvPath(botsDirOf(home), s.bot), 'utf8'))
    botCmd = raw.BOT_CMD ?? ''
    session = sessionOf(s.bot, raw)
    emoji = raw.BOT_EMOJI ?? ''
    const chosen = parsePicture(raw.BOT_PICTURE)
    picture = chosen ? formatPicture(chosen) : ''
    displayName = displayNameOf(raw)
    description = descriptionOf(raw)
    username = (raw[USERNAME_KEY] || '').trim()
    if (raw.BOT_PROVIDER) providerModel = raw.BOT_PROVIDER_MODEL
    const p = resolveProvider({ raw, ambient: process.env, seeyouraiHome: home, botName: s.bot, botCmd: raw.BOT_CMD || 'claude' })
    if (p) provider = { name: p.name || 'invalid', ...(p.error ? { error: p.error } : {}) }
    projects = providerProjectsRoot(p)
  } catch {
    // folder bot with no declaration — fine, defaults apply
  }
  const started = readStartedFrom(join(s.dir, '.watchdog'))
  const permissions = botCmd ? await readPermissionSummary({ botsDir: botsDirOf(home), bot: s.bot, home, dir: s.dir, running: s.running, started }).catch(() => null) : null
  // Claude Code only: another tool or a local model has its own billing, and nothing is said.
  const auth = harnessOf(raw).harness.account === 'claude-plan' && !provider && botCmd ? await readAuth({ botDir: s.dir, botCmd, env: raw, home }).catch(() => null) : null
  const delivery = deliveryOf({ raw, provider, stateDir: join(s.dir, '.watchdog'), seeyouraiHome: home })
  const webServer = hasWebServer(s.dir)
  const still = picture === 'image' ? await pictureImage(s.dir) : await ownStill(s.dir)
  // Its web messages are typed in, through the web server in .mcp.json: BOT_CMD names no web
  // channel, so it is added to both lists here, or a bot reached only on web shows no web.
  const typedWeb = (providerModel !== undefined || delivery.mode === 'typed') && webServer
  const status = await agentChannels({ name: s.bot, session, botCmd, dir: s.dir, stateDir: join(s.dir, '.watchdog') }).status({ rows: procRows, mcpWeb: typedWeb }).catch(() => null)
  // An Antigravity bot's BOT_CMD names no channel: its mail and web servers are its plugin's (agy-watchdog.ts).
  const tool = harnessOf(raw).harness.kind
  const adapter = harnessNamed(tool)
  const own = adapter.channels
  const channels = !own ? channelsFromCmd(botCmd) : own.telegram ? hookChannels(own.names, { harness: tool, raw }) : [...own.names]
  const updateReady = s.running && (await isStale(home, session))
  const queued = sharedRestartQueue()?.stateOf(s.bot)
  const wkey = `${s.bot}\0${s.dir}`
  // An Antigravity, Grok Build, or Codex bot says busy or idle through its hooks/notify state file; its screen is not read.
  const said = adapter.status?.(join(s.dir, '.watchdog'))
  if (s.running && !said) workingCache.touch(wkey, session); else workingCache.drop(wkey)
  const working = s.running && (said ? said.working : workingCache.peek(wkey) === true)
  // Put to sleep when idle (idle-sleep.ts): running, with no agent in its session.
  const sleep = s.running ? sleepStateOf(s.dir) : 'awake'
  // Answered in the terminal: the transcript says so, else its screen showing no question (its pane is read only while one waits).
  const asks = permissionsAt(chatOf(home, s.bot).paths.dir)
  let perms = s.running ? asks.settle(s.dir, { projects }) : []
  if (perms.some(r => r.state === 'pending')) perms = await asks.closeIfClear(perms, () => capturePane(session, { escapes: true }))
  const permissionsWaiting = perms.filter(r => r.state === 'pending').length
  return {
    projects,
    brief: {
      bot: s.bot,
      dir: s.dir,
      running: s.running,
      session,
      model: providerModel || (adapter.model.setting ? raw[adapter.model.setting] : adapter.model.of(botCmd)) || 'system-default',
      effort: effortOf(botCmd) ?? 'session-default',
      ...(said ? (said.model ? { observedModel: said.model, observedModelAt: new Date(said.at!).toISOString() } : {}) : provider ? {} : cachedModel(s, projects, botCmd, raw)),
      ...(kindUnlessDefault(tool) ? { harness: kindUnlessDefault(tool) } : {}),
      channels: typedWeb && !channels.includes('web') ? [...channels, 'web'] : channels,
      ...(typedWeb ? { typedWeb: true } : {}),
      webServer,
      delivery,
      channelStates: status?.channels ?? [],
      ...(provider ? { provider } : {}),
      emoji,
      picture,
      ...(displayName ? { displayName } : {}),
      ...(description ? { description } : {}),
      ...(username && username !== s.bot ? { username } : {}),
      ...(still ? { avatarStill: still.version } : {}),
      ...(updateReady ? { updateReady } : {}),
      ...(started ? { startedVersion: started.version, startedKind: started.kind, startedPath: started.path } : {}),
      ...(permissions ? { permissions } : {}),
      ...(auth ? { auth } : {}),
      ...(queued ? { restartWhenIdle: queued } : {}),
      ...(s.running && heldCount(home, s.bot, s.dir) ? { schedulesHeld: heldCount(home, s.bot, s.dir) } : {}),
      ...(working ? { working: true as const } : {}),
      ...(sleep !== 'awake' ? { sleep } : {}),
      ...(isDisabled(raw) ? { disabled: true as const } : {}),
      ...(s.running && sleepRefusal(botCmd, tool, { explicit: true }) ? { sleepRefusal: sleepRefusal(botCmd, tool, { explicit: true })! } : {}),
      ...(s.running && sleepNote(botCmd) ? { sleepNote: sleepNote(botCmd)! } : {}),
      ...(permissionsWaiting ? { permissionsWaiting } : {}),
      ...withLastChat(home, s.bot, s.dir, projects),
    },
  }
}

/** What the cache last found for a Claude bot (a model provider's model is its declaration). Reads no file. */
function cachedModel(s: { bot: string; dir: string }, root: string | undefined, botCmd: string, env: Record<string, string>): Partial<BotBrief> {
  const key = `${s.bot}\0${s.dir}`
  modelCache.touch(key, { dir: s.dir, ...(root ? { root } : {}), botCmd, env })
  const hit = modelCache.peek(key)
  return {
    ...(hit?.observed ? { observedModel: hit.observed.model, observedModelAt: hit.observed.at } : {}),
    ...(hit?.effort ? { effortSetting: hit.effort } : {}),
  }
}

/** The web chat's newest line, and the newest line on any channel (the cache reads no file here). */
const withLastChat = (home: string, bot: string, dir: string, root: string | undefined): { lastChat?: LastChat; lastActivity?: LastActivity } => {
  const last = chatOf(home, bot).last(THREAD)
  const key = `${bot}\0${dir}`
  lastActivityCache.touch(key, { dir, ...(root ? { root } : {}) })
  const newest = newestActivity(last, lastActivityCache.peek(key))
  return { ...(last ? { lastChat: last } : {}), ...(newest ? { lastActivity: newest } : {}) }
}

// ONE process-table read for the whole list — see botChannelStatus(rows).
// Best-effort: if `ps` fails, every bot reports `unknown`, never a false green.
const procTable = () => readProcTable().catch((): ProcRow[] => [])

/** Running bots first. */
const byRunning = (a: { running: boolean }, b: { running: boolean }) => Number(b.running) - Number(a.running)

/** Every bot on this machine, briefly: what Talk and other pickers need, in well under a
 *  second. gatherFleet is the same list with cost, uptime and the live transcript read on top. */
export async function gatherBriefs(opts: Omit<RosterOpts, 'includeDeclared'>): Promise<BotBriefs> {
  const home = opts.seeyouraiHome ?? defaultHarnessHome()
  const [roster, procRows] = await Promise.all([botRoster({ ...opts, seeyouraiHome: home, includeDeclared: true }), procTable()])
  const bots = await Promise.all(roster.map(async r => (await readBrief({ bot: r.name, dir: r.dir, running: r.running }, home, procRows, undefined)).brief))
  bots.sort((a, b) => byRunning(a, b) || a.bot.localeCompare(b.bot))
  return { generatedAt: new Date().toISOString(), bots }
}

export async function gatherFleet(opts: FleetOpts): Promise<Fleet> {
  const now = new Date()
  const home = opts.seeyouraiHome ?? defaultHarnessHome()

  // Forward the RESOLVED home, not the raw option. collectBotRefs only reads
  // bots/*.env when seeyouraiHome is set, so passing opts through unresolved
  // made gatherFleet({hasSession}) report an empty fleet on a machine full of
  // bots — the default applied here but not one call deeper.
  const [scheds, procRows] = await Promise.all([schedulesOnComputer({ ...opts, seeyouraiHome: home, includeDeclared: true }).list(), procTable()])
  // usage is best-effort; pass the bot→dir mapping so cost is attributed per bot. It walks
  // every transcript, so it runs beside the per-bot reads below, not before them.
  const usageP = planUsage.sessions({ bots: scheds.map(s => ({ name: s.bot, dir: s.dir })), ...(opts.claudeProjectsDir ? { claudeProjectsDir: opts.claudeProjectsDir } : {}) }).catch(() => null)

  // Each bot's reads are independent of the others', so they run together.
  const live = await Promise.all(scheds.map(async s => {
    const { brief, projects } = await readBrief(s, home, procRows, opts.claudeProjectsDir)
    // Same defensive shape as activeAgents: only bother for a running bot, and
    // a failure here must never fail the fleet response.
    const [observed, uptimeSince, activeAgents] = s.running
      ? await Promise.all([
        brief.harness ? null : observedModelCached(s.dir, projects).catch(() => null),
        sessionCreated(brief.session),
        // Skipping stopped bots also spares the readdir. Best-effort — never fails the fleet response.
        countActiveSubagents(s.dir, projects).catch(() => 0),
      ])
      : [null, null, 0]
    return { s, brief, observed, uptimeSince, activeAgents }
  }))

  const usage = await usageP
  const costByBot = new Map<string, { today: number; month: number; last: string | null; modelsToday: FleetModelUse[] }>()
  for (const p of usage?.projects ?? []) {
    if (!p.bot) continue
    // Models with no turn today are dropped. Ties on cost fall back to turn count.
    const modelsToday = p.models
      .filter(m => m.messagesToday > 0)
      .sort((a, b) => b.costToday - a.costToday || b.messagesToday - a.messagesToday)
      .map(m => ({
        model: m.model,
        cost: m.costToday,
        messages: m.messagesToday,
        subCost: m.subCostToday,
        subMessages: m.subMessagesToday,
      }))
    costByBot.set(p.bot, { today: p.costToday, month: p.costMonth, last: p.lastActive, modelsToday })
  }

  const bots: FleetBot[] = live.map(({ s, brief, observed, uptimeSince, activeAgents }) => {
    const cost = costByBot.get(s.bot)
    return {
      ...brief,
      uptimeSince,
      costToday: cost?.today ?? 0,
      costMonth: cost?.month ?? 0,
      lastActive: cost?.last ?? null,
      scheduleCount: s.schedules.length,
      activeAgents,
      // An Antigravity bot has no Claude transcript: its brief carries the model its hooks saw.
      observedModel: brief.harness ? brief.observedModel : observed?.model,
      observedModelAt: brief.harness ? brief.observedModelAt : observed?.at,
      modelsToday: cost?.modelsToday ?? [],
    }
  })

  // Running bots first, then by today's spend.
  bots.sort((a, b) => byRunning(a, b) || b.costToday - a.costToday)

  return {
    generatedAt: now.toISOString(),
    totals: {
      bots: bots.length,
      running: bots.filter(b => b.running).length,
      costToday: bots.reduce((n, b) => n + b.costToday, 0),
      costMonth: bots.reduce((n, b) => n + b.costMonth, 0),
    },
    bots,
  }
}
