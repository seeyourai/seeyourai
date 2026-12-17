// Fleet control room: every bot on this machine, its model, channels, uptime and cost. It
// only combines other modules' data (schedules, usage, each bot's .env, tmux).
//
// Two depths of the same list: gatherBriefs (declaration, folder, one `ps`; a page can wait on
// it) and gatherFleet (that, plus cost from every transcript, uptime and the live session's
// model; seconds on a big machine, so nothing waits on it to draw).

import { sleepStateOf, type SleepState } from '../lib/bot/sleep-state.ts'
import { isDisabled } from '../lib/bot/disabled.ts'
import { sleepNote, sleepRefusal } from '../lib/bot/sleep-rules.ts'
import { displayNameOf } from '../lib/bot/display-name.ts'
import { descriptionOf } from '../lib/bot/about.ts'
import { USERNAME_KEY } from '../lib/bot/bot-username.ts'
import { readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath, botRoster, botsDirOf, sessionOf, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { providerProjectsRoot, resolveProvider } from '../lib/bot/provider.ts'
import { channelsFromCmd, effortOf, modelOf } from '../lib/bot/bot-cmd.ts'
import { readEffort, type EffortSetting } from '../lib/bot/effort.ts'
import { createModelCache } from '../lib/claude/model-cache.ts'
import { statSync } from 'node:fs'
import { activeTranscript } from '../lib/claude/transcript.ts'
import { readProcTable, type ProcRow } from '../lib/system/proc.ts'
import { isTelegramPlugin, readChannelWatch, stoppedNote, switchToServerTelegramText, type ChannelWatch } from '../lib/channels/channel-watch.ts'
import { botChannelStatus, type ChannelState } from '../lib/channels/channel-status.ts'
import { capturePane, sessionCreated } from '../lib/system/tmux.ts'
import { createWorkingCache } from '../lib/bot/working-cache.ts'
import { sharedRestartQueue } from './restart-queue.ts'
import { isStale } from './stale-bots.ts'
import { countActiveSubagents } from '../lib/claude/subagents.ts'
import { observedModelCached, transcriptModel } from '../lib/claude/observed-model.ts'
import { deliveryStatus, type DeliveryStatus } from '../lib/channels/delivery.ts'
import { computerSide, readDeliveryRecord } from './delivery.ts'
import { gatherSchedules, type GatherOpts } from './schedules.ts'
import { readStartedFrom } from '../lib/bot/started-from-file.ts'
import { readPermissionSummary, type PermissionSummary } from './bot-permissions.ts'
import { gatherUsage } from './usage.ts'
import { chatDir, lastChat, type LastChat } from './chat.ts'
import { reconcilePermissions } from '../lib/channels/permission-reconcile.ts'
import { closeIfScreenClear } from '../lib/channels/permission-screen.ts'
import { formatPicture, parsePicture } from '../lib/bot/picture.ts'
import { ownStill } from '../lib/bot/avatar.ts'
import { pictureImage } from '../lib/bot/picture-image.ts'
import { createLastActivityCache, newestActivity, readNewestChannelItem, type LastActivity } from '../lib/claude/last-activity.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { schedulesHeldForBox } from '../lib/bot/no-input-box.ts'
import { waitingCount } from './run-schedule.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { AGY_CHANNELS } from './agy-watchdog.ts'
import { hookChannels } from '../lib/harness/hook-telegram.ts'
import { CODEX_CHANNELS, CODEX_STATE, codexModelOf } from '../lib/harness/codex.ts'
import { parseSdkStatus, SDK_CHANNELS, SDK_GENERATION, SDK_MODEL_KEY, SDK_STATUS, sdkWorking } from '../lib/harness/sdk.ts'
import { GROK_CHANNELS, GROK_STATE, grokModelOf } from '../lib/harness/grok.ts'
import { AGY_STATE, agyWorking, parseAgyState } from '../lib/harness/antigravity.ts'
import { readFileSync } from 'node:fs'
import { readAuth } from '../lib/claude/auth-read.ts'
import type { AuthInfo } from '../lib/claude/auth-kind.ts'

/** What a bot is and whether it can hear: read from its declaration, its folder and one
 *  process-table read. No transcripts and no usage, so it is cheap enough for a page to wait
 *  on (GET /api/bots). FleetBot adds what costs more. */
/** Schedules kept waiting for the input box (0 when the hold is not for the box). */
function heldCount(home: string, bot: string, dir: string): number {
  if (!schedulesHeldForBox(join(dir, '.watchdog'))) return 0
  return waitingCount({ seeyouraiHome: home, botName: bot })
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
  /** The effort in effect and where it comes from (lib/bot/effort.ts): configured, never observed. */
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
  /** Asleep, going to sleep or waking (commands/idle-sleep.ts); absent = awake or not running. */
  sleep?: SleepState
  /** Disabled (lib/bot/disabled.ts): declared and kept, and nothing starts it. Absent = enabled. */
  disabled?: true
  /** Why this agent may not be put to sleep (lib/bot/sleep-rules.ts sleepRefusal); absent = it may. */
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
  /** Runs another agent tool than Claude Code (BOT_HARNESS, lib/harness/harness.ts). Absent = Claude Code,
   *  and an older host never sends it. Its model and busy state come from that tool's hooks, not a transcript. */
  harness?: 'antigravity' | 'grok' | 'codex' | 'pi' | 'claude-agent-sdk'
  /** How messages reach it: pushed over channels or typed in, and why (lib/channels/delivery.ts).
   *  `error`: they are being lost, or the launch command is wrong. */
  delivery?: DeliveryStatus
  /** Optional display glyph from BOT_EMOJI in the .env — '' when unset. The UI
   *  shows it in place of the computed colour dot (opt-in per bot). */
  emoji: string
  /** BOT_PICTURE from the .env: how the dashboard draws this bot (lib/bot/picture.ts). '' when none is chosen or the value is not valid. */
  picture: string
  /** BOT_DISPLAY_NAME from the .env: what a person sees for it (lib/bot/display-name.ts). Absent = none, so its ID (`bot`) shows. */
  displayName?: string
  /** BOT_DESCRIPTION from the .env: one-line description (lib/bot/about.ts). Absent = none. */
  description?: string
  /** What people @ and mail it (BOT_USERNAME); absent = its name. */
  username?: string
  /** The version of the still pages draw for an avatar or image picture (`/api/bot/<bot>/avatar-still?v=<this>`).
   *  An avatar's is its model's still (lib/bot/avatar.ts ownStill); an image picture's is the uploaded file
   *  (lib/bot/picture-image.ts). Absent: none (or an older host). */
  avatarStill?: string
  /** It started before the last update, so it runs the old code until it restarts. */
  updateReady?: boolean
  /** The version its watchdog started from and whether that was the installed binary or a source checkout
   *  (lib/bot/started-from.ts). Absent: an older watchdog wrote no record, which is never read as a mismatch. */
  startedVersion?: string
  startedKind?: 'binary' | 'source'
  /** Where that binary or checkout is, on this computer. Only for this computer's own signed-in pages: the
   *  routes drop it for every other caller, and it never goes to another computer. */
  startedPath?: string
  /** How it answers permission prompts: what it launched with, what changes at its next restart, and a warning
   *  when it skips all checks only because auto mode would not work on what it runs (commands/bot-permissions.ts).
   *  Absent: no declaration, or an older host. */
  permissions?: PermissionSummary
  /** How its Claude Code pays: the plan or an API key; a label only, never a key (lib/claude/auth-kind.ts). Absent: unknown, another tool, or a local model. */
  auth?: AuthInfo
  /** "Restart when idle" is asked for: waiting for it to go idle, or restarting now. */
  restartWhenIdle?: 'waiting' | 'restarting'
  /** How many schedules are kept waiting because Claude Code's input box is not found (no-input-box.ts). Absent: none. */
  schedulesHeld?: number
  /** Its screen shows a turn under way right now (the busy test of the restart queue and idle-clear,
   *  lib/bot/working-cache.ts). Only ever `true`: absent = idle, not looked at yet, or unreadable, and
   *  an older host does not send it, so absent is never read as a verdict. */
  working?: true
  /** How many tool permission prompts wait for an answer (lib/channels/permission-log.ts; ones the transcript shows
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

/** Does the bot's .mcp.json declare the web chat server? */
export async function hasWebServer(dir: string): Promise<boolean> {
  try {
    const mcp = JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8'))
    return Boolean(mcp?.mcpServers?.web)
  } catch {
    return false
  }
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
  const auth = harnessOf(raw).harness.kind === 'claude-code' && !provider && botCmd ? await readAuth({ botDir: s.dir, botCmd, env: raw, home }).catch(() => null) : null
  const delivery = deliveryStatus({ raw, provider: provider?.name, record: readDeliveryRecord(join(s.dir, '.watchdog')), ...computerSide(home) })
  const webServer = await hasWebServer(s.dir)
  const still = picture === 'image' ? await pictureImage(s.dir) : await ownStill(s.dir)
  // Its web messages are typed in, through the web server in .mcp.json: BOT_CMD names no web
  // channel, so it is added to both lists here, or a bot reached only on web shows no web.
  const typedWeb = (providerModel !== undefined || delivery.mode === 'typed') && webServer
  const status = await botChannelStatus(s.bot, session, botCmd, procRows, { mcpWeb: typedWeb, botDir: s.dir }).catch(() => null)
  // An Antigravity bot's BOT_CMD names no channel: its mail and web servers are its plugin's (agy-watchdog.ts).
  const tool = harnessOf(raw).harness.kind
  const hookTg = (base: readonly string[]) => hookChannels(base, { harness: tool, raw })
  const channels = tool === 'antigravity' ? hookTg(AGY_CHANNELS) : tool === 'grok' ? hookTg(GROK_CHANNELS) : tool === 'codex' ? hookTg(CODEX_CHANNELS) : tool === 'claude-agent-sdk' ? [...SDK_CHANNELS] : channelsFromCmd(botCmd)
  const updateReady = s.running && (await isStale(home, session))
  const queued = sharedRestartQueue()?.stateOf(s.bot)
  const wkey = `${s.bot}\0${s.dir}`
  // An Antigravity, Grok Build, or Codex bot says busy or idle through its hooks/notify state file; its screen is not read.
  const agy = tool === 'antigravity' ? agyBrief(s, AGY_STATE) : tool === 'grok' ? agyBrief(s, GROK_STATE) : tool === 'codex' ? agyBrief(s, CODEX_STATE) : tool === 'claude-agent-sdk' ? sdkBrief(s) : undefined
  if (s.running && !agy) workingCache.touch(wkey, session); else workingCache.drop(wkey)
  const working = s.running && (agy ? agy.working : workingCache.peek(wkey) === true)
  // Put to sleep when idle (idle-sleep.ts): running, with no agent in its session.
  const sleep = s.running ? sleepStateOf(s.dir) : 'awake'
  // Answered in the terminal: the transcript says so, else its screen showing no question (its pane is read only while one waits).
  let perms = s.running ? reconcilePermissions(chatDir(home, s.bot), s.dir, { projects }) : []
  if (perms.some(r => r.state === 'pending')) perms = await closeIfScreenClear(chatDir(home, s.bot), perms, () => capturePane(session, { escapes: true }))
  const permissionsWaiting = perms.filter(r => r.state === 'pending').length
  return {
    projects,
    brief: {
      bot: s.bot,
      dir: s.dir,
      running: s.running,
      session,
      model: providerModel || (tool === 'claude-agent-sdk' ? raw[SDK_MODEL_KEY] : tool === 'grok' ? grokModelOf(botCmd) : tool === 'codex' ? codexModelOf(botCmd) : modelOf(botCmd)) || 'system-default',
      effort: effortOf(botCmd) ?? 'session-default',
      ...(agy ? agy.model : provider ? {} : cachedModel(s, projects, botCmd, raw)),
      ...(agy && (tool === 'antigravity' || tool === 'grok' || tool === 'codex' || tool === 'claude-agent-sdk') ? { harness: tool } : tool === 'pi' ? { harness: tool } : {}),
      channels: typedWeb && !channels.includes('web') ? [...channels, 'web'] : channels,
      ...(typedWeb ? { typedWeb: true } : {}),
      webServer,
      delivery,
      channelStates: status ? explainStopped(status, await readChannelWatch(join(s.dir, '.watchdog')), s.bot) : [],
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

/** An Antigravity or Grok Build bot's model and busy state, from the state file its hooks write (lib/harness/antigravity.ts, grok.ts). One small read. */
function agyBrief(s: { dir: string; running: boolean }, file: string): { working: boolean; model: Partial<BotBrief> } {
  let text: string | null = null
  try {
    text = readFileSync(join(s.dir, '.watchdog', file), 'utf8')
  } catch {
    // no hook has run yet
  }
  const st = parseAgyState(text)
  return {
    working: s.running && agyWorking(st, Date.now()) === true,
    model: st?.model ? { observedModel: st.model, observedModelAt: new Date(st.at).toISOString() } : {},
  }
}

/** A Claude Agent SDK agent's busy or idle, from its runner's status snapshot (lib/harness/sdk.ts). */
function sdkBrief(s: { dir: string; running: boolean }): { working: boolean; model: Partial<BotBrief> } {
  const read = (f: string): string | null => {
    try {
      return readFileSync(join(s.dir, '.watchdog', f), 'utf8')
    } catch {
      return null
    }
  }
  const st = parseSdkStatus(read(SDK_STATUS))
  const g = Number((read(SDK_GENERATION) ?? '').trim())
  const now = Date.now()
  return {
    working: s.running && sdkWorking(st, Number.isFinite(g) && g > 0 ? g : null, now) === true,
    model: st?.model ? { observedModel: st.model, observedModelAt: new Date(st.heartbeat).toISOString() } : {},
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
  const last = lastChat(home, bot, THREAD)
  const key = `${bot}\0${dir}`
  lastActivityCache.touch(key, { dir, ...(root ? { root } : {}) })
  const newest = newestActivity(last, lastActivityCache.peek(key))
  return { ...(last ? { lastChat: last } : {}), ...(newest ? { lastActivity: newest } : {}) }
}

/** A channel that was up in this session and went away says so; the Telegram plugin also gets the switch. */
function explainStopped(status: { agentUp: boolean; channels: ChannelState[] }, watch: ChannelWatch | null, bot: string): ChannelState[] {
  return status.channels.map(c => {
    const note = status.agentUp && c.health === 'not-connected' ? stoppedNote(watch, c) : undefined
    return note ? { ...c, stopped: true, detail: `${note}${isTelegramPlugin(c) ? `. ${switchToServerTelegramText(bot)}` : ''}` } : c
  })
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
  const [scheds, procRows] = await Promise.all([gatherSchedules({ ...opts, seeyouraiHome: home, includeDeclared: true }), procTable()])
  // usage is best-effort; pass the bot→dir mapping so cost is attributed per bot. It walks
  // every transcript, so it runs beside the per-bot reads below, not before them.
  const usageP = gatherUsage({ bots: scheds.map(s => ({ name: s.bot, dir: s.dir })), ...(opts.claudeProjectsDir ? { claudeProjectsDir: opts.claudeProjectsDir } : {}) }).catch(() => null)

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
