import type { Report, ReportList } from '../reports/view.ts'
import type { AwayFacts } from './worker-away.ts'
import type * as Brain from '../brain-api/owner/types.ts'
import type { GapRecord } from '../clock/gap-text.ts'
import type { ExposureReport } from '../exposure/view.ts'
export type { ExposureReport }
import type { PackageView } from '../link/package-view-types.ts'
import type { KeepTailscale, KeepTailscaleStatus } from '../keep-tailscale/view.ts'
import type { ApiKeyChange, ApiKeysAnswer } from '../api-keys/view.ts'
import type { AiSetup, ClaudeAccountChange, ClaudeAccountsAnswer, ClaudeAccountView, LoginView, SignInAnswer, AuthInfo } from '../ai-setup/view.ts'
import type { HarnessSwitchStatus, PreflightResult } from '../harness/view.ts'
import { reportAnswer, reportNoAnswer } from './reach-page.ts'
import { deadlineFor, fetchWithin, READ_DEADLINE_MS } from './fetch-deadline.ts'
import type { ComputerInsights } from '../insights/view.ts'
import type { QuietWatchInfo } from './quiet-watch-words.ts'
// Typed client for the dashboard's own JSON API. Add no endpoint just for the UI:
// trusted addresses get no sign-in by default, so every endpoint is attack surface.
// Types are hand-written because the server types live in a DOM-less project the
// browser build must not import.

// Pure formatting lives in ./format.ts (no DOM) so server-side tests can import it;
// this file cannot be, as viewerUrl reads `location`. Re-exported so views import one module.
export * from './format.ts'
export * from '../lib/core/usage-words.ts'
import { CLOUD_PREFIX, setCloudLabels } from '../lib/core/local-worker.ts'
import type { CloudAccountRow, TerminalKind, Unreachable, WeekByWorker, QueueRun, QueueStatus, JobEventView, JobFull, JobsOverview, TerminalPage, RunRecordJob as Job } from '../workers/view.ts'
export type { JobFull, JobEventView }
import type { FleetModelUse, RunTally, RunView } from './format.ts'
import type { ChatReceipt, EveryAgentResult, ReactionSummary, SearchHit, Surface } from '../chat/view.ts'
import { currentSurface } from './surface.ts'
import type { ReadMark } from '../notifications/view.ts'
import { withWindowKey } from './window-key-store.ts'
export { windowSocketProtocols as terminalSocketProtocols } from './window-key-store.ts'
import { actionFor, CONFIRM_READ_TEXT, hasOwnerSignInHost, noteRefusedRead, retryAfterSignIn } from './owner-signin.ts'
import type { CanvasState } from '../canvas/index.ts'
import { registerBots, registerComputer, registerNames, registerPictures } from './bot-identity.ts'
import type { ChannelItem } from './chat-activity.ts'
import type { BusyAnswer, BusyDays, BusyNow } from '../workers/view.ts'
import { CLOUD_TEST_TASK } from '../workers/view.ts'
export type { ChannelItem }
import type { ActivityEvent } from './activity-rows.ts'
import type { SkillSourcesReport } from '../skills/view.ts'
import type { Board, BoardAction, Priority } from '../lib/core/board-model.ts'
import type { FeedEvent } from '../board/view.ts'
import { feedUrl } from './board-timeline.ts'
import type { PromptView } from './permission-card.ts'
import type { BotGroup } from '../agents/view.ts'
import type { SpeedRecord, SpeedReport } from '../../packages/talk-sdk/src/browser/call-speed.ts'
import type { PermissionModeName, PermissionSummary } from '../agent-settings/view.ts'
export type { ActivityEvent }

export type ChannelHealth = 'connected' | 'not-connected' | 'unknown'

export interface ChannelState {
  spec: string
  kind: 'plugin' | 'server'
  name: string
  health: ChannelHealth
  detail: string
  pid?: number
}

export type WorkerStewardState = 'ready' | 'off' | 'offline' | 'update'

export interface FleetBot {
  bot: string
  /** Set for a bot on another computer (`bot` is then `<name>@<host>`). Only what the remote reported; `channels` may be absent. */
  remote?: { host: string; bot: string; reachable: boolean; source: 'fleet' | 'identity' | 'last-known'; seenAt: string; version?: string; error?: string }
  dir: string
  running: boolean
  session: string | null
  model: string | null
  effort?: string | null
  /** The effort in effect and where it comes from. Configured, not observed. */
  effortSetting?: { level: string; source: string }
  channels: string[]
  /** Observed per-channel state; `channels` is only what BOT_CMD declares. Absent = not reported, never green. */
  channelStates?: ChannelState[]
  /** Web messages are typed into the session, so no web channel is loaded. */
  typedWeb?: boolean
  /** Its .mcp.json declares the web server, so Talk and Chat can reach it. */
  webServer?: boolean
  /** Runs on a model provider instead of Claude; `error` = its launch would refuse it. */
  provider?: { name: string; error?: string }
  /** How messages reach it: `text` is one short line (`delivery: typed — …`); `error`: lost, or a launch command error. */
  delivery?: { mode: 'channels' | 'typed'; text: string; error?: boolean }
  uptimeSince: string | null
  costToday: number
  costMonth?: number
  /** Its picture setting (BOT_PICTURE: `avatar`, `emoji:🦊:amber`, `text:GB:teal`); '' = none chosen (pictures/view.ts). */
  picture?: string
  /** The version of the still of its own avatar (`/api/bot/<bot>/avatar-still?v=`), when it has one; absent: Eye-bot. */
  avatarStill?: string
  /** BOT_EMOJI from before pictures: still worn until a picture is chosen. */
  emoji?: string
  /** The name people see for it (BOT_DISPLAY_NAME); absent = none, its ID shows. Draw it with botLabel (bot-identity.ts). */
  displayName?: string
  /** One-line description (BOT_DESCRIPTION); absent = none. */
  description?: string
  /** What people @ and mail it; absent = its name. */
  username?: string
  /** The lead bot: the owner's main one (agents/lead.ts). At most one bot on this computer has it; absent otherwise. */
  lead?: boolean
  /** The lead bot has full scope from the owner: it may ask to change every bot's model, effort and restart (agents/fleet-change.ts). */
  leadFullScope?: boolean
  /** This computer's Steward (host/role.ts): looks after this computer, talked to by its owner only. Absent otherwise. */
  maintainer?: boolean
  /** A trusted worker's Steward, reached over the worker's own connection (workers/steward-hub.ts): `off` = that computer does not let this one in, `update` = its seeyourai is too old. Only the owner's signed-in session is sent these rows. */
  workerSteward?: WorkerStewardState
  /** Started before the last update: runs the old code until it restarts. */
  updateReady?: boolean
  /** The version its watchdog started from, and whether a binary or a checkout. Absent from an older watchdog or computer. */
  startedVersion?: string
  startedKind?: 'binary' | 'source'
  /** Where that is on this computer; only on this computer's own bots, for a signed-in device. */
  startedPath?: string
  /** How it answers permission prompts (agent-settings/permissions.ts PermissionSummary). Absent: an older computer. */
  permissions?: PermissionSummary
  /** How its Claude Code pays (ai-setup/auth-kind.ts): a label only. Absent: unknown or another tool. */
  auth?: AuthInfo
  /** "Restart when idle" is asked for: waiting for it to go idle, or restarting now. */
  restartWhenIdle?: 'waiting' | 'restarting'
  /** Schedules kept waiting because Claude Code's input box is not found. Absent: none. */
  schedulesHeld?: number
  /** Runs another agent tool than Claude Code (Antigravity, Grok Build); absent = Claude Code. */
  harness?: 'antigravity' | 'grok' | 'codex' | 'pi' | 'claude-agent-sdk'
  /** On a turn right now, as its host saw it; only ever true, absent otherwise (idle, unknown or an older host). */
  working?: true
  /** Put to sleep when idle: 'asleep' | 'sleeping' | 'waking'; absent = awake (session/idle-sleep.ts). */
  sleep?: 'asleep' | 'sleeping' | 'waking'
  /** Disabled: declared and kept, nothing starts it (agents/disabled.ts); absent = enabled. */
  disabled?: true
  /** Why it may not be put to sleep by hand (Telegram, Remote Control); absent = it may. */
  sleepRefusal?: string
  /** A caution for a sleep that is allowed (Remote Control); absent = none. */
  sleepNote?: string
  /** Tool permission prompts waiting for an answer (agents/fleet.ts). Absent: none, or an older host. */
  permissionsWaiting?: number
  /** Sub-agents running in the live session (in-process, so not in the process table). Absent = not reported. */
  activeAgents?: number
  /** Model from the newest assistant turn in the live transcript; `model` is only the declared `--model`. Absent if unreadable. */
  observedModel?: string
  /** ISO timestamp of the transcript line `observedModel` was read from. */
  observedModelAt?: string
  /** Today's spend by model, biggest first, with the sub-agent share. Absent if the host does not send it. */
  modelsToday?: FleetModelUse[]
  /** The newest message of its web chat (chat/store.ts lastChat): one cleaned line, and how many
   *  bot messages end the thread. Absent: no chat, a bot on another computer, or no full access. */
  lastChat?: { direction: 'in' | 'out'; text: string; ts: string; replies: number; id?: string }
  /** How far you have read its web chat, on any of your devices. Absent: not known (an older host too). */
  read?: { id: string; ts: string }
  /** Its newest message on ANY channel (web, Telegram, mail, schedule; lib/claude/last-activity.ts).
   *  Absent: none, no full access, or a host that is older than this field (then lastChat is all there is). */
  lastActivity?: { source: 'web' | 'telegram' | 'buzz' | 'mail' | 'schedule'; direction: 'in' | 'out'; text: string; ts: string; who?: string }
  error?: string | null
}

/** GET /api/bot/<name>/model: what it ran on last, what its launch command names, and the effort. */
export interface BotModelInfo {
  bot: string
  observed: { model: string; at: string } | null
  /** `--model` in the launch command; null = none, so Claude's default. */
  configured: string | null
  effort: { level: string; source: string }
  /** An Antigravity or Grok Build bot (BOT_HARNESS): the model comes from its hooks. */
  harness?: 'antigravity' | 'grok' | 'codex' | 'pi' | 'claude-agent-sdk'
  /** A bot on a provider (Ollama): `configured` is its BOT_PROVIDER_MODEL, and the list is what its Ollama has installed. */
  provider?: boolean
  /** With ?choices=1: the models its tool lists (harness/shared/model-choices.ts); error when the tool could not be run. */
  choices?: import('../harness/view.ts').ModelList
}

/** The terms of an Agent SDK job before it starts: the caps and where its key comes from. */
export interface JobTerms { builds?: { repo?: string; ref?: string; model?: string }; billed: boolean; maxBudgetUsd?: number; maxTurns?: number; keyFrom?: 'agent' | 'jobs' | 'none' | 'worker' | 'list'; worker?: string; problem?: string }

/** Which tool a bot runs on, and which this computer can run (GET /api/bot/<name>/harness; agent-settings/runs-on.ts). */
export type RunsOnId = 'claude-code' | 'claude-agent-sdk' | 'antigravity' | 'grok' | 'codex' | 'ollama' | 'pi'
export interface BotHarnessState {
  bot: string
  current: RunsOnId
  harnesses: { id: RunsOnId; label: string; available: boolean; reason?: string; lacks: { key: string; text: string }[] }[]
  imports: string[]
  usesTelegram: boolean
  previous: Partial<Record<RunsOnId, { model: string | null; effort?: string }>>
}

// What a bot says it is serving, declared in its links.json. Mirrors agents/links.ts.
export interface BotLink {
  label: string
  url: string
  note: string | null
  group: string | null
  image: string | null
  embed: string | null
  /** Why this embed can never render (X-Frame-Options / CSP), when detected. */
  embedBlocked: string | null
  height: number | null
  /** Came from the port shorthand — render against the viewer's own hostname. */
  hostRelative: boolean
  probeUrl: string
  /** null = not probed. Never render that as broken. */
  ok: boolean | null
  status: number | null
  detail: string | null
}

export interface BotLinks {
  bot: string
  path: string
  present: boolean
  links: BotLink[]
  problems: string[]
}

export interface FleetLinks {
  generatedAt: string
  file: string
  bots: BotLinks[]
  /** Bots on the other computers, with `host`; each link already points at that computer. Only with `fleet`. */
  remote?: (BotLinks & { host: string })[]
  /** The other computers asked, and any that did not answer (named, not hidden). Only with `fleet`. */
  hosts?: { host: string; reachable: boolean; error?: string }[]
}

/**
 * A port-shorthand link is stored against this computer's best-known name, but the
 * hostname the viewer loaded the dashboard from is known to reach it. Prefer that.
 */
export function viewerUrl(link: { url: string; hostRelative: boolean }): string {
  if (!link.hostRelative) return link.url
  try {
    const u = new URL(link.url)
    u.hostname = location.hostname
    return u.toString()
  } catch {
    return link.url
  }
}

export interface Fleet {
  generatedAt: string
  /** THIS host only — remote bots are listed in `bots` but not counted here. */
  totals: { bots: number; running: number; costToday: number; costMonth: number }
  bots: FleetBot[]
  /** Other hosts whose bots are in `bots`, and whether each answered. */
  remote?: { hosts: { host: string; reachable: boolean; bots: number; version?: string; seenAt: string | null; error?: string }[] }
}

/** GET /api/bots: the fleet list without cost, uptime or the live transcript (agents/fleet.ts
 *  gatherBriefs). Answers at once where /api/fleet can take seconds; a remote bot not yet
 *  asked for detail has only its name and running. */
/** GET /api/maintainer, as the Steward's switch in Settings reads it. */
export interface HostSwitchState { state: 'on' | 'off' | 'removed'; isOwner: boolean; maintainer: string | null }

/** GET /api/maintainer/primary: may this worker's primary talk to the Steward here? `joined` = this computer is a worker. */
export interface StewardPrimary { joined: boolean; primary: string | null; trusted: boolean; on: boolean; isOwner: boolean }

export type BotBrief = Pick<FleetBot, 'bot' | 'read' | 'running' | 'remote' | 'channels' | 'channelStates' | 'typedWeb' | 'webServer' | 'provider' | 'delivery' | 'picture' | 'avatarStill' | 'emoji' | 'displayName' | 'description' | 'username' | 'lead' | 'leadFullScope' | 'maintainer' | 'workerSteward' | 'lastChat' | 'lastActivity'> &
  Partial<Pick<FleetBot, 'model' | 'effort' | 'effortSetting' | 'observedModel' | 'observedModelAt' | 'updateReady' | 'restartWhenIdle' | 'schedulesHeld' | 'working' | 'sleep' | 'disabled' | 'sleepRefusal' | 'sleepNote' | 'permissionsWaiting' | 'startedVersion' | 'startedKind' | 'startedPath' | 'permissions' | 'auth' | 'harness'>>
/** A fleet change the lead bot asked for (agents/fleet-change.ts FleetRequest). */
export interface FleetRequestView {
  id: string
  createdAt: string
  askedBy: string
  action: 'set-model' | 'set-effort' | 'restart'
  value?: string
  restart?: boolean
  bots: string[]
  status: 'pending' | 'applied' | 'declined'
}
export interface BotList {
  generatedAt: string
  bots: BotBrief[]
  remote?: Fleet['remote']
}

// Cross-host fleet from tailnet peer discovery: each peer is a host with the bots on it.
export interface PeerBotRef { name: string; status: string; startedVersion?: string; startedKind?: 'binary' | 'source' }
export interface Peer {
  name: string // the host's short name — the `@host` half of a bot's identity
  /** Its permanent computer ID: never changes when the computer is renamed. Absent on an older daemon. */
  computerId?: string
  /** Its Tailscale node id: the same machine under any name (a worker enrolled from it carries the same one). */
  nodeId?: string
  ip: string
  os: string
  online: boolean
  reachable: boolean
  self: boolean
  version: string
  /** Absent for an offline computer. */
  rttMs?: number | null
  hostname: string
  /** The port its dashboard answered on. */
  port: number
  /** Its dashboard's https address, when it reports one (see access/peer-url.ts). */
  url?: string
  bots: PeerBotRef[]
  /** ISO time it last answered. An offline computer (seen before, not answering now) has
   *  reachable and online false, and its last-known bots with status 'offline'. */
  lastSeen?: string
  /** It answers but gave no identity, so no agents: why (commands/discover.ts NotSharing). Absent when it shares. */
  notSharing?: 'not-listed' | 'other-account' | 'tagged' | 'no-answer'
}

/** A computer hidden here: kept on the list, never contacted, until it is un-hidden. */
export interface HiddenComputer { name: string; ip: string; os?: string; lastSeen: string }

/** A computer whose mail this one refused lately (not on its list of trusted computers; access/mail-trust). */
export interface RefusedMailSender { name: string; ip: string; count: number; firstAt: number; lastAt: number; lastTo: string }

export interface Activity {
  generatedAt: string
  events: ActivityEvent[]
}

export interface UsageModel {
  model: string
  cost: number
  costMonth: number
  messages: number
  priced: boolean
}

export interface UsageProject {
  key: string
  label: string
  bot: string | null
  cost: number
  costToday: number
  costWeek: number
  costMonth: number
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number }
}

export interface UsageDay {
  day: string // local YYYY-MM-DD
  cost: number
  byLabel: Record<string, number> // by bot
  byModel: Record<string, number> // same spend, split by model
}

export interface Usage {
  generatedAt: string
  totals: {
    cost: number; costToday: number; costWeek: number; costMonth: number
    tokens: { input: number; output: number; cacheWrite: number; cacheRead: number }
    messages: number
  }
  breakdown: { input: number; output: number; cacheRead: number; cacheWrite: number }
  models: UsageModel[]
  projects: UsageProject[]
  monthLabel: string
  weekLabel: string
  series: UsageDay[]
  seriesDays: number
  /** The four numbers at the top: every account and computer. The rest above is the transcripts of this computer. */
  spend: Spend
}

export interface Skill { name: string; description: string; source: string; path: string; via?: string }
export interface Command { name: string; description: string; source: string }
export interface McpServer { name: string; command: string; source: string; envKeys: string[]; transport: string }
export interface Channel { name: string; kind: string; provides: string }
export interface Memory { name: string; description: string; type: string }

export interface BotContextPart {
  id: string
  label: string
  kind: 'system' | 'mcp' | 'instruction' | 'memory'
  tokens: number
  exact: boolean
  pct: number
}

/** What `seeyourai agent brain-check` finds (brain-care/checks.ts). */
export interface BotCheckFinding { check: 'shadow' | 'overlap' | 'dead-ref' | 'schedule' | 'machine' | 'unsaved' | 'load' | 'index' | 'fact' | 'package'; where: string; text: string; fix: string; link?: 'package' }
export interface BotChecks { agent: string; findings: BotCheckFinding[] }

export interface BotContextBreakdown {
  bot: string
  harness: string
  supported: boolean
  reason?: string
  startupTokens: number
  startupExact: boolean
  sessions24h: number
  historyTokens: number
  overshoot?: boolean
  parts: BotContextPart[]
}

export interface Inventory {
  bot: string
  dir: string
  /** Home on the daemon's computer, for displaying paths. */
  userHome?: string
  skills: Skill[]
  commands: Command[]
  mcpServers: McpServer[]
  channels: Channel[]
  memories: Memory[]
  counts: { skills: number; commands: number; mcpServers: number; memories: number; schedules: number; channels: number }
  note: string
  errors: string[]
}

export interface FileEntry {
  name: string
  path: string
  kind: 'dir' | 'file'
  size: number | null
  blocked: string | null
}

export interface Browse {
  bot: string
  path: string
  parent: string | null
  entries: FileEntry[]
}

export interface FileRead {
  bot: string
  path: string
  size: number
  truncated: boolean
  content: string
}

export interface Recurring {
  bot: string
  schedule: string
  cron: string
  human: string
  next: string | null
  perDay: number
  sampleDay: string
  sampleIsToday: boolean
  firstAt: string | null
  lastAt: string | null
  intervalMin: number | null
  times: string[]
  daysActive: string[]
  /** It keeps the agent going (a heartbeat, the nightly memory pass): the server says so (schedules/view.ts). */
  upkeep?: true
  /** Its runs that did not go well, per day. */
  failed?: { day: string; count: number; last: string; outcome: string }[]
}

export interface CalEvent {
  iso: string
  /** When the window closes. Absent for a point in time. */
  endIso?: string
  /** The run started on an earlier day and is still open on this one. */
  continued?: boolean
  bot: string
  schedule: string
  cron: string
  human: string
  body: string
  /** As Recurring.upkeep. */
  upkeep?: true
  /** The run did not go well: missed, error, no-reply or check-error. */
  problem?: string
}

export interface CalDay {
  key: string
  label: string
  weekday: string
  day: number
  month: string
  events: CalEvent[]
}

export interface Calendar {
  days: CalDay[]
  recurring: Recurring[]
  unfinished?: { bot: string; schedule: string; at: string; text: string }[] // an older daemon has none
  generatedAt?: string
  /** The IANA zone of the computer these times are on. An older computer sends none. */
  zone?: string
}

/** GET /api/schedules/runs: did the schedules run (schedules/history.ts). */
export interface ScheduleRunHistory {
  name: string
  cron: string | null
  at?: string | null
  ran?: string | null
  missed?: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runs?: number | null
  ended?: boolean
  invalid?: string | null
  human: string
  /** `enabled: false`: it does not run by itself. An older daemon sends none. */
  paused?: boolean
  checkStatus?: 'pending' | 'declined'
  /** A schedule seeyourai itself runs, not a file. */
  builtIn?: { note: string; enabled: boolean }
  last: RunView | null
  counts: RunTally
  lastDay: RunTally
  recent: RunView[]
}
export interface ScheduleRuns {
  generatedAt: string
  /** The IANA zone of the computer these schedules run on. An older computer sends none. */
  zone?: string
  days: number
  lastDay: RunTally
  bots: { bot: string; running: boolean; schedules: ScheduleRunHistory[] }[]
}

/** POST /api/schedules/change (schedules/routes.ts). */
export type ScheduleChange =
  | { bot: string; action: 'create'; title: string; cron?: string; at?: string; repeat?: string; until?: string; starts?: string; ends?: string; count?: number; prompt: string }
  | { bot: string; action: 'update'; name: string; cron?: string; at?: string; repeat?: string; until?: string | null; starts?: string | null; ends?: string | null; count?: number | null; prompt?: string }
  | { bot: string; action: 'pause' | 'resume' | 'delete' | 'run'; name: string }
export interface ScheduleChanged { ok: true; bot: string; name: string; change: string; mailed: boolean; kept?: string }
export interface ScheduleSource {
  bot: string
  name: string
  cron: string | null
  at?: string | null
  repeat?: string | null
  until?: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runs?: number | null
  prompt: string
  size: number
}
export interface SchedulePreview { cron?: string; at?: string; repeat?: string; until?: string; starts?: string; ends?: string; count?: number; human: string; next: { iso: string; label: string }[]; zone: string }

/** GET /api/schedules/detail: one schedule in full (schedules/detail.ts). */
export interface ScheduleSetting {
  key: string
  label: string
  text: string
  /** seeyourai reads it; false = shown as written, and does nothing. */
  used: boolean
}
export interface ScheduleCheckDetail {
  command: string
  timeoutSec: number
  hash: string
  status: 'pending' | 'approved' | 'declined'
  canApprove?: boolean
}
/** GET /api/schedules/checks-waiting: one schedule that does not run until the owner approves its check. */
export interface WaitingScheduleCheck {
  bot: string
  name: string
  /** The prompt's first line: what the schedule is for. */
  purpose: string
  /** The exact command approved, in full. */
  command: string
  timeoutSec: number
  hash: string
  /** Waiting since, epoch ms. */
  since: number
}
export interface ScheduleDetail {
  generatedAt: string
  /** The IANA zone of the computer this schedule runs on. An older computer sends none. */
  zone?: string
  bot: string
  running: boolean
  name: string
  /** Relative to the bot's folder. */
  file: string
  /** A schedule seeyourai itself runs, not a file; `note` says why it is on, off or skipped. */
  builtIn?: { note: string; enabled: boolean }
  /** The prompt's first line, when the prompt says more. */
  lead: string | null
  cron: string | null
  at?: string | null
  ran?: string | null
  missed?: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runCount?: number | null
  ended?: boolean
  invalid?: string | null
  /** An older daemon sends none (then it is not paused). */
  paused?: boolean
  human: string
  next: string[]
  delivery: 'type' | 'tracked' | 'channel'
  check?: ScheduleCheckDetail
  settings: ScheduleSetting[]
  prompt: string
  truncated: boolean
  size: number
  lastRun?: { text: string; at: string }
  days: number
  counts: RunTally
  lastDay: RunTally
  runs: RunView[]
}

/** GET /api/bot/<name>/note-picker: the setting, why this agent cannot use it (or null), and its last 7 days. */
export interface NotePickerState {
  bot: string
  mode: 'off' | 'log' | 'show'
  /** The mode the agent's running session uses; null (or absent, from an older computer) when it is not running or not known. */
  running?: 'off' | 'log' | 'show' | null
  unavailable: string | null
  warnings: string[]
  week: { looked: number; withNotes: number; nothingFitted: number; late: number; medianMs: number; top: { name: string; count: number }[] } | null
}

export interface BotSkills {
  bot: string
  /** The library folder, `<brain>/skills`. */
  dir: string
  library: { name: string; description: string; on: boolean }[]
  /** When a change takes effect. */
  applies: string
}

export interface ConfigEntry {
  key: string
  value: string   // '' when masked
  secret: boolean // key name looks like a secret (TOKEN/SECRET/KEY)
  masked: boolean // value withheld until ?reveal=1
}
// Mirrors agent-settings/provider.ts.
export interface ProviderState {
  bot: string
  provider: 'claude' | 'ollama'
  model: string
  context: string
  replies?: 'tool' | 'fallback' | 'text'
  url?: string
  refused?: string
  blocker?: string
  suggestedCmd?: string
  suggestedTextCmd?: string
  mute?: { cmd?: string }
  notes: string[]
  mcpSnippet?: string
  configDir: string
  rev: string
}
export interface OllamaModel {
  name: string
  size?: number
  numCtx?: number | null
  maxContext?: number
  tools?: boolean
  cloud?: boolean
}
export type ModelList = { ok: true; url: string; models: OllamaModel[] } | { ok: false; url?: string; reason: string }
export interface ProviderChoice {
  provider: 'claude' | 'ollama'
  harness?: 'claude-code' | 'antigravity' | 'grok' | 'codex'
  model?: string
  context?: string
  replies?: string
  applySuggestedCmd?: boolean
  rev: string
}

export interface NewBotRequest {
  name: string
  /** What people see for it; absent = its username. */
  displayName?: string
  /** Its permanent ID, made by the page once so the plan and the bot agree. */
  id?: string
  purpose: string
  where: 'new' | 'existing' | 'repo'
  dir?: string
  repo?: string
  provider: 'claude' | 'ollama'
  harness?: 'claude-code' | 'antigravity' | 'grok' | 'codex'
  model?: string
  effort?: string
  context?: string
  replies?: string
  noThinking?: boolean
  /** Not said: follows the computer (Defaults for every agent). */
  remoteControl?: boolean
  gitSync?: boolean
  service: boolean
  consent?: boolean
  /** Its board: absent or `shared` = the install's shared board; `own` = a new one named after it. */
  board?: 'shared' | 'own'
}
export interface AboutYouInfo { text: string; path: string }

export interface BrainFolderHome {
  /** The folder, with ~ for the home directory. */
  path: string
  count: number
  isGitRepo: boolean
  /** Declaration names, in order. */
  agents: string[]
}
export interface BrainFolderInfo {
  path: string
  source: 'env' | 'config' | 'default'
  exists: boolean
  isGitRepo: boolean
  remote: string | null
  contents: { bots: number; boards: number; skills: number }
  /** Agents still at bots/: they move to agents/ at their next start. */
  pendingMoves?: string[]
  /** Where agents' BOT_DIR folders actually are. Absent on an older daemon. */
  homes?: BrainFolderHome[]
  /** This device has full access, so may change it. */
  canChange: boolean
}
export interface NewBotInfo {
  host: string
  user: string
  /** Older daemons send only botsFolder (the old bots/ folder). */
  agentsFolder?: string
  botsFolder: string
  consent: { claude: string; ollama: string; antigravity?: string; grok?: string; codex?: string }
  harnesses?: BotHarnessState['harnesses']
}
/** Claude is not signed in on this machine (new-agent/make.ts): a new bot is made, not started. */
export interface NotSignedIn { detail: string; fix: { text: string; command: string } }
export interface NewBotPlan { name: string; dir: string; errors: Record<string, string>; warnings: string[]; will: string[]; instructionsFile: string | null; notSignedIn?: NotSignedIn }
/** An action that was slow is `pending`: its outcome is in botState().job. */
export interface ActionResult { pending?: true; did?: string[]; dir?: string; notStarted?: string; made?: { notSignedIn?: NotSignedIn; warnings?: string[] } }
export interface BotState {
  bot: string
  /** none = not declared (yet). */
  state: 'none' | 'stopped' | 'starting' | 'ready' | 'stuck' | 'asleep'
  stuck?: string
  /** Disabled (agents/disabled.ts): state is 'stopped'; nothing starts it until it is enabled. */
  disabled?: true
  detail: string
  fix?: { text: string; command?: string }
  channels: { name: string; health: ChannelHealth }[]
  dir?: string
  envPath?: string
  managed?: string
  canSetService?: boolean
  service?: { manager: string; id: string; file: string; loaded: boolean }
  job?: { what: 'create' | 'start' | 'stop' | 'remove' | 'service'; running: boolean; result?: ActionResult; failed?: { error: string; field?: string } }
  /** What is wrong, when it is not fine (session/view.ts). */
  trouble?: import('../session/view.ts').BotTrouble
  /** Sleep when idle is on and it is awake: why it has not gone to sleep (session/idle-sleep.ts). */
  sleepWhy?: string
}
export interface MachineCheck {
  id: string
  label: string
  required: boolean
  state: 'ok' | 'warn' | 'fail' | 'unknown'
  detail: string
  fix?: { text: string; command?: string }
}

/** This harness checkout and its last update run (update/routes.ts). */
export interface HarnessUpdateRun {
  id: string
  state: 'running' | 'done'
  startedAt: string
  finishedAt?: string
  from?: 'cli' | 'dashboard'
  oldSha?: string
  newSha?: string
  /** A binary install's run: the versions, as it has no commits. */
  oldVersion?: string
  newVersion?: string
  outcome?: 'updated' | 'rolled-back' | 'rollback-unhealthy' | 'failed' | 'blocked' | 'up-to-date'
  reason?: string
  /** After a rollback: is the checkout back at oldSha? */
  restored?: boolean
  /** While it runs: the commands that put the checkout back, should it be ended part way. */
  restore?: string
  todo?: string
  interrupted: boolean
  log: string[]
  childLog?: string[]
}
/** One release an update would bring (GET /api/harness/releases). `notes` is Markdown, null = not known. */
export interface ReleaseNoteInfo { version: string; date: string | null; notes: string | null; url: string }
export interface HarnessUpdateInfo {
  dir: string
  version: string | null
  run: HarnessUpdateRun | null
  updating?: boolean
  checkedAt?: string
  branch?: string | null
  sha?: string | null
  target?: string
  available?: boolean
  newSha?: string
  ahead?: number
  behind?: number
  commits?: { sha: string; subject: string }[]
  depsChanged?: boolean
  blocked?: string | null
  vendored?: boolean
  /** A binary install (install.sh --binary): updated to a release, not a commit. */
  binary?: boolean
  /** The latest release's version, and what installing it would be. */
  latest?: string
  downgrade?: boolean
  summary?: string
}

/** What is true on this machine, for /setup (commands/setup-routes.ts). */
export interface SetupNow {
  host: string
  bots: { name: string; provider: 'claude' | 'ollama'; running: boolean }[]
  needs: MachineCheck[]
  claude: { installed: boolean; loggedIn: boolean | null; note?: string }
  login: SetupLogin
  pull: SetupPull
  brain?: BrainFolderInfo
}
export type SetupLogin = LoginView
export interface SetupPull { state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'; model?: string; step?: string; done?: number; total?: number; detail?: string }
export interface SetupOllama {
  running: boolean
  version?: string
  reason?: string
  models: OllamaModel[]
  memory: string[]
  download: string
  suggested: { name: string; what: string }
}
export interface BotScreen { stuck: string; detail: string; text: string; id: string; rows?: string[]; enter?: boolean }

export interface AboutInstructions {
  file: string
  path: string
  exists: boolean
  sizeBytes: number
  tooLarge: boolean
  hash: string | null
  purpose: string
  personality: string
  content: string | null
}

export interface AboutState {
  bot: string
  canEdit: boolean
  description: string
  instructions: AboutInstructions
}

export type AboutSaveBody =
  | { kind: 'description'; description: string }
  | { kind: 'section'; section: 'purpose' | 'personality'; value: string; hash: string }
  | { kind: 'instructions'; content: string; hash: string }

export interface BotConfig { bot: string; path: string; entries: ConfigEntry[] }

// Mirrors agent-settings/permissions.ts and its route (commands/bot-admin-routes.ts).
export type { PermissionModeName, PermissionSummary }
export interface PermissionModeState {
  bot: string
  mode: PermissionModeName
  value?: string
  /** Why this bot's setting is not changed here, or null. */
  fixed: string | null
  /** It skips all checks only because auto mode would not work on what it runs: the owner decides. */
  warning?: string
  /** May this page turn bypass on (the owner's signed-in session)? */
  bypassHere: boolean
  bypassRefusal: 'sign-in-off' | 'no-session' | 'needs-owner' | null
}

// Mirrors telegram/settings.ts. The token itself never comes back.
export type DmPolicy = 'pairing' | 'allowlist' | 'disabled'
export interface TelegramAccess { file: string; dmPolicy: DmPolicy; allowFrom: string[]; pending: number }
/** Bill to (agent-settings/billing-change.ts). Says whether a key is saved, never the key. */
export interface BillingState { bot: string; applies: boolean; to: 'plan' | 'api-key'; hasKey: boolean; workspace: string; handSettings: string | null; restricted: boolean }
export interface BillingChange { to?: 'plan' | 'api-key'; key?: string; removeKey?: boolean; workspace?: string; dropHandSettings?: boolean }
export interface TelegramState { bot: string; enabled: boolean; hasToken: boolean; sharedWith: string[]; localModel: boolean; stockPlugin?: boolean; access: TelegramAccess }
export type TelegramTest = { ok: true; username: string; sharedWith: string[] } | { ok: false; reason: string; sharedWith: string[] }

// Mirrors commands/sdk-routes.ts. The API key itself never comes back: only whether one is set.
export interface SdkStatusView {
  generation: number
  state: 'starting' | 'idle' | 'busy' | 'failed' | 'stopped'
  heartbeat: number
  initialized: boolean
  providerOk: boolean
  sessionId?: string
  model?: string
  channels: Record<string, 'pending' | 'connected' | 'failed'>
  queued: number
  interrupted: number
  error?: string
  errorKind?: string
  current: boolean
}
export interface SdkState { bot: string; active: boolean; keyConfigured: boolean; workspaceId: string; model: string; effort: string; status: SdkStatusView | null }
export interface SdkTranscriptEntry { at: number; kind: 'user' | 'assistant' | 'tool' | 'result' | 'note' | 'error'; text: string; turn?: string; source?: string; tool?: string; ok?: boolean; costUsd?: number }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly reason?: string) {
    super(message)
  }
}

type ConfirmFresh = {
  /** Allow a read to open the owner sheet when the server asks for fresh proof. */
  confirmFresh?: () => boolean
  signal?: AbortSignal
}

/** 401 with a `login` page: this browser is not (or no longer) signed in. Go there, and come back. */
function signInIfAsked(status: number, body: unknown): void {
  if (status !== 401 || typeof location === 'undefined') return
  if (typeof (body as { login?: unknown } | null)?.login !== 'string') return
  location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
}

/**
 * The one way this page asks the server anything. A failure is an ApiError with the server's
 * own {error} text when it gave one, else `HTTP <status>`; a 401 that names a login page goes
 * there first. `json` is sent as JSON; `body` as it is.
 */
async function request(
  path: string,
  o: ConfirmFresh & { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; json?: unknown; body?: BodyInit; type?: string; etag?: string; /** What this does, for the sign-in sheet if the owner is asked for. */ action?: string } = {},
): Promise<Response> {
  const res = await send(path, o)
  // 304 only answers an If-None-Match of ours (getKept).
  if (res.ok || (o.etag && res.status === 304)) return res
  const body: unknown = await res.json().catch(() => null)
  // "Only the owner can change this" / "confirm it is you", on ANY call (read or write): sign in right here,
  // then do what was asked once more. Only the owner's own action opens the sheet: a write, or a read the person asked
  // for (confirmFresh given). A read refused while a page loads or polls never does: it shows "Confirm it's you" with a
  // button (owner-signin noteRefusedRead). A plain owner-only read stays a state the page shows.
  const write = (o.method ?? 'GET') !== 'GET'
  const canAsk = !o.signal?.aborted && hasOwnerSignInHost()
  const isConfirm = (body as { reason?: unknown } | null)?.reason === 'confirm-it-is-you'
  let last = res
  let lastBody = body
  if (canAsk) {
    if (write || (isConfirm && o.confirmFresh?.() === true)) {
      const r = await retryAfterSignIn(res, body, o.action ?? actionFor(path), () => send(path, o))
      if (r.retried && !o.signal?.aborted) {
        if (r.res.ok) return r.res
        last = r.res
        lastBody = await r.res.json().catch(() => null)
      }
    }
  }
  signInIfAsked(last.status, lastBody)
  if (!write && isConfirm) noteRefusedRead(last.status, lastBody)
  const reason = (lastBody as { reason?: string } | null)?.reason
  // Never the daemon's raw "confirm it is you: …" on a page: the plain line, which ErrorBox shows with a button that opens the sheet.
  const text = reason === 'confirm-it-is-you' ? CONFIRM_READ_TEXT : (lastBody as { error?: string } | null)?.error || `HTTP ${last.status}`
  throw new ApiError(text, last.status, reason)
}

/**
 * A socket that failed to open hides its HTTP refusal from the page. Ask the same gate with a plain GET
 * (`probePath`): when it says "confirm it is you" the sheet opens. Answers 'signed-in' (reconnect now),
 * 'denied' (a 403 that signing in here would not fix, or the sheet was closed) or 'none' (not a refusal: retry later).
 */
export async function reconnectAfterSignIn(probePath: string, action: string, signal?: AbortSignal): Promise<'signed-in' | 'denied' | 'none'> {
  let asked = false
  try {
    await request(probePath, { action, ...(signal ? { signal } : {}), confirmFresh: () => { asked = true; return true } })
  } catch (e) { return e instanceof ApiError && e.status === 403 ? 'denied' : 'none' }
  return asked && !signal?.aborted ? 'signed-in' : 'none'
}

/** Plain reads in flight, by path and If-None-Match: the same read asked for twice at once (startup asks for a few) goes out once. */
const inFlight = new Map<string, Promise<Response>>()

/**
 * One GET with the page's read deadline (fetch-deadline.ts), shared with an identical GET already in flight.
 * Raw `fetch` callers that read startup data use this too, so they get both.
 */
export function readOnce(path: string, init: RequestInit = {}): Promise<Response> {
  const go = () => fetchWithin((u, i) => fetch(u, i), path, withWindowKey({ cache: 'no-store', ...init }), READ_DEADLINE_MS).then(
    res => { reportAnswer(res.status); return res },
    err => { if (!init.signal?.aborted) reportNoAnswer(); throw err },
  )
  if (init.signal || (init.method ?? 'GET') !== 'GET') return go()
  // A 304 is only good to a caller that sent that tag, so the tag is part of which read this is.
  const key = `${path} ${new Headers(init.headers).get('if-none-match') ?? ''}`
  let p = inFlight.get(key)
  if (!p) {
    p = go().finally(() => { if (inFlight.get(key) === p) inFlight.delete(key) })
    inFlight.set(key, p)
  }
  return p.then(r => r.clone())
}

function send(
  path: string,
  o: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; json?: unknown; body?: BodyInit; type?: string; etag?: string; signal?: AbortSignal },
): Promise<Response> {
  const type = o.json !== undefined ? 'application/json' : o.type
  const init: RequestInit = withWindowKey({
    method: o.method ?? 'GET',
    ...(type ? { headers: { 'content-type': type } } : o.etag ? { headers: { 'if-none-match': o.etag } } : {}),
    ...(o.json !== undefined ? { body: JSON.stringify(o.json ?? {}) } : o.body !== undefined ? { body: o.body } : {}),
    cache: 'no-store',
    ...(o.signal ? { signal: o.signal } : {}),
  })
  // Plain reads wait at most READ_DEADLINE_MS; writes, long-polls and calls with their own signal keep their own limits.
  return deadlineFor(path, init.method, !!o.signal) === null ? fetch(path, init) : readOnce(path, init)
}

/** request(), and its answer as JSON. A 200 that carries an {error} is an error too. */
async function requestJSON<T>(path: string, o: Parameters<typeof request>[1] = {}): Promise<T> {
  return readJSON<T>(await request(path, o))
}

async function readJSON<T>(res: Response): Promise<T> {
  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new ApiError(`HTTP ${res.status}`, res.status)
  }
  const err = (body as { error?: string } | null)?.error
  if (err) throw new ApiError(err, res.status, (body as { reason?: string }).reason)
  return body as T
}

/** GET a JSON endpoint. */
const getJSON = <T>(path: string): Promise<T> => requestJSON<T>(path)

/** The last answer of each read that carries an ETag. In memory only. */
const kept = new Map<string, { etag: string; body: unknown }>()

/** getJSON that says which answer it has: unchanged (304) gives back that same object, so nothing is drawn again. */
async function getKept<T>(path: string): Promise<T> {
  const last = kept.get(path)
  const res = await request(path, { etag: last?.etag })
  if (last && res.status === 304) return last.body as T
  const body = await readJSON<T>(res)
  const etag = res.headers.get('etag')
  if (etag) kept.set(path, { etag, body })
  else kept.delete(path)
  return body
}

/** A query with only what is given. */
const queryOf = (o: Record<string, string | number | undefined>): string =>
  new URLSearchParams(Object.entries(o).flatMap(([k, v]) => (v === undefined || v === '' ? [] : [[k, String(v)]]))).toString()

/** An answer that names jobs carries what the owner calls their Claude cloud accounts: computerLabel says that from then on, before the answer is drawn. */
const named = <T extends { cloudLabels?: Record<string, string> }>(r: T): T => { if (r.cloudLabels) setCloudLabels(r.cloudLabels); return r }
type Named = { cloudLabels?: Record<string, string> }

/** POST JSON, and read the JSON answer. */
const postJSON = <T>(path: string, body: unknown): Promise<T> => requestJSON<T>(path, { method: 'POST', json: body ?? {} })


/** GET /api/notify/settings: each bot of this computer and how its messages notify (on, urgent only, off). */
export type NotifyMode = 'on' | 'urgent' | 'off'
export interface NotifySettings { bots: { bot: string; mode: NotifyMode }[]; modes: NotifyMode[] }

/** A bot's tool permission prompts (GET /api/bot/<name>/permissions): `available` false = sign-in is off here, so they cannot be answered from this page. */
export interface BotPermissions {
  available: boolean; reason?: 'sign-in-off'; bot?: string; pending: PromptView[]; recent: PromptView[]
  /** Its terminal shows a question this page cannot relay: said with a link to the terminal, nothing to answer here. */
  terminal?: { summary: string; href: string }
}
export type { PromptView }

/** One group of the card usage report (board/usage-report.ts). */
export interface CardUsageGroup { key: string; cards: number; meanUsd: number; medianUsd: number; p90Usd: number; totalUsd: number; tokens: { input: number; output: number; cacheRead: number; cacheWrite: number } }
export interface CardUsagePlace { where: { kind: 'session' | 'clone' | 'job'; host: string; clone?: string; worker?: string }; label: string; slices: number; costUsd: number | null; tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; /** Part of costUsd that sub-agents spent. */ subagentUsd?: number; /** Part of costUsd that is a list-price equivalent (shown ≈). */ approxUsd?: number }
export interface CardUsageAgent { agent: string; costUsd: number | null; totalTokens: number; places: CardUsagePlace[] }
export type { WindowReport } from '../plan/view.ts'
import type { PacePerDay, Spend, WindowReport } from '../plan/view.ts'

export interface CardUsageReport {
  since: string | null
  by: 'label' | 'agent' | 'kind' | 'model' | 'where' | 'session'
  unattributed: { costUsd: number; byAgent: Record<string, number>; bySource: Record<string, number>; tokensBySource: Record<string, number> }
  groups: CardUsageGroup[]
  outliers: { id: string; agent: string; label: string; costUsd: number; xMedian: number | null }[]
  /** With by=where: each agent's own session, clones and workers. */
  agents?: CardUsageAgent[]
  /** With by=session: one entry per session, dearest first. */
  sessions?: CardUsageSession[]
  /** With by=kind: one row per kind of work (unlabeled and no-card are rows of their own). */
  kinds?: CardUsageKind[]
}
export interface CardUsageKind { kind: string; label: string; costUsd: number; share: number; lines: number; split: { main: number; subagents: number; clones: number; jobs: number } }
export interface CardUsageSession {
  id: string; agent: string; where: CardUsagePlace['where']; label: string
  started: string | null; lastActive: string | null; slices: number; costUsd: number | null; totalTokens: number
  costPerDayUsd: number | null; subagentUsd: number; approxUsd?: number
  cards: { card: string; costUsd: number; share: number }[]
  offCardUsd: number
}

/** What jobs and clones cost (GET /api/jobs/usage, workers/job-usage.ts). `approx` = a list-price equivalent, not a reported cost. */
export interface JobUsageTotals { jobs: number; costUsd: number; approxUsd: number; unpriced: number; tokens: { input: number; output: number; cacheRead: number; cacheWrite: number } }
export interface JobUsageRow { id: string; kind: 'job' | 'clone'; computer: string; agent: string; card?: string; costUsd: number | null; approxUsd: number; approx: boolean; tokens: JobUsageTotals['tokens']; model: string | null; at: string }
export interface JobUsageReport {
  days: number
  computers: (JobUsageTotals & { computer: string; jobKind: { job: number; clone: number } })[]
  kinds: { job: JobUsageTotals; clone: JobUsageTotals }
  topJobs: JobUsageRow[]
  topClones: JobUsageRow[]
  noCard: JobUsageTotals
}


/** One Claude account's plan meter history (GET /api/plan-meter, plan/meter.ts). Every derived number is an estimate. */
export interface PlanMeterAccount {
  account: string
  /** Computers whose new jobs and clones use this plan now. */
  computers: string[]
  /** Signed in to it, and new work there uses another account. */
  also?: string[]
  /** Signed in to it; which plan new work uses there is not known. */
  unsure?: string[]
  /** When a computer switched to this account; absent from an older computer. */
  switches?: { at: string; computer: string }[]
  agents: string[]
  nowPct: number
  resetsAt: string | null
  burnPerDay: number | null
  projectedAtReset: number | null
  pace: { usedPct: number; weekGonePct: number; ratio: number | null; perDay?: PacePerDay } | null
  /** Points used in the last 1 h / 5 h / 24 h; absent from an older computer. */
  recentUse?: { hours: number; points: number | null; sinceReset: boolean }[]
  calibration: { dollarsPer1Pct: number; from: string; to: string; hours: number; risePts: number; dollars: number; samples: number } | null
  calibrationNote: string | null
  spark: { at: string; pct: number }[]
  /** Work per hour over the 7-day window (168 dollar amounts from `from`, ms); absent when unknown or from an older computer. */
  hourly?: { from: number; costs: number[] }
  /** Computers on this account whose work the hourly bars leave out. */
  hourlyMissing?: string[]
  samples: number
}
export interface PlanMeterReport { computer: string; generatedAt: string; accounts: PlanMeterAccount[]; /** Plans new work uses that have no meter history. */ unmetered?: UnmeteredPlan[]; /** This computer's other plans that are installed, signed in and read at least once. */ providers?: OtherPlan[] }
export interface UnmeteredPlan { account: string; computers: string[]; also?: string[]; unsure?: string[] }
export interface OtherPlan { id: string; name: string; meter: ProviderPlanMeter }

/** A bot's board (GET /api/bot/<name>/board), and the tasks waiting on the person (GET /api/board/waiting). */
export type BotBoard = Board & { bot: string }
export interface BoardWaiting { bot: string; id: string; title: string; status: string; priority: Priority; blocks: number; updated: string }

/** One board of the install (GET /api/boards, board/manage.ts): its prefix, card counts and the bots on it. */
export interface BoardSpace { space: string; prefix: string; open: number; done: number; ideas: number; todo: number; doing: number; needsYou: number; /** Cards in a Later column, not counted in todo; absent: none, or an older computer. */ later?: number; bots: string[]; /** The agents it is restricted to; empty (or absent from an older computer): open to every agent. */ agents?: string[]; exists: boolean }
/** A bot still on its own old backlog/ folder, shown as a board of its own. */
export interface OldBoard { bot: string; prefix: string; cards?: number; todo: number; doing: number; needsYou: number; later?: number }
export interface BoardSpaces { spaces: BoardSpace[]; old?: OldBoard[]; unmoved: string[] }
/** One board with its tasks (GET /api/boards/<space>/board). */
export interface SpaceBoard { space: string; bots: string[]; agents?: string[]; board: Board }
/** What each bot is working on and has queued (GET /api/board/work?fleet): this computer's bots in `bots`, the others' in `remote`. */
export interface BotWorkItem { id: string; title: string; position?: number; priority?: string; waiting?: boolean }
/** A finished card (Home's Board view); a computer on an older version sends none. */
export interface BotDoneItem { id: string; title: string; updated?: string }
export interface BotWork { bot: string; host?: string; now: BotWorkItem[]; queue: BotWorkItem[]; done?: BotDoneItem[]; counts: { now: number; queue: number; done?: number; waiting?: number } }
export interface BoardWork { bots: BotWork[]; remote?: BotWork[]; hosts?: { host: string; reachable: boolean; error?: string }[] }

/** A page of the board feed (GET /api/bot/<name>/board/feed, or /api/board/feed for every bot on this computer): newest first; `next` goes back for the older page (`before=`), and is absent on the last. */
export interface BoardFeedPage { bot?: string; events: FeedEvent[]; next?: string }

export interface TermSession { name: string; running: boolean; /** On the Claude Agent SDK: a transcript, not a terminal. */ sdk?: true }
export interface AdhocSession { name: string; running?: boolean }
export interface TermSessions { bots: TermSession[]; adhoc: AdhocSession[] }
export interface TermPane { bot: string; session: string; running: boolean; adhoc: boolean; text: string
  /** How to open this session at a terminal on the computer it runs on (built by the server). */
  attach?: { host: string; command: string } }

/** One message between bots (GET /api/mail). from/to may already be `bot@host`. */
export interface MailMessage {
  from: string
  to: string
  text: string
  id: string
  ts: string
  hops: number
  state: string
  subject?: string
}


// Agents and sub-agents by model and depth, beside the plan meter. Mirrors plan/capacity.ts
// and plan/limits.ts.
export type CapacityWindow = 'now' | 'hour' | 'today' | 'week'
export interface CapacityTokens { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface HelperStep { at: string; tool: string; text: string }
export interface Helper {
  id: string; description: string | null; agentType: string | null; model: string | null
  startedAt: string; lastAt: string; running: boolean; depth: number; step: string | null
}
export interface CapacitySlice { agents: number; tokens: CapacityTokens; agentMs: number }
export interface CapacityAgentNode {
  id: string; agentType: string | null; description: string | null; model: string | null; requestedModel: string | null
  parentModel: string | null; depth: number; running: boolean; startedAt: string; lastAt: string; runMs: number
  tokens: CapacityTokens; children: CapacityAgentNode[]
}
export interface CapacitySession {
  bot: string; session: string; live: boolean; model: string | null; agents: number; running: number
  tokens: CapacityTokens; tree: CapacityAgentNode[]
}
export interface PlanWindow { pct: number; resetsAt: string | null }
export type PlanMeter =
  | { ok: true; fiveHour: PlanWindow; sevenDay: PlanWindow; limits: Array<{ kind: string; group: string; pct: number; severity: string; resetsAt: string | null; model: string | null; active: boolean }>; plan: string | null; planSource?: 'live' | 'sign-in' | null; fetchedAt: string; ageSeconds: number; stale: boolean; error?: string }
  | { ok: false; error: string }
export interface ProviderLimitWindow {
  group: string
  window: string
  windowLabel: string
  pct: number
  remainingPct: number
  resetsAt: string | null
}
export type ProviderPlanMeter =
  | { ok: true; installed: true; limits: ProviderLimitWindow[]; fetchedAt: string; ageSeconds: number; stale: boolean; error?: string }
  | { ok: false; installed: boolean; error: string; unavailable?: boolean }
export type AgyLimitWindow = ProviderLimitWindow
export type AgyPlanMeter = ProviderPlanMeter
export interface Capacity {
  generatedAt: string
  window: CapacityWindow
  since: string | null
  live: { sessions: number; agents: number; byModel: Array<{ model: string; agents: number }> }
  totals: CapacitySlice & { peak: { agents: number; at: string | null } }
  byModel: Array<CapacitySlice & { model: string }>
  byDepth: Array<CapacitySlice & { depth: number }>
  byType: Array<{ type: string; agents: number }>
  handoffs: Array<{ from: string; to: string; agents: number }>
  sessions: CapacitySession[]
  takeaways: string[]
  plan: PlanMeter
  agyPlan?: ProviderPlanMeter
  grokPlan?: ProviderPlanMeter
  codexPlan?: ProviderPlanMeter
}

/** One line of GET /api/bot/<name>/history (history/timeline.ts HistoryItem). */
export interface HistoryLine {
  key: string; ts: string
  source: 'web' | 'telegram' | 'mail' | 'schedule' | 'session'
  direction: 'in' | 'out'
  kind?: 'tools'
  text: string
  from?: string; to?: string; subject?: string; thread?: string; session?: string
  /** The transcripts folder it came from, when not the agent's own (carried over from another computer). */
  folder?: string
  tools?: string[]
  operator?: true
}
/** GET /api/bot/<name>/history: a page, oldest first; `cursor` asks for the older page before it. */
export interface HistoryPage { bot: string; items: HistoryLine[]; cursor: string | null; more: boolean; partial: boolean }
/** GET /api/bot/<name>/activity: what it did on Telegram, mail and schedules, oldest first. */
export interface BotActivity { bot: string; items: ChannelItem[] }
/** One line of a bot's web-chat thread — mirrors ChatMessage in chat/store.ts. */
export interface ChatLine {
  direction: 'in' | 'out'; text: string; ts: string; id: string
  /** The harness's own line about a clone's start or end: no news, never unread. */
  system?: true
  /** Emoji reactions on it, folded on the host (chat/reactions). Absent = none. */
  reactions?: ReactionSummary[]
  /** The other host it was sent through. */
  from_host?: string
  /** Which surface it was typed on (chat/surface.ts). Absent = unknown. */
  surface?: Surface
  /** Who sent it, as the server worked it out (access/sender.ts). Absent = not known. */
  device?: string
  via?: string
  auth?: string
  /** The approved device's id; absent = not an approved device. */
  device_id?: string
  /** The id of the message this one answers (chat/reply.ts). */
  replyTo?: string
  /** Has the bot got it: queued, reached it, or picked up (chat/receipts.ts). Absent = the host does not say. */
  receipt?: ChatReceipt
  /** A decision card the bot asked (chat/decision.ts), on an "out" line. */
  decision?: unknown
  /** The person's tap on a decision card (the choice's index), on an "in" line replying to the card. */
  choice?: number
  /** Timestamp of the latest edit, when the person edited their message. Absent = never edited. */
  edited?: string
  /** A clone thread's side message between the clone and its original (see instances/clone-chat.ts). */
  side?: 'to-original' | 'from-original' | 'note'
  /** On a 'to-original' line: a question the clone is blocked on. */
  ask?: true
}
export interface VoiceAvailability {
  /** early: the host knows `?early=1`. Absent = it does not, and would queue such a clip like any other: do not send one. */
  transcribe: { ok: boolean; missing: string[]; early?: boolean }
  /**
   * voice = the host's default (Kokoro's "kokoro:af_heart" when installed, else a
   * Piper name); voices = every pickable voice, Kokoro ids ("kokoro:<id>") first.
   * engines is absent on a host older than Kokoro.
   */
  speak: {
    ok: boolean
    missing: string[]
    voice: string
    voices?: string[]
    engines?: {
      piper: { ok: boolean; missing: string[]; voice: string }
      kokoro: { ok: boolean; missing: string[]; voice: string; running?: boolean; pid?: number | null }
    }
  }
  maxBytes: number
  pending: number
}
/** voice/speech-setup SpeechStatus, and the machine it is about. */
export interface SpeechStatus {
  host: string
  plan: {
    ready: boolean
    can: boolean
    parts: { id: string; label: string; state: 'ok' | 'setup' | 'manual'; path: string; detail: string }[]
    will: string[]
    download?: { bytes: number }
    manual: { text: string; command?: string }[]
  }
  running: boolean
  stopping?: true
  elsewhere?: true
  progress?: { step: 'tools' | 'model' | 'verify' | 'check'; text: string; done?: number; total?: number }
  /** None = not tried yet, as things are now. */
  result?: { at: number } & ({ ok: true; said: string } | { ok: false; error: string; why: string; fix?: { text: string; command?: string } })
}
export interface Transcript { text: string; empty: boolean; reason?: 'silence' | 'nothing-heard' | 'too-short'; ms: number }

/** ws(s)://<this origin>/ws/chat/<bot>/<thread> — push-only: the newest lines, then each new one. `after`: the newest line the page holds, so a reconnect gets what came after it. */
export function chatSocketUrl(bot: string, thread: string, after?: string): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/ws/chat/${encodeURIComponent(bot)}/${encodeURIComponent(thread)}${after ? `?after=${encodeURIComponent(after)}` : ''}`
}

/** ws(s)://<this origin>/ws/terminal/<bot>: the full terminal (commands/terminal-ws), opened at this size. */
export function terminalSocketUrl(bot: string, cols: number, rows: number): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/ws/terminal/${encodeURIComponent(bot)}?cols=${cols}&rows=${rows}`
}

/** The owner's terminal on a worker (workers/terminal-door.ts), for the session `api.workerTerminal` opened. */
export function workerTerminalSocketUrl(worker: string, session: string): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/ws/worker-terminal/${encodeURIComponent(worker)}?session=${encodeURIComponent(session)}`
}

/** ws(s)://<this origin>/ws/browser/<bot>: owner-only live view of the agent's headless browser. */
export function browserSocketUrl(bot: string): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/ws/browser/${encodeURIComponent(bot)}`
}
/** May this browser use the terminal (access/terminal-access), and if not, why. */
export type TermAccess = { allowed: true } | { allowed: false; reason: 'no-session' | 'device-off'; error: string }

/** Device approval (GET /api/devices). */
export type SessionScope = 'owner' | 'full' | 'no-terminal' | 'chat'
/** What an approval may grant: Owner is not offered yet (a later change). */
export type GrantableScope = Exclude<SessionScope, 'owner'>
export interface DeviceRequestInfo {
  id: string; code: string; ip: string; hostname: string | null; device: string; name: string
  shortSignIn: { label: string } | null
  createdAt: number; expiresAt: number; status: 'pending' | 'approved' | 'denied' | 'expired' | 'claimed'
  decidedAt: number | null; claimedAt: number | null
  scope?: SessionScope
  /** The owner's optional words with the answer. */
  reason?: string
  /** The request came from a browser that already holds a person's session (design 7, re-approval). */
  /** The person whose session this browser holds (`per_…`): access/device-requests. */
  heldPerson?: string
}
export interface SessionInfo {
  id: string; kind: 'device' | 'login'; label: string; createdAt: number; expiresAt: number
  ip: string | null; hostname: string | null; device: string | null; lastSeenAt: number | null
  /** What this browser may do (access/capabilities), defaults filled in. Absent from an older daemon. */
  capabilities?: Record<string, boolean>
  /** What this session is allowed to do (access/scope-policy). */
  scope?: SessionScope
  /** An approved device raised to Owner: when its Owner ends (then Full until it signs in again). */
  ownerUntil?: number
  /** Its cookie was set on the HTTPS address: the one place Owner can be granted. */
  secure?: boolean
  /** An approved device's id and current display name; absent or null for a login. */
  deviceId?: string | null; name?: string | null; approvedAt?: number | null
  /** What the device's page said it runs (POST /api/devices/app-version); null or absent = never said. */
  appVersion?: string | null; appKind?: 'android-app' | 'web' | null; appSeenAt?: number | null
  /** A device approved for a person: whose it is. Such a session has no level of its own. */
  person?: { id: string; name: string }
}
export interface TlsInfo {
  kind: 'none' | 'tailscale' | 'self-signed' | 'broken'
  expiresAt?: string
  daysLeft?: number
  nearExpiry?: boolean
  expired?: boolean
  missingIps?: string[]
  /** With no certificate: `can`, or what is in the way. Absent: not known. */
  setup?: 'can' | 'no-tailscale' | 'not-running' | 'https-disabled'
}
export interface DevicesState {
  /** `bot`: the approver agent, whose chat shows a card for each waiting request. */
  notifier: { kind: string; describe: string; bot?: string }
  pending: DeviceRequestInfo[]
  recent: DeviceRequestInfo[]
  sessions: SessionInfo[]
  mine: string | null
  shortSignIn?: ShortSignInInfo
  signIn?: SignInInfo
  tls?: TlsInfo
  /** The fingerprint keys of live sessions (the Android app): `handle` is the session's, `mine` this browser's own. */
  deviceKeys?: DeviceKeyInfo[]
}
export interface DeviceKeyInfo { id: string; label: string; createdAt: number; lastUsedAt: number | null; handle: string; mine: boolean }
/** Whether sign-in is required here, and what there is to sign in with. Changed on the machine only. */
export interface SignInInfo { mode: 'off' | 'watch' | 'on'; pin: boolean; password: boolean; passkeys: number; /** The passkeys that sign in this computer's own browser at localhost. */ localPasskeys?: { id: string; label: string; createdAt: number; lastUsedAt: number | null }[]; hosts: { name: string; chat: boolean }[]; damaged?: boolean }
/** Devices whose sign-ins last 2 hours. Not 'ok' = the list is missing or damaged, and EVERY sign-in is short. */
export interface ShortSignInInfo { state: 'ok' | 'missing' | 'corrupt'; devices?: { ip: string; label: string }[]; error?: string }
import type { AccessInfo } from './access-banner.ts'
export type { AccessInfo }
export interface AuthStateInfo { configured: boolean; authenticated: boolean; hasPassword: boolean; hasPin?: boolean; shortSignIn?: boolean; approvedDevice?: boolean }

// People and agent-scoped access (docs/WHO-CAN-TALK.md#people).
/** One agent a person may reach, as GET /api/people names it. */
export interface PersonAgent { id: string; name: string; displayName: string }
/** One device signed in for a person. */
export interface PersonDevice { id: string; name: string; lastSeen: number | null }
/** A person the owner let in (GET /api/people). */
export interface PersonInfo { id: string; name: string; role: 'owner' | 'member'; /** Members only; absent = 'talk'. */ trust?: 'talk' | 'full'; agents: PersonAgent[]; devices: PersonDevice[] }
/** A person record as POST /api/people answers (no devices). */
export interface PersonBrief { id: string; name: string; role: 'owner' | 'member'; agents: { id: string; name: string }[] }
/** GET /api/me: who this browser is and the one list of agents a member ever gets. `person: null` and no agents for an owner. */
export interface MeInfo {
  person: { id: string; name: string; role: 'owner' | 'member' } | null
  agents: { name: string; displayName: string; picture: boolean; running: boolean; thread: string; /** How far this person has read it, on any of their devices. */ read?: { id: string; ts: string } }[]
  voice: { transcribe: boolean; speak: boolean }
  push: { publicKey: string }
}
/** GET /api/notify/feed, as far as the messenger reads it. */
export interface MemberFeed { cursor: string; items: { seq: number; bot: string; botLabel: string; thread: string; id: string; ts: string; text: string }[]; gap?: boolean; reset?: boolean }

export interface InstanceBrief { id: string; agent: string; task: string; /** Its short name (always sent by the server). */ title?: string; state: 'running' | 'ended'; created: number; /** The version it started on (absent: unknown). */ startedOn?: string; /** The clone that replaced it after a restart. */ restartedAs?: string; /** Set once an ended clone was continued: the new clone's id. */ continuedAs?: string; /** The ended clone this one continues. */ continuedFrom?: string; ended?: number; endReason?: string; address: string; thread: string; card?: string; /** The worker computer it runs on; absent = this one. */ on?: string; /** Its clone job, for a clone started on this computer (absent: an older record of its own). */ job?: string; /** Liveness, the owner's view of a running clone; each absent = not known (an older server sends none). */ working?: boolean; waitingForAnswer?: boolean; lastActivityAt?: number; /** A clone on another computer that has not started: what it waits for. */ waiting?: string; /** Its newest turn failed with the plan-limit error (an older server sends none); resetsAt in ms when known. */ planLimit?: { resetsAt?: number }; /** Your message waits for its terminal (owner's view, a clone on this computer): since when, in ms. */ undelivered?: { since: number }; /** Its newest chat line (no words; the owner's view of a running clone on this computer only). */ lastChat?: { direction: 'in' | 'out'; ts: string; replies: number; id?: string }; /** How far you have read it, on any of your devices. */ read?: { id: string; ts: string } }

export const api = {
  /** You have read these chats up to these messages (notifications/read-marks.ts); the answer has the marks as they stand. */
  markRead: (marks: { bot: string; thread: string; id: string }[]) => postJSON<{ marks: ReadMark[] }>('/api/notify/read', { marks }),
  /** The running instances (copies you can talk to) of an agent. */
  instances: (bot: string) => getJSON<{ isOwner: boolean; now: number; version?: string; instances: InstanceBrief[] }>(`/api/instances?agent=${encodeURIComponent(bot)}`),
  archivedClones: (bot: string) => getJSON<{ instances: InstanceBrief[] }>(`/api/instances?agent=${encodeURIComponent(bot)}&recent=1`),
  /** Every running clone of every agent (the left list's rows). */
  allInstances: () => getJSON<{ isOwner: boolean; now: number; instances: InstanceBrief[] }>('/api/instances'),
  /** The owner's Start a clone: on a worker (`on`), or on this computer (with an optional tier). */
  startInstance: (body: { agent: string; task: string; title?: string; on?: string; tier?: string; tool?: string; runner?: 'claude-code' | 'agent-sdk' }) => postJSON<{ ok: true; instance: InstanceBrief }>('/api/instances', body),
  /** A running local clone's pane as text, read only (the owner's). */
  cloneTerminal: (id: string) => getJSON<{ id: string; text: string; kind?: 'activity'; state?: 'working' | 'idle' | 'unknown' }>(`/api/instances/${encodeURIComponent(id)}/terminal`),
  /** The owner's Stop button on a working clone: Esc in its pane. `ok: false` carries why (`not working`, `not supported`, …). */
  interruptInstance: (id: string) => postJSON<{ ok: boolean; state: string; detail?: string }>(`/api/instances/${encodeURIComponent(id)}/interrupt`, {}),
  /** The owner's Wake on a clone that hasn't seen a message: deliver what is held now (never into a busy pane). */
  wakeInstance: (id: string) => postJSON<{ ok: true; id: string; delivered: boolean; detail?: string }>(`/api/instances/${encodeURIComponent(id)}/wake`, {}),
  /** The owner's End button. */
  endInstance: (id: string) => postJSON<{ ok: true; id: string }>(`/api/instances/${encodeURIComponent(id)}/end`, {}),
  /** The owner's Restart on an older clone: a new clone with the same task and card, forked from its session. */
  /** Give a running clone a new title (the owner's). */
  renameInstance: (id: string, title: string) => postJSON<{ ok: true; id: string; title: string }>(`/api/instances/${encodeURIComponent(id)}/rename`, { title }),
  restartInstance: (id: string) => postJSON<{ ok: true; id: string; instance: string; forked: boolean }>(`/api/instances/${encodeURIComponent(id)}/restart`, {}),
  /** The owner's Continue on an ended clone: a NEW clone seeded with its chat, card and repo (not its session). */
  continueInstance: (id: string) => postJSON<{ ok: true; id: string; instance: string }>(`/api/instances/${encodeURIComponent(id)}/continue`, {}),
  /** A message typed to an instance: sent in its own thread, which the dashboard types into its pane. */
  sayToInstance: async (bot: string, thread: string, text: string, replyTo?: string) => {
    const r = await postJSON<{ ok: true; undelivered?: string }>(`/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/send`, { text, ...(replyTo ? { replyTo } : {}) })
    if (r.undelivered) throw new Error(r.undelivered)
    return r
  },
  // fleet/bots/peers feed the identity maps (hue + emoji) so bot colors stay consistent; see registerBots.
  fleet: () => getJSON<Fleet>('/api/fleet').then(f => {
    registerBots(f.bots.map(b => b.bot))
    registerPictures(f.bots)
    registerNames(f.bots)
    return f
  }),
  /** The quick list, for pages that only need to know which bots there are (Talk). */
  bots: () => getJSON<BotList>('/api/bots').then(l => {
    registerBots(l.bots.map(b => b.bot))
    registerPictures(l.bots)
    registerNames(l.bots)
    return l
  }),
  /** This computer's agents only: answers at once, never waits on peer discovery (a first paint before `bots` arrives). */
  botsHere: () => getJSON<BotList>('/api/bots?local=1').then(l => {
    registerBots(l.bots.map(b => b.bot))
    registerPictures(l.bots)
    registerNames(l.bots)
    return l
  }),
  permissions: (bot: string) => getJSON<BotPermissions>(`/api/bot/${encodeURIComponent(bot)}/permissions`),
  /** Allow or Deny one prompt, by its pid. A 409 = answered (or closed) already. */
  answerPermission: (bot: string, pid: string, behavior: 'allow' | 'deny') =>
    postJSON<{ ok: true; pid: string; behavior: 'allow' | 'deny'; answeredBy: { surface: 'chat'; label?: string; at: string } }>(`/api/bot/${encodeURIComponent(bot)}/permissions/${encodeURIComponent(pid)}/answer`, { behavior }),
  board: (bot: string) => getKept<BotBoard>(`/api/bot/${encodeURIComponent(bot)}/board`),
  /** One change on a bot's board; answers the whole board, and whether the bot was mailed about it. */
  boardChange: (bot: string, act: BoardAction) => postJSON<BotBoard & { ok: true; mailed: boolean }>(`/api/bot/${encodeURIComponent(bot)}/board`, act),
  boardWork: () => getJSON<BoardWork>('/api/board/work'),
  boards: () => getJSON<BoardSpaces>('/api/boards'),
  spaceBoard: (space: string) => getJSON<SpaceBoard>(`/api/boards/${encodeURIComponent(space)}/board`),
  newBoard: (name: string, prefix?: string) => postJSON<BoardSpaces & { ok: true; space: string; prefix: string }>('/api/boards', { action: 'new', name, ...(prefix ? { prefix } : {}) }),
  /** `space` is a board's name or `default` (the shared one). */
  useBoard: (bot: string, space: string) => postJSON<BoardSpaces & { ok: true }>('/api/boards', { action: 'use', bot, space }),
  /** Restrict a board to some agents, or open it to every agent with an empty list (a signed-in Full or Owner session only). */
  setBoardAgents: (space: string, agents: string[]) => postJSON<BoardSpaces & { ok: true; space: string; agents: string[] }>('/api/boards', { action: 'agents', space, agents }),
  /** This computer's bots only: no other computer is asked (a bot's own page needs no more). */
  boardWorkHere: () => getJSON<BoardWork>('/api/board/work?local=1'),
  /** The log of card changes: one bot's, or (no bot) every bot on this computer. */
  boardFeed: (bot: string | undefined, o: { limit?: number; before?: string; id?: string } = {}) => getJSON<BoardFeedPage>(feedUrl(bot, o)),
  boardWaiting: () => getJSON<{ waiting: BoardWaiting[] }>('/api/board/waiting'),
  botModel: (bot: string) => getJSON<BotModelInfo>(`/api/bot/${encodeURIComponent(bot)}/model`),
  botModelChoices: (bot: string, refresh = false) => getJSON<BotModelInfo>(`/api/bot/${encodeURIComponent(bot)}/model?choices=1${refresh ? '&refresh=1' : ''}`),
  setBotModel: (bot: string, model: string, effort?: string) => postJSON<{ ok: true; configured: string | null; restart: true }>(`/api/bot/${encodeURIComponent(bot)}/model`, { model, effort }),
  botModelChoicesFor: (bot: string, harness: RunsOnId) => getJSON<Pick<BotModelInfo, 'choices'>>(`/api/bot/${encodeURIComponent(bot)}/model?choices=1&harness=${harness}`),
  botHarness: (bot: string) => getJSON<BotHarnessState>(`/api/bot/${encodeURIComponent(bot)}/harness`),
  /** How the last Switch & restart is going. */
  botHarnessSwitch: (bot: string) => getJSON<HarnessSwitchStatus>(`/api/bot/${encodeURIComponent(bot)}/harness/switch`),
  botPreflight: (bot: string, to: RunsOnId, model: string) => getJSON<PreflightResult>(`/api/bot/${encodeURIComponent(bot)}/harness/preflight?to=${to}&model=${encodeURIComponent(model)}`),
  setBotHarness: (bot: string, harness: RunsOnId, model: string, effort?: string, then: { trust?: boolean; restart?: boolean } = {}) => postJSON<{ ok: true; changed: boolean; current: RunsOnId; model: string | null; notes: string[]; restart: boolean; restarted?: boolean; restartError?: string }>(`/api/bot/${encodeURIComponent(bot)}/harness`, { harness, model, effort, ...then }),
  peers: () => getJSON<{ peers: Peer[]; hidden?: HiddenComputer[]; mailRefused?: RefusedMailSender[] }>('/api/peers').then(r => {
    // A computer that answers but does not share its agents (this one is not on its list of computers yet, say) comes without `bots`.
    const p = { ...r, peers: r.peers.map(h => ({ ...h, bots: h.bots ?? [] })) }
    registerBots(p.peers.flatMap(h => h.bots.map(b => b.name)))
    registerComputer(p.peers.find(h => h.self)?.name)
    return p
  }),
  /** Every bot's events, newest first; with `bot`, only that bot's (and mail to it). */
  reports: (o: { agent?: string; q?: string } = {}) => {
    const query = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString()
    return getJSON<ReportList>(`/api/reports${query ? `?${query}` : ''}`)
  },
  reportCount: (agent: string) => getJSON<{ count: number }>(`/api/reports?count=1&agent=${encodeURIComponent(agent)}`),
  report: (agent: string, name: string) => getJSON<Report>(`/api/reports/${encodeURIComponent(agent)}/${encodeURIComponent(name)}`),
  /** What the owner's agents know (docs/BRAIN-VIEW.md): the owner's signed-in session only. `version`: the one it was read with. */
  brain: {
    overview: () => getJSON<Brain.Overview>('/api/brain-view/overview'),
    map: (agent = '') => getJSON<Brain.BrainMap>(`/api/brain-view/map?${queryOf({ agent, limit: 6000 })}`),
    search: (o: { words: string; agent?: string; type?: string; since?: string; until?: string; limit?: number; cursor?: string }) => getJSON<Brain.SearchPage>(`/api/brain-view/search?${queryOf(o)}`),
    note: (agent: string, id: string) => getJSON<Brain.NoteView>(`/api/brain-view/note?${queryOf({ agent, id })}`),
    history: (agent: string, id: string, limit?: number) => getJSON<Brain.NoteHistory>(`/api/brain-view/history?${queryOf({ agent, id, limit })}`),
    proposals: (agent = '', pick = '') => getJSON<Brain.Proposals>(`/api/brain-view/proposals?${queryOf({ agent, pick })}`),
    answer: (p: Pick<Brain.Proposal, 'agent' | 'id' | 'version'>, yes: boolean, text?: string) => postJSON<Brain.Answered>('/api/brain-view/answer', { agent: p.agent, id: p.id, yes, version: p.version, text }),
    ask: (p: Pick<Brain.Proposal, 'agent' | 'id' | 'version'>, words: string) => postJSON<Brain.Asked>('/api/brain-view/ask', { agent: p.agent, id: p.id, version: p.version, words }),
    edit: (agent: string, id: string, text: string, version: string) => postJSON<Brain.Changed>('/api/brain-view/edit', { agent, id, text, version }),
    outdated: (agent: string, id: string, outdated: boolean, version: string) => postJSON<Brain.Changed>('/api/brain-view/outdated', { agent, id, outdated, version }),
    forget: (agent: string, id: string, version: string) => postJSON<Brain.Changed>('/api/brain-view/forget', { agent, id, version }),
    undo: (agent: string, undo: string) => postJSON<Brain.Changed>('/api/brain-view/undo', { agent, undo }),
  },
  activity: (limit = 80, bot?: string) =>
    getJSON<Activity>(`/api/activity?limit=${limit}${bot ? `&bot=${encodeURIComponent(bot)}` : ''}`),
  /** What one bot did on Telegram, mail and schedules (read-only), oldest first. */
  botActivity: (bot: string, limit = 100) =>
    getJSON<BotActivity>(`/api/bot/${encodeURIComponent(bot)}/activity?limit=${limit}`),
  /** An agent's full history, a page at a time (read-only; Full access, its own computer only). */
  botHistory: (bot: string, o: { before?: string | null; q?: string; limit?: number } = {}) => {
    const p = new URLSearchParams()
    if (o.before) p.set('before', o.before)
    if (o.q) p.set('q', o.q)
    if (o.limit) p.set('limit', String(o.limit))
    const qs = p.toString()
    return getJSON<HistoryPage>(`/api/bot/${encodeURIComponent(bot)}/history${qs ? `?${qs}` : ''}`)
  },
  usage: () => getJSON<Usage>('/api/usage'),
  /** The last N hours by trigger, card and place (GET /api/usage/window). */
  usageWindow: (hours: number) => getJSON<WindowReport>(`/api/usage/window?hours=${hours}`),
  planMeter: () => getJSON<PlanMeterReport>('/api/plan-meter'),
  /** What jobs and clones cost, by computer and kind, with or without a card (GET /api/jobs/usage). */
  jobUsage: () => getJSON<JobUsageReport>('/api/jobs/usage'),
  /** What cards cost in LLM use, grouped by label, agent or model (GET /api/board/usage). */
  boardUsage: (by: 'label' | 'agent' | 'kind' | 'model' | 'where' | 'session') => getJSON<CardUsageReport>(`/api/board/usage?by=${by}`),
  /** Which of this computer's bots notify the person (notifications/settings.ts); changing one needs the owner's own signed-in session. */
  notifySettings: () => getJSON<NotifySettings>('/api/notify/settings'),
  setNotifyMode: (bot: string, mode: NotifyMode) => postJSON<NotifySettings>('/api/notify/settings', { bot, mode }),
  /** What each sub-agent of the bot's live session is doing (lib/claude/helpers.ts). */
  helpers: (bot: string) => getJSON<{ helpers: Helper[] }>(`/api/bot/${encodeURIComponent(bot)}/helpers`),
  helperSteps: (bot: string, id: string) => getJSON<{ id: string; steps: HelperStep[] }>(`/api/bot/${encodeURIComponent(bot)}/helpers?id=${encodeURIComponent(id)}`),
  capacity: (window: CapacityWindow) => getJSON<Capacity>(`/api/capacity?window=${window}`),
  /** Read the plan meter live, once, and update the cached reading. Full access only. */
  refreshPlan: () => postJSON<PlanMeter & { agyPlan?: ProviderPlanMeter; grokPlan?: ProviderPlanMeter; codexPlan?: ProviderPlanMeter }>('/api/capacity/plan', {}),
  /** `bot`: one bot's; a bot on another computer (`bot@host`) is read from there, through this one. */
  calendar: (bot?: string, range?: { from?: string; days?: number }) => {
    const q = new URLSearchParams()
    if (bot) q.set('bot', bot)
    if (range?.from) q.set('from', range.from)
    if (range?.days) q.set('days', String(range.days))
    const s = q.toString()
    return getJSON<Calendar>(`/api/calendar${s ? `?${s}` : ''}`)
  },
  scheduleRuns: (days = 7, bot?: string) => getJSON<ScheduleRuns>(`/api/schedules/runs?days=${days}${bot ? `&bot=${encodeURIComponent(bot)}` : ''}`),
  scheduleDetail: (bot: string, name: string) =>
    getJSON<ScheduleDetail>(`/api/schedules/detail?bot=${encodeURIComponent(bot)}&name=${encodeURIComponent(name)}`),
  /** One change to a schedule file (schedules/routes.ts); the bot is mailed a line about it. */
  scheduleChange: (c: ScheduleChange) => postJSON<ScheduleChanged>('/api/schedules/change', c),
  /** Enabled schedules whose when: check waits for the owner's OK; `refusal` = why this device may not approve. */
  checksWaiting: () => getJSON<{ waiting: WaitingScheduleCheck[]; refusal: string | null }>('/api/schedules/checks-waiting'),
  /** Approve or decline a schedule's `when:` check command (schedules/routes.ts). */
  approveScheduleCheck: (b: { bot: string; name: string; hash: string; decision: 'approved' | 'declined' }) =>
    postJSON<{ ok: true; bot: string; name: string; hash: string; status: 'approved' | 'declined' }>('/api/schedules/check-approval', b),
  /** The file as written (unmasked), for the edit form. */
  scheduleSource: (bot: string, name: string) =>
    getJSON<ScheduleSource>(`/api/schedules/source?bot=${encodeURIComponent(bot)}&name=${encodeURIComponent(name)}`),
  /** A cron line in words and its next three times, on the computer's own clock. */
  schedulePreview: (when: { cron: string; starts?: string; ends?: string; count?: number; until?: string } | { at: string; until?: string } | { repeat: string; starts?: string; ends?: string; count?: number; until?: string }) => {
    const q = new URLSearchParams()
    if ('repeat' in when) q.set('repeat', when.repeat)
    else if ('cron' in when) q.set('cron', when.cron)
    else q.set('at', when.at)
    if ('starts' in when && when.starts) q.set('starts', when.starts)
    if ('ends' in when && when.ends) q.set('ends', when.ends)
    if ('count' in when && when.count !== undefined) q.set('count', String(when.count))
    if (when.until) q.set('until', when.until)
    return getJSON<SchedulePreview>(`/api/schedules/preview?${q.toString()}`)
  },
  whySources: (bot: string, text: string) => postJSON<{ sources: import('../lib/bot/why-parse.ts').CheckedSource[] }>('/api/bot-why-sources', { bot, text }),
  skillSources: (bot: string) => getJSON<SkillSourcesReport>(`/api/bot-skill-sources?bot=${encodeURIComponent(bot)}`),
  inventory: (bot: string) => getJSON<Inventory>(`/api/bot-inventory?bot=${encodeURIComponent(bot)}`),
  /** Owner only: what this agent would take to a worker, from the real packer, with each file's text. */
  agentPackage: (bot: string, sharedIndex = false) =>
    getJSON<PackageView>(`/api/jobs/package?bot=${encodeURIComponent(bot)}${sharedIndex ? '&memory=shared%3Aindex' : ''}`),
  checks: (bot: string) => getJSON<BotChecks>(`/api/bot/${encodeURIComponent(bot)}/checks`),
  context: (bot: string) => getJSON<BotContextBreakdown>(`/api/bot/${encodeURIComponent(bot)}/context`),
  files: (bot: string, path: string) =>
    getJSON<Browse>(`/api/bot-files?bot=${encodeURIComponent(bot)}&path=${encodeURIComponent(path)}`),
  file: (bot: string, path: string) =>
    getJSON<FileRead>(`/api/bot-file?bot=${encodeURIComponent(bot)}&path=${encodeURIComponent(path)}`),
  links: (bot: string, probe = false) =>
    getJSON<BotLinks>(`/api/links?bot=${encodeURIComponent(bot)}${probe ? '&probe=1' : ''}`),
  // `fleet` also asks the other computers what their bots serve (one call each, so opt-in).
  allLinks: (probe = false, fleet = false) => {
    const q = [probe ? 'probe=1' : '', fleet ? 'fleet=1' : ''].filter(Boolean).join('&')
    return getJSON<FleetLinks>(`/api/links${q ? `?${q}` : ''}`)
  },
  /** What each agent can reach and what to back up (exposure/routes.ts). */
  exposure: () => getJSON<ExposureReport>('/api/exposure'),
  /** Asks the Steward to review the exposure report in its thread. */
  askExposureReview: () => postJSON<{ ok: true; maintainer: string }>('/api/exposure/review', {}),
  botConfig: (bot: string, reveal = false) =>
    getJSON<BotConfig>(`/api/bot/${encodeURIComponent(bot)}/config${reveal ? '?reveal=1' : ''}`),
  /** The heartbeat setting and what Auto picked (schedules/heartbeat-routes.ts). */
  botHeartbeat: (bot: string) =>
    getJSON<{ bot: string; setting: string; cadence: string | null; count?: number; why: string; ownFile: boolean; agenda?: string[]; warnings?: string[]; next?: string[] }>(`/api/bot/${encodeURIComponent(bot)}/heartbeat`),
  /** The size of an agent's working-files folder (commands/data-folder-routes.ts); partial = "at least". */
  botDataFolder: (bot: string) =>
    getJSON<{ bot: string; path: string; exists: boolean; bytes: number; partial: boolean }>(`/api/bot/${encodeURIComponent(bot)}/data-folder`),
  /** What the note picker did lately and whether this agent can use it (reminders/routes.ts). */
  botNotePicker: (bot: string) => getJSON<NotePickerState>(`/api/bot/${encodeURIComponent(bot)}/note-picker`),
  /** The skills library and which skills this bot has on (skills/routes.ts). */
  botSkills: (bot: string) => getJSON<BotSkills>(`/api/bot/${encodeURIComponent(bot)}/skills`),
  setBotSkill: (bot: string, skill: string, on: boolean) =>
    postJSON<{ ok: true; on: string[]; applies: string }>(`/api/bot/${encodeURIComponent(bot)}/skills`, { skill, on }),
  setConfig: (bot: string, key: string, value: string) =>
    postJSON<{ ok: true; path: string; key: string }>(`/api/bot/${encodeURIComponent(bot)}/config`, { key, value }),
  unsetConfig: (bot: string, key: string) =>
    postJSON<{ ok: true; path: string; unset: string }>(`/api/bot/${encodeURIComponent(bot)}/config`, { key, unset: true }),
  /** Set the bot's own avatar: the .vrm file is the body (pictures/routes.ts). */
  setAvatar: (bot: string, file: File) =>
    requestJSON<{ ok: true; size: number }>(`/api/bot/${encodeURIComponent(bot)}/avatar`, { method: 'POST', body: file, type: 'model/gltf-binary' }),
  /** Keep a still of the bot's own avatar (a WebP or PNG the page drew from it): every page then draws that for it. */
  setAvatarStill: (bot: string, picture: Blob) =>
    requestJSON<{ ok: true; version: string }>(`/api/bot/${encodeURIComponent(bot)}/avatar-still`, { method: 'PUT', body: picture, type: picture.type || 'image/png' }),
  /** Use the default avatar again (the bot's own is moved aside to avatar.vrm.bak, and its still beside it). */
  resetAvatar: (bot: string) => postJSON<{ ok: true; moved: boolean }>(`/api/bot/${encodeURIComponent(bot)}/avatar/reset`, {}),
  /** How the bot is drawn on every page (BOT_PICTURE): `{ kind: 'none' }` clears it. Answers the stored value. */
  setPicture: (bot: string, p: { kind: 'avatar' } | { kind: 'image' } | { kind: 'none' } | { kind: 'emoji'; emoji: string; color: string } | { kind: 'text'; text: string; color: string }) =>
    postJSON<{ ok: true; picture: string }>(`/api/bot/${encodeURIComponent(bot)}/picture`, p),
  /** Store a still JPG, PNG or WebP as the bot's image picture. The body is the file; the server reads the type from the bytes. */
  setPictureImage: (bot: string, picture: Blob) =>
    requestJSON<{ ok: true; version: string; type: string; size: number }>(`/api/bot/${encodeURIComponent(bot)}/picture-image`, { method: 'POST', body: picture, type: picture.type || 'application/octet-stream' }),
  /** The name every page shows for the bot (BOT_DISPLAY_NAME; agents/rename.ts); '' = its ID again. Its ID, folder and mail address stay. */
  setDisplayName: (bot: string, name: string) =>
    postJSON<{ ok: true; bot: string; displayName: string }>(`/api/bot/${encodeURIComponent(bot)}/display-name`, { name }),
  /** An agent's About state: description + instruction file sections & full text (commands/about-routes.ts). */
  botAbout: (bot: string) => getJSON<AboutState>(`/api/bot/${encodeURIComponent(bot)}/about`),
  /** Save one field or section of an agent's About state. */
  saveBotAbout: (bot: string, body: AboutSaveBody) =>
    postJSON<AboutState & { ok: true }>(`/api/bot/${encodeURIComponent(bot)}/about`, body),
  /** The owner's bot groups (agents/groups-routes.ts): none = []. */
  botGroups: () => getJSON<{ groups: BotGroup[] }>('/api/bot-groups'),
  /** Replace the bot groups (full access); answers what was saved. */
  setBotGroups: (groups: BotGroup[]) => requestJSON<{ groups: BotGroup[] }>('/api/bot-groups', { method: 'PUT', json: { groups } }),
  /** Make this the lead bot (`lead: true`, replacing any other) or stop it being one; answers the lead bot now (agents/lead-routes.ts). */
  setLead: (bot: string, lead: boolean) =>
    postJSON<{ ok: true; bot: string; lead: string | null; fullScope: boolean }>(`/api/bot/${encodeURIComponent(bot)}/lead`, { lead }),
  /** Give the lead bot full scope, or take it away (agents/lead-routes.ts). Giving it needs the owner's signed-in session. */
  setLeadFullScope: (bot: string, fullScope: boolean) =>
    postJSON<{ ok: true; bot: string; lead: string | null; fullScope: boolean }>(`/api/bot/${encodeURIComponent(bot)}/lead`, { fullScope }),
  /** Fleet changes waiting for the owner's OK (agents/fleet-routes.ts); `refusal` = why this device may not answer. */
  fleetRequests: () => getJSON<{ requests: FleetRequestView[]; refusal: null | 'sign-in-off' | 'no-session' | 'needs-owner' }>('/api/fleet/requests'),
  answerFleetRequest: (id: string, approve: boolean) =>
    postJSON<{ ok: true; request: FleetRequestView }>(`/api/fleet/requests/${encodeURIComponent(id)}`, { approve }),
  /** What `seeyourai idle-fit` recommends for this agent, in minutes; null = not enough history. */
  idleFit: (bot: string) => getJSON<{ bot: string; recommended: number | null; reason: string }>(`/api/bot/${encodeURIComponent(bot)}/idle-fit`),
  permissionMode: (bot: string) => getJSON<PermissionModeState>(`/api/bot/${encodeURIComponent(bot)}/permission-mode`),
  setPermissionMode: (bot: string, mode: 'auto' | 'bypass') =>
    postJSON<PermissionModeState & { ok: true; changed: boolean }>(`/api/bot/${encodeURIComponent(bot)}/permission-mode`, { mode }),
  billing: (bot: string) => getJSON<BillingState>(`/api/bot/${encodeURIComponent(bot)}/billing`),
  setBilling: (bot: string, change: BillingChange) =>
    postJSON<BillingState & { ok: true; changed: boolean }>(`/api/bot/${encodeURIComponent(bot)}/billing`, change),
  telegram: (bot: string) => getJSON<TelegramState>(`/api/bot/${encodeURIComponent(bot)}/telegram`),
  setTelegramEnabled: (bot: string, on: boolean) =>
    postJSON<TelegramState & { ok: true; changed: boolean }>(`/api/bot/${encodeURIComponent(bot)}/telegram`, { action: on ? 'enable' : 'disable' }),
  /** Swap Claude Code's stock Telegram plugin for the built-in channel (the agent can then sleep). */
  useBuiltInTelegram: (bot: string) =>
    postJSON<TelegramState & { ok: true; changed: boolean }>(`/api/bot/${encodeURIComponent(bot)}/telegram`, { action: 'builtin' }),
  // A typed token goes in the body, never in an address.
  testTelegram: (bot: string, token?: string) =>
    postJSON<TelegramTest>(`/api/bot/${encodeURIComponent(bot)}/telegram`, { action: 'test', ...(token ? { token } : {}) }),
  telegramAccess: (bot: string, change: { policy: DmPolicy } | { allow: string } | { disallow: string }) => {
    const body = 'policy' in change ? { action: 'policy', policy: change.policy } : 'allow' in change ? { action: 'allow', id: change.allow } : { action: 'disallow', id: change.disallow }
    return postJSON<{ ok: true; access: TelegramAccess }>(`/api/bot/${encodeURIComponent(bot)}/telegram`, body)
  },
  sdk: (bot: string) => getJSON<SdkState>(`/api/bot/${encodeURIComponent(bot)}/sdk`),
  // The key goes in the body, never in an address, and is not sent back.
  sdkSetKey: (bot: string, key: string) => postJSON<SdkState & { ok: true }>(`/api/bot/${encodeURIComponent(bot)}/sdk`, { action: 'set-key', key }),
  sdkRemoveKey: (bot: string) => postJSON<SdkState & { ok: true }>(`/api/bot/${encodeURIComponent(bot)}/sdk`, { action: 'remove-key' }),
  sdkWorkspace: (bot: string, id: string) => postJSON<SdkState & { ok: true }>(`/api/bot/${encodeURIComponent(bot)}/sdk`, { action: 'workspace', id }),
  sdkRetry: (bot: string) => postJSON<SdkState & { ok: true; retried: number }>(`/api/bot/${encodeURIComponent(bot)}/sdk`, { action: 'retry' }),
  sdkTranscript: (bot: string, o?: ConfirmFresh) => requestJSON<{ bot: string; entries: SdkTranscriptEntry[] }>(
    `/api/bot/${encodeURIComponent(bot)}/sdk-transcript`, { ...o, action: 'open the agent transcript' }),
  provider: (bot: string) => getJSON<ProviderState>(`/api/bot/${encodeURIComponent(bot)}/provider`),
  providerModels: (bot: string) => getJSON<ModelList>(`/api/bot/${encodeURIComponent(bot)}/provider/models`),
  setProvider: (bot: string, choice: ProviderChoice) =>
    postJSON<{ ok: true; changed: boolean; keys: string[] }>(`/api/bot/${encodeURIComponent(bot)}/provider`, choice),
  newBot: () => getJSON<NewBotInfo>('/api/new-bot'),
  newBotModels: () => getJSON<{ models: OllamaModel[]; reason?: string }>('/api/new-bot/models'),
  /** The models a program offers a new agent made on it with a model (harness/adapter.ts page.newAgent). */
  newBotProgramModels: (kind: string) => getJSON<{ choices: NonNullable<BotModelInfo['choices']> }>(`/api/new-bot/models?harness=${encodeURIComponent(kind)}`),
  newBotPlan: (r: NewBotRequest) => postJSON<NewBotPlan>('/api/new-bot/plan', r),
  createBot: (r: NewBotRequest) => postJSON<ActionResult>('/api/new-bot', r),
  aiSetup: (computer?: string, signal?: AbortSignal) => requestJSON<AiSetup>(computer ? `/api/ai-setup?computer=${encodeURIComponent(computer)}` : '/api/ai-setup', { signal }),
  computerInsights: (computer?: string, signal?: AbortSignal) => requestJSON<ComputerInsights>(computer ? `/api/computer/insights?computer=${encodeURIComponent(computer)}` : '/api/computer/insights', { signal }),
  refreshInsights: () => postJSON<{ ok: true }>('/api/computer/insights/refresh', {}),
  machine: () => getJSON<{ ok: boolean; checks: MachineCheck[]; /** Its Steward is here, or is made when the owner says hello. Absent: an older dashboard. */ steward?: boolean }>('/api/machine'),
  daemonService: () => getJSON<{ installed: boolean; isOwner: boolean }>('/api/daemon-service'),
  channelsCheck: () => getJSON<import('../channels/view.ts').ChannelsCheckState>('/api/channels-check'),
  runChannelsCheck: () => postJSON<unknown>('/api/channels-check', { check: true }),
  setChannelsDelivery: (delivery: 'auto' | 'channels' | 'typed') => postJSON<unknown>('/api/channels-check', { delivery }),
  installDefaults: () => getJSON<import('../agent-settings/view.ts').InstallDefaultsState>('/api/install-defaults'),
  /** The five model tiers, each with its one-line note (GET), and the notes changed (PUT; null puts a default back). */
  /** Install-wide: the hosts any agent may ask a job to reach. Anyone signed in reads it; only the owner's session changes it (the server refuses a name it will not allow, with the reason). */
  allowedJobHosts: () => getJSON<{ hosts: string[] }>('/api/jobs/allowed-hosts'),
  setAllowedJobHosts: (hosts: string[]) => postJSON<{ hosts: string[] }>('/api/jobs/allowed-hosts', { hosts }),
  trustedJobRepos: () => getJSON<{ repos: string[] }>('/api/jobs/trusted-repos'),
  setTrustedJobRepos: (repos: string[]) => postJSON<{ repos: string[] }>('/api/jobs/trusted-repos', { repos }),
  /** Which agent's jobs may merge their own reviewed work in which repo, on this computer. The owner's session only; a change also wants a fresh sign-in. `missing`: why the agent's landing file cannot be used yet. */
  jobLandings: () => getJSON<{ landings: { agent: string; repo: string; into: string; missing?: string }[] }>('/api/jobs/landing'),
  setJobLanding: (change: { action: 'allow'; agent: string; repo: string; into: string } | { action: 'remove'; agent: string; repo: string }) =>
    requestJSON<{ missing?: string }>('/api/jobs/landing', { method: 'POST', json: change, action: 'change which jobs may merge their work' }),
  /** Install-wide: the computers the owner marked trusted (worker names, and this-computer). Only the owner's session changes it. */
  trustedComputers: () => getJSON<{ computers: string[] }>('/api/jobs/trusted-computers'),
  setTrustedComputers: (computers: string[]) => postJSON<{ computers: string[] }>('/api/jobs/trusted-computers', { computers }),
  oldBuilds: () => getJSON<{ isOwner: boolean; total: number; count: number; bytes: number; keeping: { build: string; why: string }[] }>('/api/runtime/old-builds'),
  removeOldBuilds: () => postJSON<{ removed: number; bytes: number; words: string }>('/api/runtime/old-builds', { confirm: true }),
  modelTiers: () => getJSON<{ tiers: import('../workers/view.ts').TierInfo[] }>('/api/model-tiers'),
  setModelTiers: (patch: Partial<Record<import('../workers/view.ts').Tier, string | null>> & { routes?: Partial<Record<import('../workers/view.ts').Tier, string | null>> }) => requestJSON<{ tiers: import('../workers/view.ts').TierInfo[] }>('/api/model-tiers', { method: 'PUT', json: patch }),
  setInstallDefaults: (patch: Partial<import('../agent-settings/view.ts').InstallDefaults>) => requestJSON<import('../agent-settings/view.ts').InstallDefaultsState>('/api/install-defaults', { method: 'PUT', json: patch }),
  botInheritance: (bot: string) => getJSON<{ bot: string; defaults: import('../agent-settings/view.ts').InstallDefaults; fields: import('../agent-settings/view.ts').Inherited[] }>(`/api/bot/${encodeURIComponent(bot)}/inheritance`),
  useComputerDefault: (bot: string, field: import('../agent-settings/view.ts').InheritField) => postJSON<{ ok: boolean; restart: boolean; fields: import('../agent-settings/view.ts').Inherited[] }>(`/api/bot/${encodeURIComponent(bot)}/use-default`, { field }),
  hostSwitch: () => getJSON<HostSwitchState>('/api/maintainer'),
  helloSteward: () => postJSON<{ ok: true; maintainer: string | null; why?: string }>('/api/maintainer/hello', {}),
  stewardPrimary: () => getJSON<StewardPrimary>('/api/maintainer/primary'),
  setStewardPrimary: (on: boolean) => postJSON<StewardPrimary>('/api/maintainer/primary', { on }),
  setHostSwitch: (on: boolean) => postJSON<{ ok: true; state: HostSwitchState['state']; lines: string[]; notStarted?: string }>('/api/maintainer/switch', { on }),
  ownResponsibility: () => getJSON<{ enabled: boolean; supported: boolean; isOwner: boolean }>('/api/own-responsibility'),
  keepTailscale: () => getJSON<KeepTailscaleStatus & { isOwner: boolean }>('/api/keep-tailscale'),
  setKeepTailscale: (keep: KeepTailscale) => postJSON<KeepTailscaleStatus & { isOwner: boolean }>('/api/keep-tailscale', { keep }),
  setOwnResponsibility: (enabled: boolean) => postJSON<{ enabled: boolean; supported: boolean; isOwner: boolean }>('/api/own-responsibility', { enabled }),
  installDaemonService: () => postJSON<{ installed: boolean }>('/api/daemon-service', {}),
  brainFolder: () => getJSON<BrainFolderInfo>('/api/brain-folder'),
  /** What is held for the owner (outside input), without the text. `denied` = a 403: this session cannot review here. Any other failure throws. */
  heldMemory: async (bot: string): Promise<import('./held-memory.ts').HeldList | { denied: true }> => {
    try { return await getJSON<import('./held-memory.ts').HeldList>(`/api/brain-changes/held?bot=${encodeURIComponent(bot)}`) } catch (e) { if (e instanceof ApiError && e.status === 403) return { denied: true }; throw e }
  },
  /** The text of one held change: the signed-in owner only. */
  heldText: (bot: string, id: string) => getJSON<{ id: string; content: string }>(`/api/brain-changes/held?bot=${encodeURIComponent(bot)}&id=${encodeURIComponent(id)}`),
  keepHeld: (bot: string, id: string) => postJSON<{ path?: string }>(`/api/brain-changes/${encodeURIComponent(id)}/promote`, { bot }),
  dropHeld: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/drop`, { bot }),
  /** Taught rules waiting for the owner (kind instructions), each with its before/after. */
  taughtWaiting: async (bot: string) => {
    const list = (await getJSON<{ changes: { id: string; kind: string; state: string }[] }>(`/api/brain-changes?bot=${encodeURIComponent(bot)}`)).changes.filter(c => c.kind === 'instructions' && (c.state === 'queued' || c.state === 'accepted'))
    return Promise.all(list.map(c => getJSON<import('./components/TaughtCards.tsx').TaughtItem>(`/api/brain-changes/${encodeURIComponent(c.id)}?bot=${encodeURIComponent(bot)}`)))
  },
  acceptTaught: (bot: string, id: string, hashes: { contentHash: string; fileHash: string }) => postJSON<{ check?: { loads: boolean; text: string }; already?: boolean }>(`/api/brain-changes/${encodeURIComponent(id)}/accept`, { bot, contentHash: hashes.contentHash, fileHash: hashes.fileHash }),
  declineTaught: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/decline`, { bot, reason: 'the owner said no' }),
  /** Everything waiting on the owner, and what the agent has learned (brain/learning-review.ts). */
  /** Home's feed: every agent's learning and started / finished cards (GET /api/brain-changes/feed). */
  homeFeed: (days?: number) => getJSON<import('../lib/bot/home-feed-types.ts').HomeFeed>(`/api/brain-changes/feed${days ? `?days=${days}` : ''}`),
  learningReview: (bot: string) => getJSON<{ agent: string; canReadHeld: boolean; auto?: boolean; review: import('../brain/learning-review-types.ts').ReviewRow[]; ownEdits?: import('../brain/learning-review-types.ts').OwnEditRow[]; learned: import('../brain/learning-review-types.ts').LearnedRow[]; digest?: import('../brain/learning-review-types.ts').LearningDigest | null; digests?: import('../brain/learning-review-types.ts').LearningDigest[] }>(`/api/brain-changes/review?bot=${encodeURIComponent(bot)}`),
  /** One change with its content and hashes (for a rule's accept). */
  changeOf: (bot: string, id: string) => getJSON<{ change: { id: string; content: string; fileHash?: string; revised?: { n: number } } }>(`/api/brain-changes/${encodeURIComponent(id)}?bot=${encodeURIComponent(bot)}`),
  acceptNote: (bot: string, id: string, contentHash?: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/accept`, { bot, contentHash }),
  flagLearned: (bot: string, id: string, reason?: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/flag`, { bot, ...(reason ? { reason } : {}) }),
  flagOwnEdit: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/flag`, { bot }),
  undoOwnEdit: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/undo`, { bot }),
  restoreLearned: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/restore`, { bot }),
  /** Rewrite: ask the Steward to rewrite a learned line the way the owner says (a card on its board). */
  reviseRewrite: (bot: string, id: string, ask: string) => postJSON<{ card: string }>(`/api/brain-changes/${encodeURIComponent(id)}/generalize-revise`, { bot, ask }),
  generalizeLearned: (bot: string, id: string, ask?: string) => postJSON<{ card: string }>(`/api/brain-changes/${encodeURIComponent(id)}/generalize`, { bot, ...(ask ? { ask } : {}) }),
  /** The owner's answer to a rewrite waiting on the review list. */
  acceptRewrite: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/accept`, { bot }),
  declineRewrite: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/decline`, { bot, reason: 'the owner kept the original' }),
  undoTaught: (bot: string, id: string) => postJSON<unknown>(`/api/brain-changes/${encodeURIComponent(id)}/undo`, { bot }),
  aboutYou: () => getJSON<AboutYouInfo>('/api/about-you'),
  setAboutYou: (text: string) => requestJSON<AboutYouInfo>('/api/about-you', { method: 'PUT', json: { text } }),
  setBrainFolder: (path: string, create = false, repo?: string) => postJSON<BrainFolderInfo>('/api/brain-folder', { path, create, ...(repo ? { repo } : {}) }),
  harnessUpdate: (refresh = false) => getJSON<HarnessUpdateInfo>(`/api/harness/update${refresh ? '?refresh=1' : ''}`),
  /** The releases between two versions, newest first: what an update would bring. */
  harnessReleases: (from: string, to: string) => getJSON<{ releases: ReleaseNoteInfo[]; notes: boolean }>(`/api/harness/releases?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // A checkout: the commit the page showed. A binary install: the release tag it showed.
  startHarnessUpdate: (to: { expect: string } | { version: string }) => postJSON<{ ok: true; id: string }>('/api/harness/update', to),
  setup: () => getJSON<SetupNow>('/api/setup'),
  setupOllama: () => getJSON<SetupOllama>('/api/setup/ollama'),
  apiKeys: () => getJSON<ApiKeysAnswer>('/api/api-keys'),
  changeApiKeys: (change: ApiKeyChange) => postJSON<ApiKeysAnswer>('/api/api-keys', change),
  claudeAccounts: () => getJSON<ClaudeAccountsAnswer>('/api/claude-accounts'),
  /** No name: it gets one. */
  addClaudeAccount: (name?: string) => postJSON<ClaudeAccountsAnswer>('/api/claude-accounts', { ...(name ? { name } : {}) }),
  changeClaudeAccounts: (change: ClaudeAccountChange) => postJSON<ClaudeAccountsAnswer>('/api/claude-accounts/change', change),
  removeClaudeAccount: (id: string) => postJSON<ClaudeAccountsAnswer>(`/api/claude-accounts/${encodeURIComponent(id)}/remove`, {}),
  claudeAccountLogin: (id: string) => postJSON<{ login: LoginView }>(`/api/claude-accounts/${encodeURIComponent(id)}/login`, {}),
  claudeAccountLoginCancel: (id: string) => postJSON<{ login: LoginView }>(`/api/claude-accounts/${encodeURIComponent(id)}/login/cancel`, {}),
  claudeAccountLoginCode: (id: string, code: string) => postJSON<{ login: LoginView }>(`/api/claude-accounts/${encodeURIComponent(id)}/login/code`, { code }),
  setupLogin: (what: 'start' | 'cancel' | 'clear') => postJSON<{ login: SetupLogin }>(`/api/setup/login${what === 'start' ? '' : `/${what}`}`, {}),
  // In the body, never in an address.
  setupCode: (code: string) => postJSON<{ login: SetupLogin }>('/api/setup/login/code', { code }),
  setupPull: (model: string) => postJSON<{ pull: SetupPull }>('/api/setup/pull', { model }),
  setupPullEnd: (what: 'cancel' | 'clear') => postJSON<{ pull: SetupPull }>(`/api/setup/pull/${what}`, {}),
  setupModel: (model: string) => postJSON<{ model: string; context: number; did: string }>('/api/setup/model', { model }),
  botScreen: (bot: string) => getJSON<{ screen: BotScreen | null }>(`/api/setup/screen/${encodeURIComponent(bot)}`),
  answerScreen: (bot: string, id: string, choice: string) => postJSON<{ ok: true }>(`/api/setup/screen/${encodeURIComponent(bot)}`, { id, choice }),
  botState: (bot: string) => getJSON<BotState>(`/api/bot/${encodeURIComponent(bot)}/state`),
  /** Several agents' states in one request (one for each that exists); a dashboard older than that is asked one by one. */
  botStates: (bots: readonly string[]): Promise<BotState[]> => bots.length === 0 ? Promise.resolve([])
    : getJSON<{ states: BotState[] }>(`/api/bot-states?bots=${bots.map(encodeURIComponent).join(',')}`).then(r => r.states, (e: unknown) => {
      if (!(e instanceof ApiError) || e.status !== 404) throw e
      return Promise.all(bots.map(n => api.botState(n).catch(() => null))).then(all => all.filter((st): st is BotState => st !== null))
    }),
  setBotService: (bot: string, enabled: boolean) =>
    postJSON<ActionResult>(`/api/bot/${encodeURIComponent(bot)}/service`, { enabled }),
  // Same as `seeyourai bot restart <bot>`. One that fails is an ApiError (HTTP 500).
  /** Queue a restart for when the bot is idle (cancel: take it out of the queue). */
  restartWhenIdle: (bot: string, cancel = false) => postJSON<{ ok: boolean; state: 'waiting' | 'restarting' | null }>(`/api/bot/${encodeURIComponent(bot)}/restart-when-idle`, { cancel }),
  /** Queue every bot that runs old code; they restart one at a time. */
  restartStaleWhenIdle: () => postJSON<{ ok: boolean; queued: string[] }>('/api/bots/restart-stale-when-idle', {}),
  restartBot: (bot: string) => postJSON<{ ok: boolean; code: number; log: string[] }>(`/api/bot/${encodeURIComponent(bot)}/restart`, {}),
  /** Change the bot's username (agents/username-change.ts): what people @ and mail. Its ID and folder stay. dryRun lists what changes and changes nothing. */
  renameUsername: (bot: string, to: string, dryRun = false) =>
    postJSON<{ ok: true; from: string; to: string; changes: string[] }>(`/api/bot/${encodeURIComponent(bot)}/rename-id`, { to, dryRun }),
  /** Wake an agent that is asleep (session/idle-sleep.ts). */
  wakeBot: (bot: string) => postJSON<{ ok: true; did: string[] }>(`/api/bot/${encodeURIComponent(bot)}/wake`, {}),
  /** Put an awake agent to sleep by hand (owner only); a message wakes it, unlike Stop. */
  sleepBot: (bot: string) => postJSON<{ ok: true; did: string[] }>(`/api/bot/${encodeURIComponent(bot)}/sleep`, {}),
  /** Stop it and keep it off (session/lifecycle.ts disableBot): nothing starts it until it is enabled. */
  disableBot: (bot: string) => postJSON<{ ok: true; did: string[] }>(`/api/bot/${encodeURIComponent(bot)}/disable`, {}),
  /** Take the disabled mark off; `start` also starts it. */
  enableBot: (bot: string, start = false) => postJSON<{ ok: true; did: string[] }>(`/api/bot/${encodeURIComponent(bot)}/enable`, { start }),
  botAction: (bot: string, what: 'start' | 'stop' | 'remove', confirm?: string) =>
    postJSON<ActionResult>(`/api/bot/${encodeURIComponent(bot)}/${what}`, { confirm }),
  // The owner's Stop button: Esc in the agent's pane, only while it works on a turn.
  interruptBot: (bot: string) => postJSON<{ ok: boolean; state: string; detail?: string }>(`/api/bot/${encodeURIComponent(bot)}/interrupt`, {}),
  // Type a slash command into a bot's live REPL. `queued` = the pane was mid-turn and it runs next.
  sendCommand: (bot: string, command: string) =>
    postJSON<{ ok: true; sent: string; queued: boolean }>(
      `/api/bot/${encodeURIComponent(bot)}/send-command`, { command }),

  termSessions: (o?: ConfirmFresh) => requestJSON<TermSessions>('/api/terminal/sessions', { ...o, action: 'open Terminal' }),
  termPane: (name: string, o?: ConfirmFresh) => requestJSON<TermPane>(`/api/terminal/${encodeURIComponent(name)}`, { ...o, action: 'open Terminal' }),
  termSend: (name: string, text: string) => postJSON<{ ok: true }>(`/api/terminal/${encodeURIComponent(name)}/send`, { text }),
  termKey: (name: string, key: string) => postJSON<{ ok: true }>(`/api/terminal/${encodeURIComponent(name)}/send`, { key }),
  // Spawn an ad-hoc session; kill only touches adhoc-* sessions.
  termSpawn: (opts: { name?: string; cwd?: string; cmd?: string }) =>
    postJSON<{ ok: true; session: string; cwd: string; cmd: string }>('/api/terminal/spawn', opts),
  termKill: (name: string) => postJSON<{ ok: true }>(`/api/terminal/${encodeURIComponent(name)}/kill`, {}),
  termAccess: (o?: ConfirmFresh) => requestJSON<TermAccess>('/api/terminal-access', { ...o, action: 'open Terminal' }),

  // The agent canvas (canvas/canvas.ts): what the bot has put up, and a tap on it.
  canvas: (bot: string) => getJSON<{ bot: string; canvas: CanvasState }>(`/api/bot/${encodeURIComponent(bot)}/canvas`),
  canvasTap: (bot: string, tap: { name: string; surfaceId: string; sourceComponentId: string; context?: Record<string, unknown>; epoch: number; thread: string }) =>
    postJSON<{ ok: true; dropped: boolean }>(`/api/bot/${encodeURIComponent(bot)}/canvas/action`, tap),
  // Web chat threads; the bot's answer is an "out" line written by its reply tool.
  chatEnsureThread: (bot: string, id: string) =>
    postJSON<{ id: string }>(`/api/chat/${encodeURIComponent(bot)}/threads`, { id }),
  // `limit` / `before` (a line's id) read one page; the answer then says `hasMore` (an older host may not).
  // `cursor` (from the page before) lets the host read from where that page ended; `before` stays for a host that has none.
  chatThread: (bot: string, thread: string, page?: { limit?: number; before?: string; cursor?: string }) => {
    const q = new URLSearchParams()
    if (page?.limit) q.set('limit', String(page.limit))
    if (page?.before) q.set('before', page.before)
    if (page?.cursor) q.set('cursor', page.cursor)
    return getJSON<{ messages: ChatLine[]; hasMore?: boolean; cursor?: string }>(`/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}${q.size ? `?${q}` : ''}`)
  },
  // Messages that contain `q`, newest first. A computer that predates search answers 404 (ApiError.status).
  chatSearch: (bot: string, thread: string, q: string) =>
    getJSON<{ hits: SearchHit[]; more: boolean }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/search?${new URLSearchParams({ q })}`),
  // The same across every thread of the agent (a hit says which thread). `cursor` searches older. An older computer, or one on another computer, answers 404.
  chatSearchAll: (bot: string, q: string, cursor?: string) =>
    getJSON<{ hits: SearchHit[]; more: boolean; cursor: string | null; searchedBack: string | null }>(
      `/api/chat/${encodeURIComponent(bot)}/search?${new URLSearchParams({ q, ...(cursor ? { cursor } : {}) })}`),
  // The same across every agent on this computer (a hit says which agent too). `signal` ends a search the page no longer wants.
  chatSearchEverywhere: (q: string, cursor?: string, signal?: AbortSignal) =>
    requestJSON<EveryAgentResult>(`/api/chat/search?${new URLSearchParams({ q, ...(cursor ? { cursor } : {}) })}`, signal ? { signal } : {}),
  chatSend: (bot: string, thread: string, text: string, replyTo?: string) =>
    postJSON<{ ok: true; id: string; thread: string }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/send`, { text, surface: currentSurface(), ...(replyTo ? { replyTo } : {}) }),
  // 👍 a message, or remove=true to take it back. Answers with the message's reactions.
  chatReact: (bot: string, thread: string, target: string, emoji: string, remove?: boolean) =>
    postJSON<{ ok: true; target: string; emoji: string; on: boolean; reactions: ReactionSummary[] }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/react`,
      remove === undefined ? { target, emoji } : { target, emoji, remove }),
  // Edit one of the person's own messages.
  chatEdit: (bot: string, thread: string, id: string, text: string) =>
    postJSON<{ ok: true; thread: string; id: string; text: string; edited: string }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/edit`, { id, text }),
  // Delete (tombstone) one of the person's own messages.
  chatDelete: (bot: string, thread: string, id: string) =>
    postJSON<{ ok: true; thread: string; id: string }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/delete`, { id }),
  // A tap on a decision card: the person's answer, appended once (409 when the card is already answered).
  chatAnswer: (bot: string, thread: string, card: string, choice: number) =>
    postJSON<{ ok: true; id: string; thread: string }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/answer`, { card, choice, surface: currentSurface() }),
  // Share files plus an optional caption: one "in" line naming each stored file by path (attachmentMessage in chat.ts).
  chatAttach: (bot: string, thread: string, files: File[], caption = '', replyTo?: string) => {
    const form = new FormData()
    for (const f of files) form.append('file', f, f.name)
    if (caption.trim()) form.append('text', caption)
    const surface = currentSurface()
    if (surface) form.append('surface', surface)
    if (replyTo) form.append('replyTo', replyTo)
    return requestJSON<{ ok: true; id: string; thread: string; undelivered?: string }>(
      `/api/chat/${encodeURIComponent(bot)}/threads/${encodeURIComponent(thread)}/attach`, { method: 'POST', body: form })
  },
  /** Files typed to an instance (a clone): saved in its thread, and sent on to it. */
  sendFilesToInstance: async (bot: string, thread: string, files: File[], caption = '', replyTo?: string) => {
    const r = await api.chatAttach(bot, thread, files, caption, replyTo)
    if (r.undelivered) throw new Error(r.undelivered)
    return r
  },
  devices: () => getJSON<DevicesState>('/api/devices'),
  /** Only the waiting and recent requests and who is asked: a light read the chat polls (no sessions, no TLS probe, no writes). */
  deviceRequests: () => getJSON<Pick<DevicesState, 'notifier' | 'pending' | 'recent'>>('/api/devices?requests=1'),
  deviceRequest: (id: string) => getJSON<{ request: DeviceRequestInfo }>(`/api/devices/requests/${encodeURIComponent(id)}`),
  access: () => getJSON<AccessInfo>('/api/access'),
  /** Is background running (schedules and updates) alive? Home shows a banner when it is not. */
  background: () => getJSON<{ running: boolean; message: string | null; command: string }>('/api/background'),
  /** The one line about a long gap with no tick (null = nothing to say). This computer only. */
  gapNotice: () => getJSON<{ notice: GapRecord | null }>('/api/gap-notice'),
  dismissGapNotice: (id: number) => postJSON<{ ok: boolean }>('/api/gap-notice/dismiss', { id }),
  /** Start background running again (owner, fresh sign-in). */
  fixBackground: () => postJSON<{ ok: boolean; running: boolean; message: string | null; command: string; error?: string }>('/api/background/fix', {}),
  setProfile: (profile: 'locked' | 'home') => postJSON<AccessInfo & { ok: true }>('/api/access/profile', { profile }),
  setTerminal: (on: boolean) => postJSON<AccessInfo & { ok: true }>('/api/access/terminal', { on }),
  setRemoteSignIn: (body: { pin?: boolean; password?: boolean }) => postJSON<AccessInfo & { ok: true }>('/api/access/remote-signin', body),
  /** Require sign-in on this computer (owner only, with a way to sign in set up). */
  requireSignIn: () => postJSON<AccessInfo & { ok: true }>('/api/access/require-signin', { on: true }),
  logoutAll: () => postJSON<{ ok: true; revoked: number; keptThisBrowser: boolean }>('/api/access/logout-all', {}),
  newRecoveryCode: () => postJSON<{ ok: true; codes: string[] }>('/api/access/recovery-code', {}),
  /** Set or change the PIN: the first one at the computer itself, otherwise the owner with the current PIN or a fresh sign-in. */
  setPin: (pin: string, current?: string) => postJSON<AccessInfo & { ok: true }>('/api/access/pin', current ? { pin, current } : { pin }),
  /** Other computers let in (owner + a fresh sign-in): the owner's tailnet computers not listed yet, add one, take one off. */
  workerNameSuggestions: () => getJSON<{ names: string[] }>('/api/workers/candidates'),
  hostCandidates: () => getJSON<{ hosts: string[] }>('/api/access/hosts/candidates'),
  hostAdd: (name: string, chat: boolean) => postJSON<{ ok: true; host: { name: string; chat: boolean } }>('/api/access/hosts', { name, chat }),
  hostRemove: (name: string) => requestJSON<{ ok: true }>(`/api/access/hosts/${encodeURIComponent(name)}`, { method: 'DELETE', action: 'take a computer off the list' }),
  setHttpsOnly: (on: boolean) => postJSON<AccessInfo & { ok: true }>('/api/access/https-only', { on }),
  deviceGrantOwner: (id: string) => postJSON<{ ok: true; id: string; scope: 'owner'; ownerUntil: number }>('/api/devices/grant-owner', { id }),
  deviceRemoveLocalPasskey: (id: string) => postJSON<{ ok: true }>('/api/devices/remove-local-passkey', { id }),
  deviceRevokeOwners: () => postJSON<{ ok: true; revoked: number }>('/api/devices/revoke-owners', {}),
  deviceApprove: (id: string, scope?: SessionScope, reason?: string, person?: string) => postJSON<{ ok: true }>('/api/devices/approve', { id, ...(person ? { person } : scope ? { scope } : {}), ...(reason ? { reason } : {}) }),
  /** Who this browser is (a member's one list of agents). */
  me: () => getJSON<MeInfo>('/api/me'),
  /** The member's own message feed (the server keeps only the person's threads). */
  meFeed: (cursor?: string) => getJSON<MemberFeed>(`/api/notify/feed${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`),
  /** People the owner let in (owner only). */
  people: () => getJSON<{ people: PersonInfo[] }>('/api/people'),
  personAdd: (name: string, agents: string[]) => postJSON<{ person: PersonBrief }>('/api/people', { name, agents }),
  personUpdate: (id: string, change: { name?: string; agents?: string[]; trust?: 'talk' | 'full' }) => postJSON<{ person: PersonBrief }>(`/api/people/${encodeURIComponent(id)}`, change),
  personRemove: (id: string) => postJSON<{ ok: true; endedSessions: number }>(`/api/people/${encodeURIComponent(id)}/remove`, {}),
  deviceScope: (id: string, scope: SessionScope) => postJSON<{ ok: true; id: string; scope: SessionScope }>('/api/devices/scope', { id, scope }),
  deviceDeny: (id: string, reason?: string) => postJSON<{ ok: true }>('/api/devices/deny', { id, ...(reason ? { reason } : {}) }),
  deviceKeyRemove: (id: string) => postJSON<{ ok: true }>('/api/devices/key/remove', { id }),
  deviceRevoke: (id: string) => postJSON<{ ok: true }>('/api/devices/revoke', { id }),
  deviceCapability: (id: string, name: string, on: boolean) => postJSON<{ ok: true }>('/api/devices/capability', { id, name, on }),
  deviceRename: (id: string, name: string) => postJSON<{ ok: true; id: string; name: string }>('/api/devices/rename', { id, name }),
  reportAppVersion: (version: string, kind: 'android-app' | 'web') => postJSON<{ ok: true; changed: boolean }>('/api/devices/app-version', { version, kind }),
  deviceNames: () => getJSON<{ names: Record<string, string> }>('/api/devices/names'),
  shortSignInAdd: (ip: string, label: string) => postJSON<{ ok: true }>('/api/devices/short-signin/add', { ip, label }),
  shortSignInRemove: (ip: string) => postJSON<{ ok: true }>('/api/devices/short-signin/remove', { ip }),
  shortSignInInit: () => postJSON<{ ok: true }>('/api/devices/short-signin/init', {}),
  authState: () => getJSON<AuthStateInfo>('/auth/state'),
  logout: () => postJSON<{ ok: true }>('/auth/logout', {}),
  voice: () => getJSON<VoiceAvailability>('/api/voice'),
  speech: () => getJSON<SpeechStatus>('/api/speech'),
  speechSetup: () => postJSON<SpeechStatus>('/api/speech/setup', {}),
  speechCancel: () => postJSON<SpeechStatus>('/api/speech/cancel', {}),
  transcribe: (audio: Blob, bot: string, o: { early?: boolean; signal?: AbortSignal } = {}) =>
    requestJSON<Transcript>(`/api/voice/transcribe?bot=${encodeURIComponent(bot)}${o.early ? '&early=1' : ''}`, { method: 'POST', body: audio, type: audio.type || 'audio/webm', signal: o.signal }),
  /** engine 'piper': do not try Kokoro (the rest of a reply whose beginning fell back). */
  speak: async (
    text: string, opts: { voice?: string; pitch?: number; rate?: number; engine?: string } = {}, signal?: AbortSignal,
  ): Promise<{ clip: Blob; engine: string | null; fellBack: boolean }> => {
    const res = await request('/api/voice/speak', { method: 'POST', json: { text, ...opts }, signal })
    return { clip: await res.blob(), engine: res.headers.get('x-voice-engine'), fellBack: res.headers.has('x-voice-fallback') }
  },
  /** How fast this bot's Live turns were answered on this computer (voice/call-speed-log.ts). */
  callSpeed: (bot: string) => getJSON<SpeedReport>(`/api/voice/speed?bot=${encodeURIComponent(bot)}`),
  saveSpeed: (bot: string, rec: SpeedRecord) => postJSON<{ ok: true }>(`/api/voice/speed?bot=${encodeURIComponent(bot)}`, rec),
  // The mail bots have sent each other, as the dashboard's mail log has it.
  mail: () => getJSON<{ messages: MailMessage[] }>('/api/mail'),
  /** Stop remembering an offline computer that is retired for good. It is listed again if it ever answers. */
  forgetComputer: (name: string) => postJSON<{ ok: true; forgotten: string }>('/api/peers/forget', { name }),
  /** Hide a computer (nothing here contacts it until it is un-hidden), or show it again. */
  hideComputer: (name: string, hidden: boolean) =>
    postJSON<{ ok: true; name: string; hidden: boolean }>(hidden ? '/api/peers/hide' : '/api/peers/unhide', { name }),
  /** What this computer watches for going quiet, and whether it can reach the owner (owner only; others are refused). */
  computerNames: () => getJSON<{ names: Record<string, string> }>('/api/computer-names'),
  renameComputer: (computer: string, name: string) => postJSON<{ ok: true; name: string }>('/api/computer-names', { computer, name }),
  quietWatch: () => getJSON<QuietWatchInfo>('/api/peers/watch'),
  setQuietWatch: (name: string, on: boolean) => postJSON<{ ok: true; name: string; on: boolean }>('/api/peers/watch', { name, on }),
  workers: () => getJSON<WorkersResponse>('/api/workers').then(r => { if (r.cloud) setCloudLabels(Object.fromEntries(r.cloud.map(c => [c.name, c.label]))); return r }),
  /** A Claude cloud account (workers/cloud/routes.ts), by its name as a computer (`cloud.<account>`). Changing one is the owner's; the token only ever goes in. */
  cloudSignIns: () => getJSON<{ emails: string[] }>('/api/workers/cloud-sign-ins'),
  /** A small job that shows a repo of a cloud account works, started by the owner's own hand. */
  testCloudRepo: (name: string, repo: string) => postJSON<{ job: Job }>('/api/jobs', { on: name, repo, prompt: CLOUD_TEST_TASK }),
  addCloudRepo: (name: string, b: { repo: string; address: string; token: string; label?: string; model?: string; mainNotProtected?: boolean }) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/routine`, b),
  setCloudAccount: (name: string, b: { maxAtOnce: number } | { label: string }) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/settings`, b),
  setCloudRepo: (name: string, repo: string, on: boolean) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/repo`, { repo, on }),
  cloudSessionCleared: (name: string, session: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/cleared`, { session }),
  removeCloudAccount: (name: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/remove`, {}),
  /** How busy a worker, or `this-computer`, is and has been (workers/busy-history.ts). Owner sessions only. */
  computerBusy: (name: string, days: BusyDays) => getJSON<BusyAnswer>(`/api/workers/${encodeURIComponent(name)}/busy?days=${days}`),
  /** What Run now would be billed with, before the press (GET /api/jobs/terms). */
  jobTerms: (bot: string, card: string, runner?: 'claude-code' | 'agent-sdk') => getJSON<JobTerms>(`/api/jobs/terms?${new URLSearchParams({ bot, card, ...(runner ? { runner } : {}) })}`),
  /** Runs (job records) of an agent, a card or a computer. `live`: only the ones that have not ended; a poll that shows what runs now asks for that.
   *  `limit`: the newest that many, plus every one not ended, with `total` and `week` counted over all. An older computer ignores it and sends the whole list, without those two. */
  jobs: (f: { agent?: string; card?: string; worker?: string; live?: '1'; limit?: `${number}` }) =>
    getJSON<{ jobs: Job[]; total?: number; week?: WeekByWorker } & Named>(`/api/jobs?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][])}`).then(named),
  /** Every job for the Jobs page: what needs an answer, runs, waits and finished since `since`, or the newest `finished` ones (GET /api/jobs/overview, workers/job-overview.ts). */
  jobsOverview: (f: { since: number; agent?: string; computer?: string; finished?: number }) =>
    getJSON<JobsOverview & Named>(`/api/jobs/overview?${new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, `${v}`]))}`).then(named),
  /** Run now on a card: the owner's hand. Moves the card to In Progress and queues its job; where it runs is the card's label or this computer. */
  /** Where a job would run, and why (workers/placement.ts): nothing is made. */
  jobPlacement: (bot: string, card: string, asked: { tier?: string; model?: string; runner?: 'claude-code' | 'agent-sdk' }) =>
    postJSON<{ ok: true; computer: string; local?: boolean; label?: boolean; harness?: string; model?: string | null; tier?: string | null; reason: string; autoSkipped?: string[] } | { ok: false; why: string }>('/api/jobs/placement', { bot, card, ...asked }),
  /** Which tool is out of credit on which computer, from the meters already read (GET /api/jobs/credit). */
  jobCredit: () => getJSON<{ tools: { computer: string; local: boolean; harness: string; reason: string }[] }>('/api/jobs/credit'),
  runNow: (bot: string, card: string, shown?: { shownBuild?: JobTerms['builds']; maxBudgetUsd?: number; maxTurns?: number; tier?: string; model?: string; on?: string; runner?: 'claude-code' | 'agent-sdk' }) => postJSON<{ job: Job }>('/api/jobs/run-now', { bot, card, ...shown }),
  runNextJob: (id: string) => postJSON<{ job: Job; place: number; of: number; waits?: string }>(`/api/jobs/${encodeURIComponent(id)}/run-next`, {}),
  cancelJob: (id: string) => postJSON<{ job: Job }>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {}),
  /** One run with its result, commits and questions, and its events from `after` (GET /api/jobs/<id>/events). The job's key is never in it. */
  jobDetail: (id: string, after = 0) => getJSON<{ job: JobFull; events: JobEventView[]; next: number } & Named>(`/api/jobs/${encodeURIComponent(id)}/events?after=${after}`).then(named),
  /** What a job's terminal shows: the newest, or from entry `after` on (GET /api/jobs/<id>/terminal). */
  jobTerminal: (id: string, after?: number) => getJSON<TerminalPage>(`/api/jobs/${encodeURIComponent(id)}/terminal${after === undefined ? '' : `?after=${after}`}`),
  /** End one running command of a job, named by its id in the terminal; the job carries on. The owner's signed-in session only. */
  stopJobCommand: (id: string, command: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/stop-command`, { command }),
  /** Take over a running job: it stops where it is and works on your messages only, until it is handed back. The owner's signed-in session only, for all four. */
  takeOverJob: (id: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/take-over`, {}),
  takeOverSay: (id: string, text: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/take-over-say`, { text }),
  takeOverStop: (id: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/take-over-stop`, {}),
  handBackJob: (id: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/hand-back`, {}),
  /** The owner's answer to one open question of a job (POST /api/jobs/<id>/answer). */
  answerJob: (id: string, text: string, question?: string) => postJSON<{ job: JobFull }>(`/api/jobs/${encodeURIComponent(id)}/answer`, { text, ...(question ? { question } : {}) }),
  /** A message to a steerable job, read at its next turn (POST /api/jobs/<id>/say). */
  sayJob: (id: string, text: string) => postJSON<{ job: JobFull; delivered?: boolean; queued?: boolean; note?: string }>(`/api/jobs/${encodeURIComponent(id)}/say`, { text }),
  /** Work the queue (commands/queue-routes.ts): what it is doing now, for this agent's board. */
  queueStatus: (bot: string) => getJSON<QueueStatus>(`/api/queue?bot=${encodeURIComponent(bot)}`),
  /** Start working the queue: the owner's hand. The choices are checked by the daemon. */
  queueWork: (body: Record<string, string>) => postJSON<{ ok: true; run: QueueRun }>('/api/queue/work', body),
  queueStop: () => postJSON<{ ok: true }>('/api/queue/stop', {}),
  workerInfo: (name: string) => postJSON<{ worker: string; info: WorkerInstanceInfo; command: WorkerManageCommand }>(`/api/workers/${encodeURIComponent(name)}/info?wait=25`, {}),
  /** Read-only health of a worker; refused (with the reason) for a worker on a release without it. */
  workerInspect: (name: string) => postJSON<{ worker: string; inspect: WorkerInspectResult; command: WorkerManageCommand }>(`/api/workers/${encodeURIComponent(name)}/inspect?wait=25`, {}),
  /** Open a terminal on a worker, a shell or its Steward's session: answers once the worker has it ready. `key` is this page's alone: keep it in memory only (never in an address or storage). */
  workerTerminal: (name: string, kind: TerminalKind = 'shell') => requestJSON<{ session: string; key: string }>(`/api/workers/${encodeURIComponent(name)}/terminal`, {
    // Its own Steward is asked for by a fixed word; that computer finds which session it is.
    method: 'POST', json: { cols: 80, rows: 24, ...(kind === 'steward' ? { open: kind } : {}) }, action: kind === 'steward' ? `open the Steward's terminal on ${name}` : `open a terminal on ${name}`,
  }),
  workerTerminalEnd: (name: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/terminal/end`, {}),
  /** On the worker itself: end the terminal its primary's owner has open there. */
  ownTerminalEnd: () => postJSON<WorkerServiceState>('/api/worker-service/terminal-end', {}),
  workerUpdate: (name: string) => postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/update`, {}),
  /** Install-wide: workers follow this computer's release on their own. Changing it is the owner's. */
  setWorkerAutoUpdate: (enabled: boolean) => postJSON<{ enabled: boolean }>('/api/workers/auto-update', { enabled }),
  /** How many jobs a worker runs at once (1 to 10). Changing it is the owner's. */
  setWorkerCapacity: (name: string, patch: Partial<WorkerCapacitySetting>) => postJSON<{ slots: number; capacity: WorkerCapacitySetting; text: string }>(`/api/workers/${encodeURIComponent(name)}/slots`, patch),
  /** Takes back a change to jobs at once an agent made on the owner's words (the owner's session only). */
  undoSlotsAsked: (id: string) => postJSON<{ ok: true }>(`/api/workers/slots-asked/${encodeURIComponent(id)}/undo`, {}),
  /** May jobs nobody placed go to this computer (a worker, or `this-computer`)? Changing it is the owner's. */
  setAutoRoute: (name: string, enabled: boolean) => postJSON<{ worker: string; autoRoute: boolean }>(`/api/workers/${encodeURIComponent(name)}/auto-route`, { enabled }),
  workerRestart: (name: string) => postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/restart`, {}),
  /** Take a worker paused by a failed self-check out of its pause; it checks again. */
  workerResume: (name: string) => postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/resume`, {}),
  workerAgent: (name: string, agent: string, action: 'start' | 'stop') =>
    postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/agent`, { agent, action }),
  workerClaudeAccount: (name: string, account: string) =>
    postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/claude-account`, { account }),
  workerKeepTailscale: (name: string, keep: KeepTailscale) =>
    postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/keep-tailscale`, { keep }),
  workerClaudeAccounts: (name: string, change: ClaudeAccountChange) =>
    postJSON<{ ok: true; command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/claude-accounts`, change),
  /** One step of a Claude sign-in on a worker. A start makes a new one (its id is in the answer) and ends any other there. */
  workerClaudeSignIn: (name: string, step: { do: 'start'; account: string } | { do: 'start'; add: string } | { do: 'code'; login: string; code: string } | { do: 'look' | 'cancel'; login: string }) =>
    postJSON<SignInAnswer>(`/api/workers/${encodeURIComponent(name)}/claude-login`, step),
  workerCommand: (name: string, id: string, wait = 15) =>
    getJSON<{ command: WorkerManageCommand; connected?: boolean }>(`/api/workers/${encodeURIComponent(name)}/commands/${encodeURIComponent(id)}?wait=${wait}`),
  /** Add worker: a one-time join link (and the same as a terminal command) for the worker the owner names. */
  workerInvite: (name: string) => postJSON<WorkerInviteResult>('/api/workers/invite', { name }),
  /** Withdraw a join link that has not been used. */
  workerCancelInvite: (name: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/cancel-invite`, {}),
  /** Let the computer on another person's Tailscale account that asked to join as `name` do so (that one machine only). */
  workerApprove: (name: string, nodeId: string) => postJSON<{ ok: true; name: string; machine: string; login: string }>(`/api/workers/${encodeURIComponent(name)}/approve`, { nodeId }),
  /** Turn away the computer that asked to join as `name` (the one shown, `nodeId`): its request and the invite go. */
  workerDecline: (name: string, nodeId: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/decline`, { nodeId }),
  /** Revoke a worker, or decline a computer waiting to join as it. */
  workerRevoke: (name: string) => postJSON<{ ok: true }>(`/api/workers/${encodeURIComponent(name)}/revoke`, {}),
  /** On a computer becoming a worker: is it one, and of what. */
  /** Jobs on this computer itself (no worker needed): the setting, and what runs now. Changing it is the owner's. */
  buzz: () => getJSON<BuzzState>('/api/buzz'),
  setBuzz: (change: BuzzChange) => postJSON<BuzzState & { ok: true; results: BuzzResult[] }>('/api/buzz', change),
  retryBuzzRestart: (agent: string) => postJSON<BuzzState & { ok: true; results: BuzzResult[] }>('/api/buzz', { retry: agent }),
  localJobs: () => getJSON<LocalJobsState>('/api/local-jobs'),
  setLocalJobs: (patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number }) => postJSON<LocalJobsState>('/api/local-jobs', patch),
  /** A computer's "Takes jobs" switch: a worker by name, or a Claude cloud account (`cloud.<account>`). This computer's is setLocalJobs. */
  setTakesJobs: (name: string, on: boolean) => postJSON<{ ok?: true }>(`/api/workers/${encodeURIComponent(name)}/${name.startsWith(CLOUD_PREFIX) ? 'settings' : 'slots'}`, { takesJobs: on }),
  workerService: () => getJSON<WorkerServiceState>('/api/worker-service'),
  /** On a computer becoming a worker: join the primary a pasted join link names. */
  workerJoin: (link: string) => postJSON<WorkerServiceState & { ok: true; name: string; url: string }>('/api/worker-service/join', { link }),
}

export interface WorkerInviteResult {
  ok: true
  name: string
  expiresAt: number
  link: string
  command: string
  warnings: string[]
  /** This computer's version: the worker's install is pinned to it. Absent from an older computer. */
  version?: string
  /** The short code to type at the worker, this computer's address as the worker types it, and the certificate fingerprint to compare. */
  code: string
  address: string
  fingerprint: string
}

// Mirrors buzz/apply.ts: Buzz, the chat app, for the whole computer.
export interface BuzzAgentState {
  agent: string
  /** Why Buzz cannot be given to it, or null. */
  refusal: string | null
  wanted: boolean
  on: boolean
  partly: boolean
  steps: { token: boolean; mcp: 'ours' | 'other' | 'none'; flag: boolean }
  listening: boolean
  restartNeeded: boolean
  /** A restart for Buzz: waiting for the agent's turn to end, restarting, connecting, or failed. */
  restart: { phase: 'waiting' | 'restarting' | 'connecting' | 'failed'; error?: string } | null
}
export interface BuzzState {
  config: { agents: 'all' | string[] }
  /** The Buzz app is open and listening. */
  listener: boolean
  token: boolean
  /** The folder to add in Buzz (Settings → Plugins → Add), once Buzz is on for an agent. */
  plugin: { dir: string; shown: string } | null
  /** buzz://plugin-install link for this release; null on a build that is not a release. */
  addLink: string | null
  agents: BuzzAgentState[]
}
export interface BuzzResult { agent: string; on: boolean; changed: boolean; lines: string[]; restartNeeded: boolean; restarting?: boolean; skipped?: string }
export type BuzzChange = { mode: 'all' } | { mode: 'pick'; agents?: string[] } | { agent: string; on: boolean }

export interface LocalJobsState {
  isOwner: boolean
  /** The name jobs are handed to (`seeyourai job run --on <worker>`). */
  worker: string
  enabled: boolean
  /** The owner set on/off themselves (else the default: off, or on when this computer is trusted). */
  enabledByOwner: boolean
  /** Switched off in full: no jobs and no clones start here. And how many jobs still run. */
  off?: true
  stillRunning?: number
  /** Auto: local jobs start while the machine stays under these shares (10-95). */
  memoryPct: number
  cpuPct: number
  /** At most this many jobs at once (1-16; 16 when not set). */
  maxAtOnce: number
  /** Do jobs nobody placed run here (absent from an older computer)? */
  autoRoute?: boolean
  /** How many more could start now; null when the machine could not be read (then one at a time). */
  room: number | null
  /** Why a waiting job has not started, when that is so. */
  waiting?: string
  /** What its jobs cannot reach now. */
  unreachable?: Unreachable[]
  /** The owner marked this computer trusted: on by default, and agents may start jobs here. */
  trusted?: boolean
  /** The jobs running here now. */
  running: string[]
}

export interface WorkerServiceState {
  joined: { name: string; url: string } | null
  paused: boolean
  running: boolean
  currentJob: string | null
  lastError: string | null
  /** The last run ended in an error and the worker tries again at this time (ms). */
  retryAt?: number
  /** When the primary last answered a job poll (ms). */
  lastPollAt?: number | null
  /** The service runs but has heard nothing from its primary for minutes: it is not taking jobs. */
  stuck?: string
  /** The primary's owner's terminal on this computer: since when one is open. */
  terminal?: { setting: 'on' | 'off' | 'default'; since: number | null; /** It is the Steward's session (absent: a shell). */ open?: 'steward' }
  /** The visitor is the owner's signed-in session (joining needs it). */
  isOwner?: boolean
  /** This computer's old primary.json is no longer accepted. */
  legacyPrimary?: boolean
}

export interface WorkerInstanceInfo {
  version: string
  os: { platform: string; release: string; arch: string }
  cpuCores: number
  memory: { totalBytes: number; freeBytes: number }
  disk: { totalBytes: number; freeBytes: number } | null
  aiSetup?: AiSetup
  /** Its Claude accounts, by name; absent from an older worker. */
  claudeAccounts?: ClaudeAccountView[]
  /** What it can be asked beyond the first set of commands; absent from an older worker. */
  commands?: string[]
  /** Its "Keep Tailscale connected" (null: not decided yet); absent without Tailscale and from an older worker. */
  keepTailscale?: { setting: KeepTailscale | null }
  /** "Use the next one when one is out" is on there; absent from an older worker, which has no order. */
  claudeNext?: boolean
  harnesses: { claude: boolean; antigravity: boolean; grok: boolean; codex: boolean; ollama: boolean }
  agents: { name: string; status: string }[]
  uptimeSec: number
  collectedAt: number
  memoryAvailableBytes?: number
  load1?: number
  /** Its CPU in use as measured, 0 to 1; absent from an older worker. */
  cpuBusy?: number
  /** Someone is using that computer, since then (null: nobody, or it cannot tell; absent: an older worker, which knows no such limit). */
  inUse?: { since: number } | null
}

export interface WorkerCapacitySetting { auto: boolean; cap: number; memoryPct: number; cpuPct: number; minFreeDiskGb: number; /** The most while someone is using it, 0 = no such limit (absent from an older computer). */ inUseCap?: number }

/** Whether a terminal can be opened on a worker now, and if not, why (workers/terminal-door.ts). */
export type WorkerTerminalState = 'ok' | 'away' | 'old' | 'off' | 'untrusted'

export interface WorkerInstance {
  name: string
  /** The machine's Tailscale node id (owner sessions only). */
  nodeId?: string
  createdAt: number
  job: string | null
  /** How many jobs it runs at once, and how many it has open now (absent from an older computer: one at a time). */
  slots?: number
  busy?: number
  /** How it takes jobs: Auto by memory, CPU and free disk up to a cap, or a fixed number (absent from an older computer). */
  capacity?: WorkerCapacitySetting
  capacityText?: string
  /** Do jobs nobody placed go there (absent from an older computer)? */
  autoRoute?: boolean
  /** The owner switched it off for jobs, and how many still run there. */
  off?: true
  running?: number
  connected: boolean
  lastSeen: number | null
  /** What its jobs cannot reach now (absent: nothing known, or an older computer). */
  unreachable?: Unreachable[]
  /** Silent for minutes (owner sessions only): since when, what is stuck on it, and whether the tailnet lists it online. */
  away?: AwayFacts
  /** The owner's terminal there: since when one is open, and (owner sessions only) whether one can be opened and as which user. Absent from an older computer. */
  terminal?: { since: number | null; /** The open one is its Steward's session (absent: a shell). */ open?: 'steward'; state?: WorkerTerminalState; /** The same for its Steward's session. */ steward?: WorkerTerminalState; user?: string }
  info: WorkerInstanceInfo | null
  /** Its CPU and memory over the last 5 minutes (owner sessions only; absent when it was not heard from). */
  busyNow?: BusyNow
  /** Where its auto-update to this computer's release stands (absent from an older computer). */
  /** Whether the release it runs passed a tiny real job on that machine (absent from an older computer). */
  selfCheck?: { status: 'running' | 'passed' | 'failed'; text: string | null } | null
  autoUpdate?: { status: 'queued' | 'waiting' | 'done' | 'failed' | 'held'; target: string; at: number; text: string | null } | null
}

/** A worker's read-only health (workers/worker-inspect.ts WorkerInspect): redacted and capped by both computers. */
export interface WorkerInspectResult {
  version: string
  selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string; reason?: string }
  disk: { totalBytes: number; freeBytes: number } | null
  jobRunning: boolean
  paused: boolean
  uptimeSec: number
  agents: { name: string; status: string }[]
  log: string[]
  truncated?: true
  collectedAt: number
}

export interface WorkerManageCommand {
  id: string
  worker: string
  kind: 'info' | 'update' | 'restart' | 'agent' | 'resume' | 'inspect' | 'claude-account' | 'claude-accounts' | 'keep-tailscale'
  agent?: string
  action?: 'start' | 'stop'
  status: 'queued' | 'running' | 'done' | 'failed'
  createdAt: number
  startedAt?: number
  finishedAt?: number
  auditWriteFailed?: boolean
  result?: Record<string, unknown>
  error?: string
  /** Why an update failed, as the worker said it; absent from an older worker. */
  reason?: string
}

export interface WorkersResponse {
  isOwner?: boolean
  /** This computer's CPU and memory over the last 5 minutes (owner sessions only). */
  busyHere?: BusyNow
  /** Workers enrolled before join links, no longer accepted. */
  legacyWorkers?: number
  /** Do workers follow this computer's release on their own (install-wide; absent from an older computer)? */
  autoUpdate?: boolean
  workers: WorkerInstance[]
  /** The Claude cloud accounts as computers (absent from an older computer). */
  cloud?: CloudAccountRow[]
  /** Their file cannot be read: no `cloud` then. */
  cloudUnreadable?: true
  /** Owner only: entries of the file that are no account. */
  cloudUnusable?: string[]
  invites: { name: string; expiresAt: number }[]
  /** Owner only: computers on another person's Tailscale account waiting for the owner's approval to join (workers/worker-approvals.ts). */
  requests?: WorkerJoinRequest[]
}

/** A computer on another person's Tailscale account that presented a valid code and waits for the owner. */
export interface WorkerJoinRequest {
  /** The worker name of the invite it presented. */
  name: string
  /** Which machine asked (its stable tailnet id): sent back with Approve or Decline, so only the machine shown is decided on. */
  nodeId: string
  /** Its tailnet name, and the Tailscale login it is signed in to. */
  machine: string
  login: string
  requestedAt: number
}
