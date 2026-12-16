// One launch of an Antigravity bot (BOT_HARNESS=antigravity, lib/harness/antigravity.ts). The
// watchdog loop is the same as for Claude Code (restart, backoff, crash alerts); only the launch
// differs: its folder gets the seeyourai plugin (hooks + channel servers), none of the Claude
// Code launch guards run, and while it runs a small loop wakes it when messages wait and it is
// idle. Experimental: docs/AGENT-TOOLS.md#antigravity says what works and what does not.

import { launchCommand, readOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../cli/context.ts'
import { watch as fsWatch } from 'node:fs'
import { lstat, mkdir, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import { makeLogger, type Logger } from '../lib/core/log.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { channelServerSpec } from '../lib/channels/channel-setup.ts'
import { provisionAssembledInstructions } from '../lib/harness/assemble-instructions.ts'
import { harnessRulesBlocks } from '../lib/bot/managed-rules.ts'
import { provisionTelegramEnv } from './bot-folder.ts'
import { hookChannels, hookServerEntry } from '../lib/harness/hook-telegram.ts'
import { awaitLaunchSlot } from '../lib/channels/launch-gate.ts'
import { capturePane, hasSession, sendEnter, sendKeysLiteral, tmuxAvailable } from '../lib/system/tmux.ts'
import { exitLine, lastWords } from '../lib/bot/last-exit.ts'
import { noteRunning } from '../lib/bot/provider.ts'
import { harnessSkillsDir } from '../lib/bot/skills-dir.ts'
import { launchFastExitsPath } from './notify.ts'
import { readPending } from './agy-hook.ts'
import { AGENT_INBOX, AGY_SCREEN_SAYS, AGY_SKILLS, agyLinksNeeded, AGY_STATE, agyScreenOf, PLUGIN_DIR, START_LINE, START_TRIES, WAKE_LINE, decideStart, decideWake, parseAgyState, renderAgyPlugin, type AgyScreen, type AgyState } from '../lib/harness/antigravity.ts'

/** The channel servers an Antigravity bot replies through (its plugin's mcp_config.json). Telegram joins them when the agent has a token (lib/harness/hook-telegram.ts). */
export const AGY_CHANNELS = ['mail', 'web'] as const

/** Every file under `dir`, as paths relative to it; none when it is not there. */
export async function filesUnder(dir: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)))
    else if (e.isFile()) out.push(r)
  }
  return out
}

/** The harness skills a bot on another tool gets (AGY_SKILLS), as files under `dest` in its folder: path in the bot's folder → text. */
export async function harnessSkillFiles(harnessDir: string, dest: string = `${PLUGIN_DIR}/skills`): Promise<Record<string, string>> {
  const root = await harnessSkillsDir(harnessDir)
  if (!root) return {}
  const files: Record<string, string> = {}
  for (const name of AGY_SKILLS) {
    for (const rel of await filesUnder(join(root, name))) {
      files[`${dest}/${name}/${rel}`] = await readFile(join(root, name, rel), 'utf8')
    }
  }
  return files
}

/** Make the links agyLinksNeeded names, so agy finds the bot's instructions and its own skills; returns those made. */
async function provisionAgyLinks(botDir: string, log: Logger): Promise<string[]> {
  const names = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.agents/skills']
  const present = new Set<string>()
  for (const n of names) if (await lstat(join(botDir, n)).catch(() => null)) present.add(n)
  const claudeSkills = await lstat(join(botDir, '.claude', 'skills')).catch(() => null)
  const made: string[] = []
  for (const [link, target] of agyLinksNeeded(n => present.has(n), claudeSkills?.isDirectory() ?? false)) {
    const path = join(botDir, link)
    await mkdir(dirname(path), { recursive: true })
    try {
      await symlink(target, path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') continue
      throw err
    }
    made.push(link)
    await log(link === 'AGENTS.md'
      ? 'antigravity: agy does not read CLAUDE.md, so AGENTS.md now links to it (Claude Code still reads CLAUDE.md). agy does not follow its @imports'
      : `antigravity: agy reads skills only from .agents/skills, so it now links to ${target.replace(/^\.\.\//, '')}`)
  }
  return made
}

/** Write the bot's seeyourai plugin (hooks, channel servers, the harness skills); returns the files that changed. The plugin folder ignores itself in git: its paths are this machine's. */
export async function provisionAgyFolder(ctx: BotContext, log: Logger, launcher: string = launcherOf(ctx.harnessDir)): Promise<string[]> {
  const servers = Object.fromEntries(hookChannels(AGY_CHANNELS, ctx).map(name => [name, hookServerEntry(name, ctx, channelServerSpec(name, ctx.harnessDir))]))
  const files: Record<string, string> = {
    ...renderAgyPlugin({ launcher, botDir: ctx.botDir, servers }),
    ...(await harnessSkillFiles(ctx.harnessDir)),
    [`${PLUGIN_DIR}/.gitignore`]: '*\n',
  }
  const changed: string[] = []
  for (const [rel, text] of Object.entries(files)) {
    const path = join(ctx.botDir, rel)
    if ((await readFile(path, 'utf8').catch(() => null)) === text) continue
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    changed.push(rel)
  }
  // A skill file the harness no longer has: the plugin folder is ours, so it goes.
  const skillsDir = join(ctx.botDir, PLUGIN_DIR, 'skills')
  for (const rel of await filesUnder(skillsDir)) {
    const full = `${PLUGIN_DIR}/skills/${rel}`
    if (full in files) continue
    await unlink(join(skillsDir, rel)).catch(() => {})
    changed.push(full)
  }
  if (changed.length) await log(`antigravity: wrote ${PLUGIN_DIR} (${changed.map(f => f.slice(PLUGIN_DIR.length + 1)).join(', ')})`)
  await provisionTelegramEnv(ctx)
  await provisionAgyLinks(ctx.botDir, log)
  const wrote = await provisionAssembledInstructions(ctx.botDir, 'agents', line => log(`antigravity: ${line}`), await harnessRulesBlocks(ctx, log))
  if (wrote) changed.push(wrote)
  return changed
}

export interface WakeDeps {
  alive: () => boolean
  now: () => number
  /** The hooks' state file, as text; null when there is none. */
  readState: () => Promise<string | null>
  /** How many messages wait in the agent inbox. */
  pending: () => Promise<number>
  /** Type this line (WAKE_LINE or START_LINE) and Enter into its session. */
  wake: (line: string) => Promise<void | false>
  sleep: (ms: number) => Promise<void>
  /** Call back when the inbox or the state file changes; returns a stop. With one, the loop looks at once on a change and polls only as a fallback. */
  watch?: (changed: () => void) => () => void
  /** Its screen, read just before a line would be typed: on one of the tool's own screens (agyScreenOf) nothing is typed. */
  screen?: () => Promise<string | null>
  /** A tool can require positive evidence of an idle composer as well as no known startup screen. */
  readyToWake?: (screen: string | null) => boolean
  /** The tool's name for the log, and how it tells its own screens; default Antigravity's. */
  tool?: { name: string; screenOf: (screen: string | null | undefined) => string | null; says: (screen: string) => string }
  /** On the tool's own trust screen: answer it when the owner granted that (bot-screen.ts); true = answered. Other screens are never answered. */
  answerTrust?: () => Promise<boolean>
  launchedAt: number
  /** The launch command supplies its first prompt. Check for blocked startup without typing one. */
  startsWithPrompt?: boolean
  startAfterMs?: number
  pollMs?: number
  log?: Logger
}

/**
 * How often the loop looks without a watcher, and as the fallback with one. One second either way:
 * a look is a directory listing and a small file read, and fs.watch can go silent (on one busy
 * host it delivered no event at all, for writes and renames alike, with no error), so the fallback
 * is what keeps a waiting message from sitting for more than a second.
 */
export const WAKE_POLL_MS = 1000
export const WAKE_FALLBACK_POLL_MS = 1000

/** While the agent runs: start its first turn, then wake it when messages wait and its hooks say it is idle. Returns how many times it typed a line. */
export async function runWakeLoop(d: WakeDeps): Promise<number> {
  let lastWakeAt: number | null = null
  let lastStartAt: number | null = null
  let starts = 0
  let woke = 0
  // A change seen while a look runs is kept, so the next wait ends at once.
  let changed = false
  let kick: (() => void) | null = null
  let shown: string | null = null
  const tool = d.tool ?? { name: 'antigravity', screenOf: agyScreenOf, says: (k: string) => AGY_SCREEN_SAYS[k as AgyScreen] }
  /** On one of the tool's own screens? Said in the log once per screen; a line typed now would answer it. */
  const readScreen = () => d.screen?.().catch(() => null) ?? Promise.resolve(null)
  const onItsOwnScreen = async (screen: string | null): Promise<boolean> => {
    const now = tool.screenOf(screen)
    if (now === 'trust' && d.answerTrust && await d.answerTrust()) {
      await d.log?.(`${tool.name}: the owner trusted this folder in the dashboard: answered its trust question yes`)
      return true
    }
    if (now && now !== shown) await d.log?.(`${tool.name}: ${tool.says(now)} seeyourai does not answer it, so nothing is typed until the owner does, in its terminal`)
    if (!now && shown) await d.log?.(`${tool.name}: its own screen is gone`)
    shown = now
    return now !== null
  }
  const stop = d.watch?.(() => {
    changed = true
    kick?.()
  })
  const pollMs = d.pollMs ?? (stop ? WAKE_FALLBACK_POLL_MS : WAKE_POLL_MS)
  try {
    while (d.alive()) {
      if (!changed) await Promise.race([d.sleep(pollMs), new Promise<void>(r => (kick = r))])
      changed = false
      kick = null
      if (!d.alive()) break
      try {
        const state: AgyState | undefined = parseAgyState(await d.readState())
        const now = d.now()
        if (!d.startsWithPrompt && decideStart({ state, starts, lastStartAt, now, launchedAt: d.launchedAt, startAfterMs: d.startAfterMs })) {
          if (await onItsOwnScreen(await readScreen())) continue
          if (await d.wake(START_LINE) === false) continue
          lastStartAt = now
          starts++
          woke++
          await d.log?.(starts === 1 ? `${tool.name}: no turn yet since the launch: started one, so its mail and web servers run` : `${tool.name}: still no turn since the launch: typed the start line again (${starts} of ${START_TRIES})`)
          continue
        }
        const pending = await d.pending()
        const shouldWake = decideWake({ state, pending, lastWakeAt, now, launchedAt: d.launchedAt })
        const watchingStartup = d.startsWithPrompt && (!state || state.at < d.launchedAt || shown !== null)
        if (watchingStartup || shouldWake) {
          const screen = await readScreen()
          if (await onItsOwnScreen(screen)) continue
          if (!shouldWake || d.readyToWake?.(screen) === false) continue
          if (await d.wake(WAKE_LINE) === false) continue
          lastWakeAt = now
          woke++
          await d.log?.(`${tool.name}: ${pending} message(s) waiting and it is idle: woke it`)
        }
      } catch {
        // a look that failed: the next one tries again
      }
    }
  } finally {
    stop?.()
  }
  return woke
}

export interface AgyOnceOpts {
  /** Starts the launch command; default `sh -c`. A test passes its own. */
  spawn?: (cmd: string) => { exited: Promise<number> }
  /** What the launch wrapper (own-responsibility.ts launchCommand) checks; a test passes its own. */
  disclaim?: { computerOn?: boolean; selfRun?: readonly string[]; platform?: NodeJS.Platform; exists?: (path: string) => boolean }
  staggerMs?: number
  /** The bot's screen, read when the agent has exited. Default its tmux pane. */
  screen?: () => Promise<string | null>
  /** How a line is typed into it; default into its tmux session. */
  wake?: (line: string) => Promise<void | false>
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  /** Its screen while it runs, before a line is typed. Default its tmux pane. */
  paneNow?: () => Promise<string | null>
}

/** Watch the agent inbox (a message dropped) and the state file (a hook ran); a watch that fails leaves the poll. */
export function watchWake(stateDir: string, inbox: string, changed: () => void, stateFile: string = AGY_STATE): () => void {
  const closers: Array<() => void> = []
  for (const [dir, only] of [[inbox, null], [stateDir, stateFile]] as const) {
    try {
      const w = fsWatch(dir, (_e, name) => {
        if (!only || name === only) changed()
      })
      w.on('error', () => {})
      closers.push(() => w.close())
    } catch {
      // no watch: the fallback poll still looks
    }
  }
  return () => closers.forEach(c => c())
}

export async function runAgyOnce(ctx: BotContext, log: Logger, fastExits = 0, o: AgyOnceOpts = {}): Promise<number> {
  await provisionAgyFolder(ctx, log)
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})
  await awaitLaunchSlot(ctx.seeyouraiHome, log, o.staggerMs)
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  await log(`launching (Antigravity, experimental): ${ctx.botCmd}  (cwd=${ctx.botDir})`)
  noteRunning(ctx)
  const launchedAt = Date.now()
  const launch = launchCommand(ctx.botCmd, { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), ...o.disclaim, selfRun: o.disclaim?.selfRun ?? SELF_RUN })
  if (launch.note) await log(launch.note)
  const child = o.spawn ? o.spawn(launch.cmd) : Bun.spawn(['sh', '-c', launch.cmd], { cwd: ctx.botDir, env: ctx.childEnv, stdio: ['inherit', 'inherit', 'inherit'] })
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
        readState: () => readFile(join(ctx.stateDir, AGY_STATE), 'utf8').catch(() => null),
        pending: async () => readPending(inbox).length,
        wake,
        sleep: o.sleep ?? (ms => new Promise(r => setTimeout(r, ms))),
        watch: changed => watchWake(ctx.stateDir, inbox, changed),
        screen: o.paneNow ?? (async () => (tmuxAvailable() ? capturePane(ctx.tmuxSession) : null)),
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
