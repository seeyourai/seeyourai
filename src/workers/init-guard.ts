// A job's first `system/init` stream line says what Claude Code actually loaded. The job's folder is
// not trusted, so the runner checks that line against what we asked for and stops the job at once
// (fail closed) if anything else came in: another MCP server, a plugin that is not built in, a tool we
// did not allow, a skill or agent we do not know, no sandbox, or a key helper program.
//
// Slash commands are the one list that is not strict, because Claude Code adds built-in commands in
// almost every release and each one used to stop every job until this file was edited (#447). The
// report gives a command's name only, never where it came from. With setting sources on, user and project
// command files (`~/.claude/commands/x.md`, `.claude/commands/y.md`) appear as bare names, exactly like the
// built-in `clear`. Jobs run with `--setting-sources ''`, which keeps them out (re-probed on Claude Code
// 2.1.345), so this leniency only matters if that isolation ever breaks.
// What CAN be told apart is everything that carries a risk on its own: a plugin's command is
// `plugin:name` and its plugin is in `plugins`, an MCP prompt is `mcp__server__name` and its server is
// in `mcp_servers`, and any skill (user, project or plugin) is also in `skills`. So a new command is
// let through only when it is a bare name, it is not a skill, and nothing else unexpected loaded (no
// outside plugin, MCP server, skill or agent); each one is reported back so the runner can tell the owner.
// A new bundled SKILL or AGENT used to stop every job too, until this file was edited. They are treated the same
// way, with one more check: a user or project skill looks exactly like a bundled one in the report (a bare name),
// so the caller passes `localNames`, the names it finds as files in the job folder and the user's `.claude`
// folders. A new skill or agent is let through only when its name is NOT one of those, it is a bare name, only a
// few are new, and everything else above passed (no plugin, no extra MCP server, no extra tool).
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { linkChecker, type RealPathDeps } from '../lib/system/guarded-places.ts'
import { JOB_TOOLS, JOB_TOOLS_SERVER_NAME, SKILL_TOOL, WEB_TOOLS } from './job-command.ts'
import { SKILLS_PLUGIN_NAME } from '../link/package-names.ts'

/** What Claude Code 2.1.x ships with. A name outside these lists means something came from outside. */
export const BUNDLED_SKILLS = new Set([
  'deep-research', 'dataviz', 'update-config', 'verify', 'debug', 'code-review', 'simplify', 'batch', 'fewer-permission-prompts',
  'doctor', 'loop', 'claude-api', 'workflow-authoring', 'run', 'run-skill-generator', 'plugin-authoring', 'schedule', 'init', 'security-review',
  'keybindings-help', 'steward', 'ship-local', 'claude-approvals', 'computer-use', 'claude-in-chrome',
  // Anthropic's own claude.ai skills, which Claude Code syncs into ~/.claude/skills/synced and reports as built in.
  'built-in-browser', 'chrome-browser', 'docs', 'docx', 'google-workspace', 'import-memory', 'morning', 'pdf', 'pptx', 'skill-creator', 'xlsx',
])
export const BUNDLED_COMMANDS = new Set([
  ...BUNDLED_SKILLS,
  'agents', 'auto-mode-setup', 'autocompact', 'clear', 'color', 'compact', 'config', 'output-style', 'context', 'effort', 'fast', 'focus',
  'heapdump', 'mcp', 'model', '__remote-workflow', 'workflow-launch-exec', 'reload-plugins', 'reload-skills', 'rename', 'usage', 'insights',
  'recap', 'goal', 'list-agents', 'team-onboarding', 'help', 'cost', 'status', 'resume', 'review', 'login', 'logout', 'memory', 'permissions', 'plugin',
  'usage-credits', 'extra-usage',
  'add-dir', 'bug', 'export', 'hooks', 'ide', 'pr-comments', 'release-notes', 'terminal-setup', 'vim', 'tasks', 'rewind', 'btw', 'copy', 'diff',
])
export const BUNDLED_AGENTS = new Set(['claude', 'Explore', 'general-purpose', 'Plan', 'statusline-setup', 'claude-code-guide', 'web-fetch'])

/** Catches a whole command folder loading by accident; it does not stop a single planted command. */
export const MAX_NEW_COMMANDS = 6
/** What a new built-in command looks like: a bare lower-case name, no `plugin:` namespace and no `mcp__` prefix. */
const BARE_COMMAND = /^(?!mcp__)[a-z0-9_][a-z0-9_-]{0,63}$/

/** The most new bundled skills (and, separately, agents) one release is let through with. */
export const MAX_NEW_SKILLS = 3
const BARE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/**
 * `newCommands`: slash commands not on the list that were let through; the caller records them (see `firstSeen`).
 * `newSkills` / `newAgents`: bundled-looking ones not on the lists, let through for the same reason.
 */
export type InitCheck = { ok: true; newCommands?: string[]; newSkills?: string[]; newAgents?: string[] } | { ok: false; why: string }

/**
 * Where Claude Code reads a managed (organization) skill or agent folder: confirmed in its docs for macOS and Linux.
 * On WSL, Windows managed settings can apply as well and are not scanned, so a newly bundled name stays refused there.
 */
export const MANAGED_PATHS_CONFIRMED = true
export const MANAGED_DIRS = ['/Library/Application Support/ClaudeCode/.claude', '/etc/claude-code/.claude']
const onWsl = (): boolean => { try { return /microsoft/i.test(readFileSync('/proc/version', 'utf8')) } catch { return false } }

const MAX_FRONTMATTER_BYTES = 64 * 1024
/** Deepest folder and most entries one scan walks; past either, the answer is "cannot tell" and the job stops. */
export const MAX_SCAN_DEPTH = 12
export const MAX_SCAN_ENTRIES = 5000

/**
 * A skill or agent file's `name:` from its frontmatter (Claude Code lists it by that name): a string, null when the file
 * has no frontmatter or no name, undefined when it cannot be told (unreadable, no closing line within 64 KB, or a name
 * spread over several lines).
 */
function frontmatterName(file: string): string | null | undefined {
  let text: string
  let fd: number | undefined
  try {
    // Non-blocking open and a regular-file check: a FIFO or a link to /dev/zero can neither hang the worker nor fill its memory.
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK)
    if (!fstatSync(fd).isFile()) return undefined
    const buf = Buffer.alloc(MAX_FRONTMATTER_BYTES + 1)
    let n = 0
    for (;;) {
      const r = readSync(fd, buf, n, buf.length - n, null)
      if (r <= 0) break
      n += r
      if (n >= buf.length) break
    }
    text = buf.subarray(0, n).toString('utf8')
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR' ? null : undefined } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* gone */ } }
  text = text.replace(/^\uFEFF/, '')
  if (!/^---[ \t]*\r?\n/.test(text)) return null
  const close = /\r?\n---[ \t]*(\r?\n|$)/.exec(text.slice(3))
  if (!close) return undefined
  let name: string | null = null
  for (const line of text.slice(3, 3 + close.index).split(/\r?\n/)) {
    const strict = /^name:[ \t]*(["']?)([A-Za-z0-9][A-Za-z0-9_-]{0,63})\1[ \t]*$/.exec(line)
    // Only a blank line, a comment, an indented line or a plain `key:` is understood; anything else (a flow mapping, an escaped or quoted key) cannot be told.
    if (!(line.trim() === '' || line.startsWith('#') || /^\s/.test(line) || /^[A-Za-z0-9_-]+:/.test(line))) return undefined
    if (strict) name = strict[2]!
    else if (/^\s*["']?name["']?\s*:/.test(line)) return undefined
  }
  return name
}

/**
 * Names (lower case) of user, project and managed skills, commands and agents that exist as files, found at any depth
 * (agents are found recursively; synced skills sit in sub-folders). `roots` are folders that may hold `.claude/`;
 * `direct` are skill/agent/command folders read as they are (such as $CLAUDE_CONFIG_DIR/skills). Both the file or
 * skill-folder name and the frontmatter `name:` are returned. A folder that does not exist is fine; any other read
 * error, a cap hit, or a frontmatter that cannot be read returns `undefined` so the caller stops the job (fail closed).
 * Synchronous, so it can run when the report arrives.
 * A link that leads to another drive or a guarded folder is never followed or listed (macOS would hold the whole program
 * until the owner answers): the link goes into `unread`, and an entry that is one counts by its own file name where that
 * can be a name (directly in `skills`, not ending in .md; in `commands` and `agents`, ending in .md). Without
 * `unread` such a link gives `undefined`. `places` says whose home it is (and stands in for the platform in tests).
 */
export function localExtensionNames(roots: readonly string[], direct: readonly string[] = [], syncedOut?: Set<string>, syncRoots: ReadonlySet<string> = new Set(), unread?: Set<string>, places: RealPathDeps = {}): string[] | undefined {
  const out = new Set<string>()
  let seen = 0
  const linkInto = linkChecker(places)
  /** `p` is not to be opened: the link on the way to it is written down. */
  const closed = (p: string): boolean => {
    const link = linkInto(p)
    if (link) unread?.add(link)
    return link !== null
  }
  /** `synced`: under one of Claude Code's own folders for account skills. `trash`: under the one for skills it put away. */
  const walk = (d: string, depth: number, skillsOnly: boolean, synced = false, trash = false): boolean => {
    const into = synced && syncedOut ? syncedOut : out
    if (depth > MAX_SCAN_DEPTH) return false
    let list: import('node:fs').Dirent[]
    try { list = readdirSync(d, { withFileTypes: true }) } catch (e) {
      const c = (e as NodeJS.ErrnoException).code
      return c === 'ENOENT' || c === 'ENOTDIR'
    }
    for (const f of list) {
      if (++seen > MAX_SCAN_ENTRIES) return false
      const path = join(d, f.name)
      let isDir = f.isDirectory()
      if (f.isSymbolicLink() && closed(path)) {
        // A folder or a file, and under which name inside: not to be told. Its own name counts.
        if (skillsOnly ? depth === 0 && !/\.md$/i.test(f.name) : /\.md$/i.test(f.name)) {
          into.add(f.name.toLowerCase())
          into.add(f.name.replace(/\.md$/i, '').toLowerCase())
        }
        if (!unread) return false
        continue
      }
      if (f.isSymbolicLink()) { try { isDir = statSync(path).isDirectory() } catch { return false } }
      if (isDir) {
        let skillFile: import('node:fs').Dirent | undefined
        try { skillFile = readdirSync(path, { withFileTypes: true }).find(e => /^skill\.md$/i.test(e.name)) } catch { return false }
        if (skillFile) {
          into.add(f.name.toLowerCase())
          const file = join(path, skillFile.name)
          // The way to `path` is checked already, so only a file that is itself a link can lead elsewhere.
          const n = skillFile.isSymbolicLink() && closed(file) ? (unread ? null : undefined) : frontmatterName(file)
          if (n === undefined) return false
          if (n) into.add(n.toLowerCase())
          // Of a skill that was put away only the name counts: what is inside it can be deep, and grows with every account that was used.
          // Accepted: a SKILL.md further down in it is not seen (Claude Code runs nothing from this folder).
          if (trash) continue
        }
        // `skills/synced/` is Claude Code's own root for the skills of the user's claude.ai account: the source of several built-in names, so kept apart from local names.
        // `skills/.trash/` is where it puts those of an account that is signed in here no longer: the same names.
        const own = skillsOnly && depth === 0 && syncRoots.has(d)
        const away = trash || (own && f.name === '.trash')
        if (!walk(path, depth + 1, skillsOnly, synced || away || (own && f.name === 'synced'), away)) return false
      } else if (!skillsOnly && /\.md$/i.test(f.name) && f.name !== 'SKILL.md') {
        into.add(f.name.replace(/\.md$/i, '').toLowerCase())
        const n = frontmatterName(path)
        if (n === undefined) return false
        if (n) into.add(n.toLowerCase())
      }
    }
    return true
  }
  const dirs = [...roots.flatMap(r => ['skills', 'commands', 'agents'].map(sub => join(r, '.claude', sub))), ...direct]
  for (const d of dirs) {
    if (closed(d)) { if (!unread) return undefined; continue }
    if (!walk(d, 0, basename(d) === 'skills')) return undefined
  }
  return [...out]
}

/** The folders to scan for a job: every folder from the job's up to the user's home (and the top, if it is outside home), the home itself, the config dir, the managed dirs. */
export function localScanPlaces(o: { jobDir: string; userHome: string; ambientHome?: string; configDir?: string }): { roots: string[]; direct: string[] } {
  const roots = new Set<string>([o.userHome, ...(o.ambientHome ? [o.ambientHome] : []), ...MANAGED_DIRS.map(d => dirname(d))])
  let d = o.jobDir
  for (let i = 0; i < 64; i++) {
    roots.add(d)
    if (d === o.userHome || dirname(d) === d) break
    d = dirname(d)
  }
  const direct = o.configDir ? ['skills', 'commands', 'agents'].map(x => join(o.configDir!, x)) : []
  return { roots: [...roots], direct }
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : String((x as { name?: unknown })?.name ?? '?'))) : [])

/** Check a parsed init event. `localNames`: user and project skill, command and agent names found on disk (see `localExtensionNames`). `withTools`: the job's own tool server is expected, and is the only server allowed. */
export function checkInit(init: Record<string, unknown>, o: { withTools: boolean; localNames?: readonly string[]; /** Names found under `skills/synced/` (the user's claude.ai skills): not shadows of built-in names, but still local when not on the built-in lists. */ syncedNames?: readonly string[]; /** Tests: stands in for MANAGED_PATHS_CONFIRMED. */ managedPathsConfirmed?: boolean; /** An Agent SDK job: its key comes from the key helper the worker wrote, and from nowhere else. */ keyHelper?: boolean; /** The agent package's skills plugin (--plugin-dir) is expected: this one plugin, these skills, and the Skill tool. */ skillsPlugin?: { dir: string; skills: string[] }; /** `job run --web`: WEB_TOOLS are expected too, and nothing else of the web. */ web?: boolean; /** Links the scan did not follow (`localExtensionNames`): nothing new is let through, as their names are not all known. */ unread?: readonly string[] }): InitCheck {
  const ver = typeof init.claude_code_version === 'string' ? init.claude_code_version.slice(0, 40) : 'this version'
  const added = (what: string, list: string[]): InitCheck => ({ ok: false, why: `Claude Code ${ver} added ${what} ${list.slice(0, 5).map(x => `'${x}'`).join(', ')}; update the allowlist in init-guard.ts` })
  const bad = (why: string): InitCheck => ({ ok: false, why })
  // With a link unread, only the built-in lists pass: a new name could be the person's own. Left over, and accepted: a
  // linked skill or agent whose inner `name:` copies a built-in one is not seen, and with a whole skills folder linked, a
  // skill folder named like a built-in one is not seen either (jobs load no user files to begin with).
  const unread = o.unread ?? []
  const hidden = (what: string, list: string[]): InitCheck => bad(`Claude Code ${ver} loaded ${what} ${list.slice(0, 5).map(x => `'${x.slice(0, 80)}'`).join(', ')}, not on the built-in list, and it cannot be told from your own: ${unread[0]}${unread.length > 1 ? ` (and ${unread.length - 1} more)` : ''} is a link to another drive or a guarded folder, which was not read`)
  const servers = Array.isArray(init.mcp_servers) ? init.mcp_servers as Array<{ name?: unknown; status?: unknown }> : null
  if (!servers) return bad('the start-up report has no MCP server list')
  if (o.withTools) {
    if (servers.length !== 1 || servers[0]?.name !== JOB_TOOLS_SERVER_NAME || servers[0]?.status !== 'connected') {
      return bad(`MCP servers were ${servers.map(s => `${String(s?.name)}:${String(s?.status)}`).join(', ') || 'none'}, not only the job server connected`)
    }
  } else if (servers.length) return bad(`an MCP server was loaded: ${names(servers).join(', ')}`)
  const plugins = Array.isArray(init.plugins) ? init.plugins as Array<{ path?: unknown; name?: unknown }> : null
  if (!plugins) return bad('the start-up report has no plugin list')
  const sk = o.skillsPlugin
  const mine = new Set((sk?.skills ?? []).map(n => `${SKILLS_PLUGIN_NAME}:${n}`))
  const sameDir = (p: unknown) => typeof p === 'string' && sk !== undefined && (p === sk.dir || p.replace(/^\/private/, '') === sk.dir.replace(/^\/private/, ''))
  const outside = plugins.filter(p => p?.path !== 'builtin' && !(sk && p?.name === SKILLS_PLUGIN_NAME && sameDir(p.path)))
  if (outside.length) return bad(`a plugin that is not built in was loaded: ${names(outside).join(', ')}`)
  const tools = names(init.tools)
  const allowed = new Set([...JOB_TOOLS.split(','), ...(sk ? [SKILL_TOOL] : []), ...(o.web ? WEB_TOOLS : [])])
  const extra = tools.filter(t => !allowed.has(t) && !(o.withTools && t.startsWith(`mcp__${JOB_TOOLS_SERVER_NAME}__`)))
  if (extra.length) return bad(`unexpected tools: ${extra.slice(0, 5).join(', ')}`)
  // A new skill or agent passes only if it is a bare name that is not a user/project file and there are only a few.
  // `localNames` missing means the caller could not look, so nothing new is let through (fail closed).
  const local = new Set((o.localNames ?? []).map(n => n.toLowerCase()))
  const synced = new Set((o.syncedNames ?? []).map(n => n.toLowerCase()))
  // A user skill or agent with a bundled name can shadow the bundled one, so it stops the job. Built-in COMMAND names are not checked: a repo's own commands/review.md is common and cannot replace a skill.
  const bundledLower = new Set([...BUNDLED_SKILLS, ...BUNDLED_AGENTS].map(n => n.toLowerCase()))
  const shadow = [...local].filter(n => bundledLower.has(n))
  if (shadow.length) {
    // A name taken from a link that was not read: say which link, as nothing else shows where the name comes from.
    // Only a link that counts by its own name (see `localExtensionNames`).
    const counts = (l: string) => { const at = l.split(/[\\/]/); const i = at.lastIndexOf('skills'); return i < 0 ? /\.md$/i.test(l) : i === at.length - 2 && !/\.md$/i.test(l) }
    const from = unread.find(l => counts(l) && shadow.includes(basename(l).replace(/\.md$/i, '').toLowerCase()))
    return bad(`a user, project or managed skill, command or agent has the name of a built-in one: ${shadow.slice(0, 5).map(x => `'${x.slice(0, 80)}'`).join(', ')}${from ? ` (${from} is a link to another drive or a guarded folder, which was not read, so it counts by its own name)` : ''}`)
  }
  const fresh = (list: string[], what: string): string[] | InitCheck => {
    if (!list.length) return []
    if (unread.length) return hidden(what, list)
    if (!o.localNames || !(o.managedPathsConfirmed ?? (MANAGED_PATHS_CONFIRMED && !onWsl()))) return added(what, list)
    const mine2 = list.filter(n => local.has(n.toLowerCase()) || synced.has(n.toLowerCase()) || !BARE_NAME.test(n))
    if (mine2.length) return added(what, mine2)
    if (list.length > MAX_NEW_SKILLS) return added(`${list.length} ${what}s at once, more than a release adds, such as`, list)
    return list
  }
  const newSkills = fresh(names(init.skills).filter(s => !BUNDLED_SKILLS.has(s) && !mine.has(s)), 'the skill')
  if (!Array.isArray(newSkills)) return newSkills
  const newAgents = fresh(names(init.agents).filter(s => !BUNDLED_AGENTS.has(s)), 'the agent')
  if (!Array.isArray(newAgents)) return newAgents
  // Every check above has passed: no outside plugin, no MCP server but ours, no unknown skill or agent. Only now
  // may a new slash command be taken as one of Claude Code's own (see the top of this file).
  const cmds = names(init.slash_commands).filter(s => !BUNDLED_COMMANDS.has(s) && !mine.has(s))
  const localCmd = cmds.filter(s => (local.has(s.toLowerCase()) || synced.has(s.toLowerCase())) && !newSkills.includes(s))
  if (localCmd.length) return bad(`a user or project command was loaded: ${localCmd.slice(0, 5).map(x => `'${x.slice(0, 80)}'`).join(', ')}`)
  const shady = cmds.filter(s => !BARE_COMMAND.test(s))
  if (shady.length) return bad(`a slash command from a plugin or an MCP server was loaded: ${shady.slice(0, 5).map(x => `'${x.slice(0, 80)}'`).join(', ')}`)
  if (cmds.length && unread.length) return hidden('the slash command', cmds)
  if (cmds.length > MAX_NEW_COMMANDS) return added(`${cmds.length} slash commands at once, more than a release adds, such as`, cmds)
  if (init.sandbox_enabled !== true) return bad('the sandbox was not on')
  if (init.permissionMode !== 'dontAsk') return bad(`the permission mode was ${String(init.permissionMode)}, not dontAsk`)
  if (o.keyHelper) {
    // The job is billed to an API key; any other source (a plan login, an environment key) means the bill would go somewhere else.
    if (init.apiKeySource !== 'apiKeyHelper') return bad(`the API key did not come from the job's key file (source: ${String(init.apiKeySource).slice(0, 40)})`)
  } else if (init.apiKeySource === 'apiKeyHelper') return bad('the key came from a helper program')
  return { ok: true, ...(cmds.length ? { newCommands: cmds } : {}), ...(newSkills.length ? { newSkills } : {}), ...(newAgents.length ? { newAgents } : {}) }
}

/** The most names kept in the seen-names file. */
export const MAX_SEEN_NAMES = 200

/**
 * The names never reported before, so the owner hears about each new command once. The names already told are kept
 * in a small file (`file`, bounded to the newest MAX_SEEN_NAMES) so a restart does not repeat them.
 */
export async function noticeNewCommands(list: readonly string[], file: string): Promise<string[]> {
  let known: string[] = []
  try {
    const v = JSON.parse(await readFile(file, 'utf8'))
    if (Array.isArray(v)) known = v.filter((x): x is string => typeof x === 'string')
  } catch { /* none yet, or unreadable: start again */ }
  const have = new Set(known)
  const fresh = [...new Set(list)].filter(n => !have.has(n))
  if (!fresh.length) return []
  await mkdir(dirname(file), { recursive: true, mode: 0o700 }).catch(() => {})
  await writeFileAtomic(file, `${JSON.stringify([...known, ...fresh].slice(-MAX_SEEN_NAMES))}\n`, { mode: 0o600 }).catch(() => {})
  return fresh
}

/**
 * Claude Code's Linux sandbox needs `bwrap` (bubblewrap) and `socat`. With one missing it stops before its start-up
 * report (it is set to fail rather than run unsandboxed). Returns the first message when one is missing, else null.
 * `which` and `platform` are passed so tests need no real PATH.
 */
export function missingSandboxTool(which: (name: string) => string | null | undefined, platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'linux') return null
  for (const name of ['bwrap', 'socat']) {
    if (!which(name)) return `Claude Code's sandbox needs ${name} on Linux: install it (for example: sudo apt install ${name === 'bwrap' ? 'bubblewrap' : name})`
  }
  return null
}

/**
 * Why a job is refused when Ubuntu's AppArmor blocks Claude Code's nested user namespace and seeyourai's own bwrap copy
 * is not usable (docs/WORKERS.md#linux-ubuntus-user-namespace-restriction). It stops before any model call; the job never
 * runs unsandboxed. The state is the one from detectJobSandbox.
 */
export function sandboxExceptionRefusal(state: 'unsupported' | 'missing' | 'stale' | 'unsafe' | 'broken'): string {
  switch (state) {
    case 'missing':
      return "Claude Code's sandbox can't start here: Ubuntu's AppArmor blocks its nested user namespace. Run once on this computer: `seeyourai worker sandbox install` (asks for your password)."
    case 'stale':
      return "seeyourai's copy of bwrap differs from /usr/bin/bwrap (bubblewrap was updated without apt). Run: `seeyourai worker sandbox install`."
    case 'unsafe':
      return "seeyourai's copy of bwrap is not a plain file owned by root (or its folder is not), or others can write to it, or it has a setuid bit, so it is not used. Run: `seeyourai worker sandbox install`."
    case 'broken':
      return "Claude Code's sandbox can't start here: seeyourai's copy of bwrap still fails the sandbox check. Run: `seeyourai worker sandbox install`."
    case 'unsupported':
      return "Claude Code's sandbox can't start here: Ubuntu's AppArmor blocks its nested user namespace, and AppArmor can't load a profile on this computer, so the exception can't be installed."
  }
}

/** What a first event that is not the start-up report was: its type/subtype and a short error text when it has one. */
export function describeFirstEvent(o: Record<string, unknown>, mask: (text: string) => string = t => t): string {
  const kind = [o.type, o.subtype].filter((x): x is string => typeof x === 'string').map(x => x.slice(0, 40)).join('/') || 'unknown'
  const text = typeof o.result === 'string' ? o.result : typeof o.error === 'string' ? o.error : typeof (o.error as { message?: unknown } | undefined)?.message === 'string' ? (o.error as { message: string }).message : ''
  const line = mask(text).replace(/\r/g, '').split('\n').map(l => l.trim()).find(Boolean) ?? ''
  const err = o.is_error === true || o.type === 'error' ? ' error' : ''
  return `the first event was ${kind}${err}${line ? `: ${line.length > 200 ? `${line.slice(0, 199)}…` : line}` : ''}, not the start-up report`
}
