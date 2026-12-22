// How a worker runs one job: the exact `claude` command line, its environment and its settings
// file. Pure (but for the two git-file helpers), so every line of it is tested (tests/workers.test.ts).
//
// Modelled on lib/claude/claude-oneshot.ts, which does the same for untrusted text, with tools:
// a fresh one-off session in the job's own folder, no CLAUDE.md/AGENTS.md, skills, plugins (so
// no Telegram plugin), hooks or MCP servers, no saved session (but the one its owner can take over, job-session.ts), nobody to answer a permission
// prompt, and Claude Code's own Bash sandbox with writes only in the job folder.

import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { userInfo } from 'node:os'
import { harnessNamed } from '../harness/index.ts'
import { aboutOfJob } from '../harness/which.ts'
import { CONTAINER_DIRS } from '../lib/bot/app-guard.ts'
import { NO_CREDIT_ATTRIBUTION } from '../lib/bot/attribution.ts'
import { JOB_HARNESSES, type JobHarness } from './job-store.ts'
import type { JobBrowser } from './browser-check.ts'
import { SKILLS_PLUGIN_NAME } from '../link/package-names.ts'

/** How a job's Claude Code starts its tool server (workers/job-tools-server.ts): the command and its arguments. */
export interface JobToolServer { command: string; args: string[] }

/**
 * How the job's tool server is started. Bun reads `bunfig.toml` (a `preload` runs any code) and `.env` from the
 * folder it starts in, and the server is not inside the job's sandbox, so it must never start in the job's folder
 * (which the job writes). It starts in `runDir`, which the job cannot write; a run from source (`bun x.ts`) is also told
 * to ignore `.env` and to use `emptyConfig` (the null device) as its config.
 */
export function toolServerCommand(o: { runDir: string; argv: readonly string[]; bridgeDir: string; emptyConfig?: string; /** The job may ask for the repo's check (check-phase.ts). */ check?: boolean }): JobToolServer {
  const argv = o.emptyConfig && o.argv[1]?.endsWith('.ts')
    ? [o.argv[0]!, '--no-env-file', `--config=${o.emptyConfig}`, ...o.argv.slice(1)]
    : [...o.argv]
  return { command: '/bin/sh', args: ['-c', 'cd "$1" && shift && exec "$@"', 'sh', o.runDir, ...argv, '--dir', o.bridgeDir, ...(o.check ? ['--check'] : [])] }
}
/** The name its tools carry (`mcp__job__ask`). */
export const JOB_TOOLS_SERVER_NAME = 'job'

export { MAX_ALLOW_HOSTS, validateAllowHosts } from './allow-hosts.ts'

/** The tools a job gets. Web search only when the owner starts it with --web (WEB_TOOLS); WebFetch never, for now. */
export const JOB_TOOLS = 'Bash,Read,Edit,Write,Glob,Grep'
/**
 * What `job run --web` adds: WebSearch, which runs on Anthropic's side (the search is made by the API, not by the worker), so
 * no network is opened on the worker. NOT WebFetch: Claude Code fetches that page from the worker itself, outside the Bash
 * sandbox and its host list, so it could reach this computer, the LAN or the tailnet. It stays off until its fetches can be
 * held to public hosts (docs/WORKERS.md, "Web search").
 */
export const WEB_TOOLS: readonly string[] = ['WebSearch']
/** Added to the list only when the agent's skills plugin is given (--plugin-dir): the model needs it to use a skill. */
export const SKILL_TOOL = 'Skill'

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

/**
 * The tools a `--repo` job may run with: those that run the agent in a sandbox (Claude Code and Ollama in Claude Code's, Grok in
 * its own profile; the Agent SDK runner is Claude Code). Codex and Antigravity jobs run with their sandboxes off, and a repo is
 * untrusted content (its scripts, its config), so a repo job is refused for them, on the primary and again on the worker.
 */
export const REPO_HARNESSES: readonly JobHarness[] = ['claude', 'ollama', 'grok']
export const repoHarnessRefusal = (harness: string): string =>
  `repo jobs need a sandboxed harness: claude, grok, ollama or the agent SDK. ${harness} jobs run with their sandbox off, so a repo (untrusted code) is not given to one. No job was started.`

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
 * (link/agent-package.ts) is given the one safe way: `--append-system-prompt-file` naming a file in a READ-ONLY
 * folder outside the job's folder.
 */
/** The `--tools` list of a Claude Code job: the base set, the Skill tool with the agent's skills, web search with --web. */
export function jobToolList(o: { skills?: boolean; web?: boolean } = {}): string {
  return [JOB_TOOLS, ...(o.skills ? [SKILL_TOOL] : []), ...(o.web ? WEB_TOOLS : [])].join(',')
}

export function jobArgs(claudeBin: string, settingsFile: string, model?: string, promptFile?: string, toolServer?: JobToolServer, streamInput?: boolean, pluginDir?: string, web?: boolean, /** Keep the session, or go on with it (job-session.ts); left out, nothing is kept. */ session?: { id: string; resume: boolean }): string[] {
  return [
    claudeBin, '-p',
    // An instance keeps its stdin open and is sent turns as stream-json messages; a job's prompt is all of its input.
    ...(streamInput ? ['--input-format', 'stream-json'] : []),
    '--output-format', 'stream-json', '--verbose',
    // Still strict: no user or project server loads. The only one is this job's own tool server.
    '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: toolServer ? { [JOB_TOOLS_SERVER_NAME]: { command: toolServer.command, args: toolServer.args } } : {} }),
    '--setting-sources', '', // none: only the file below
    '--settings', settingsFile,
    '--tools', jobToolList({ skills: !!pluginDir, web: !!web }),
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    ...(session ? [session.resume ? '--resume' : '--session-id', session.id] : ['--no-session-persistence']),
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
    // Bash reads ~/.bashrc for a `-c` command when its stdin is a socket (how Node starts a child) and no shell is above it
    // (SHLVL unset): it takes itself for an rsh/ssh command. The sandbox closes the home, so every command of a job on Linux
    // printed "~/.bashrc: Permission denied", once per shell. With a level already set, bash never tries; nothing is opened.
    SHLVL: '1',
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
 * new is opened. A repo's tests that use os.tmpdir() (or $TMP / $TEMP on other tools) then run in the job. Claude Code replaces
 * TMPDIR for its sandboxed commands, so those get a folder of their own outside the job's (jobEnvFile, job-tmp.ts).
 * The worker makes it after the checkout (workspace.ts makeJobTmpDir), with a `.gitignore` of `*` so the job never commits it.
 */
export const JOB_TMP_NAME = '.seeyourai-tmp'
export const jobTmpDir = (jobDir: string): string => join(jobDir, JOB_TMP_NAME)
export const TMP_ENV = ['TMPDIR', 'TMP', 'TEMP'] as const

/**
 * The job's env file, in its temp folder: a shell script Claude Code runs before each Bash command, in the same shell
 * (CLAUDE_ENV_FILE). It is what gives a job's commands their own TMPDIR. CLAUDE_CODE_TMPDIR alone does not: when that is a long
 * path, as a job's folder is, Claude Code gives its sandboxed commands the short `/tmp/claude-<uid>` instead (its env-vars page
 * says so, with no length), which every session and job of the user shares, so jobs overwrote each other's files.
 * The job's commands can read it but not write it (jobSettings).
 *
 * The folder it names is NOT in the job's checkout (job-tmp.ts): Claude Code's sandbox refuses writes to
 * `.git/hooks` anywhere under the working folder, so `git init` in a temp folder there fails, and with it many repos' tests.
 */
export const jobEnvFile = (tmpDir: string): string => join(tmpDir, 'job-env.sh')

/** What the env file says, for the folder the commands get. TMPPREFIX is where zsh puts its own temp files (here-documents); Claude Code points it at the shared folder too. */
export function jobEnvScript(tmpDir: string): string {
  const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
  return [...TMP_ENV.map(k => `export ${k}=${q(tmpDir)}`), `export TMPPREFIX=${q(join(tmpDir, 'zsh'))}`].join('\n') + '\n'
}

/**
 * The environment with every temp variable pointing at the job's own temp folder (unchanged without one). Claude Code's own
 * temp folder moves there too (CLAUDE_CODE_TMPDIR): left alone it is the computer-wide `/tmp/claude-<uid>`, which holds every
 * other Claude Code session's scratch files and tool output and which a job may neither read nor write (claudeSharedTmp).
 * CLAUDE_ENV_FILE names the script that sets TMPDIR for the commands themselves (jobEnvFile; workspace.ts makeJobTmpDir writes it).
 */
export function withJobTmp(env: Record<string, string>, tmpDir?: string): Record<string, string> {
  if (!tmpDir) return env
  const out = { ...env }
  for (const k of TMP_ENV) out[k] = tmpDir
  out.CLAUDE_CODE_TMPDIR = tmpDir
  out.CLAUDE_ENV_FILE = jobEnvFile(tmpDir)
  // The package managers' default caches (~/.bun/install/cache, ~/.npm/_cacache) are read-only in the sandbox, so an install there
  // fails with EPERM. Each job gets its own, in its temp folder: nothing is opened, jobs share no cache, and it goes with the job.
  out.BUN_INSTALL_CACHE_DIR = join(tmpDir, 'bun-install-cache')
  out.npm_config_cache = join(tmpDir, 'npm-cache')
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
 * What other Claude Code sessions of this user keep in the shared temp folders, which a job may neither read nor write: in
 * `/tmp/claude-<uid>`, each session's own folder (named after its working folder, so it starts with `-`: tool output, task
 * logs, file history), the scratchpads (`s`) and the staging folders; beside it, the sessions' sockets (`cc-socks`), their
 * snapshots of git and certificate settings (`claude-host-<uid>`) and the browser bridge's socket.
 *
 * Not the whole `/tmp/claude-<uid>`: Claude Code's sandbox writes its own working-folder record there after every command when
 * CLAUDE_CODE_TMPDIR is a long path, as a job's is (probed with Claude Code 2.1.346: closed, every command failed). A job's
 * commands are not sent there (jobEnvFile), but one that names the folder itself can still write loose files in it.
 * A job's own Claude Code keeps its folders in the job's temp folder instead (withJobTmp), so none of these is its own.
 * `dirs` are plain paths (every harness); `globs` are patterns for the places only a pattern can name, for Claude Code's sandbox.
 */
export function claudeSharedTmp(o: { uid: number; platform: string; user?: string }): { dirs: string[]; globs: string[] } {
  const base = o.platform === 'darwin' ? '/private/tmp' : '/tmp'
  const root = `${base}/claude-${o.uid}`
  return {
    dirs: [join(root, 's'), join(root, 'plugin-tool-staging'), join(root, 'bash-edit-diff'), join(base, 'cc-socks'), join(base, `claude-host-${o.uid}`), ...(o.user && /^[A-Za-z0-9._-]+$/.test(o.user) ? [join(base, `claude-mcp-browser-bridge-${o.user}`)] : [])],
    // The folder and what is in it (Grok matches a pattern against the path itself only).
    globs: [`${root}/-*`, `${root}/-*/**`],
  }
}

/**
 * The repository files a job never writes, even in its own checkout: what git reads as settings or programs (config, hooks),
 * what sends it to objects or a checkout elsewhere (commondir, alternates), and the submodule list. Claude Code's sandbox
 * already refuses some of these on its own; they are named here as well so the job's walls do not rest on that.
 */
export const GIT_WRITE_DENY = ['.git/config', '.git/config.worktree', '.git/hooks', '.git/commondir', '.git/objects/info/alternates', '.gitmodules'] as const
export const gitWriteDeny = (jobDir: string): string[] => GIT_WRITE_DENY.map(f => join(jobDir, f))

/** What `.git/commondir` holds when the worker makes it (makeGitDenyReal): "the shared git folder is this one", what git assumes without the file. */
export const OWN_COMMONDIR = '.\n'

/**
 * Make the git files a job may never write REAL in its checkout, holding what git assumes when they are missing. For Linux, where
 * Claude Code's sandbox (bubblewrap) can only refuse writes to a missing file by mounting a placeholder at its name: git finds a
 * `commondir` it cannot read and stops at every command. A real file is mounted read-only instead: git reads it and works, and the
 * job still cannot write it. Run by the worker on its own fresh clone, before anything of the job ran. Not for Grok jobs: their
 * profile closes these files to reading too, so there git must not find them. Without a plain `.git` folder nothing is made.
 */
export async function makeGitDenyReal(jobDir: string): Promise<void> {
  const git = join(jobDir, '.git')
  if (!(await lstat(git).catch(() => null))?.isDirectory()) return
  await mkdir(join(git, 'hooks'), { recursive: true })
  await mkdir(join(git, 'objects', 'info'), { recursive: true })
  for (const [name, text] of [['commondir', OWN_COMMONDIR], ['config.worktree', ''], ['objects/info/alternates', '']] as const) {
    await writeFile(join(git, name), text, { flag: 'wx', mode: 0o444 }).catch(e => { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e })
  }
}

/**
 * The entries of gitWriteDeny the job's command sandbox is given. macOS: all of them, there or not (a rule on a name puts nothing
 * on disk). Linux: only those that exist, never a placeholder. After makeGitDenyReal only `.gitmodules` can be missing in a repo
 * job, and one the job then makes is a file of its work like any other: git runs nothing it names, and the worker's git never reads
 * submodules. A job without a repo has no `.git` to protect; one it makes is its own, like a clone in a subfolder on any platform.
 * Either way the worker trusts no `.git` after a job: untrustedGitDir and untrustedConfig (job-bundle.ts) come before its git uses it.
 */
export async function sandboxGitDeny(jobDir: string, platform: string = process.platform): Promise<string[]> {
  const all = gitWriteDeny(jobDir)
  if (platform !== 'linux') return all
  const there = await Promise.all(all.map(f => lstat(f).then(() => true, () => false)))
  return all.filter((_, i) => there[i])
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

/** The toolchain folders of the home a setup step's Linux sandbox mounts (setup-bwrap.ts); the caches among those kept are left out. */
export const homeToolDirs = (userHome: string): string[] => [
  ...[...HOME_KEEP].filter(e => e !== '.cache' && e !== '.npm').map(e => join(userHome, e)), join(userHome, '.local', 'bin'), join(userHome, '.cargo', 'bin'),
]

/** The parts of Homebrew on Linux a setup step's sandbox mounts read-only: programs and what they load. Never its var/ (databases, logs, sockets), and of its etc/ only the public certificates and OpenSSL's settings: beside them is the folder for private keys. */
export const linuxbrewToolDirs = (prefix = '/home/linuxbrew/.linuxbrew'): string[] =>
  ['bin', 'sbin', 'Cellar', 'opt', 'lib', 'libexec', 'include', 'share', 'etc/ca-certificates', ...['openssl@3', 'openssl@4'].flatMap(v => ['cert.pem', 'certs', 'openssl.cnf'].map(f => `etc/${v}/${f}`))].map(d => join(prefix, d))

export function privatePlaces(o: { jobDir: string; userHome: string; seeyouraiHome: string; homeEntries: string[]; botDirs: string[]; tmuxDirs?: string[]; claudeDirs?: string[]; otherJobDirs?: string[]; extraDirs?: string[] }): string[] {
  const out = [
    ...o.homeEntries.filter(e => e !== 'jobs' && e !== '.' && e !== '..').map(e => join(o.seeyouraiHome, e)),
    join(o.userHome, '.seeyourai'),
    join(o.userHome, '.ssh'),
    join(o.userHome, '.claude'),
    // Claude Code's own state beside it (who is signed in, every folder it was used in).
    join(o.userHome, '.claude.json'),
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
    ...(o.claudeDirs ?? []),
    ...(o.otherJobDirs ?? []),
    ...(o.extraDirs ?? []),
    ...o.botDirs,
  ]
  return [...new Set(out)].filter(d => !inside(o.jobDir, d))
}

/**
 * Claude Code's folder for the sessions started in `cwd`: `<config>/projects/<cwd with every character but a letter or digit
 * made '-'>`. A session keeps the output of a command too large to show in its own folder there (`<session>/tool-results/`)
 * and tells the model to read it back, so a job that cannot read this folder loses every large output. The session id is
 * Claude Code's own (it is not the one --session-id names when sessions are not kept), so the job gets the folder of its cwd,
 * which only it uses: a job's folder has the job's id in its name and is never reused (makeJobDir).
 * Null when the name would be longer than 200 characters: Claude Code then shortens it and adds a hash not made here, and the
 * job simply cannot read its saved output, as before.
 */
export function claudeProjectDir(configDir: string, cwd: string): string | null {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  return name.length > 200 ? null : join(configDir, 'projects', name)
}

/**
 * Every entry beside the way from `root` down to `own`: for /r and /r/a/b, the entries of /r but `a` and of /r/a but `b`.
 * `list` lists a folder (empty when it is not there). With them denied one by one, `root` itself need not be, so `own` stays
 * readable (a permission deny always wins over an allow).
 */
export function denyAround(o: { root: string; own: string; list: (dir: string) => readonly string[] }): string[] {
  if (!inside(o.own, o.root) || o.own === o.root) return []
  const out: string[] = []
  let dir = o.root.replace(/\/+$/, '')
  for (const step of o.own.slice(dir.length + 1).split('/').filter(Boolean)) {
    for (const e of o.list(dir)) if (e !== step && e !== '.' && e !== '..') out.push(join(dir, e))
    dir = join(dir, step)
  }
  return out
}

/**
 * Re-open the job's own folders that lie inside a private place (the job's Claude Code session folder, claudeProjectDir, inside
 * the worker's ~/.claude). Each private place that holds one leaves the list, replaced by every entry beside the way down to it
 * (denyAround), and is returned in `closed`: it goes to jobSettings' closedRoots, so the sandbox still closes it whole (what
 * appears in it later included) and opens only the own folder again. Claude Code's own tools read only what an allow rule names.
 */
export function openOwnDirs(o: { privateDirs: readonly string[]; own: readonly string[]; list: (dir: string) => readonly string[] }): { privateDirs: string[]; closed: string[] } {
  const keep: string[] = []
  const add: string[] = []
  const closed: string[] = []
  for (const p of o.privateDirs) {
    const held = o.own.filter(x => inside(x, p))
    if (!held.length) { keep.push(p); continue }
    closed.push(p)
    for (const x of held) {
      add.push(...denyAround({ root: p, own: x, list: o.list }))
    }
  }
  // An entry beside one own folder may hold another: it stays open (denyAround never names a folder on the way down).
  return { privateDirs: [...new Set([...keep, ...add])].filter(p => !o.own.some(x => inside(x, p))), closed }
}

/**
 * A private place that is a link (or is reached through one) to a folder holding the job's own. Claude Code resolves the link in a
 * deny, and a deny wins over every allow, so the job would be locked out of its own folder. Such a place leaves the list, replaced
 * by every entry beside the way down to the job's folders (openOwnDirs), and its target is returned in `closed`: the sandbox still
 * closes it whole. An entry found on the way can be such a link too, so each one is looked at in turn, and each target once.
 *
 * `own`: the job's folders. `listed`: folders whose inside the caller's list already names (the user's home, the seeyourai home,
 * the jobs folder): the way down stops there. A target that holds the user's home leaves that home to the caller's list as well.
 * `real` gives a place's real path without opening one the job is not on. `list` is called only for folders that hold the job's
 * own, and throws when it cannot tell: that place then stays closed whole. A link to `/` is left out: beside the way down from
 * there are the system's own folders, which every job needs.
 */
export function openLinkedDirs(o: { privateDirs: readonly string[]; own: readonly string[]; userHome: string; listed: readonly string[]; real: (p: string) => string; list: (dir: string) => readonly string[] }): { privateDirs: string[]; closed: string[] } {
  const keep = new Set<string>()
  const closed = new Set<string>()
  const todo = [...o.privateDirs]
  for (const p of todo) { // grows while it is walked
    const at = o.real(p)
    if (at === p || !o.own.some(x => inside(x, at))) { keep.add(p); continue }
    if (at === '/' || closed.has(at)) continue
    // Down to the first folder the caller's list covers, else to the job's folder itself.
    const stops = [...o.own, o.userHome].filter(x => inside(x, at)).map(x => o.listed.filter(l => inside(x, l) && inside(l, at)).sort((a, b) => a.length - b.length)[0] ?? x)
    try {
      todo.push(...openOwnDirs({ privateDirs: [at], own: stops, list: o.list }).privateDirs)
      closed.add(at)
    } catch { keep.add(p) /* its inside is not known: closed whole */ }
  }
  return { privateDirs: [...keep], closed: [...closed] }
}

/** A rule for one file or folder exactly as named, and everything in it. */
const exact = (p: string) => `/${p.replace(/\/+$/, '')}`

/**
 * The job's settings: the Bash sandbox on and required (no running outside it), writes only in
 * the job folder, and the worker's private places (privatePlaces) unreadable by every tool.
 *
 * `closedRoots`: folders closed WHOLE to the job's commands, the job's own folder and package opened again inside them
 * (`filesystem.allowRead`, which Claude Code applies over `denyRead`). These are the seeyourai home, the jobs folder and the parent of
 * every job's temp folder (job-tmp.ts), which hold the job's own folders and so cannot be on the deny list itself (a permission deny always wins over an allow). Closing the
 * whole folder also closes what appears in it AFTER the job started (a later job's checkout), which a list made at the start
 * cannot name. Claude Code's own tools (Read, Glob, Grep) have no such re-allow: for them a folder is readable only when an
 * allow rule names it (the job's folder and package), and in `dontAsk` mode everything else is refused. So Glob and Grep are
 * never allowed bare: a bare allow let Grep read a later job's checkout.
 */
export function jobSettings(o: { jobDir: string; privateDirs: string[]; closedRoots?: string[]; /** Patterns (claudeSharedTmp's globs) closed like privateDirs. */ denyGlobs?: string[]; packageDir?: string; /** The temp folder of the job's commands (job-tmp.ts): the one other folder it reads and writes. */ commandTmp?: string; withTools?: boolean; allowHosts?: readonly string[]; /** A computer the owner marked trusted: the worker's any-host proxy on this loopback port carries the network (allowHosts is then not needed). */ openProxyPort?: number; /** The agent's skills are loaded as a plugin: the Skill tool may use them, and only them. */ skills?: boolean; /** `job run --web`: WebSearch is allowed (WEB_TOOLS). */ web?: boolean; trustedComputer?: boolean; /** The discovered browser, supplied only for a job with needs: browser. */ browser?: JobBrowser; platform?: string; /** The job's own Claude Code session folder (claudeProjectDir): readable, so its saved large outputs can be read back. Never writable here (Claude Code writes it itself, outside the Bash sandbox). */ ownReadDirs?: readonly string[]; /** What the command sandbox may not write of the checkout's git files (sandboxGitDeny). Default: all of gitWriteDeny. The file tools are always refused all of them. */ sandboxGitDeny?: readonly string[] }): Record<string, unknown> {
  const browser = o.trustedComputer === true ? o.browser : undefined
  const browserRead = browser ? [browser.readPath, ...(browser.mediaChrome ? [browser.mediaChrome] : [])] : []
  // Never one inside a private place still on the list (its deny would win anyway) or the root.
  const ownRead = (o.ownReadDirs ?? []).filter(x => x !== '/' && !o.privateDirs.some(p => inside(x, p)))
  // On macOS this flag also permits non-loopback listeners and connections to host-local services.
  // Linux keeps each sandboxed command's loopback private.
  const allowLocalBinding = browser && (o.platform ?? process.platform) === 'linux'
  const network = {
    ...(o.openProxyPort ? { httpProxyPort: o.openProxyPort } : o.allowHosts?.length ? { allowedDomains: [...o.allowHosts] } : {}),
    ...(allowLocalBinding ? { allowLocalBinding: true } : {}),
  }
  const deny = o.privateDirs.flatMap(d => [`Read(${abs(d)})`, `Edit(${abs(d)})`, `Write(${abs(d)})`])
  // WebFetch fetches from the worker itself (it could reach this computer or its network): never given, and denied by name too.
  deny.push('WebFetch')
  // The agent package: readable, never writable (permissions and sandbox both say so).
  if (o.packageDir) deny.push(`Edit(${abs(o.packageDir)})`, `Write(${abs(o.packageDir)})`)
  // The checkout's git settings, hooks and pointers elsewhere: never written by the job (git and the worker read them later).
  // Nor the script Claude Code runs before each of its commands (jobEnvFile).
  const ownDeny = [...gitWriteDeny(o.jobDir), jobEnvFile(jobTmpDir(o.jobDir))]
  for (const f of ownDeny) deny.push(`Edit(${exact(f)})`, `Write(${exact(f)})`, `Edit(${abs(f)})`, `Write(${abs(f)})`)
  const closed = (o.closedRoots ?? []).filter(r => r !== '/')
  // A pattern is used only when the job's own folder is not under its fixed part (the folder before the first wildcard).
  const globs = (o.denyGlobs ?? []).filter(g => { const fixed = g.slice(0, g.search(/[*?[]/)).replace(/\/[^/]*$/, ''); return g.startsWith('/') && fixed.length > 1 && !inside(o.jobDir, fixed) })
  for (const g of globs) deny.push(`Read(/${g})`, `Edit(/${g})`, `Write(/${g})`, `Read(/${g}/**)`, `Edit(/${g}/**)`, `Write(/${g}/**)`)
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Bash', `Read(${abs(o.jobDir)})`, ...(o.packageDir ? [`Read(${abs(o.packageDir)})`] : []), ...ownRead.map(x => `Read(${abs(x)})`), `Edit(${abs(o.jobDir)})`, `Write(${abs(o.jobDir)})`, ...(o.commandTmp ? ['Read', 'Edit', 'Write'].map(t => `${t}(${abs(o.commandTmp!)})`) : []), ...(o.withTools ? [`mcp__${JOB_TOOLS_SERVER_NAME}`] : []), ...(o.skills ? [`Skill(${SKILLS_PLUGIN_NAME}:*)`] : []), ...(o.web ? WEB_TOOLS : [])],
      deny,
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      // No network unless the job was started with --allow-host: then those hosts and nothing else.
      // On a trusted computer: normal network, through the worker's own proxy (any public host, egress-proxy.ts anyHost).
      ...(Object.keys(network).length ? { network } : {}),
      filesystem: {
        allowWrite: [o.jobDir, ...(o.commandTmp ? [o.commandTmp] : [])],
        denyWrite: [...(o.packageDir ? [o.packageDir] : []), ...(o.sandboxGitDeny ?? gitWriteDeny(o.jobDir)), jobEnvFile(jobTmpDir(o.jobDir)), ...globs],
        denyRead: [...new Set([...o.privateDirs, ...closed, ...globs])],
        ...(closed.length || browserRead.length || ownRead.length ? { allowRead: [...new Set([
          ...(closed.length ? [o.jobDir, ...(o.packageDir ? [o.packageDir] : []), ...(o.commandTmp ? [o.commandTmp] : [])] : []), ...ownRead, ...browserRead,
        ])] } : {}),
      },
    },
    enableAllProjectMcpServers: false,
    // No hook runs in a job, from any source: a skill's own `hooks:` would run outside the sandbox on the worker.
    disableAllHooks: true,
    // No "Co-Authored-By: Claude" trailer or PR footer: the starter reviews and pushes these commits as its own work, and some repos forbid AI trailers. (`attribution` is current; includeCoAuthoredBy is the older name.)
    attribution: { ...NO_CREDIT_ATTRIBUTION },
    includeCoAuthoredBy: false,
    // And no skill runs a shell line of its own (a fenced block opened with `!`, or `!` and a backtick command in its text).
    disableSkillShellExecution: true,
  }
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
  /** `job run --web` (claude only): the job also gets WEB_TOOLS. */
  web?: boolean
  /** The job's own temp folder (jobTmpDir): TMPDIR, TMP and TEMP point there, for every harness. */
  tmpDir?: string
  /** A job its owner may take over (claude only): its session is kept, and `resume` goes on with it. */
  session?: { id: string; resume: boolean }
}): { args: string[]; env: Record<string, string>; stdin?: string } {
  const cmd = harnessCommand(o)
  return { ...cmd, env: withJobTmp(cmd.env, o.tmpDir) }
}

function harnessCommand(o: Parameters<typeof buildJobCommand>[0]): { args: string[]; env: Record<string, string>; stdin?: string } {
  switch (o.harness) {
    case 'claude':
      return { args: jobArgs(o.bin, o.settingsFile, o.model, o.promptFile, o.toolServer, o.streamInput, o.pluginDir, o.web, o.session), env: jobEnv(o.ambient), stdin: o.prompt }
    case 'ollama':
      // Web search is a tool of Anthropic's API: a local model has none, so an Ollama job never gets it.
      if (o.web) throw new Error('web search (--web) is for Claude Code jobs only')
      if (!o.ollama || !o.model) throw new Error('An Ollama job needs a worker endpoint and an installed model')
      return {
        args: jobArgs(o.bin, o.settingsFile, o.model, o.promptFile, o.toolServer, false, o.pluginDir),
        env: ollamaJobEnv(o.ambient, { ...o.ollama, model: o.model }),
        stdin: o.prompt,
      }
    default: {
      // A program with jobs of its own builds its command (harness/adapter.ts job).
      const program = aboutOfJob(o.harness)
      const job = program ? harnessNamed(program.kind).job : undefined
      if (job) return job.command({ bin: o.bin, prompt: o.prompt, ...(o.model ? { model: o.model } : {}), env: jobEnv(o.ambient, { claudeLogin: false }), ...(o.grok ? { home: o.grok } : {}) })
      throw new Error(`unknown harness: ${String(o.harness)} (${JOB_HARNESSES.join(', ')})`)
    }
  }
}
