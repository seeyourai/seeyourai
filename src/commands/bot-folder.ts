// What the watchdog puts into a bot's folder before each launch: the harness's skills (as
// gitignored symlinks), its session hooks, and the Telegram channel's .env. The relaunch loop
// itself is watchdog.ts.

import { appendFile, lstat, mkdir, readFile, readdir, readlink, realpath, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { launcherOf } from '../lib/core/assets.ts'
import { ensureBotSkillsDir, harnessSkillsDir } from '../lib/bot/skills-dir.ts'

async function ensureGitignoreLine(path: string, line: string): Promise<void> {
  let content = ''
  try {
    content = await readFile(path, 'utf8')
  } catch {
    // no .gitignore yet — appendFile below creates it.
  }
  if (content.split('\n').includes(line)) return
  await appendFile(path, `${line}\n`)
}

// Harness skills as gitignored symlinks in the bot. A bot's own (non-symlink) skill of the
// same name is never replaced. The harness's skills are in `.agents/skills/`; they land in the
// bot's `.claude/skills`, which in a newer bot is itself a link to its `.agents/skills/`
// (lib/bot/skills-dir.ts).
export async function provisionSkills(ctx: BotContext): Promise<void> {
  const src = await harnessSkillsDir(ctx.harnessDir)
  if (!src) return
  let names: string[]
  try {
    const entries = await readdir(src, { withFileTypes: true })
    names = entries.filter(e => e.isDirectory()).map(e => e.name)
  } catch {
    return
  }

  const destRoot = await ensureBotSkillsDir(ctx.botDir)
  const giti = join(destRoot, '.gitignore')

  for (const name of names) {
    const s = join(src, name)
    const dest = join(destRoot, name)

    let destExists = false
    let destIsSymlink = false
    try {
      const st = await lstat(dest)
      destExists = true
      destIsSymlink = st.isSymbolicLink()
    } catch {
      // dest doesn't exist — fine, we'll create it.
    }
    if (destExists && !destIsSymlink) continue // bot's own skill wins

    if (destIsSymlink) await unlink(dest).catch(() => {})
    await symlink(s, dest).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
    })

    await ensureGitignoreLine(giti, `/${name}`)
  }

  await pruneRetiredSkillLinks(ctx.harnessDir, destRoot, giti)

  if (await Bun.file(giti).exists()) {
    await ensureGitignoreLine(giti, '/.gitignore')
  }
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
  const lines = (await readFile(giti, 'utf8').catch(() => '')).split('\n')
  await writeFile(giti, lines.filter(l => !gone.includes(l)).join('\n'))
}

// The Telegram plugin runs as a SUBPROCESS that does not inherit the agent's env: it reads
// the token from `$TELEGRAM_STATE_DIR/.env` and exits without it. Its tools stay
// registered, but nothing is received. So write it (0600) on every launch.
export async function provisionTelegramEnv(ctx: BotContext): Promise<void> {
  if (!ctx.botCmd.includes('telegram') || !ctx.telegramBotToken) return
  await mkdir(ctx.telegramStateDir, { recursive: true, mode: 0o700 })
  const lines = [`TELEGRAM_BOT_TOKEN=${ctx.telegramBotToken}`]
  if (ctx.telegramChatId) lines.push(`TELEGRAM_CHAT_ID=${ctx.telegramChatId}`)
  await writeFile(join(ctx.telegramStateDir, '.env'), `${lines.join('\n')}\n`, { mode: 0o600 })
}

interface HookEntry {
  type: string
  command: string
}

interface SessionStartBlock {
  matcher?: string
  hooks?: HookEntry[]
}

// The "back online" ping, as a SessionStart(startup) hook merged into a gitignored
// .claude/settings.local.json. Idempotent, and keeps any keys/hooks the bot set itself.
export async function provisionHooks(ctx: BotContext): Promise<void> {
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
        h => (h.command ?? '').includes('notify-restart') || (h.command ?? '').includes('limits-context'),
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
  hooks.SessionStart = sessionStart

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

// Skills + hooks. A bot launched with `--restricted` ignores project settings and has no
// Skill tool, so it gets neither, and sends no back-online ping: the log says so.
export async function provisionAgentFolder(ctx: BotContext, log: Logger): Promise<void> {
  if (ctx.restricted) {
    await log('restricted bot — not provisioning session hooks/skills (--restricted ignores them); it sends no back-online ping')
    return
  }
  await provisionSkills(ctx)
  await provisionHooks(ctx)
}

