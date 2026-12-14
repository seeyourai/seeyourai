// What a bot is doing right now, observed: its session, its screen, its channel
// processes, its log. The verdict is lib/bot/bot-readiness.ts.

import { sleepStateOf } from '../lib/bot/sleep-state.ts'
import { join } from 'node:path'
import { classify, classifyOtherTool, logSince, usageLimitReadiness, type Observed, type Readiness } from '../lib/bot/bot-readiness.ts'
import { alertClock, authWatchEnabled } from '../lib/claude/auth-health.ts'
import { readAuthState } from './auth-health-check.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { AGY_SCREEN_SAYS, agyScreenOf } from '../lib/harness/antigravity.ts'
import { CODEX_SCREEN_SAYS, codexScreenOf } from '../lib/harness/codex.ts'
import { GROK_SCREEN_SAYS, grokScreenOf } from '../lib/harness/grok.ts'
import { botPath } from '../lib/bot/config.ts'
import { botSubtreePids, declaredChannels, resolveChannelStates, withMcpProcesses, type ChannelState, type DeclaredChannel } from '../lib/channels/channel-status.ts'
import { readProcTable } from '../lib/system/proc.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { tailFile } from '../lib/core/log.ts'
import { sleep as realSleep } from '../lib/system/proc.ts'
import { capturePane, hasSession, serverPath, sessionCreated } from '../lib/system/tmux.ts'
import type { DeclaredBot } from './bot-lifecycle.ts'
import { sdkReadiness } from '../lib/harness/sdk-ready.ts'
import { parseSdkStatus, SDK_GENERATION, SDK_STATUS, sdkStatusCurrent, type SdkStatus } from '../lib/harness/sdk.ts'
import { readFileSync } from 'node:fs'

export interface ReadyDeps {
  hasSession?: typeof hasSession
  sessionCreated?: typeof sessionCreated
  capture?: (session: string) => Promise<string | null>
  channels?: (bot: DeclaredBot) => Promise<Pick<ChannelState, 'name' | 'health'>[]>
  which?: (bin: string, path: string) => string | null
  /** The PATH the watchdog would be started with. */
  path?: () => Promise<string | null>
  /** A service starts it, with a PATH that is not known here. */
  service?: boolean
  now?: () => number
  /** A Claude Agent SDK agent's status snapshot and launch number (default: its .watchdog files). */
  sdkStatus?: (dir: string) => { status: SdkStatus | undefined; generation: number | null }
}

const readText = (f: string): string | null => {
  try {
    return readFileSync(f, 'utf8')
  } catch {
    return null
  }
}

function sdkStatusOf(dir: string): { status: SdkStatus | undefined; generation: number | null } {
  const g = Number((readText(join(dir, '.watchdog', SDK_GENERATION)) ?? '').trim())
  return { status: parseSdkStatus(readText(join(dir, '.watchdog', SDK_STATUS))), generation: Number.isFinite(g) && g > 0 ? g : null }
}

/** Words a shell runs itself, or that only run another command. */
const SHELL_WORDS = new Set(['.', ':', '!', 'alias', 'bash', 'builtin', 'case', 'cd', 'command', 'env', 'eval', 'exec', 'export', 'false', 'for', 'function', 'if', 'local', 'nohup', 'printf', 'read', 'readonly', 'set', 'sh', 'shift', 'source', 'test', 'time', 'trap', 'true', 'type', 'ulimit', 'umask', 'unset', 'until', 'wait', 'while', 'zsh'])

/** The program a launch command starts, past any `KEY=value` in front of it; null = more shell than can be read here. */
export function launchedBinary(botCmd: string): string | null {
  const bare = botCmd.replace(/'[^']*'|"(?:[^"\\$`]|\\.)*"|\\./g, '')
  if (/[;&|<>()`\n]|\$\(/.test(bare) || /`|\$\(/.test(botCmd)) return null
  const words = botCmd.trim().split(/\s+/).filter(Boolean)
  while (words[0] && /^[A-Za-z_]\w*=/.test(words[0])) {
    // Its own PATH, or a value with a space in it: not read further.
    if (/^PATH=/.test(words[0]) || (words[0].match(/['"]/g) ?? []).length % 2) return null
    words.shift()
  }
  if (words[0] === 'exec') words.shift()
  const t = words[0]
  return t && /^[\w./~+-]+$/.test(t) && !SHELL_WORDS.has(t) ? t : null
}

/** What has to be running for messages to reach it. On a model provider the web
 *  server is an ordinary MCP server, not a channel of BOT_CMD. */
export function expectedChannels(bot: DeclaredBot): DeclaredChannel[] {
  const out = declaredChannels(bot.botCmd)
  if (bot.raw.BOT_PROVIDER && bot.raw.BOT_PROVIDER !== 'claude') {
    return withMcpProcesses([...out.filter(c => c.kind !== 'plugin' && c.name !== 'web'), { spec: 'server:web', kind: 'server', name: 'web', marker: '/channels/web/server.ts' }], bot.dir)
  }
  return withMcpProcesses(out, bot.dir)
}

export const INSTALL_CLAUDE = 'curl -fsSL https://claude.ai/install.sh | bash'

/** The program a bot would be launched with, when it certainly is not there. */
export async function missingProgram(
  botCmd: string, extraPath?: string, deps: Pick<ReadyDeps, 'which' | 'path'> = {},
  /** Its folder, where a relative program is; and whether a service starts it, with a PATH of its own. */
  o: { dir?: string; service?: boolean } = {},
): Promise<string | null> {
  const bin = launchedBinary(botCmd)
  if (!bin) return null
  const relative = bin.includes('/') && !/^[/~]/.test(bin)
  if (relative && !o.dir) return null
  const server = await (deps.path ?? serverPath)()
  if (server === null && o.service && !bin.includes('/')) return null
  const which = deps.which ?? ((b, path) => (b.includes('/') ? Bun.which(expandTilde(b)) : Bun.which(b, { PATH: path })))
  return which(relative ? join(o.dir!, bin) : bin, botPath(server ?? process.env.PATH, extraPath)) === null ? bin : null
}

export const missingProgramSays = (bin: string): string =>
  `'${bin}' is not installed, or not where agents look for it, so an agent could not run. Install Claude Code first:  ${INSTALL_CLAUDE}`

async function observedChannels(bot: DeclaredBot): Promise<ChannelState[]> {
  const rows = await readProcTable()
  return resolveChannelStates(await botSubtreePids(bot.session, rows), expectedChannels(bot), rows)
}

/** What an asleep agent's page says. */
export const SLEEPING_SAYS = 'Asleep: idle, so its session was stopped to save memory. A web message, mail, a schedule, opening its terminal or Wake starts it again.'

export interface BotNow extends Readiness {
  session: string
  ageSec: number | null
  channels: Pick<ChannelState, 'name' | 'health'>[]
}

export async function botNow(bot: DeclaredBot, deps: ReadyDeps = {}): Promise<BotNow> {
  if (harnessOf(bot.raw).harness.kind === 'claude-agent-sdk') {
    // Its runner is part of seeyourai and BOT_CMD is not run: no program to look for, no pane to read.
    const up = await (deps.hasSession ?? hasSession)(bot.session)
    const created = up ? await (deps.sessionCreated ?? sessionCreated)(bot.session) : null
    const createdMs = created ? Date.parse(created) : null
    const now = (deps.now ?? Date.now)()
    const ageSec = createdMs === null ? null : Math.max(0, Math.round((now - createdMs) / 1000))
    const { status, generation } = (deps.sdkStatus ?? sdkStatusOf)(bot.dir)
    return {
      ...sdkReadiness({ bot: bot.name, sessionUp: up, status, generation, now }),
      session: bot.session,
      ageSec,
      // Only from a status of this launch with a live heartbeat: an old one would say "connected" for a runner that is gone.
      channels: Object.entries(sdkStatusCurrent(status, generation, now) ? status.channels : {}).map(([name, st]) => ({ name, health: st === 'connected' ? 'connected' as const : 'not-connected' as const })),
    }
  }
  const missing = await missingProgram(bot.botCmd, bot.raw.EXTRA_PATH, deps, { dir: bot.dir, service: deps.service })
  const up = await (deps.hasSession ?? hasSession)(bot.session)
  const created = up ? await (deps.sessionCreated ?? sessionCreated)(bot.session) : null
  const createdMs = created ? Date.parse(created) : null
  const now = (deps.now ?? Date.now)()
  const ageSec = createdMs === null ? null : Math.max(0, Math.round((now - createdMs) / 1000))
  const tool = harnessOf(bot.raw).harness
  if (tool.kind !== 'claude-code') {
    const log = up ? logSince(tailFile(bot.raw.LOG_FILE ? expandTilde(bot.raw.LOG_FILE) : join(bot.dir, '.watchdog', 'harness.log')), createdMs) : ''
    const pane = up && (tool.kind === 'antigravity' || tool.kind === 'grok' || tool.kind === 'codex') ? await (deps.capture ?? (s => capturePane(s)))(bot.session) : null
    const shown = tool.kind === 'grok' ? grokScreenOf(pane) : tool.kind === 'codex' ? codexScreenOf(pane) : tool.kind === 'antigravity' ? agyScreenOf(pane) : null
    const ownScreen = shown ? {
      kind: shown === 'trust' || shown === 'login' ? shown : shown === 'terms' ? 'first-run' : 'prompt',
      says: tool.kind === 'grok' ? GROK_SCREEN_SAYS[shown as keyof typeof GROK_SCREEN_SAYS]
        : tool.kind === 'codex' ? CODEX_SCREEN_SAYS[shown as keyof typeof CODEX_SCREEN_SAYS]
          : AGY_SCREEN_SAYS[shown as keyof typeof AGY_SCREEN_SAYS],
    } as const : null
    return { ...classifyOtherTool({ bot: bot.name, sessionUp: up, ...(missing ? { missingBinary: missing } : {}), log, label: tool.label, ownScreen }), session: bot.session, ageSec, channels: [] }
  }
  const auth = up && authWatchEnabled(bot.raw) ? await readAuthState({ stateDir: join(bot.dir, '.watchdog') }) : null
  const limit = auth?.usageLimit
  const limited = limit && limit.key === auth?.outage?.key && auth.outage.kind === 'rate_limit'
    && (!limit.resetsAt || Date.parse(limit.resetsAt) > now) ? usageLimitReadiness(limit.resetsAt, alertClock(bot.raw)) : null
  // Put to sleep when idle (idle-sleep.ts): the session waits, with no agent in it, and that is fine.
  const sleep = up ? sleepStateOf(bot.dir) : 'awake'
  if (sleep === 'asleep' || sleep === 'sleeping') {
    return { ...(limited ?? { state: 'asleep', detail: SLEEPING_SAYS }), session: bot.session, ageSec, channels: [] }
  }
  if (sleep === 'waking') return { state: 'starting', detail: 'Waking up.', session: bot.session, ageSec, channels: [] }
  const channels = up ? await (deps.channels ?? observedChannels)(bot) : expectedChannels(bot).map(c => ({ name: c.name, health: 'not-connected' as const }))
  const o: Observed = {
    bot: bot.name,
    sessionUp: up,
    ageSec,
    ...(missing ? { missingBinary: missing } : {}),
    pane: up ? await (deps.capture ?? (s => capturePane(s, { escapes: true })))(bot.session) : null,
    channels,
    log: up ? logSince(tailFile(bot.raw.LOG_FILE ? expandTilde(bot.raw.LOG_FILE) : join(bot.dir, '.watchdog', 'harness.log')), createdMs) : '',
  }
  const readiness = classify(o)
  const verdict = limited && (readiness.state === 'ready' || readiness.state === 'starting' || readiness.stuck === 'channels' || readiness.stuck === 'slow') ? limited : readiness
  return { ...verdict, session: bot.session, ageSec, channels: channels.map(c => ({ name: c.name, health: c.health })) }
}

/** Poll until it is ready, stuck or stopped, or the time is up. */
export async function waitUntilReady(
  bot: DeclaredBot,
  o: { timeoutMs?: number; pollMs?: number; onChange?: (now: BotNow) => void; deps?: ReadyDeps; sleep?: (ms: number) => Promise<void> } = {},
): Promise<BotNow> {
  const sleep = o.sleep ?? realSleep
  const poll = o.pollMs ?? 1000
  let last = ''
  let verdicts = 0
  for (let waited = 0; ; waited += poll) {
    const now = await botNow(bot, o.deps)
    if (now.detail !== last) o.onChange?.(now)
    // A screen is redrawn while it is read: believe "stuck" and "ready" the second time.
    verdicts = now.state === 'starting' ? 0 : now.detail === last ? verdicts + 1 : 1
    last = now.detail
    if (verdicts >= 2) return now
    if (waited >= (o.timeoutMs ?? 180_000)) return now
    await sleep(poll)
  }
}
