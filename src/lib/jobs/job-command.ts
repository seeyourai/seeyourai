// How a worker runs one job: the exact `claude` command line, its environment and its settings
// file. Pure, so every line of it is tested (tests/workers.test.ts).
//
// Modelled on lib/claude/claude-oneshot.ts, which does the same for untrusted text, with tools:
// a fresh one-off session in the job's own folder, no CLAUDE.md/AGENTS.md, skills, plugins (so
// no Telegram plugin), hooks or MCP servers, no saved session, nobody to answer a permission
// prompt, and Claude Code's own Bash sandbox with writes only in the job folder.

import { join } from 'node:path'
import { userInfo } from 'node:os'

/** The tools a job gets. No WebFetch/WebSearch in step 1 (owner's call to widen). */
export const JOB_TOOLS = 'Bash,Read,Edit,Write,Glob,Grep'

/** The exact command line. The prompt goes on stdin; the settings by file. */
export function jobArgs(claudeBin: string, settingsFile: string): string[] {
  return [
    claudeBin, '-p',
    '--output-format', 'stream-json', '--verbose',
    '--safe-mode', // no CLAUDE.md/AGENTS.md, skills, plugins, hooks, MCP, custom agents
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', // no user, project or local settings: only the file below
    '--settings', settingsFile,
    '--tools', JOB_TOOLS,
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--no-chrome',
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

export function jobEnv(ambient: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of PASS_ENV) if (ambient[k]) env[k] = ambient[k]!
  if (!env.USER) {
    try { env.USER = userInfo().username } catch { /* keychain lookup may then fail; reported as such */ }
  }
  return {
    ...env,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  }
}

/** A rule's path as Claude Code reads it: an absolute path needs a leading `//`. */
const abs = (p: string) => `/${p.replace(/\/+$/, '')}/**`

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.replace(/\/+$/, '') + '/')

/**
 * The worker's private places a job must not touch: everything in the seeyourai home but the
 * jobs folder (its tokens, its bots' declarations and channels), the default home too, the
 * worker's bots' folders, and the usual secrets in the user's home. Never a folder that holds
 * the job's own (deny wins over allow, so that would lock the job out of its own work).
 */
export function privatePlaces(o: { jobDir: string; userHome: string; seeyouraiHome: string; homeEntries: string[]; botDirs: string[] }): string[] {
  const out = [
    ...o.homeEntries.filter(e => e !== 'jobs' && e !== '.' && e !== '..').map(e => join(o.seeyouraiHome, e)),
    join(o.userHome, '.seeyourai'),
    join(o.userHome, '.ssh'),
    join(o.userHome, '.claude'),
    join(o.userHome, '.config'),
    join(o.userHome, '.aws'),
    join(o.userHome, '.gnupg'),
    ...o.botDirs,
  ]
  return [...new Set(out)].filter(d => !inside(o.jobDir, d))
}

/**
 * The job's settings: the Bash sandbox on and required (no running outside it), writes only in
 * the job folder, and the worker's private places (privatePlaces) unreadable by every tool.
 */
export function jobSettings(o: { jobDir: string; privateDirs: string[] }): Record<string, unknown> {
  const deny = o.privateDirs.flatMap(d => [`Read(${abs(d)})`, `Edit(${abs(d)})`, `Write(${abs(d)})`])
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: ['Bash', `Read(${abs(o.jobDir)})`, `Edit(${abs(o.jobDir)})`, `Write(${abs(o.jobDir)})`, 'Glob', 'Grep'],
      deny,
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        allowWrite: [o.jobDir],
        denyRead: o.privateDirs,
      },
    },
    enableAllProjectMcpServers: false,
  }
}
