// One launch of a Grok Build bot (BOT_HARNESS=grok, lib/harness/grok.ts). The watchdog loop is the
// same as for Claude Code (restart, backoff, crash alerts); only the launch differs, exactly as for
// Antigravity (agy-watchdog.ts, whose wake loop this uses): the bot's folder gets its `.grok/`
// (channel servers, plugins to keep off, hooks, skills), none of the Claude Code launch guards run,
// and while it runs a small loop wakes it when messages wait and it is idle.
//
// What is different is the safety check. grok imports Claude Code's setup unless told not to, the
// Telegram plugin included (lib/harness/grok.ts). So before each launch `grok inspect --json`
// is read with the launch's own environment, and a launch that would start anything but the bot's
// own servers is refused: the bot does not start, and the log says what grok would have started.

import { launchCommand, readOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../cli/context.ts'
import { answerGrantedTrust } from './bot-screen.ts'
import { lstat, mkdir, readFile, realpath, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import { makeLogger, type Logger } from '../lib/core/log.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { channelServerSpec } from '../lib/channels/channel-setup.ts'
import { provisionAssembledInstructions } from '../lib/harness/assemble-instructions.ts'
import { harnessRulesBlocks } from '../lib/bot/managed-rules.ts'
import { provisionTelegramEnv } from './bot-folder.ts'
import { hookChannels, hookServerEntry, hookTelegramOn } from '../lib/harness/hook-telegram.ts'
import { awaitLaunchSlot } from '../lib/channels/launch-gate.ts'
import { capturePane, hasSession, sendEnter, sendKeysLiteral, tmuxAvailable } from '../lib/system/tmux.ts'
import { exitLine, lastWords } from '../lib/bot/last-exit.ts'
import { noteRunning } from '../lib/bot/provider.ts'
import { launchFastExitsPath } from './notify.ts'
import { readPending } from './agy-hook.ts'
import { filesUnder, harnessSkillFiles, runWakeLoop, watchWake, type AgyOnceOpts } from './agy-watchdog.ts'
import { AGENT_INBOX, agyLinksNeeded } from '../lib/harness/antigravity.ts'
import {
  GROK_CHANNELS, GROK_SCREEN_SAYS, GROK_SKILLS_DIR, GROK_STATE, grokLaunchCmd, grokScreenOf, pluginsToDisable, mcpJsonToBlock, renderGrokFiles, unexpectedExtensions,
  type GrokScreen,
} from '../lib/harness/grok.ts'

/** The Claude Code and grok plugins found in the owner's home, by id: what grok could follow into. */
export async function pluginIdsIn(home: string): Promise<{ enabledPlugins: string[]; installed: string[]; grokEnabled: string[] }> {
  const json = async (path: string): Promise<any> => JSON.parse(await readFile(path, 'utf8')) as unknown
  const keys = (v: unknown): string[] => (v && typeof v === 'object' ? Object.keys(v) : [])
  const enabledPlugins: string[] = []
  for (const f of ['settings.json', 'settings.local.json']) enabledPlugins.push(...keys((await json(join(home, '.claude', f)).catch(() => null))?.enabledPlugins))
  const installed = keys((await json(join(home, '.claude', 'plugins', 'installed_plugins.json')).catch(() => null))?.plugins)
  let grokEnabled: string[] = []
  try {
    const t = Bun.TOML.parse(await readFile(join(home, '.grok', 'config.toml'), 'utf8')) as { plugins?: { enabled?: unknown } }
    if (Array.isArray(t.plugins?.enabled)) grokEnabled = t.plugins.enabled.filter((x): x is string => typeof x === 'string')
  } catch {
    // no config, or not readable: nothing named there
  }
  return { enabledPlugins, installed, grokEnabled }
}

/** The link `.agents/skills` → `.claude/skills` a bot made before `.agents/skills` needs: grok reads `.agents/skills` natively, `.claude/skills` only through its Claude cell, which is off. CLAUDE.md itself is still read. */
async function provisionGrokLinks(botDir: string, log: Logger): Promise<void> {
  const has = async (n: string) => !!(await lstat(join(botDir, n)).catch(() => null))
  const claudeSkills = await lstat(join(botDir, '.claude', 'skills')).catch(() => null)
  const present = new Set<string>()
  for (const n of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.agents/skills']) if (await has(n)) present.add(n)
  for (const [link, target] of agyLinksNeeded(n => present.has(n), claudeSkills?.isDirectory() ?? false)) {
    if (link !== '.agents/skills') continue
    try {
      await mkdir(dirname(join(botDir, link)), { recursive: true })
      await symlink(target, join(botDir, link))
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') continue
      throw err
    }
    await log(`grok: Grok Build reads skills from .agents/skills, not .claude/skills (its Claude import is off), so it now links to ${target.replace(/^\.\.\//, '')}`)
  }
}

/** Write the bot's `.grok/` (channel servers, disabled plugins, hooks, harness skills); returns the files that changed. */
export async function provisionGrokFolder(ctx: BotContext, log: Logger, o: { launcher?: string; home?: string } = {}): Promise<string[]> {
  await provisionTelegramEnv(ctx)
  const launcher = o.launcher ?? launcherOf(ctx.harnessDir)
  const servers = Object.fromEntries(hookChannels(GROK_CHANNELS, ctx).map(name => [name, hookServerEntry(name, ctx, channelServerSpec(name, ctx.harnessDir))]))
  const disabledPlugins = pluginsToDisable(await pluginIdsIn(o.home ?? ctx.childEnv.HOME ?? process.env.HOME ?? ''))
  const files: Record<string, string> = {
    ...renderGrokFiles({ launcher, botDir: ctx.botDir, servers, disabledPlugins, blocked: mcpJsonToBlock(await readFile(join(ctx.botDir, '.mcp.json'), 'utf8').catch(() => null)) }),
    ...(await harnessSkillFiles(ctx.harnessDir, GROK_SKILLS_DIR)),
  }
  const changed: string[] = []
  for (const [rel, text] of Object.entries(files)) {
    const path = join(ctx.botDir, rel)
    if ((await readFile(path, 'utf8').catch(() => null)) === text) continue
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    changed.push(rel)
  }
  // A skill file the harness no longer has: the folder is ours, so it goes.
  const skillsDir = join(ctx.botDir, GROK_SKILLS_DIR)
  for (const rel of await filesUnder(skillsDir)) {
    const full = `${GROK_SKILLS_DIR}/${rel}`
    if (full in files) continue
    await unlink(join(skillsDir, rel)).catch(() => {})
    changed.push(full)
  }
  if (changed.length) await log(`grok: wrote ${changed.join(', ')}`)
  await provisionGrokLinks(ctx.botDir, log)
  const wrote = await provisionAssembledInstructions(ctx.botDir, 'agents-imports-only', line => log(`grok: ${line}`), await harnessRulesBlocks(ctx, log))
  if (wrote) changed.push(wrote)
  return changed
}

/** `grok inspect --json` with the launch's own environment, in the bot's folder; null when it could not be read. It starts no server. */
export async function inspectGrok(ctx: BotContext, timeoutMs = 30_000): Promise<unknown | null> {
  const program = ctx.botCmd.trim().split(/\s+/)[0] || 'grok'
  try {
    const proc = Bun.spawn([program, 'inspect', '--json'], { cwd: ctx.botDir, env: ctx.childEnv, stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const timer = setTimeout(() => proc.kill(), timeoutMs)
    const text = await new Response(proc.stdout).text()
    clearTimeout(timer)
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export interface GrokOnceOpts extends AgyOnceOpts {
  /** grok's own view of what it would load (default `grok inspect --json`). */
  inspect?: () => Promise<unknown | null>
  /** The owner's home, where plugins are looked for (default the bot's HOME). */
  home?: string
  /** Spawn the launch (default the real thing); the command is what would run. */
  spawn?: (cmd: string) => { exited: Promise<number> }
}

export async function runGrokOnce(ctx: BotContext, log: Logger, fastExits = 0, o: GrokOnceOpts = {}): Promise<number> {
  await provisionGrokFolder(ctx, log, { home: o.home })
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})

  // The check that keeps it off somebody else's Telegram: refuse a launch that would start more than our own.
  const seen = await (o.inspect ?? (() => inspectGrok(ctx)))()
  if (seen === null) {
    await log('grok: could not read `grok inspect --json`; launching on the environment and project file alone')
  } else {
    const extra = unexpectedExtensions(seen, await realpath(ctx.botDir).catch(() => ctx.botDir), { telegram: hookTelegramOn(ctx) })
    if (extra.length) {
      await log(`grok: NOT launched: it would start ${extra.join(', ')}, which are not this agent's own (an MCP server or plugin from the Claude Code setup or ~/.grok). Remove or disable them (grok mcp list, grok plugin list), then restart the agent`)
      return 78
    }
  }

  await awaitLaunchSlot(ctx.seeyouraiHome, log, o.staggerMs)
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  const plain = grokLaunchCmd(ctx.botCmd, ctx.stateDir)
  const launch = launchCommand(ctx.botCmd, { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), ...o.disclaim, selfRun: o.disclaim?.selfRun ?? SELF_RUN })
  const cmd = launch.cmd === ctx.botCmd ? plain : grokLaunchCmd(launch.cmd, ctx.stateDir)
  await log(`launching (Grok Build, experimental): ${plain}  (cwd=${ctx.botDir})`)
  if (launch.note) await log(launch.note)
  noteRunning(ctx)
  const launchedAt = Date.now()
  const child = o.spawn ? o.spawn(cmd) : Bun.spawn(['sh', '-c', cmd], { cwd: ctx.botDir, env: ctx.childEnv, stdio: ['inherit', 'inherit', 'inherit'] })
  let running = true
  void child.exited.then(() => {
    running = false
  })

  const fileLog = makeLogger(ctx.logFile)
  const inbox = join(ctx.stateDir, AGENT_INBOX)
  await mkdir(inbox, { recursive: true }).catch(() => {})
  const wake = o.wake ?? (tmuxAvailable() ? async (line: string) => {
    await sendKeysLiteral(ctx.tmuxSession, line)
    await sendEnter(ctx.tmuxSession)
  } : null)
  const woken = wake
    ? runWakeLoop({
        alive: () => running,
        now: Date.now,
        readState: () => readFile(join(ctx.stateDir, GROK_STATE), 'utf8').catch(() => null),
        pending: async () => readPending(inbox).length,
        wake,
        sleep: o.sleep ?? (ms => new Promise(r => setTimeout(r, ms))),
        watch: changed => watchWake(ctx.stateDir, inbox, changed, GROK_STATE),
        screen: o.paneNow ?? (async () => (tmuxAvailable() ? capturePane(ctx.tmuxSession) : null)),
        tool: { name: 'grok', screenOf: grokScreenOf, says: k => GROK_SCREEN_SAYS[k as GrokScreen] },
        answerTrust: () => answerGrantedTrust(ctx.seeyouraiHome, ctx.botName),
        launchedAt,
        pollMs: o.pollMs,
        log: fileLog,
      })
    : Promise.resolve(0)

  const exitCode = await child.exited
  await woken
  const screen = o.screen ?? (async () => (tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? capturePane(ctx.tmuxSession) : null))
  await log(exitLine(exitCode, lastWords(await screen().catch(() => null))))
  return exitCode
}
