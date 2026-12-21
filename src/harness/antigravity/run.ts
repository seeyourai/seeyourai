// One launch of an Antigravity bot (BOT_HARNESS=antigravity, harness/antigravity/program.ts). The
// watchdog loop is the same as for Claude Code (restart, backoff, crash alerts); only the launch
// differs: its folder gets the seeyourai plugin (hooks + channel servers), none of the Claude
// Code launch guards run, and while it runs a small loop wakes it when messages wait and it is
// idle. Experimental: docs/AGENT-TOOLS.md#antigravity says what works and what does not.

import { AGENT_INBOX, readPending } from '../shared/agent-inbox.ts'
import { linksNeeded, filesUnder, harnessSkillFiles } from '../shared/brain-files.ts'
import { launchCommand, readOwnResponsibility } from '../../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../../cli/home.ts'
import { lstat, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../../agents/index.ts'
import { makeLogger, type Logger } from '../../lib/core/log.ts'
import { launcherOf } from '../../lib/core/assets.ts'
import { provisionAssembledInstructions } from '../shared/assemble-instructions.ts'
import { harnessRulesBlocks } from '../../lib/bot/managed-rules.ts'
import { provisionTelegramEnv } from '../../commands/bot-folder.ts'
import { hookChannels, hookServerEntry } from '../shared/hook-telegram.ts'
import { capturePane, hasSession, sendEnter, sendKeysLiteral, tmuxAvailable } from '../../lib/system/tmux.ts'
import { exitLine, lastWords, launchFastExitsPath } from '../../session/index.ts'
import { noteRunning } from '../../screen/session-notes.ts'
import { AGY_SCREEN_SAYS, AGY_STATE, agyScreenOf, PLUGIN_DIR, renderAgyPlugin, type AgyScreen, AGY_CHANNELS } from './program.ts'
import { awaitLaunchSlot } from '../../channels/launch.ts'
import { channel } from '../../channels/index.ts'
import { type RunOnceOpts, runWakeLoop, watchWake } from '../shared/wake.ts'


/** Make the links linksNeeded names, so agy finds the bot's instructions and its own skills; returns those made. */
async function provisionAgyLinks(botDir: string, log: Logger): Promise<string[]> {
  const names = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.agents/skills']
  const present = new Set<string>()
  for (const n of names) if (await lstat(join(botDir, n)).catch(() => null)) present.add(n)
  const claudeSkills = await lstat(join(botDir, '.claude', 'skills')).catch(() => null)
  const made: string[] = []
  for (const [link, target] of linksNeeded(n => present.has(n), claudeSkills?.isDirectory() ?? false)) {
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
  const servers = Object.fromEntries(hookChannels(AGY_CHANNELS, ctx).map(name => [name, hookServerEntry(name, ctx, channel(name).spec(ctx.harnessDir))]))
  const files: Record<string, string> = {
    ...renderAgyPlugin({ launcher, botDir: ctx.botDir, servers }),
    ...(await harnessSkillFiles(ctx.harnessDir, `${PLUGIN_DIR}/skills`)),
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

/** Its name for the log, and the screens of its own that wait for a person. */
export const AGY_TOOL = { name: 'antigravity', screenOf: agyScreenOf, says: (k: string) => AGY_SCREEN_SAYS[k as AgyScreen] }

export async function runAgyOnce(ctx: BotContext, log: Logger, fastExits = 0, o: RunOnceOpts = {}): Promise<number> {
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
        watch: changed => watchWake(ctx.stateDir, inbox, changed, AGY_STATE),
        screen: o.paneNow ?? (async () => (tmuxAvailable() ? capturePane(ctx.tmuxSession) : null)),
        tool: AGY_TOOL,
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
