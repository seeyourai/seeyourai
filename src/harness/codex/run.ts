// One launch of a Codex bot (BOT_HARNESS=codex, harness/codex/program.ts). The watchdog loop is the
// same as for Claude Code (restart, backoff, crash alerts); only the launch differs, as for
// Antigravity and Grok Build (agy-watchdog.ts, whose wake loop this uses): the bot's folder gets
// its `.codex/` (notify command, channel servers, hooks, skills), none of the Claude Code launch
// guards run, and while it runs a small loop wakes it when messages wait and it is idle.

import { AGENT_INBOX, readPending } from '../shared/agent-inbox.ts'
import { filesUnder, harnessSkillFiles, linksNeeded } from '../shared/brain-files.ts'
import { type RunOnceOpts, runWakeLoop, START_LINE, WAKE_LINE, watchWake } from '../shared/wake.ts'
import { atRest, parseTurnState } from '../shared/turn-state.ts'
import { launchCommand, readOwnResponsibility } from '../../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../../cli/home.ts'
import { lstat, mkdir, readFile, realpath, symlink, unlink, writeFile } from 'node:fs/promises'
import { LinkedPathError, linkedPart, linkedSays } from '../../lib/core/linked-path.ts'
import { dirname, join } from 'node:path'
import type { BotContext } from '../../agents/index.ts'
import type { McpServerEntry } from '../../lib/core/mcp-toml.ts'
import { makeLogger, type Logger } from '../../lib/core/log.ts'
import { launcherOf } from '../../lib/core/assets.ts'
import { provisionWithin } from '../shared/assemble-instructions.ts'
import { codexDocRoom } from './doc-room.ts'
import { BRAIN_MCP_NAME, brainMcpEntry } from '../../lib/core/brain-mcp.ts'
import { harnessRulesBlocks } from '../../lib/bot/managed-rules.ts'
import { provisionTelegramEnv } from '../../commands/bot-folder.ts'
import { hookChannels, hookServerEnv } from '../shared/hook-telegram.ts'
import { hookInboxOf } from '../../lib/core/hook-inbox.ts'
import { capturePane, hasSession, tmuxAvailable } from '../../lib/system/tmux.ts'
import { shellQuote } from '../../lib/system/tmux-attach.ts'
import { exitLine, lastWords, launchFastExitsPath } from '../../session/index.ts'
import { noteRunning, providerStateDir } from '../../screen/session-notes.ts'
import { injectText, ownPane } from '../../screen/index.ts'
import { applyCodexEnv, CODEX_CHANNELS, CODEX_SCREEN_SAYS, CODEX_SKILLS_DIR, CODEX_STATE, codexInputBox, codexScreenOf, CODEX_CONFIG_FILE, CODEX_HOOKS_FILE, renderCodexFiles, type CodexScreen } from './program.ts'
import { type StaleDeps, stopStaleChannelServers } from '../../channels/launch.ts'
import { channel } from '../../channels/index.ts'

/** Make the links linksNeeded names, so codex finds CLAUDE.md instructions as AGENTS.md and `.claude/skills` as `.agents/skills`. */
async function provisionCodexLinks(botDir: string, log: Logger): Promise<void> {
  const has = async (n: string) => !!(await lstat(join(botDir, n)).catch(() => null))
  const claudeSkills = await lstat(join(botDir, '.claude', 'skills')).catch(() => null)
  const present = new Set<string>()
  for (const n of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.agents/skills']) if (await has(n)) present.add(n)
  for (const [link, target] of linksNeeded(n => present.has(n), claudeSkills?.isDirectory() ?? false)) {
    try {
      await mkdir(dirname(join(botDir, link)), { recursive: true })
      await symlink(target, join(botDir, link))
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') continue
      throw err
    }
    await log(link === 'AGENTS.md'
      ? 'codex: codex reads AGENTS.md, not CLAUDE.md, so AGENTS.md now links to it'
      : `codex: codex reads skills from .agents/skills, not .claude/skills, so it now links to ${target.replace(/^\.\.\//, '')}`)
  }
}

/** Write the bot's `.codex/` (notify command, channel servers, hooks, harness skills); returns the files that changed. */
export async function provisionCodexFolder(ctx: BotContext, log: Logger, o: { launcher?: string } = {}): Promise<string[]> {
  // Its mail hooks, its servers bound to this agent and its sandbox settings come from these two: without ours, a
  // start would run on whatever the link leads to.
  for (const rel of [CODEX_CONFIG_FILE, CODEX_HOOKS_FILE]) {
    const linked = linkedPart(ctx.botDir, rel)
    if (linked) throw new LinkedPathError(`${linkedSays(linked)}. Codex reads this agent's settings and hooks there, so it is not started without them`)
  }
  const launcher = o.launcher ?? launcherOf(ctx.harnessDir)
  // Codex filters stdio server environments. Bind each server to this bot even
  // when the Codex app server was started outside the watchdog.
  const env: Record<string, string> = {
    BOT_NAME: ctx.botName,
    BOT_DIR: ctx.botDir,
    BOT_MAIL_DIR: ctx.botMailDir,
    SEEYOURAI_HOME: ctx.seeyouraiHome,
    BOT_RESTRICTED: ctx.restricted ? '1' : '0',
    HISTORY_TO_REPO: ctx.childEnv.HISTORY_TO_REPO ?? 'off',
    BOT_WEB_PERMISSIONS: 'off',
  }
  for (const [name, value] of Object.entries(ctx.childEnv)) {
    if (name.startsWith('BOT_MAIL_') || name === 'SEEYOURAI_PORT' || name === 'SEEYOURAI_DATA_DIR' || name === 'NOTIFY_CMD' || name === 'TELEGRAM_ADMIN_CHAT_ID') {
      env[name] = value
    }
  }
  applyCodexEnv(env, ctx.stateDir)
  const servers: Record<string, McpServerEntry> = Object.fromEntries(hookChannels(CODEX_CHANNELS, ctx).map(name => {
    const spec = channel(name).spec(ctx.harnessDir)
    const command = spec.command === 'bun' ? Bun.which('bun', { PATH: ctx.childEnv.PATH }) ?? 'bun' : spec.command
    return [name, { ...spec, command, env: { ...env, ...hookServerEnv(name, ctx) } }]
  }))
  // The brain, outside the sandbox Codex may run commands in. A locked-down agent may not use it, so it gets none.
  if (!ctx.restricted) {
    servers[BRAIN_MCP_NAME] = brainMcpEntry({ launcher, env: {
      BOT_NAME: ctx.botName, SEEYOURAI_HOME: ctx.seeyouraiHome, BOT_RESTRICTED: '0',
      ...(ctx.childEnv.SEEYOURAI_PORT ? { SEEYOURAI_PORT: ctx.childEnv.SEEYOURAI_PORT } : {}),
    } })
  }
  const files: Record<string, string> = {
    ...renderCodexFiles({ launcher, botDir: ctx.botDir, servers }),
    ...(await harnessSkillFiles(ctx.harnessDir, CODEX_SKILLS_DIR)),
  }
  const changed: string[] = []
  const links = new Set<string>()
  for (const [rel, text] of Object.entries(files)) {
    const linked = linkedPart(ctx.botDir, rel)
    if (linked) {
      links.add(linked)
      continue
    }
    const path = join(ctx.botDir, rel)
    if ((await readFile(path, 'utf8').catch(() => null)) === text) continue
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    changed.push(rel)
  }
  const skillsDir = join(ctx.botDir, CODEX_SKILLS_DIR)
  // Deleted only in the folder's own place: through a link, even one that stays inside, the agent's own skills would go.
  const ownSkills = await realpath(skillsDir).then(async real => real === join(await realpath(ctx.botDir), CODEX_SKILLS_DIR), () => false)
  for (const rel of ownSkills ? await filesUnder(skillsDir) : []) {
    const full = `${CODEX_SKILLS_DIR}/${rel}`
    if (full in files || linkedPart(ctx.botDir, full)) continue
    await unlink(join(skillsDir, rel)).catch(() => {})
    changed.push(full)
  }
  for (const path of links) await log(`codex: ${linkedSays(path)}. Nothing was written there`)
  if (changed.length) await log(`codex: wrote ${changed.join(', ')}`)
  await provisionTelegramEnv(ctx)
  await provisionCodexLinks(ctx.botDir, log)
  const room = await codexDocRoom(ctx.botDir, ctx.childEnv.CODEX_HOME)
  if (room.note) await log(`codex: ${room.note}`)
  const wrote = await provisionWithin(ctx.botDir, room.bytes, line => log(`codex: ${line}`), await harnessRulesBlocks(ctx, log))
  if (wrote) changed.push(wrote)
  return changed
}

export const CODEX_WAKE_POLL_MS = 1_000

export interface CodexOnceOpts extends Omit<RunOnceOpts, 'staggerMs'> {
  now?: () => number
  /** Spawn the launch (default the real thing); the command is what would run. */
  spawn?: (cmd: string) => { exited: Promise<number> }
  /** Stopping stale channel servers before the launch: its process table and kill (default the
   *  real ones, but none when `spawn` is given and this is not); null = skip. */
  stale?: StaleDeps | null
}

export async function runCodexOnce(ctx: BotContext, log: Logger, fastExits = 0, o: CodexOnceOpts = {}): Promise<number> {
  await provisionCodexFolder(ctx, log)
  // Codex's app-server daemon starts the channel servers and outlives a session: one it kept
  // from an earlier launch with other settings would claim this agent's mail for no one.
  const hookInbox = hookInboxOf(ctx.childEnv)
  const stale = o.stale !== undefined ? o.stale : o.spawn ? null : {}
  if (hookInbox && stale) {
    await stopStaleChannelServers({ bot: ctx.botName, seeyouraiHome: ctx.seeyouraiHome, botMailDir: ctx.botMailDir, hookInbox }, log, stale)
  }
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})
  // Codex starts project MCP servers directly and does not use Claude's shared plugin cache.
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  await log(`launching (Codex, experimental): ${ctx.botCmd}  (cwd=${ctx.botDir})`)
  noteRunning(ctx)
  const now = o.now ?? Date.now
  const launchedAt = now()
  // A positional prompt opens a fresh session in the bot's cwd. With no prompt, Codex can open the command center.
  const launch = launchCommand(ctx.botCmd, { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), ...o.disclaim, selfRun: o.disclaim?.selfRun ?? SELF_RUN })
  if (launch.note) await log(launch.note)
  const cmd = `${launch.cmd} ${shellQuote(START_LINE)}`
  const child = o.spawn ? o.spawn(cmd) : Bun.spawn(['sh', '-c', cmd], { cwd: ctx.botDir, env: ctx.childEnv, stdio: ['inherit', 'inherit', 'inherit'] })
  let running = true
  void child.exited.then(() => {
    running = false
  })

  const fileLog = makeLogger(ctx.logFile)
  const inbox = join(ctx.stateDir, AGENT_INBOX)
  await mkdir(inbox, { recursive: true }).catch(() => {})
  const readState = () => readFile(join(ctx.stateDir, CODEX_STATE), 'utf8').catch(() => null)
  const pane = !o.wake && tmuxAvailable() ? await ownPane(ctx.tmuxSession, process.pid).catch(() => null) : null
  const wake = o.wake ?? (pane ? async (line: string) => {
    const result = await injectText(pane, line, providerStateDir(ctx.seeyouraiHome, ctx.botName), undefined, {
      inputBox: codexInputBox,
      canType: async () => {
        const state = parseTurnState(await readState())
        return running && !!state && state.at >= launchedAt && atRest(state, now())
      },
    })
    if (!result.ok) return false
  } : null)
  const woken = wake
    ? runWakeLoop({
        alive: () => running,
        now,
        readState,
        pending: async () => readPending(inbox).length,
        wake,
        sleep: o.sleep ?? (ms => new Promise(r => setTimeout(r, ms))),
        watch: changed => watchWake(ctx.stateDir, inbox, changed, CODEX_STATE),
        screen: o.paneNow ?? (() => pane ? capturePane(pane, { escapes: true }) : Promise.resolve(null)),
        tool: { name: 'codex', screenOf: codexScreenOf, says: k => CODEX_SCREEN_SAYS[k as CodexScreen] },
        readyToWake: screen => {
          if (!screen) return false
          const box = codexInputBox(screen)
          // The injector only submits a draft if it has a record of pasting it.
          return box.state === 'ready' || (box.state === 'draft' && box.text === WAKE_LINE)
        },
        launchedAt,
        startsWithPrompt: true,
        pollMs: o.pollMs ?? CODEX_WAKE_POLL_MS,
        log: fileLog,
      })
    : Promise.resolve(0)

  const exitCode = await child.exited
  await woken
  const screen = o.screen ?? (async () => (tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? capturePane(ctx.tmuxSession) : null))
  await log(exitLine(exitCode, lastWords(await screen().catch(() => null))))
  return exitCode
}
