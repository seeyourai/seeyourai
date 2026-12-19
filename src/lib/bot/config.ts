// Resolves a bot's full runtime context (BOT_DIR, SEEYOURAI_DIR, channel isolation,
// notify default, mail dir, PATH) from its declaration and the environment. It never
// changes process.env: what a child gets is in `childEnv`. The .env files are read with
// env-file.ts's plain KEY=VALUE parser, so nothing in them is expanded or run.

import { repairLegacyLink } from './agent-folder.ts'
import { mkdir, readdir } from 'node:fs/promises'
import { DATA_DIR_ENV, agentDataDir, ensureAgentDataDir } from './data-dir.ts'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { basename, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { expandTilde } from '../core/paths.ts'
import { parseEnvFile, type EnvRecord } from './env-file.ts'
import { historyEnabled } from './history.ts'
import { sessionOf } from './bot-roster.ts'
import { resolveOperator } from '../channels/operator.ts'
import { isRestrictedBot } from './restricted.ts'
import { showSuperprojectWorkingTree } from '../system/git.ts'
import { selfBinDirs, toolDirs } from '../system/tool-dirs.ts'
import { billingLaunchCmd } from './billing.ts'
import { memoryInboxLaunchCmd } from './memory-inbox.ts'
import { applyProviderEnv, dropLeakedProviderEnv, providerBotCmd, resolveProvider, type BotProvider } from './provider.ts'
import { HARNESS_KEY, harnessOf, launchCmdOf, type HarnessKind } from '../harness/harness.ts'
import { applyAgyEnv } from '../harness/antigravity.ts'
import { applyCodexEnv } from '../harness/codex.ts'
import { noTerminalQuestionLaunchCmd } from './no-terminal-question.ts'
import { contextWindowLaunchCmd } from './context-window.ts'
import { applyConnectorsEnv } from './claudeai-connectors.ts'
import { installDefaultsLaunchCmd, readInstallDefaults } from './install-defaults.ts'
import { loadGlobalConfig } from '../channels/operator.ts'
import { applyGrokEnv } from '../harness/grok.ts'
import { applyPiEnv } from '../harness/pi.ts'
import { applySdkEnv } from '../harness/sdk.ts'
import { AGENT_SESSION_ENV } from './agent-session.ts'

export const NOTIFY_CMD_INTERNAL_TELEGRAM = 'internal:telegram'

export interface BotContext {
  seeyouraiHome: string
  botDir: string
  harnessDir: string
  botName: string
  tmuxSession: string
  branch: string
  botCmd: string
  schedulesDir: string
  memoryDir: string
  stateDir: string
  logFile: string
  telegramStateDir: string
  telegramBotToken?: string
  telegramChatId?: string
  /** The OPERATOR/admin Telegram id — the sole destination for framework/status
   *  notifications. Harness-global (see src/lib/channels/operator.ts); undefined when no
   *  valid admin id is configured, in which case notify() fails loud. */
  operatorChatId?: string
  notifyCmd?: string
  botMailDir: string
  gitSync: string
  harnessAutoUpdate: string
  botEnvPath?: string
  /** Launched locked down (`--restricted` / a provisioning profile). See lib/bot/restricted.ts. */
  restricted: boolean
  /** Set when this bot runs on a non-Anthropic endpoint. See lib/bot/provider.ts. */
  provider?: BotProvider
  /** The agent tool in its session (BOT_HARNESS, lib/harness/harness.ts); absent = Claude Code. */
  harness?: HarnessKind
  /** Why its declared tool cannot be launched; the watchdog refuses to start it. */
  harnessError?: string
  /** BOT_CMD looks like another tool's than BOT_HARNESS: used as written, said in the log. */
  harnessWarning?: string
  raw: EnvRecord
  /** Environment prepared for spawning $BOT_CMD or other bot-scoped children. */
  childEnv: Record<string, string>
}

export interface ResolveOpts {
  /** Location of THIS running harness (assets, skills, version). */
  selfHarnessDir: string
  /** Path to bots/<name>.env — set by the dispatcher in multi-bot mode. */
  botEnvPath?: string
  /** A bot arg containing "/" was given directly as a path — BOT_DIR override. */
  botDirArg?: string
  botNameOverride?: string
  env?: NodeJS.ProcessEnv
}

async function readEnvFileIfExists(path: string): Promise<EnvRecord> {
  const file = Bun.file(path)
  if (!(await file.exists())) return {}
  return parseEnvFile(await file.text())
}

/** Where a bot's Telegram channel keeps its state: TELEGRAM_STATE_DIR in its .env, else
 *  `<PREFIX>_TELEGRAM_STATE_DIR` in `ambient`, else `<home>/channels/<bot>/telegram`. */
export function telegramStateDirOf(seeyouraiHome: string, botName: string, raw: Readonly<Record<string, string | undefined>>, ambient: Readonly<Record<string, string | undefined>> = {}): string {
  const set = raw.TELEGRAM_STATE_DIR || ambient[`${telegramKeyPrefix(botName)}_TELEGRAM_STATE_DIR`]
  return expandTilde(set || join(seeyouraiHome, 'channels', botName, 'telegram'))
}

function telegramKeyPrefix(botName: string): string {
  return botName
    .toUpperCase()
    .replace(/-/g, '_')
    .replace(/[^A-Z0-9_]/g, '')
}

const cloneDir = (home: string, name: string) => join(home, 'checkouts', name)

/** The folder of a declared bot: BOT_DIR, else its clone. Never the harness checkout. */
export function declaredBotDir(home: string, name: string, declared: EnvRecord): string {
  return expandTilde(declared.BOT_DIR || cloneDir(home, name))
}

/** Memory and schedule files in the folder where older versions ran a bot without
 *  BOT_DIR, other than the two templates those versions shipped there. */
export async function strayBotFiles(harnessDir: string): Promise<{ dir: string; files: string[] }> {
  const dir = (await showSuperprojectWorkingTree(harnessDir)) || harnessDir
  if (existsSync(join(dir, 'config', 'bot.env'))) return { dir, files: [] } // a bot that lives there on purpose
  const files: string[] = []
  for (const sub of ['memory', 'schedules']) {
    const names = await readdir(join(dir, sub)).catch(() => [])
    files.push(...names.filter(f => !f.startsWith('.')).map(f => `${sub}/${f}`))
  }
  return { dir, files: files.filter(f => f !== 'memory/MEMORY.md' && f !== 'schedules/example-heartbeat.md').sort() }
}

export async function resolveBotContext(opts: ResolveOpts): Promise<BotContext> {
  const ambient = opts.env ?? process.env
  const seeyouraiHome = expandTilde(ambient.SEEYOURAI_HOME || defaultHarnessHome())

  let declared: EnvRecord = {}
  let botEnvPath: string | undefined
  if (opts.botEnvPath) {
    declared = await readEnvFileIfExists(opts.botEnvPath)
    botEnvPath = opts.botEnvPath
  }

  // --- BOT_DIR ---------------------------------------------------------------
  // A declared bot without BOT_DIR lives in its clone. Never the harness checkout:
  // that would run, commit and push the program's own repo as the bot.
  const declaredName = botEnvPath && basename(botEnvPath, '.env')
  let botDir = opts.botDirArg || (declaredName && declaredBotDir(seeyouraiHome, declaredName, declared))
  if (!botDir) {
    const superproject = await showSuperprojectWorkingTree(opts.selfHarnessDir)
    botDir = superproject || opts.selfHarnessDir
  }
  botDir = expandTilde(botDir)

  // Standalone/direct fallback config: only when not driven by a central BOT_ENV.
  let standalone: EnvRecord = {}
  if (!opts.botEnvPath) {
    standalone = await readEnvFileIfExists(join(botDir, 'config', 'bot.env'))
  }

  const raw: EnvRecord = { ...standalone, ...declared }

  const harnessDir = opts.selfHarnessDir

  const botName = opts.botNameOverride || raw.BOT_NAME || 'bot'
  const tmuxSession = sessionOf(botName, raw)
  const branch = raw.BRANCH || 'main'
  const chosen = harnessOf(raw)
  const harness = chosen.harness.kind
  let harnessError = chosen.error
  const launch = launchCmdOf(raw, chosen.harness)
  let botCmd = launch.cmd

  // The install-wide defaults (lib/bot/install-defaults.ts) fill in what this agent's own launch command leaves out.
  if (harness === 'claude-code' && !(raw.BOT_PROVIDER ?? '').trim()) botCmd = installDefaultsLaunchCmd(botCmd, raw, readInstallDefaults(loadGlobalConfig(seeyouraiHome)))

  // --- Remote Control session name --------------------------------------------
  if (
    botCmd.includes('--remote-control') &&
    !botCmd.includes('--remote-control-session-name-prefix') &&
    !botCmd.includes(' -n ') &&
    !botCmd.includes(' --name ')
  ) {
    const machine = (await machineHostname()).toLowerCase().replace(/\.$/, '')
    const rcName = `${botName}-on-${machine}`
    botCmd = `${botCmd} --remote-control-session-name-prefix '${rcName}' -n '${rcName}'`
  }

  // A model provider is a Claude Code setting (lib/bot/provider.ts): another tool picks its own model.
  if (harness !== 'claude-code' && raw.BOT_PROVIDER) harnessError ??= `BOT_PROVIDER is for Claude Code agents; this one has ${HARNESS_KEY}=${raw[HARNESS_KEY]}`
  const provider = harness === 'claude-code' ? resolveProvider({ raw, ambient, seeyouraiHome, botName, botCmd }) : undefined
  if (provider) botCmd = providerBotCmd(provider, botCmd)
  // Billed to an API key (lib/bot/billing.ts): its settings are added here, BOT_CMD stays as written.
  else if (harness === 'claude-code') botCmd = memoryInboxLaunchCmd(billingLaunchCmd(botCmd, raw, seeyouraiHome, botName), raw, seeyouraiHome, botName)
  // The context window (lib/bot/context-window.ts): Claude Code only; another tool or a model provider ignores it.
  if (harness === 'claude-code' && !provider) botCmd = contextWindowLaunchCmd(botCmd, raw)
  // Questions go through the chat, never Claude Code's terminal question (lib/bot/no-terminal-question.ts).
  if (harness === 'claude-code') botCmd = noTerminalQuestionLaunchCmd(botCmd)

  const schedulesDir = join(botDir, 'schedules')
  const memoryDir = join(botDir, 'memory')
  const stateDir = join(botDir, '.watchdog')
  // A bot that is not cloned yet stays absent: a folder made here would look like
  // the clone, and the clone itself would then fail. So does one with no repo to
  // clone and no BOT_DIR, which would start in an empty folder instead of failing.
  const isClone = declared.BOT_REPO || (declaredName && botDir === cloneDir(seeyouraiHome, declaredName))
  // A move to agents/ that stopped half way: make its link first, so the next line does not make an empty folder in its place.
  repairLegacyLink(botDir)
  if (!isClone || existsSync(botDir)) {
    await mkdir(stateDir, { recursive: true })
    // The state dir ignores itself. Without this, a git brain with no .gitignore
    // commits its own log, which changes every minute, every minute.
    const stateIgnore = join(stateDir, '.gitignore')
    if (!(await Bun.file(stateIgnore).exists())) await Bun.write(stateIgnore, '*\n')
  }
  const logFile = raw.LOG_FILE || join(stateDir, 'harness.log')

  // --- Channel isolation: Telegram --------------------------------------------
  const tgKey = telegramKeyPrefix(botName)
  const telegramStateDir = telegramStateDirOf(seeyouraiHome, botName, raw, ambient)
  await mkdir(telegramStateDir, { recursive: true })

  let telegramBotToken: string | undefined
  let telegramChatId: string | undefined
  // The saved BOT_CMD: a provider bot's launch drops Telegram, and its alerts still use the token.
  if ((raw.BOT_CMD || '').includes('telegram')) {
    telegramBotToken = raw.TELEGRAM_BOT_TOKEN || ambient[`${tgKey}_TELEGRAM_BOT_TOKEN`] || undefined
    telegramChatId = raw.TELEGRAM_CHAT_ID || ambient[`${tgKey}_TELEGRAM_CHAT_ID`] || undefined
  }

  // --- Operator channel + framework notifications -----------------------------
  // Framework alerts go ONLY to the operator (src/lib/channels/operator.ts), kept apart from the
  // agent's telegram plugin so the two can never cross. Undefined: notify() fails loud
  // rather than leak to any other chat.
  const operatorChatId = resolveOperator(raw, seeyouraiHome).chatId
  // A bot with a token uses the built-in Telegram sender, even with no operator id: notify()
  // then logs that misconfiguration. An explicit external NOTIFY_CMD still wins.
  let notifyCmd = raw.NOTIFY_CMD
  if (!notifyCmd && telegramBotToken) {
    notifyCmd = NOTIFY_CMD_INTERNAL_TELEGRAM
  }

  // --- mail ----------------------------------------------------------------
  const botMailDir = expandTilde(raw.BOT_MAIL_DIR || join(seeyouraiHome, 'mail'))
  await mkdir(join(botMailDir, botName, 'inbox'), { recursive: true }).catch(() => {})

  const gitSync = raw.GIT_SYNC || 'auto'
  const harnessAutoUpdate = raw.SEEYOURAI_AUTO_UPDATE || 'off'

  // --- PATH ---------------------------------------------------------------------
  const extraPath = raw.EXTRA_PATH
  const childEnv: Record<string, string> = { ...cleanEnv(ambient) }
  if (provider) applyProviderEnv(childEnv, provider, { tmuxSession, harnessDir, logFile })
  else dropLeakedProviderEnv(childEnv)
  delete (childEnv as any).TELEGRAM_BOT_TOKEN
  delete (childEnv as any).TELEGRAM_STATE_DIR
  delete (childEnv as any).TELEGRAM_CHAT_ID
  delete (childEnv as any).TELEGRAM_ADMIN_CHAT_ID
  childEnv.TELEGRAM_STATE_DIR = telegramStateDir
  // Only a launch that loads the channel gets the token. A provider (local-model) launch loads it too,
  // but its channel reads the token from $TELEGRAM_STATE_DIR/.env, so it is left out of that env.
  if (botCmd.includes('telegram') && !provider) {
    if (telegramBotToken) childEnv.TELEGRAM_BOT_TOKEN = telegramBotToken
    if (telegramChatId) childEnv.TELEGRAM_CHAT_ID = telegramChatId
  }
  // So a spawned channel (mail) can send its own alerts to the same operator.
  if (operatorChatId) childEnv.TELEGRAM_ADMIN_CHAT_ID = operatorChatId
  if (notifyCmd) childEnv.NOTIFY_CMD = notifyCmd
  for (const [name, value] of Object.entries(raw)) {
    if (name.startsWith('BOT_MAIL_')) childEnv[name] = value
  }
  childEnv.BOT_MAIL_DIR = botMailDir
  // The note picker's settings (lib/bot/note-picker.ts; NOTE_PICKER=off|log|show): the web channel reads them. The key itself is never here, only the file's path.
  for (const name of ['NOTE_PICKER', 'NOTE_PICKER_VIA', 'NOTE_PICKER_MODEL', 'NOTE_PICKER_KEY_FILE', 'NOTE_PICKER_WORKSPACE', 'NOTE_PICKER_MONTHLY_USD', 'NOTE_PICKER_DAILY_CALLS',
    'NOTE_PICKER_OLLAMA_URL', 'NOTE_PICKER_OLLAMA_MODEL', 'NOTE_PICKER_OLLAMA_CONTEXT', 'NOTE_PICKER_OLLAMA_KEEP_ALIVE']) {
    if (raw[name] !== undefined) childEnv[name] = raw[name]
  }
  // Which tool runs the session, so the picker uses Claude Code's login only where Claude Code runs (BOT_PROVIDER says the rest).
  if (raw.NOTE_PICKER !== undefined) childEnv.NOTE_PICKER_AGENT_TOOL = harness
  else delete childEnv.NOTE_PICKER_AGENT_TOOL
  childEnv.BOT_NAME = botName
  // Marks the agent's own session: its channel servers and session-start hooks run only where this names the agent (agent-session.ts).
  childEnv[AGENT_SESSION_ENV] = botName
  childEnv.PATH = botPath(ambient.PATH, extraPath, selfBinDirs(seeyouraiHome))
  childEnv.BOT_DIR = botDir
  childEnv.SEEYOURAI_HOME = seeyouraiHome
  // Working files (screenshots, downloads, probe output) go here, not in the brain. Made on every launch.
  childEnv[DATA_DIR_ENV] = ensureAgentDataDir(seeyouraiHome, botName)
  // Always set, both ways: the channel servers inherit this env, and an inherited
  // value must never describe some other bot.
  const restricted = isRestrictedBot(raw, botCmd)
  childEnv.BOT_RESTRICTED = restricted ? '1' : '0'
  // The channels write the bot's conversations into its repo (docs/SYNC.md). Both ways, like the above.
  childEnv.HISTORY_TO_REPO = historyEnabled(raw) ? 'on' : 'off'
  // claude.ai connectors off (lib/bot/claudeai-connectors.ts): Claude Code only.
  if (harness === 'claude-code') applyConnectorsEnv(childEnv, raw)
  if (harness === 'antigravity') applyAgyEnv(childEnv, stateDir)
  if (harness === 'grok') applyGrokEnv(childEnv, stateDir)
  if (harness === 'codex') applyCodexEnv(childEnv, stateDir)
  if (harness === 'pi') applyPiEnv(childEnv, stateDir)
  if (harness === 'claude-agent-sdk') applySdkEnv(childEnv, stateDir)

  return {
    seeyouraiHome,
    botDir,
    harnessDir,
    botName,
    tmuxSession,
    branch,
    botCmd,
    schedulesDir,
    memoryDir,
    stateDir,
    logFile,
    telegramStateDir,
    telegramBotToken,
    telegramChatId,
    operatorChatId,
    notifyCmd,
    botMailDir,
    gitSync,
    harnessAutoUpdate,
    botEnvPath,
    restricted,
    ...(provider ? { provider } : {}),
    ...(harness !== 'claude-code' ? { harness } : {}),
    ...(harnessError ? { harnessError } : {}),
    ...(launch.warning ? { harnessWarning: launch.warning } : {}),
    raw,
    childEnv,
  }
}

/** The PATH a bot's claude runs with: the folders `seeyourai` itself is in (`ownDirs`, see
 *  selfBinDirs) so a bot can run `seeyourai ...` whatever its shell profile does, then the
 *  usual places of claude, bun, Homebrew's and Linuxbrew's tools (toolDirs). Each directory once, so that a PATH made from one of
 *  these again does not grow. */
export function botPath(ambientPath: string | undefined, extraPath?: string, ownDirs: readonly string[] = []): string {
  const dirs = [...(extraPath ? [extraPath] : []), ...ownDirs, ...toolDirs(), ambientPath || ''].join(':').split(':')
  return dirs.filter((d, i) => d && dirs.indexOf(d) === i).join(':')
}

/** What a bot's tmux session must be told. A running tmux server gives a new session
 *  its own environment, not the caller's, so anything left out here falls back to a
 *  default: without SEEYOURAI_HOME, to another home's folder and mailbox; without
 *  SEEYOURAI_PORT, the bot's channel servers and alerts would call the dashboard on 4300. */
export function watchdogEnv(
  ctx: Pick<BotContext, 'seeyouraiHome' | 'botDir' | 'botName' | 'botEnvPath'>,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  return {
    SEEYOURAI_HOME: resolve(ctx.seeyouraiHome),
    [DATA_DIR_ENV]: agentDataDir(resolve(ctx.seeyouraiHome), ctx.botName),
    ...(env.SEEYOURAI_PORT ? { SEEYOURAI_PORT: env.SEEYOURAI_PORT } : {}),
    BOT_DIR: ctx.botDir,
    BOT_NAME: ctx.botName,
    ...(ctx.botEnvPath ? { BOT_ENV: resolve(ctx.botEnvPath) } : {}),
  }
}

function cleanEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined) out[k] = v
  }
  return out
}

export async function machineHostname(): Promise<string> {
  const { execCapture } = await import('../system/proc.ts')
  const scutil = await execCapture(['scutil', '--get', 'LocalHostName'])
  if (scutil.code === 0 && scutil.stdout) return scutil.stdout
  const hn = await execCapture(['hostname', '-s'])
  return hn.code === 0 ? hn.stdout : 'localhost'
}

/** Should this bot's brain be git-synced? */
export async function botIsGit(botDir: string, gitSync: string): Promise<boolean> {
  if (gitSync === 'off') return false
  const { isInsideWorkTree } = await import('../system/git.ts')
  return isInsideWorkTree(botDir)
}
