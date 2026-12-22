// What the watchdog puts into a bot's folder before each launch: the harness's skills (as
// gitignored symlinks), its session hooks, the Telegram channel's .env, and the .mcp.json entry
// of seeyourai's own Telegram channel when BOT_CMD loads it. The relaunch loop itself is
// watchdog.ts.

import { hookTelegramToken } from '../harness/index.ts'
import { existsSync, lstatSync } from 'node:fs'
import { appendFile, lstat, mkdir, readFile, readdir, readlink, realpath, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { stableHarnessDir } from '../lib/core/runtime-current.ts'
import { ensureBotSkillsDir, harnessSkillsDir } from '../brain/skills-dir.ts'
import { skillLibrary } from '../skills/index.ts'
import { channelsOf, isTelegramChannel, OWN_TELEGRAM_CHANNEL } from '../channels/command.ts'
import { CONTAINER_READ_DENY } from '../lib/bot/app-guard.ts'
import { LinkedPathError, linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { RESUME_REMINDER } from '../new-agent/view.ts'
import { addStewardSpellings, replaceLegacyHostSteps } from '../host/index.ts'
import { aboutYouRuleText, actThenTellRuleText, hostRuleText, learningRuleText, safetyRuleText, shapeSoulRuleText } from '../lib/bot/managed-rules.ts'
import { RULE_MARKER } from '../lib/core/agent-files.ts'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { SOUL_FILE, withSoulImport } from '../brain/soul.ts'
import { AGENT_SESSION_ENV } from '../lib/core/agent-session.ts'
import { channel, isChannelServerSpec } from '../channels/index.ts'

async function ensureGitignoreLine(path: string, line: string): Promise<void> {
  if ((await lstat(path).catch(() => null))?.isSymbolicLink()) return // never through a link; provisionAgentFolder says so
  let content = ''
  try {
    content = await readFile(path, 'utf8')
  } catch {
    // no .gitignore yet — appendFile below creates it.
  }
  if (content.split('\n').includes(line)) return
  const newline = content && !content.endsWith('\n') ? '\n' : ''
  await appendFile(path, `${newline}${line}\n`)
}

// Harness skills as gitignored symlinks in the bot. A bot's own (non-symlink) skill of the
// same name is never replaced. The harness's skills are in `.agents/skills/`; they land in the
// bot's `.claude/skills`, which in a newer bot is itself a link to its `.agents/skills/`
// (brain/skills-dir.ts).
export async function provisionSkills(ctx: BotContext): Promise<void> {
  // A binary's skills live in <home>/runtime/<build>/; the links go through <home>/runtime/current so an update moves them.
  const stable = stableHarnessDir(ctx.seeyouraiHome, ctx.harnessDir)
  const src = await harnessSkillsDir(stable)
  const library = skillLibrary(ctx.seeyouraiHome)
  const owned = [resolve(ctx.seeyouraiHome, 'runtime'), ctx.harnessDir, stable, library.dir]
  const harnessNames = src ? await skillFolders(src) : []
  const lib = library.dir
  const libNames = new Set(await skillFolders(lib))
  // The skills this bot switched on (BOT_SKILLS) that the library has; a harness skill of the same name wins.
  const wanted = library.on(ctx.raw).filter(n => libNames.has(n) && !harnessNames.includes(n))
  if (!src && !wanted.length && !(await isLinkedSomewhere(ctx.botDir))) return
  if (await linkedSkillsDir(ctx.botDir)) return
  const destRoot = await ensureBotSkillsDir(ctx.botDir)
  const giti = join(destRoot, '.gitignore')

  // Links from the library that are no longer switched on (or whose skill is gone).
  await pruneLibraryLinks(lib, new Set(wanted), destRoot, giti)

  if (src) for (const name of harnessNames) await linkSkill(join(src, name), destRoot, name, giti, owned)
  for (const name of wanted) await linkSkill(join(lib, name), destRoot, name, giti, owned)
  if (src) await pruneRetiredSkillLinks(ctx.harnessDir, destRoot, giti)

  if (await Bun.file(giti).exists()) {
    await ensureGitignoreLine(giti, '/.gitignore')
  }
}

/**
 * The link that keeps skills from being written into `.claude/skills`, or null. seeyourai's own link there, to the
 * agent's `.agents/skills` (brain/skills-dir.ts), is followed, unless `.agents` or `.agents/skills` is a link itself.
 * A real `.claude/skills` folder is used as it is.
 */
async function linkedSkillsDir(botDir: string): Promise<string | null> {
  const found = linkedPart(botDir, '.claude/skills')
  const skills = join(botDir, '.claude', 'skills')
  if (found !== null && found !== skills) return found
  const st = await lstat(skills).catch(() => null)
  if (st && !st.isSymbolicLink()) return found
  if (!st) return linkedPart(botDir, '.agents/skills')
  // Where it really leads decides; its text only when it leads nowhere yet.
  const own = join(botDir, '.agents', 'skills')
  const byText = resolve(dirname(skills), await readlink(skills)) === resolve(own)
  const real = await realpath(skills).catch(() => null)
  const ours = real !== null ? real === await realpath(own).catch(() => null) : byText
  // A link on the way to `.agents/skills` is the one to name.
  return (ours || byText ? linkedPart(botDir, '.agents/skills') : null) ?? (ours ? null : found)
}

// A bot with a skills folder may still hold library links to take out, even with nothing to add.
async function isLinkedSomewhere(botDir: string): Promise<boolean> {
  return (await lstat(join(botDir, '.claude', 'skills')).catch(() => null)) !== null
}

async function skillFolders(dir: string): Promise<string[]> {
  try {
    const out: string[] = []
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory() || (e.isSymbolicLink() && (await stat(join(dir, e.name)).then(s => s.isDirectory(), () => false)))) out.push(e.name)
    }
    return out
  } catch {
    return []
  }
}

async function linkSkill(target: string, destRoot: string, name: string, giti: string, owned: string[]): Promise<void> {
  const dest = join(destRoot, name)
  const st = await lstat(dest).catch(() => null)
  if (st && !st.isSymbolicLink()) return // bot's own skill wins
  if (st) {
    // Only a link into the runtime, the harness or the library is ours to move; one pointing elsewhere is the user's.
    const cur = await readlink(dest).catch(() => '')
    const roots = new Set(owned.flatMap(r => [r, r]))
    for (const r of [...roots]) roots.add(await realpath(r).catch(() => r))
    if (cur !== target && ![...roots].some(r => cur === r || cur.startsWith(r.replace(/\/+$/, '') + '/'))) return
    if (cur === target) { await ensureGitignoreLine(giti, `/${name}`); return }
    await unlink(dest).catch(() => {})
  }
  await symlink(target, dest).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
  })
  await ensureGitignoreLine(giti, `/${name}`)
}

// A link that points into the skills library but is not switched on any more: taken out, with
// its .gitignore line. A bot's own skills, and links to anywhere else, are never touched.
async function pruneLibraryLinks(lib: string, keep: Set<string>, destRoot: string, giti: string): Promise<void> {
  const roots = [lib, await realpath(lib).catch(() => lib)].map(r => r.replace(/\/+$/, '') + '/')
  const gone: string[] = []
  for (const name of await readdir(destRoot).catch(() => [] as string[])) {
    if (keep.has(name)) continue
    const p = join(destRoot, name)
    if (!(await lstat(p).catch(() => null))?.isSymbolicLink()) continue
    const target = await readlink(p).catch(() => '')
    if (!roots.some(r => target.startsWith(r))) continue
    await unlink(p).catch(() => {})
    gone.push(`/${name}`)
  }
  if (!gone.length) return
  if ((await lstat(giti).catch(() => null))?.isSymbolicLink()) return
  const lines = (await readFile(giti, 'utf8').catch(() => '')).split('\n')
  await writeFile(giti, lines.filter(l => !gone.includes(l)).join('\n'))
}

// A harness skill that was renamed or removed leaves its link behind in every bot, pointing
// at nothing. Remove a link only when it points into the harness AND its target is gone: a
// bot's own skills, and links it made to anywhere else, are never touched.
async function pruneRetiredSkillLinks(harnessDir: string, destRoot: string, giti: string): Promise<void> {
  const roots = [harnessDir, await realpath(harnessDir).catch(() => harnessDir)].map(r => r.replace(/\/+$/, '') + '/')
  let entries: string[]
  try { entries = await readdir(destRoot) } catch { return }
  const gone: string[] = []
  for (const name of entries) {
    const p = join(destRoot, name)
    const st = await lstat(p).catch(() => null)
    if (!st?.isSymbolicLink()) continue
    const target = await readlink(p).catch(() => '')
    if (!roots.some(r => target.startsWith(r))) continue
    if (await stat(p).then(() => true, () => false)) continue // still resolves: a live skill
    await unlink(p).catch(() => {})
    gone.push(`/${name}`)
  }
  if (!gone.length) return
  if ((await lstat(giti).catch(() => null))?.isSymbolicLink()) return
  const lines = (await readFile(giti, 'utf8').catch(() => '')).split('\n')
  await writeFile(giti, lines.filter(l => !gone.includes(l)).join('\n'))
}

// The Telegram plugin runs as a SUBPROCESS that does not inherit the agent's env: it reads
// the token from `$TELEGRAM_STATE_DIR/.env` and exits without it. Its tools stay
// registered, but nothing is received. So write it (0600) on every launch.
export async function provisionTelegramEnv(ctx: BotContext): Promise<void> {
  // An agent on Antigravity, Grok Build or Codex has no telegram in BOT_CMD: its token is its saved one (harness/shared/hook-telegram.ts).
  const token = ctx.botCmd.includes('telegram') ? ctx.telegramBotToken : hookTelegramToken(ctx)
  if (!token) return
  await mkdir(ctx.telegramStateDir, { recursive: true, mode: 0o700 })
  const lines = [`TELEGRAM_BOT_TOKEN=${token}`]
  const chat = ctx.botCmd.includes('telegram') ? ctx.telegramChatId : ctx.raw.TELEGRAM_CHAT_ID?.trim()
  if (chat) lines.push(`TELEGRAM_CHAT_ID=${chat}`)
  await writeFile(join(ctx.telegramStateDir, '.env'), `${lines.join('\n')}\n`, { mode: 0o600 })
}

const TELEGRAM_RULE_MARKER = RULE_MARKER
const TELEGRAM_RULE = 'rules/seeyourai-telegram.md'
const telegramRule = (tool: string) =>
  `${TELEGRAM_RULE_MARKER}\n\nFor Telegram messages, call \`${tool}\` with the chat_id from the message.\n`
const SERVER_TELEGRAM_RULE = telegramRule('mcp__telegram__reply')
const PLUGIN_TELEGRAM_RULE = telegramRule('mcp__plugin_telegram_telegram__reply')

/** Refresh our project rule at launch, including when BOT_CMD was edited by hand. */
export async function provisionTelegramInstructions(ctx: BotContext): Promise<void> {
  const channels = ctx.provider ? [] : channelsOf(ctx.botCmd)
  const rule = channels.includes(OWN_TELEGRAM_CHANNEL) ? SERVER_TELEGRAM_RULE
    : channels.some(isTelegramChannel) ? PLUGIN_TELEGRAM_RULE : null
  const claudeDir = join(ctx.botDir, '.claude')
  const rulePath = TELEGRAM_RULE
  const file = join(claudeDir, rulePath)
  if (linkedPart(ctx.botDir, join('.claude', rulePath))) return
  const ignoreRule = () => ensureGitignoreLine(join(claudeDir, '.gitignore'), `/${rulePath}`)
  const stat = await lstat(file).catch(e => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (!stat) {
    if (!rule) return
    await mkdir(join(claudeDir, 'rules'), { recursive: true })
    await ignoreRule()
    await writeFile(file, rule, { flag: 'wx' }).catch(e => {
      if (e.code !== 'EEXIST') throw e
    })
    return
  }
  if (!stat.isFile()) return
  const before = await readFile(file, 'utf8')
  if (!before.startsWith(TELEGRAM_RULE_MARKER)) return
  if (!rule) {
    await unlink(file)
    return
  }
  await ignoreRule()
  if (before !== rule) await writeFileAtomic(file, rule)
}

const ABOUT_YOU_RULE = 'rules/seeyourai-about-you.md'
const SAFETY_RULE = 'rules/seeyourai-safety.md'
const LEARNING_RULE = 'rules/seeyourai-learning.md'
const ACT_THEN_TELL_RULE = 'rules/seeyourai-act-then-tell.md'
const HOST_RULE = 'rules/seeyourai-steward.md'
/** The rule's name before the rename: removed, so the steps never load twice. */
const OLD_HOST_RULE = 'rules/seeyourai-host.md'
const SHAPE_SOUL_RULE = 'rules/seeyourai-shape-soul.md'
/** Write, update or remove one managed project rule. A file of that name that is not ours is never touched. */
async function provisionManagedRule(ctx: BotContext, rulePath: string, text: string | null): Promise<void> {
  const claudeDir = join(ctx.botDir, '.claude')
  const file = join(claudeDir, rulePath)
  if (linkedPart(ctx.botDir, join('.claude', rulePath))) return
  const st = await lstat(file).catch(e => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (st && !st.isFile()) return
  const before = st ? await readFile(file, 'utf8') : null
  if (before !== null && !before.startsWith(TELEGRAM_RULE_MARKER)) return
  if (text === null) {
    if (before !== null) await unlink(file)
    return
  }
  await mkdir(join(claudeDir, 'rules'), { recursive: true })
  await ensureGitignoreLine(join(claudeDir, '.gitignore'), `/${rulePath}`)
  if (before !== text) await writeFileAtomic(file, text)
}

/** The always-on safety rule, a managed project rule like the others. Not for local-model agents, which load no rules. */
export const provisionSafetyRule = (ctx: BotContext): Promise<void> => provisionManagedRule(ctx, SAFETY_RULE, safetyRuleText(ctx))

/** The rule that tells an agent to propose what its owner teaches it with `seeyourai learn`. */
export const provisionLearningRule = (ctx: BotContext): Promise<void> => provisionManagedRule(ctx, LEARNING_RULE, learningRuleText(ctx))

/** The rule that tells an agent to act on what is decided, tell its owner after, and ask only at one-way doors. */
export const provisionActThenTellRule = (ctx: BotContext): Promise<void> => provisionManagedRule(ctx, ACT_THEN_TELL_RULE, actThenTellRuleText(ctx))

/**
 * The Steward's commands and steps, a managed rule: only for the Steward, kept current at every launch. Once the rule is
 * there, an untouched copy of the old steps in its instructions is replaced by the pointer (host/steps.ts).
 */
export async function provisionHostRule(ctx: BotContext, log?: Logger): Promise<void> {
  const text = hostRuleText(ctx)
  await provisionManagedRule(ctx, HOST_RULE, text)
  if (text === null || (await readFile(join(ctx.botDir, '.claude', HOST_RULE), 'utf8').catch(() => null)) !== text) {
    if (text === null) await provisionManagedRule(ctx, OLD_HOST_RULE, null)
    return
  }
  await provisionManagedRule(ctx, OLD_HOST_RULE, null)
  // The rule names `internal steward`: what was allowed or denied under the older command counts for it.
  addStewardSpellings(ctx.botDir)
  const said = replaceLegacyHostSteps(ctx.botDir)
  if (said) await log?.(said)
}

/** The first-chat rule: present while SOUL.md still carries the "not yet shaped" marker, gone once it is removed. */
export async function provisionShapeSoulRule(ctx: BotContext): Promise<void> {
  const soul = await readFile(join(ctx.botDir, SOUL_FILE), 'utf8').catch(() => null)
  await provisionManagedRule(ctx, SHAPE_SOUL_RULE, shapeSoulRuleText(ctx, soul))
}

/**
 * Add `@SOUL.md` to the agent's instructions, only when it has a SOUL.md and the instructions do not name it yet.
 * Never creates or changes SOUL.md. An agent without one is left alone.
 */
export async function provisionSoulImport(ctx: BotContext): Promise<void> {
  if (ctx.restricted || ctx.provider) return
  if (!existsSync(join(ctx.botDir, SOUL_FILE))) return
  const name = instructionsFileIn(ctx.botDir)
  if (!name) return
  const file = join(ctx.botDir, name)
  const st = await lstat(file)
  if (!st.isFile()) return
  const text = await readFile(file, 'utf8')
  const next = withSoulImport(text)
  if (next !== text) await writeFileAtomic(file, next)
}

/**
 * Put the owner's profile (the brain's about-you.md) into this agent's instructions at every
 * launch, as a managed project rule copied from the file, so an agent made before the file
 * existed reads it too, at its next start. 
 * A rule of that name that is not ours is never touched. A local-model agent is left out.
 * Without a profile the rule still names the file, so the first agent knows where to write it.
 */
export async function provisionAboutYou(ctx: BotContext, log?: Logger): Promise<void> {
  const claudeDir = join(ctx.botDir, '.claude')
  const file = join(claudeDir, ABOUT_YOU_RULE)
  if (linkedPart(ctx.botDir, join('.claude', ABOUT_YOU_RULE))) return
  const stat = await lstat(file).catch(e => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (stat && !stat.isFile()) return
  const before = stat ? await readFile(file, 'utf8') : null
  if (before !== null && !before.startsWith(TELEGRAM_RULE_MARKER)) return
  const rule = await aboutYouRuleText(ctx, log)
  if (rule === null) {
    if (before !== null) await unlink(file)
    return
  }
  await mkdir(join(claudeDir, 'rules'), { recursive: true })
  await ensureGitignoreLine(join(claudeDir, '.gitignore'), `/${ABOUT_YOU_RULE}`)
  if (before !== rule) await writeFileAtomic(file, rule)
}

// seeyourai's own Telegram channel (channels/telegram, `server:telegram`) is an MCP server in the
// bot's .mcp.json, like mail and web. Switching a bot over is one BOT_CMD edit, so the entry is
// kept in step with BOT_CMD on every launch:
//  - BOT_CMD loads server:telegram: the entry is added, or re-pointed at this harness.
//  - it does not: OUR entry is taken out. Left behind, Claude Code would still start it as a
//    plain tool server, which polls the token and swallows the messages the plugin should get.
// A bot on a local model never gets it. A `telegram` entry someone wrote by hand is never touched, and an unreadable .mcp.json is
// left alone (channels/setup.ts).
export async function provisionTelegramServer(ctx: BotContext, log?: Logger): Promise<void> {
  // A bot on a local model gets no channels (Claude Code turns them off), and a tool server
  // would only poll and swallow.
  const wanted = !ctx.provider && channelsOf(ctx.botCmd).includes('server:telegram')
  const file = join(ctx.botDir, '.mcp.json')
  const before = await readFile(file, 'utf8').catch(() => null)
  let own: unknown
  try {
    own = before ? JSON.parse(before)?.mcpServers?.telegram : undefined
  } catch {
    if (wanted) await log?.(`server:telegram: ${file} is not valid JSON, so the telegram server was not added; fix it`)
    return
  }
  if (own !== undefined && !channel('telegram').isOurs(own)) {
    if (wanted) await log?.(`server:telegram: ${file} already has a "telegram" server that is not seeyourai's; left as it is`)
    return
  }
  if (wanted && !channel('telegram').inCommand(ctx.botCmd)) {
    await log?.('server:telegram is not behind --dangerously-load-development-channels; Claude Code loads server: channels only from that flag')
  }
  const next = wanted ? channel('telegram').addTo(before, ctx.harnessDir) : channel('telegram').removeFrom(before)
  if (!next.changed) return
  await writeFile(file, next.json)
  await log?.(wanted ? `server:telegram: added the telegram server to ${file}` : `server:telegram: BOT_CMD no longer loads it, so its server was taken out of ${file}`)
}

const TELEGRAM_PLUGIN = 'telegram@claude-plugins-official'

// With server:telegram the upstream plugin must NOT run for this bot. A plugin enabled in the
// user's global settings is still started by Claude Code, as a plain MCP server that is not in
// --channels: it takes the getUpdates poller, and its messages are dropped. So while BOT_CMD loads
// server:telegram, the bot's own .claude/settings.local.json turns the plugin off. A `.watchdog/`
// marker records that WE wrote it; on rollback only a `false` with our marker is removed, so a
// switch the user made themselves (or a plugin they turned on) is never touched. A settings file
// that is not valid JSON is left as it is, like the .mcp.json case. A bot on a local model has
// no channels, so is skipped like in provisionTelegramServer.
export async function provisionTelegramPluginOff(ctx: BotContext, log?: Logger): Promise<void> {
  const wanted = !ctx.provider && channelsOf(ctx.botCmd).includes('server:telegram')
  const file = join(ctx.botDir, '.claude', 'settings.local.json')
  const marker = join(ctx.stateDir, 'telegram-plugin-off')
  const marked = await stat(marker).then(() => true, () => false)
  const linked = linkedPart(ctx.botDir, SETTINGS_LOCAL)
  if (linked) {
    if (wanted) await log?.(`server:telegram: ${linkedSays(linked)}. The Telegram plugin was not turned off for this agent`)
    return
  }
  const raw = await readFile(file, 'utf8').catch(() => null)
  let settings: Record<string, unknown> = {}
  if (raw !== null && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      settings = parsed as Record<string, unknown>
    } catch {
      if (wanted) await log?.(`server:telegram: ${file} is not valid JSON, so the Telegram plugin was not turned off for this agent; fix it`)
      return
    }
  }
  const ep = settings.enabledPlugins
  const plugins: Record<string, unknown> = ep && typeof ep === 'object' && !Array.isArray(ep) ? { ...(ep as Record<string, unknown>) } : {}

  if (wanted) {
    if (plugins[TELEGRAM_PLUGIN] === false) return // ours already, or the user's own: either way as wanted
    plugins[TELEGRAM_PLUGIN] = false
    await mkdir(join(ctx.botDir, '.claude'), { recursive: true })
    await writeFileAtomic(file, JSON.stringify({ ...settings, enabledPlugins: plugins }, null, 2) + '\n')
    await mkdir(ctx.stateDir, { recursive: true })
    await writeFile(marker, `${new Date().toISOString()}\n`)
    await log?.(`server:telegram: turned the Telegram plugin off for this agent in ${file} (a globally enabled plugin would still start and take the poller)`)
    return
  }
  if (!marked) return
  await unlink(marker).catch(() => {})
  if (plugins[TELEGRAM_PLUGIN] !== false) return // changed since: not ours to undo
  delete plugins[TELEGRAM_PLUGIN]
  const next: Record<string, unknown> = { ...settings }
  if (Object.keys(plugins).length) next.enabledPlugins = plugins
  else delete next.enabledPlugins
  await writeFileAtomic(file, JSON.stringify(next, null, 2) + '\n')
  await log?.(`server:telegram: BOT_CMD no longer loads it, so the Telegram plugin is no longer turned off in ${file}`)
}

const APP_GUARD_DENY = [
  ...['Edit', 'Write'].flatMap(t => ['//Applications/**', '//System/Applications/**', '~/Applications/**'].map(p => `${t}(${p})`)),
  ...CONTAINER_READ_DENY,
]

// An agent may remove and prune its own git worktrees, never with --force (it would drop
// uncommitted work). `remove:*` is a prefix rule, so the deny rules carry the --force limit:
// before or after the path, long or short, and git's abbreviations of it (`--fo`, `--forc`),
// so any option starting `--f` is denied. Also in the `git -C <checkout>` form. A deny always
// wins over an allow.
const WORKTREE_ALLOW = [
  'Bash(git worktree remove:*)', 'Bash(git worktree prune)',
  'Bash(git -C * worktree remove *)', 'Bash(git -C * worktree prune)',
]
const WORKTREE_DENY = [
  'Bash(git worktree remove --f*)',
  'Bash(git worktree remove -f*)',
  'Bash(git worktree remove * --f*)',
  'Bash(git worktree remove * -f*)',
  'Bash(git -C * worktree remove *--f*)',
  'Bash(git -C * worktree remove *-f*)',
]

interface HookEntry {
  type: string
  command: string
  /** Seconds before Claude Code gives up on the hook. */
  timeout?: number
}

/** The app guard's own limit in the agent's settings, in seconds. The guard answers by itself (RESOLVE_BUDGET_MS
 * for lookups, then at most AFTER_MS in all for its log lines and notices, about 4.5 s plus start-up), so this is
 * only a backstop and must stay above that: as we read Claude Code's hooks documentation, a hook that runs out
 * of time is a non-blocking error and the tool call goes ahead, so our own answer has to come first. Without a
 * limit Claude Code waits 600 s, which is what left an agent silent for ten minutes on a disk that did not answer. */
export const APP_GUARD_HOOK_TIMEOUT_S = 10

interface SessionStartBlock {
  matcher?: string
  hooks?: HookEntry[]
}

// The resume reminder says nothing in plain Claude Code in the agent's folder: only where the launcher's marker is set.
export const resumeReminderCommand = (): string => `if [ -n "$${AGENT_SESSION_ENV}" ]; then printf '%s\\n' '${RESUME_REMINDER}'; fi`

// The "back online" ping, as a SessionStart(startup) hook merged into a gitignored
// .claude/settings.local.json. Idempotent, and keeps any keys/hooks the bot set itself.
export async function provisionHooks(ctx: BotContext): Promise<void> {
  refuseLinkedSettings(ctx.botDir)
  await mkdir(join(ctx.botDir, '.claude'), { recursive: true })
  const settingsPath = join(ctx.botDir, '.claude', 'settings.local.json')

  let settings: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(await readFile(settingsPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      settings = parsed as Record<string, unknown>
    }
  } catch {
    // missing or unparsable: start fresh
  }

  const hooks =
    settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks)
      ? (settings.hooks as Record<string, unknown>)
      : {}
  settings.hooks = hooks

  let sessionStart: SessionStartBlock[] = Array.isArray(hooks.SessionStart) ? (hooks.SessionStart as SessionStartBlock[]) : []
  // Drop our own blocks (identified by the command), keep the rest. `limits-context` too,
  // so turning the feature OFF removes its hook on the next launch.
  sessionStart = sessionStart.filter(
    block =>
      !(block.hooks ?? []).some(
        h =>
          (h.command ?? '').includes('notify-restart') ||
          (h.command ?? '').includes('limits-context') ||
          (h.command ?? '').includes('schedules-context') ||
          (h.command ?? '').includes(RESUME_REMINDER),
      ),
  )
  // An absolute path to the harness THIS bot selected: PATH may hold another harness, where
  // the `internal` verb is unknown. Quoted for a harness dir with spaces.
  const launcher = launcherOf(ctx.harnessDir)
  sessionStart.push({
    matcher: 'startup',
    hooks: [{ type: 'command', command: `"${launcher}" internal notify-restart` }],
  })
  // PLAN_LIMIT_CONTEXT: how much of the Claude plan is left, told to the bot
  //   off                never.
  //   session (default)  at every session start, ~60 tokens.
  //   on | turn          also a per-turn advisory, silent while there is headroom. Opt-in,
  //                      since per-turn text is re-sent with the whole conversation.
  //
  // A provider bot spends none of that plan, so it never gets the hook.
  const mode = ctx.provider ? 'off' : (ctx.raw.PLAN_LIMIT_CONTEXT ?? 'session').trim().toLowerCase()
  const wantSession = mode === 'session' || mode === 'on' || mode === 'turn'
  const wantPerTurn = mode === 'on' || mode === 'turn'

  const limitsHook = (extra: string): HookEntry => ({
    type: 'command',
    command: `"${launcher}" internal limits-context${extra}`,
  })

  if (wantSession) {
    // `--always`: said even when there is plenty of room. On every kind of start, because a
    // session cleared by idle-clear is as blind as a fresh one; `notify-restart` above is not,
    // because it messages the operator. `fork` inherits its parent's context.
    sessionStart.push({ matcher: 'startup|resume|clear|compact', hooks: [limitsHook(' --always')] })
  }
  // Resume where you left off: on every kind of start, tell the agent to read its recent
  // messages first. Claude Code adds a hook's output to the session; other tools get the same
  // rule from their instructions file (AGENTS.md) and the skill.
  sessionStart.push({
    matcher: 'startup|resume|clear|compact',
    hooks: [{ type: 'command', command: resumeReminderCommand() }],
  })
  // Its own schedules, and which missed a run (schedules/glance.ts). Silent when it has none.
  sessionStart.push({
    matcher: 'startup|resume|clear|compact',
    hooks: [{ type: 'command', command: `"${launcher}" internal schedules-context --bot "${ctx.botName}" --dir "${ctx.botDir}" --home "${ctx.seeyouraiHome}"` }],
  })
  hooks.SessionStart = sessionStart

  // The app guard: no agent writes into an installed application without the owner's yes. A hard
  // deny on the edit tools, plus a PreToolUse hook that also catches Bash (lib/bot/app-guard.ts).
  const preTool: SessionStartBlock[] = (Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as SessionStartBlock[]) : [])
    .filter(block => !(block.hooks ?? []).some(h => (h.command ?? '').includes('internal app-guard')))
  preTool.push({
    matcher: 'Bash|Glob|Grep|Edit|Write|MultiEdit|NotebookEdit',
    hooks: [{ type: 'command', command: `"${launcher}" internal app-guard --bot "${ctx.botName}" --log "${ctx.logFile}"`, timeout: APP_GUARD_HOOK_TIMEOUT_S }],
  })
  hooks.PreToolUse = preTool
  const perms =
    settings.permissions && typeof settings.permissions === 'object' && !Array.isArray(settings.permissions)
      ? (settings.permissions as Record<string, unknown>)
      : {}
  const deny: unknown[] = Array.isArray(perms.deny) ? perms.deny : []
  for (const d of [...APP_GUARD_DENY, ...WORKTREE_DENY]) if (!deny.includes(d)) deny.push(d)
  perms.deny = deny
  // Merge, never overwrite: allow entries the owner added by hand stay.
  const allow: unknown[] = Array.isArray(perms.allow) ? perms.allow : []
  for (const a of WORKTREE_ALLOW) if (!allow.includes(a)) allow.push(a)
  perms.allow = allow
  settings.permissions = perms

  // As above: filter ours out, then re-add only if still wanted.
  let onPrompt: SessionStartBlock[] = Array.isArray(hooks.UserPromptSubmit)
    ? (hooks.UserPromptSubmit as SessionStartBlock[])
    : []
  onPrompt = onPrompt.filter(block => !(block.hooks ?? []).some(h => (h.command ?? '').includes('limits-context')))
  if (wantPerTurn) onPrompt.push({ hooks: [limitsHook('')] })
  if (onPrompt.length) hooks.UserPromptSubmit = onPrompt
  else delete hooks.UserPromptSubmit

  await writeFile(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)

  const giti = join(ctx.botDir, '.claude', '.gitignore')
  await ensureGitignoreLine(giti, '/settings.local.json')
}

const OWN_MCP_SERVERS = ['mail', 'web', 'scheduler', 'telegram', 'buzz']

// Claude Code asks "N new MCP servers found in this project" the first time it sees a server in a
// .mcp.json, and waits for a person (Esc switches them all off). The servers seeyourai wrote there
// itself are approved for it, by name, in the bot's own .claude/settings.local.json
// (enabledMcpjsonServers). Only entries that are ours (isChannelServerSpec) are named, never
// enableAllProjectMcpServers; a name the user put in disabledMcpjsonServers stays off, and every
// other key is kept. Unreadable JSON in either file is left as it is.
export async function provisionMcpApproval(ctx: BotContext): Promise<void> {
  await approveOwnMcpServers(ctx.botDir)
}

// Also done when the bot is made, before its first launch. Only the bot's own folder is written.
export async function approveOwnMcpServers(botDir: string): Promise<void> {
  let servers: Record<string, unknown>
  try {
    servers = JSON.parse(await readFile(join(botDir, '.mcp.json'), 'utf8'))?.mcpServers ?? {}
  } catch {
    return
  }
  for (const dir of [botDir]) {
    const file = join(dir, '.claude', 'settings.local.json')
    if (linkedPart(dir, SETTINGS_LOCAL)) continue
    let settings: Record<string, unknown> = {}
    const raw = await readFile(file, 'utf8').catch(() => null)
    if (raw !== null && raw.trim()) {
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
        settings = parsed as Record<string, unknown>
      } catch {
        continue
      }
    }
    const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    const enabled = names(settings.enabledMcpjsonServers)
    const disabled = names(settings.disabledMcpjsonServers)
    const add = OWN_MCP_SERVERS.filter(n => isChannelServerSpec(servers[n], n) && !enabled.includes(n) && !disabled.includes(n))
    if (!add.length) continue
    await mkdir(join(dir, '.claude'), { recursive: true })
    await writeFileAtomic(file, JSON.stringify({ ...settings, enabledMcpjsonServers: [...enabled, ...add] }, null, 2) + '\n')
    await ensureGitignoreLine(join(dir, '.claude', '.gitignore'), '/settings.local.json')
  }
}

const SETTINGS_LOCAL = '.claude/settings.local.json'
/** What a start writes in `.claude` and can do without: a link there is left alone and named. */
const OPTIONAL_WRITES = [
  '.claude/.gitignore',
  ...[TELEGRAM_RULE, ABOUT_YOU_RULE, SAFETY_RULE, LEARNING_RULE, ACT_THEN_TELL_RULE, HOST_RULE, SHAPE_SOUL_RULE].map(r => `.claude/${r}`),
]

/** The agent's safety settings (the app guard's deny rules and hook) are in this file: without them it is not started. */
function refuseLinkedSettings(botDir: string): void {
  // The file itself must not be a link at all: one that stays inside the folder would have that other file overwritten.
  const file = join(botDir, SETTINGS_LOCAL)
  const linked = linkedPart(botDir, SETTINGS_LOCAL) ?? (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? file : null)
  if (linked) throw new LinkedPathError(`${linkedSays(linked)}. The agent's safety settings live there, so it is not started without them`)
}

/** One line for each link that a start leaves alone. */
async function sayLinked(ctx: BotContext, log: Logger): Promise<void> {
  const found = new Set<string>()
  for (const rel of OPTIONAL_WRITES) {
    // A file that is itself a link is left alone too, also one that stays inside the folder.
    const path = join(ctx.botDir, rel)
    const linked = linkedPart(ctx.botDir, rel) ?? ((await lstat(path).catch(() => null))?.isSymbolicLink() ? path : null)
    if (linked) found.add(linked)
  }
  const skills = await linkedSkillsDir(ctx.botDir)
  if (skills) found.add(skills)
  // Below seeyourai's own link only the file itself counts.
  else if ((await lstat(join(ctx.botDir, '.claude', 'skills', '.gitignore')).catch(() => null))?.isSymbolicLink()) found.add(join(ctx.botDir, '.claude', 'skills', '.gitignore'))
  for (const path of found) await log(`${linkedSays(path)}. Nothing was written there`)
}

// Skills + hooks. A bot launched with `--restricted` ignores project settings and has no
// Skill tool, so it gets neither, and sends no back-online ping: the log says so.
export async function provisionAgentFolder(ctx: BotContext, log: Logger): Promise<void> {
  if (!ctx.restricted) refuseLinkedSettings(ctx.botDir)
  await sayLinked(ctx, log)
  if (ctx.restricted) {
    await log('restricted agent — not provisioning session hooks/skills (--restricted ignores them); it sends no back-online ping')
    return
  }
  await provisionSkills(ctx)
  await provisionHooks(ctx)
  await provisionMcpApproval(ctx)
}

