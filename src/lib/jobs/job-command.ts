// How a worker runs one job: the exact `claude` command line, its environment and its settings
// file. Pure, so every line of it is tested (tests/workers.test.ts).
//
// Modelled on lib/claude/claude-oneshot.ts, which does the same for untrusted text, with tools:
// a fresh one-off session in the job's own folder, no CLAUDE.md/AGENTS.md, skills, plugins (so
// no Telegram plugin), hooks or MCP servers, no saved session, nobody to answer a permission
// prompt, and Claude Code's own Bash sandbox with writes only in the job folder.

import { join } from 'node:path'
import { homedir, userInfo } from 'node:os'
import { COMPAT_ENV } from '../harness/grok.ts'
import { CONTAINER_DIRS } from '../bot/app-guard.ts'
import { JOB_HARNESSES, type JobHarness } from './job-store.ts'

/** How a job's Claude Code starts its tool server (commands/job-tools-server.ts): the command and its arguments. */
export interface JobToolServer { command: string; args: string[] }

/**
 * How the job's tool server is started. Bun reads `bunfig.toml` (a `preload` runs any code) and `.env` from the
 * folder it starts in, and the server is not inside the job's sandbox, so it must never start in the job's folder
 * (which the job writes). It starts in `runDir`, which the job cannot write; a run from source (`bun x.ts`) is also told
 * to ignore `.env` and to use `emptyConfig` (the null device) as its config.
 */
export function toolServerCommand(o: { runDir: string; argv: readonly string[]; bridgeDir: string; emptyConfig?: string }): JobToolServer {
  const argv = o.emptyConfig && o.argv[1]?.endsWith('.ts')
    ? [o.argv[0]!, '--no-env-file', `--config=${o.emptyConfig}`, ...o.argv.slice(1)]
    : [...o.argv]
  return { command: '/bin/sh', args: ['-c', 'cd "$1" && shift && exec "$@"', 'sh', o.runDir, ...argv, '--dir', o.bridgeDir] }
}
/** The name its tools carry (`mcp__job__ask`). */
export const JOB_TOOLS_SERVER_NAME = 'job'

export { MAX_ALLOW_HOSTS, validateAllowHosts } from './allow-hosts.ts'

/** The tools a job gets. No WebFetch/WebSearch in step 1 (owner's call to widen). */
export const JOB_TOOLS = 'Bash,Read,Edit,Write,Glob,Grep'
/** Added to the list only when the agent's skills plugin is given (--plugin-dir): the model needs it to use a skill. */
export const SKILL_TOOL = 'Skill'
/** The name of the plugin the agent package's skills are loaded from; each skill is `<this>:<skill>`. */
export const SKILLS_PLUGIN_NAME = 'agent-skills'

const HARNESS_ALIASES: Record<string, JobHarness> = {
  '': 'claude',
  claude: 'claude',
  'claude-code': 'claude',
  antigravity: 'antigravity',
  agy: 'antigravity',
  grok: 'grok',
  'grok-build': 'grok',
  codex: 'codex',
  'openai-codex': 'codex',
  ollama: 'ollama',
}

export function normalizeJobHarness(raw: string): JobHarness | null {
  return HARNESS_ALIASES[raw.trim().toLowerCase()] ?? null
}

export function validateJobModel(raw: string): { ok: true; model: string } | { ok: false; error: string } {
  const model = raw.trim()
  if (!model || model.length > 200 || /[\s\x00-\x1f\x7f]/.test(model) || model.startsWith('-')) {
    return { ok: false, error: `invalid --model ${JSON.stringify(raw)}` }
  }
  return { ok: true, model }
}

export function findHarnessBin(bin: string, pathEnv: string | undefined = process.env.PATH, userHome: string = homedir()): string | null {
  return Bun.which(bin, { PATH: [pathEnv, join(userHome, '.local', 'bin')].filter(Boolean).join(':') })
}

/**
 * The exact command line for Claude Code. The prompt goes on stdin; the settings by file.
 *
 * `--setting-sources ''` and `--strict-mcp-config`, and NOT `--safe-mode`: safe mode starts no MCP server at all
 * (not even one named by --mcp-config), so the job's own tool server could never connect. Without it, these two
 * flags alone were probed against Claude Code 2.1.341 with a throwaway home, a mock API and a hostile job folder
 * (project and local settings with apiKeyHelper, hooks, env and allow-all permissions, .mcp.json, CLAUDE.md,
 * CLAUDE.local.md, rules, AGENTS.md, skills, agents, commands, a plugin marketplace; user-level settings, memory,
 * skills and commands in the home): none of it loaded, and the one server named here connected. The same probe
 * with project and local sources on loaded every one of them. Auto memory is off by env (jobEnv). An agent package
 * (lib/jobs/agent-package.ts) is given the one safe way: `--append-system-prompt-file` naming a file in a READ-ONLY
 * folder outside the job's folder.
 */
export function jobArgs(claudeBin: string, settingsFile: string, model?: string, promptFile?: string, toolServer?: JobToolServer, streamInput?: boolean, pluginDir?: string): string[] {
  return [
    claudeBin, '-p',
    // An instance keeps its stdin open and is sent turns as stream-json messages; a job's prompt is all of its input.
    ...(streamInput ? ['--input-format', 'stream-json'] : []),
    '--output-format', 'stream-json', '--verbose',
    // Still strict: no user or project server loads. The only one is this job's own tool server.
    '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: toolServer ? { [JOB_TOOLS_SERVER_NAME]: { command: toolServer.command, args: toolServer.args } } : {} }),
    '--setting-sources', '', // none: only the file below
    '--settings', settingsFile,
    '--tools', pluginDir ? `${JOB_TOOLS},${SKILL_TOOL}` : JOB_TOOLS,
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--no-chrome',
    ...(promptFile ? ['--append-system-prompt-file', promptFile] : []),
    // The package's skills, live: a read-only folder outside the job's, loaded as a plugin (nothing in the job's folder is).
    ...(pluginDir ? ['--plugin-dir', pluginDir] : []),
    ...(model ? ['--model', model] : []),
  ]
}

// An ALLOWLIST: a worker's own bots' tokens, its seeyourai settings and its GitHub login are
// in the environment it was started from, and none of it may reach a job, including variables
// invented later. Signing in is by the worker's Claude login (its plan), not an API key.
const PASS_ENV = [
  'HOME', 'PATH', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
  // How Claude Code signs in with the worker's plan. On macOS the login itself is in the keychain.
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN',
] as const

/** Only Claude Code (and Ollama's, which drops the token) signs in with these; another tool's job never gets them. */
const LOGIN_ENV = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']

/** A PATH with only absolute entries: an empty or relative one would find programs in the job's checkout (a repo's own `git`). */
export function absolutePath(path: string): string {
  return path.split(':').filter(p => p.startsWith('/')).join(':')
}

export function jobEnv(ambient: Record<string, string | undefined>, o: { claudeLogin?: boolean } = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of PASS_ENV) if (ambient[k] && (o.claudeLogin !== false || !LOGIN_ENV.includes(k))) env[k] = ambient[k]!
  if (env.PATH) env.PATH = absolutePath(env.PATH)
  if (!env.USER) {
    try { env.USER = userInfo().username } catch { /* keychain lookup may then fail; reported as such */ }
  }
  return {
    ...env,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    // git in the job never runs a repo's hooks or file-system monitor program (a job's clone is untrusted input).
    // The sandbox denies the user's home, so git must not read ~/.gitconfig or ~/.config/git/config (it fails with "Operation
    // not permitted"); GIT_CONFIG_GLOBAL set skips both, and the system file is skipped too: a job's git config is only what is here.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    // With no global config a commit would need a name and email git can only guess from the host (and fails on many
    // Linux hosts): every job commits as this neutral identity, never the user's own.
    GIT_AUTHOR_NAME: 'seeyourai job', GIT_AUTHOR_EMAIL: 'job@seeyourai.invalid',
    GIT_COMMITTER_NAME: 'seeyourai job', GIT_COMMITTER_EMAIL: 'job@seeyourai.invalid',
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null',
    // The XDG global excludes file (~/.config/git/ignore) is read apart from the config files above, and the sandbox denies it ("Operation not permitted").
    GIT_CONFIG_KEY_2: 'core.excludesFile', GIT_CONFIG_VALUE_2: '/dev/null',
  }
}

/**
 * The job's own temp folder: inside its folder, so the sandbox (which writes only there) already lets it write, and nothing
 * new is opened. A repo's tests that use os.tmpdir() (or $TMP / $TEMP on other tools) then run in the job. On macOS Claude Code
 * overrides TMPDIR inside its Bash sandbox with /tmp/claude-<uid>; TMP and TEMP still reach the job there.
 * The worker makes it after the checkout (workspace.ts makeJobTmpDir), with a `.gitignore` of `*` so the job never commits it.
 */
export const JOB_TMP_NAME = '.seeyourai-tmp'
export const jobTmpDir = (jobDir: string): string => join(jobDir, JOB_TMP_NAME)
export const TMP_ENV = ['TMPDIR', 'TMP', 'TEMP'] as const

/** The environment with every temp variable pointing at the job's own temp folder (unchanged without one). */
export function withJobTmp(env: Record<string, string>, tmpDir?: string): Record<string, string> {
  if (!tmpDir) return env
  const out = { ...env }
  for (const k of TMP_ENV) out[k] = tmpDir
  return out
}

/** A rule's path as Claude Code reads it: an absolute path needs a leading `//`. */
const abs = (p: string) => `/${p.replace(/\/+$/, '')}/**`

export const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.replace(/\/+$/, '') + '/')

/** Where this machine's tmux sockets live (agents run in tmux with permissions off: a job must not `send-keys` into one). */
export function tmuxSocketDirs(o: { uid: number; platform: string; tmuxTmpdir?: string }): string[] {
  const base = o.platform === 'darwin' ? '/private/tmp' : '/tmp'
  return [...new Set([`${base}/tmux-${o.uid}`, ...(o.tmuxTmpdir ? [`${o.tmuxTmpdir.replace(/\/+$/, '')}/tmux-${o.uid}`] : [])])]
}

/**
 * The worker's private places a job must not touch: everything in the seeyourai home but the
 * jobs folder (its tokens, its bots' declarations and channels), the default home too, the
 * worker's bots' folders, and the usual secrets in the user's home. Never a folder that holds
 * the job's own (deny wins over allow, so that would lock the job out of its own work).
 */
/** What a network-allowed job still needs from the user's home: toolchains and their caches, never settings or logins. */
const HOME_KEEP = new Set(['.bun', '.nvm', '.volta', '.pyenv', '.rustup', '.deno', '.sdkman', '.asdf', '.rbenv', '.cache', '.npm', 'go'])
/** Folders of the home that mix tools with secrets: only these children stay readable. */
const HOME_KEEP_CHILDREN: Record<string, string[]> = { '.local': ['bin'], '.cargo': ['bin', 'registry', 'git'] }

/**
 * A job that may reach the network could send out what it can read, so its home is closed except toolchains: every entry of the
 * user's home but those (shell histories, ~/Library, other checkouts, cloud and registry logins, ...), and all of ~/.local and
 * ~/.cargo but their program and registry folders. `listing` is a directory listing of the home (and of those two folders).
 * Entries that hold the job's own folder or the package are left to privatePlaces, which drops them.
 */
export function homeDenyEntries(o: { userHome: string; entries: readonly string[]; children?: Readonly<Record<string, readonly string[]>> }): string[] {
  const out: string[] = []
  for (const e of o.entries) {
    if (e === '.' || e === '..' || HOME_KEEP.has(e)) continue
    const keep = HOME_KEEP_CHILDREN[e]
    if (keep && o.children?.[e]) { for (const c of o.children[e]!) if (!keep.includes(c)) out.push(join(o.userHome, e, c)); continue }
    out.push(join(o.userHome, e))
  }
  return out
}

export function privatePlaces(o: { jobDir: string; userHome: string; seeyouraiHome: string; homeEntries: string[]; botDirs: string[]; tmuxDirs?: string[]; otherJobDirs?: string[]; extraDirs?: string[] }): string[] {
  const out = [
    ...o.homeEntries.filter(e => e !== 'jobs' && e !== '.' && e !== '..').map(e => join(o.seeyouraiHome, e)),
    join(o.userHome, '.seeyourai'),
    join(o.userHome, '.ssh'),
    join(o.userHome, '.claude'),
    join(o.userHome, '.config'),
    join(o.userHome, '.aws'),
    join(o.userHome, '.gnupg'),
    join(o.userHome, '.grok'),
    join(o.userHome, '.codex'),
    // Git, npm, Docker and Kubernetes logins live in plain files or folders of the home.
    join(o.userHome, '.gitconfig'),
    join(o.userHome, '.git-credentials'),
    join(o.userHome, '.netrc'),
    join(o.userHome, '.npmrc'),
    join(o.userHome, '.docker'),
    join(o.userHome, '.kube'),
    // Shell histories and package-registry, cloud and database logins in their usual places.
    ...['.zsh_history', '.bash_history', '.local/share/fish', '.pypirc', '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials', '.m2/settings.xml', '.gradle/gradle.properties', '.pgpass', '.vault-token', '.ollama', '.config/gh', '.azure', '.config/gcloud', 'Library/Application Support', 'Library/Keychains', ...CONTAINER_DIRS].map(f => join(o.userHome, f)),
    ...(o.tmuxDirs ?? []),
    ...(o.otherJobDirs ?? []),
    ...(o.extraDirs ?? []),
    ...o.botDirs,
  ]
  return [...new Set(out)].filter(d => !inside(o.jobDir, d))
}

/**
 * The job's settings: the Bash sandbox on and required (no running outside it), writes only in
 * the job folder, and the worker's private places (privatePlaces) unreadable by every tool.
 */
export function jobSettings(o: { jobDir: string; privateDirs: string[]; packageDir?: string; withTools?: boolean; allowHosts?: readonly string[]; /** The agent's skills are loaded as a plugin: the Skill tool may use them, and only them. */ skills?: boolean }): Record<string, unknown> {
  const deny = o.privateDirs.flatMap(d => [`Read(${abs(d)})`, `Edit(${abs(d)})`, `Write(${abs(d)})`])
  // The agent package: readable, never writable (permissions and sandbox both say so).
  if (o.packageDir) deny.push(`Edit(${abs(o.packageDir)})`, `Write(${abs(o.packageDir)})`)
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Bash', `Read(${abs(o.jobDir)})`, ...(o.packageDir ? [`Read(${abs(o.packageDir)})`] : []), `Edit(${abs(o.jobDir)})`, `Write(${abs(o.jobDir)})`, 'Glob', 'Grep', ...(o.withTools ? [`mcp__${JOB_TOOLS_SERVER_NAME}`] : []), ...(o.skills ? [`Skill(${SKILLS_PLUGIN_NAME}:*)`] : [])],
      deny,
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      // No network unless the job was started with --allow-host: then those hosts and nothing else.
      ...(o.allowHosts?.length ? { network: { allowedDomains: [...o.allowHosts] } } : {}),
      filesystem: {
        allowWrite: [o.jobDir],
        ...(o.packageDir ? { denyWrite: [o.packageDir] } : {}),
        denyRead: o.privateDirs,
      },
    },
    enableAllProjectMcpServers: false,
    // No hook runs in a job, from any source: a skill's own `hooks:` would run outside the sandbox on the worker.
    disableAllHooks: true,
    // No "Co-Authored-By: Claude" trailer or PR footer: the starter reviews and pushes these commits as its own work, and some repos forbid AI trailers. (`attribution` is current; includeCoAuthoredBy is the older name.)
    attribution: { commit: '', pr: '' },
    includeCoAuthoredBy: false,
    // And no skill runs a shell line of its own (a fenced block opened with `!`, or `!` and a backtick command in its text).
    disableSkillShellExecution: true,
  }
}

export function grokJobEnv(ambient: Record<string, string | undefined>, grokHome: string): Record<string, string> {
  const env = jobEnv(ambient, { claudeLogin: false })
  // The job's own Grok home (lib/jobs/grok-home.ts), never the worker's: it holds Grok's hooks and config.
  env.GROK_HOME = grokHome
  for (const name of COMPAT_ENV) env[name] = '0'
  env.GROK_TELEMETRY_ENABLED = 'false'
  env.DISABLE_TELEMETRY = '1'
  env.DISABLE_ERROR_REPORTING = '1'
  env.GROK_ERROR_REPORTING = 'false'
  env.GROK_TELEMETRY_TRACE_UPLOAD = 'false'
  env.GROK_TELEMETRY_MIXPANEL_ENABLED = 'false'
  env.GROK_DISABLE_AUTOUPDATER = '1'
  env.GROK_DISABLE_EXPERIMENTS = '1'
  env.GROK_CONFIG = JSON.stringify({ features: { telemetry: false } })
  return env
}

export function ollamaJobEnv(ambient: Record<string, string | undefined>, o: { url: string; configDir: string; model: string }): Record<string, string> {
  const env = jobEnv(ambient)
  delete env.CLAUDE_CODE_OAUTH_TOKEN
  env.CLAUDE_CONFIG_DIR = o.configDir
  env.ANTHROPIC_BASE_URL = o.url
  env.ANTHROPIC_AUTH_TOKEN = 'ollama'
  env.ANTHROPIC_API_KEY = ''
  env.MAX_THINKING_TOKENS = '0'
  env.ANTHROPIC_MODEL = o.model
  for (const tier of ['HAIKU', 'SONNET', 'OPUS', 'FABLE']) env[`ANTHROPIC_DEFAULT_${tier}_MODEL`] = o.model
  return env
}

export function buildJobCommand(o: {
  harness: JobHarness
  bin: string
  prompt: string
  settingsFile: string
  model?: string
  ambient: Record<string, string | undefined>
  ollama?: { url: string; configDir: string }
  /** The agent package's system prompt file, in a read-only folder outside the job's (claude and ollama only). */
  promptFile?: string
  /** The same folder, as a plugin carrying the agent's skills (claude and ollama only). */
  pluginDir?: string
  /** This job's tool server (claude and ollama only): the one MCP server it may use. */
  toolServer?: JobToolServer
  /** The job's own Grok home folder and sandbox profile (grok only; a Grok job is refused without them). */
  grok?: { home: string; profile: string }
  /** An instance (claude only): turns come in on stdin as stream-json. */
  streamInput?: boolean
  /** The job's own temp folder (jobTmpDir): TMPDIR, TMP and TEMP point there, for every harness. */
  tmpDir?: string
}): { args: string[]; env: Record<string, string>; stdin?: string } {
  const cmd = harnessCommand(o)
  return { ...cmd, env: withJobTmp(cmd.env, o.tmpDir) }
}

function harnessCommand(o: Parameters<typeof buildJobCommand>[0]): { args: string[]; env: Record<string, string>; stdin?: string } {
  switch (o.harness) {
    case 'claude':
      return { args: jobArgs(o.bin, o.settingsFile, o.model, o.promptFile, o.toolServer, o.streamInput, o.pluginDir), env: jobEnv(o.ambient), stdin: o.prompt }
    case 'ollama':
      if (!o.ollama || !o.model) throw new Error('An Ollama job needs a worker endpoint and an installed model')
      return {
        args: jobArgs(o.bin, o.settingsFile, o.model, o.promptFile, o.toolServer, false, o.pluginDir),
        env: ollamaJobEnv(o.ambient, { ...o.ollama, model: o.model }),
        stdin: o.prompt,
      }
    case 'antigravity':
      return {
        args: [o.bin, '--dangerously-skip-permissions', '--output-format', 'stream-json', ...(o.model ? ['--model', o.model] : []), `--print=${o.prompt}`],
        env: { ...jobEnv(o.ambient, { claudeLogin: false }), AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
      }
    case 'grok':
      if (!o.grok) throw new Error('A Grok job needs its own Grok home and sandbox profile')
      return {
        args: [o.bin, '--always-approve', '--sandbox', o.grok.profile, '--no-alt-screen', '--output-format', 'stream-json', '--no-memory', '--disable-web-search', ...(o.model ? ['-m', o.model] : []), `--single=${o.prompt}`],
        env: grokJobEnv(o.ambient, o.grok.home),
      }
    case 'codex':
      return {
        args: [o.bin, 'exec', '--dangerously-bypass-approvals-and-sandbox', '--json', ...(o.model ? ['-m', o.model] : []), '--', o.prompt],
        env: jobEnv(o.ambient, { claudeLogin: false }),
      }
    default:
      throw new Error(`unknown harness: ${String(o.harness)} (${JOB_HARNESSES.join(', ')})`)
  }
}
