// The exposure check: one read-only report of what each agent on this computer can reach (its
// environment, permissions, tools, browsers, folders, who can talk to it) and what the owner would lose if
// the computer died. Changes nothing, starts nothing.
//
// Read: the agent declarations (bots/<name>.env), each agent's `.claude/settings.json` and `.mcp.json`,
// the Telegram access file, sign-in state, `git` remote facts of each brain, and ONE browser file
// (Chrome's "Local State", for profile names). Never read: cookies, history, other app data, or the
// contents of a key, token or credential file (existence only).
//
// Never in the report: an environment VALUE (only names, whether a name looks like a secret, and the
// value's length), a rule's arguments (only the tool and how many rules), a token or a key.

import { existsSync, readFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { sessionOf, isDisabled } from '../agents/index.ts'
import { botsDirOf, readDeclared, declaredBotDir } from '../lib/core/declared.ts'
import { channelsFromCmd, cmdArgs, flagValue, permissionModeOf } from '../agent-settings/launch.ts'
import { isMaintainerEnv } from '../host/index.ts'
import { authDir, loadAuth } from '../access/index.ts'
import { harnessOf } from '../harness/which.ts'
import { tildeify } from '../lib/core/paths.ts'
import { stripCredentials } from '../backup/index.ts'
import { execCapture } from '../lib/core/proc.ts'
import { hasSession } from '../lib/system/tmux.ts'
import type { AgentExposure, BrainBackup, BrowserProfile, EnvName, Exposure, ExposureReport, McpEntry, RuleGroup } from './view.ts'

const SECRET_WORD_RE = /^(?:API|ACCESS|PRIVATE)?(?:TOKEN|KEY|KEYS|SECRET|SECRETS|PASSWORD|PASSWD|OAUTH|CREDENTIAL|CREDENTIALS)$/
const SETTING_WORD_RE = /^(?:MAX|MIN|WINDOW|LIMIT|COUNT|TOKENS)$/

/**
 * Names that look like they hold a secret: TOKEN, KEY, SECRET, PASSWORD, OAUTH or CREDENTIAL as a whole
 * name segment (split on `_`). A count or size setting is not one: a name ending in `_TOKENS`, or with a
 * MAX / MIN / WINDOW / LIMIT / COUNT segment (`CONTEXT_WINDOW_TOKENS`, `MAX_TOKEN_LENGTH`).
 */
export function looksSecret(name: string): boolean {
  const parts = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  if (parts.some(w => SETTING_WORD_RE.test(w))) return false
  return parts.some(w => SECRET_WORD_RE.test(w))
}

export type { AgentExposure, BrainBackup, BrowserProfile, DiskSecret, EnvName, Exposure, ExposureReport, McpEntry, PermissionKind, RuleGroup } from './view.ts'

export interface ExposureOpts {
  home: string
  /** The person's home folder (Chrome's file, `~` in paths). Default: the real one. */
  userHome?: string
  /** Only this agent. */
  agent?: string
  /** Not this one: the Steward, for a caller it never answers (host/gate.ts rosterFor). */
  leaveOut?: string
  /** Names of people and devices as well as counts. */
  names?: boolean
  now?: () => Date
  /** Chrome's "Local State" file. Default: the usual place for this system. */
  chromeLocalState?: string
  /** Skip git (tests with no git). */
  git?: boolean
  /** Is this agent's session up? Default: the real check. */
  hasSession?: (name: string, env: Record<string, string>) => Promise<boolean>
}

const readJson = (p: string): unknown => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Rules grouped by tool: `Bash(git status:*)` and `Bash(ls:*)` are two rules of Bash. Arguments are never kept. */
export function groupRules(rules: readonly string[]): RuleGroup[] {
  const by = new Map<string, RuleGroup>()
  for (const r of rules) {
    const m = /^([^(]+?)(?:\((.*)\))?$/s.exec(r.trim())
    const tool = (m?.[1] ?? r).trim().slice(0, 60)
    const arg = m?.[2]
    const g = by.get(tool) ?? { tool, rules: 0, broad: false }
    g.rules++
    if (arg === undefined || arg === '' || arg === '*' || arg === ':*') g.broad = true
    by.set(tool, g)
  }
  return [...by.values()].sort((a, b) => Number(b.broad) - Number(a.broad) || b.rules - a.rules || a.tool.localeCompare(b.tool))
}

/** A tool server or plugin name as the agent wrote it: shown only when it is a plain name, so text in it never reaches the Steward. */
const plainName = (n: string): string => (/^[A-Za-z0-9._:@/-]{1,64}$/.test(n) ? n : '(a name with unusual characters)')

/** The environment names a declaration sets for the agent (and `VAR=value` words before its command). */
function envNames(raw: Record<string, string>): EnvName[] {
  const out = new Map<string, EnvName>()
  for (const name of Object.keys(raw)) out.set(name, { name, secret: looksSecret(name) })
  for (const w of (raw.BOT_CMD ?? '').trim().split(/\s+/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w)
    if (!m) break
    if (!out.has(m[1]!)) out.set(m[1]!, { name: m[1]!, secret: looksSecret(m[1]!) })
  }
  return [...out.values()].sort((a, b) => Number(b.secret) - Number(a.secret) || a.name.localeCompare(b.name))
}

function permissionOf(cmd: string, mode: unknown): AgentExposure['permission'] {
  const m = permissionModeOf(cmd)
  const skipFlag = /--dangerously-skip-permissions(?![-\w])/.test(cmd)
  const fromSettings = typeof mode === 'string' ? mode : null
  if (m.mode === 'bypass' || fromSettings === 'bypassPermissions') return { kind: 'skip-all-checks', label: 'skips nearly all checks', skipFlag }
  if (m.mode === 'auto' || fromSettings === 'auto') return { kind: 'auto', label: 'auto mode (a classifier checks risky steps)', skipFlag }
  if (m.mode === 'other') return { kind: m.value === 'default' ? 'default' : 'other', label: m.value === 'default' ? 'asks before each risky step' : `mode ${m.value}`, skipFlag }
  return { kind: 'unset', label: 'the tool\'s own default', skipFlag }
}

/** How many senders the agent's own Telegram access file lets in (allowFrom / allowlist), or null when there is no such file. */
function readAccessAllow(home: string, agent: string, env: Record<string, string>): number | null {
  const dirs = [env.TELEGRAM_STATE_DIR, join(home, 'channels', agent, 'telegram'), env.BOT_ID ? join(home, 'channels', env.BOT_ID, 'telegram') : undefined]
  for (const d of dirs) {
    if (!d) continue
    const raw = readJson(join(d, 'access.json'))
    if (raw === null) continue
    const j = obj(raw)
    const ids = new Set<string>()
    for (const k of ['allowFrom', 'allowlist']) {
      const v = j[k]
      if (Array.isArray(v)) for (const x of v) ids.add(String(x))
      else if (v && typeof v === 'object') for (const x of Object.keys(v)) ids.add(x)
    }
    return ids.size
  }
  return null
}

/** Where the user-level Claude Code settings give every agent browser tools: names only. */
function userBrowserSources(userHome: string): string[] {
  const re = /computer[-_ ]?use|chrome|playwright|puppeteer/i
  const out: string[] = []
  const st = obj(readJson(join(userHome, '.claude', 'settings.json')))
  for (const [n, on] of Object.entries(obj(st.enabledPlugins))) if (on !== false && re.test(n)) out.push(`${n} (user plugin)`)
  for (const n of Object.keys(obj(st.mcpServers))) if (re.test(n)) out.push(`${n} (user tool server)`)
  const cj = obj(readJson(join(userHome, '.claude.json')))
  for (const n of Object.keys(obj(cj.mcpServers))) if (re.test(n)) out.push(`${n} (user tool server)`)
  return out
}

async function agentExposure(home: string, userHome: string, d: { name: string; env: Record<string, string> }, people: { name: string; role: string; agents: { id: string; name: string }[] }[], names: boolean, userBrowser: string[], stopped: boolean): Promise<AgentExposure> {
  const raw = d.env
  const dir = declaredBotDir(home, d.name, raw)
  const cmd = raw.BOT_CMD ?? ''
  const settings = obj(readJson(join(dir, '.claude', 'settings.json')))
  const perms = obj(settings.permissions)
  const mcpFile = obj(obj(readJson(join(dir, '.mcp.json'))).mcpServers)
  const mcp: McpEntry[] = Object.entries(mcpFile).map(([name, v]) => {
    const s = obj(v)
    return { name: plainName(name), where: typeof s.url === 'string' || s.type === 'http' || s.type === 'sse' ? ('remote' as const) : ('local' as const) }
  })
  const plugins = Object.entries(obj(settings.enabledPlugins)).filter(([, on]) => on !== false).map(([n]) => plainName(n))
  const args = cmdArgs(cmd)
  const extra = [...strs(perms.additionalDirectories)]
  for (let i = 0; i < args.length; i++) if (args[i] === '--add-dir' && args[i + 1]) extra.push(args[i + 1]!)
  const additionalDirs = [...new Set(extra)].map(p => tildeify(p, userHome))
  const chrome = /--chrome\b/.test(cmd) && !/--no-chrome\b/.test(cmd)
  const browserRe = /computer[-_ ]?use|chrome|playwright|puppeteer/i
  const via = [
    ...(chrome ? ['--chrome flag in its launch command'] : []),
    ...mcp.filter(m => browserRe.test(m.name)).map(m => `${m.name} (its tool server)`),
    ...plugins.filter(n => browserRe.test(n)).map(n => `${n} (its plugin)`),
    ...userBrowser,
  ]
  const computerUse = via.some(v => !v.startsWith('--chrome'))
  const harness = harnessOf(raw).harness.label
  const maintainer = isMaintainerEnv(raw)
  const mine = people.filter(p => p.role === 'owner' || (!maintainer && p.agents.some(a => (raw.BOT_ID && a.id ? a.id === raw.BOT_ID : a.name === d.name))))
  const writes: { what: string; path: string }[] = []
  const addWrite = (w: { what: string; path: string }) => { if (!writes.some(x => x.path === w.path)) writes.push(w) }
  addWrite({ what: 'its own folder', path: tildeify(dir, userHome) })
  for (const p of additionalDirs) addWrite({ what: 'an extra folder', path: p })
  const gitTop = await execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', 'rev-parse', '--show-toplevel']).catch(() => null)
  if (gitTop?.code === 0 && gitTop.stdout && gitTop.stdout !== dir) addWrite({ what: 'its brain repository (shared with other agents there)', path: tildeify(gitTop.stdout, userHome) })
  return {
    name: d.name,
    maintainer,
    folder: tildeify(dir, userHome),
    harness,
    stopped,
    model: flagValue(args, '--model') || null,
    permission: permissionOf(cmd, perms.defaultMode),
    env: envNames(raw),
    allow: groupRules(strs(perms.allow)),
    deny: groupRules(strs(perms.deny)),
    additionalDirs,
    mcp,
    plugins,
    channels: channelsFromCmd(cmd).filter(c => c !== 'chrome'),
    browser: { chrome, computerUse, via },
    writes,
    reach: { telegramAllowlist: readAccessAllow(home, d.name, raw), people: mine.length, ...(names ? { peopleNames: mine.map(p => p.name) } : {}) },
  }
}

// ---- the computer ------------------------------------------------------------------

function chromeStatePath(userHome: string): string {
  return platform() === 'darwin'
    ? join(userHome, 'Library', 'Application Support', 'Google', 'Chrome', 'Local State')
    : join(userHome, '.config', 'google-chrome', 'Local State')
}

/** Profile folder names and display names from Chrome's "Local State" and nothing else. */
export function chromeProfiles(file: string): { profiles: BrowserProfile[]; boundTo: string | null } {
  const j = obj(readJson(file))
  const p = obj(j.profile)
  const last = typeof p.last_used === 'string' ? p.last_used : null
  const profiles = Object.entries(obj(p.info_cache)).map(([dir, v]) => ({
    dir: dir.slice(0, 60),
    name: (typeof obj(v).name === 'string' ? (obj(v).name as string) : dir).slice(0, 60),
    lastUsed: dir === last,
  }))
  profiles.sort((a, b) => Number(b.lastUsed) - Number(a.lastUsed) || a.dir.localeCompare(b.dir))
  // The framework does not choose a profile for Claude in Chrome: it uses the browser's own last used one.
  return { profiles, boundTo: last }
}

/** What the framework keeps under its home that lets something in or act as the owner: path and kind, never contents. */
const HOME_SECRETS: readonly { path: string; kind: string }[] = [
  { path: 'auth', kind: 'sign-in: passkeys, password and PIN hashes, device sessions' },
  { path: 'bots', kind: 'agent declarations: bot tokens and settings (one .env each)' },
  { path: 'config', kind: 'this computer\'s settings, and who gets alerts' },
  { path: 'channels', kind: 'channel state: who may message each agent (Telegram allowlists), message history' },
  { path: 'tls', kind: 'the HTTPS key and certificate' },
  { path: 'worker', kind: 'worker enrollment tokens' },
  { path: 'providers', kind: 'AI account sign-ins the framework uses' },
  { path: 'job-credentials', kind: 'API keys for jobs' },
  { path: 'jobs', kind: 'job credentials and job output' },
  { path: 'brain.json', kind: 'where the brain repository is, and its remote' },
  { path: 'computers.json', kind: 'the other computers this one trusts' },
]

const NOT_BACKED_UP = [
  'auth/ (sign-in: passkeys, PIN and password, device approvals)',
  'bots/*.env (each agent\'s tokens and launch settings)',
  'channels/ (Telegram allowlists and message history)',
  'config (this computer\'s settings)',
  'job and worker credentials, and the API keys for jobs (jobs/, worker/, job-credentials/)',
  'the HTTPS key (tls/)',
  'the keychain items the AI tools use (Claude Code\'s own sign-in, for one)',
]

async function brainBackups(agents: { name: string; dir: string }[], userHome: string, useGit: boolean): Promise<BrainBackup[]> {
  const by = new Map<string, BrainBackup>()
  for (const a of agents) {
    let top = a.dir
    let remote: string | null = null
    let lastPush: string | null = null
    let crypt = false
    if (useGit) {
      const git = (...x: string[]) => execCapture(['git', '-C', a.dir, '-c', 'core.fsmonitor=false', ...x], { timeoutMs: 10000 })
      const t = await git('rev-parse', '--show-toplevel')
      if (t.code === 0 && t.stdout) top = t.stdout
      else { by.set(a.dir, { agents: [a.name], path: tildeify(a.dir, userHome), remote: null, lastPush: null, gitCrypt: false }); continue }
      if (by.has(top)) { by.get(top)!.agents.push(a.name); continue }
      const r = await git('config', '--get', 'remote.origin.url')
      remote = r.code === 0 && r.stdout ? stripCredentials(r.stdout) : null
      // The newest commit the remote is known to have: the time of the last push or fetch that moved it.
      lastPush = await lastPushOf(git)
      crypt = existsSync(join(top, '.git', 'git-crypt')) || /filter=git-crypt/.test(safeRead(join(top, '.gitattributes')))
    }
    if (by.has(top)) { by.get(top)!.agents.push(a.name); continue }
    by.set(top, { agents: [a.name], path: tildeify(top, userHome), remote, lastPush, gitCrypt: crypt })
  }
  return [...by.values()]
}

/** When the remote-tracking branch last moved (a push or fetch), else its newest commit's time; null when git cannot say. */
async function lastPushOf(git: (...x: string[]) => Promise<{ code: number; stdout: string }>): Promise<string | null> {
  const b = await git('symbolic-ref', '--short', 'HEAD')
  const branch = b.code === 0 ? b.stdout.trim() : ''
  if (!branch) return null
  const up = await git('rev-parse', '--abbrev-ref', `${branch}@{upstream}`)
  const refs = [...(up.code === 0 && up.stdout ? [`refs/remotes/${up.stdout.trim()}`] : []), `refs/remotes/origin/${branch}`]
  for (const ref of refs) {
    const rl = await git('reflog', 'show', '-1', '--format=%cI', ref)
    if (rl.code === 0 && rl.stdout.trim()) return rl.stdout.trim().split('\n')[0]!
    const l = await git('log', '-1', '--format=%cI', ref)
    if (l.code === 0 && l.stdout.trim()) return l.stdout.trim()
  }
  return null
}

const safeRead = (p: string): string => { try { return readFileSync(p, 'utf8') } catch { return '' } }

export async function collectExposure(o: ExposureOpts): Promise<ExposureReport> {
  const userHome = o.userHome ?? homedir()
  const now = (o.now ?? (() => new Date()))()
  const declared = ((await readDeclared(botsDirOf(o.home), { sort: true, unreadable: 'skip' })) ?? []).filter(d => d.name !== o.leaveOut)
  const auth = await loadAuth(authDir(o.home)).catch(() => null)
  const people = Object.values(auth?.people ?? {}).map(p => ({ name: p.name, role: p.role, agents: p.agents ?? [] }))
  const userBrowser = userBrowserSources(userHome)
  const up = o.hasSession ?? ((n: string, e: Record<string, string>) => hasSession(sessionOf(n, e)).catch(() => false))
  const all = (await Promise.all(declared.map(async d => agentExposure(o.home, userHome, d, people, !!o.names, userBrowser, isDisabled(d.env) && !(await up(d.name, d.env))))))
    .sort((a, b) => Number(a.stopped) - Number(b.stopped))
  const live = all.filter(a => !a.stopped)
  const agents = o.agent ? all.filter(a => a.name === o.agent) : all

  const chrome = chromeProfiles(o.chromeLocalState ?? chromeStatePath(userHome))
  const brains = await brainBackups(declared.map(d => ({ name: d.name, dir: declaredBotDir(o.home, d.name, d.env) })), userHome, o.git !== false)
  const secretsOnDisk = HOME_SECRETS.map(s => ({ path: `~/.seeyourai/${s.path}`, kind: s.kind, present: existsSync(join(o.home, s.path)) }))
  const noRemote = brains.filter(b => !b.remote)

  const biggest = biggestExposures(live, noRemote, auth ? { required: !!auth.enforce } : null)
  const computer: ExposureReport['computer'] = {
    signIn: {
      required: !!auth?.enforce,
      passkeys: auth?.credentials?.length ?? 0,
      devices: Object.keys(auth?.devices ?? {}).length,
      people: people.length,
    },
    browserProfiles: { source: 'Chrome\'s Local State file (names only)', ...chrome },
    secretsOnDisk,
    backup: {
      brains,
      notBackedUp: NOT_BACKED_UP,
      youLose: youLose(brains),
    },
  }
  const signature = createHash('sha256').update(biggest.map(b => b.key).join('\n')).digest('hex').slice(0, 16)
  return { generatedAt: now.toISOString(), signature, biggest: o.agent ? biggest.filter(b => b.agents.length === 0 || b.agents.includes(o.agent!)) : biggest, agents, computer }
}

function youLose(brains: BrainBackup[]): string {
  const unsaved = brains.filter(b => !b.remote)
  const parts = ['every sign-in (passkeys, PIN, approved devices)', 'every agent\'s tokens and launch settings', 'Telegram allowlists and message history', 'job and worker credentials']
  if (unsaved.length) parts.push(`the brain${unsaved.length > 1 ? 's' : ''} of ${unsaved.flatMap(b => b.agents).join(', ')} (no git remote)`)
  return `If this computer dies you lose: ${parts.join('; ')}. Agent brains with a git remote can be pulled again. \`seeyourai backup create\` makes one archive of the rest.`
}

/** Plain facts, most serious first: skip-all-checks, then secrets, browsers, remote tools, unbacked credentials. */
function biggestExposures(agents: AgentExposure[], noRemote: BrainBackup[], signIn: { required: boolean } | null): Exposure[] {
  const out: Exposure[] = []
  const names = (xs: AgentExposure[]) => xs.map(a => a.name)
  const list = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : xs.join(', '))
  const skip = agents.filter(a => a.permission.kind === 'skip-all-checks')
  for (const a of skip) out.push({ key: `skip:${a.name}`, text: `${a.name} runs with almost every permission check off (it can run any command, usually without asking).`, agents: [a.name] })
  const secret = agents.filter(a => a.env.some(e => e.secret))
  for (const a of secret) {
    const n = a.env.filter(e => e.secret).length
    out.push({ key: `secret:${a.name}`, text: `${a.name} has ${n} secret-looking setting${n === 1 ? '' : 's'} in its environment, so it can read ${n === 1 ? 'it' : 'them'}.`, agents: [a.name] })
  }
  const browser = agents.filter(a => a.browser.chrome || a.browser.computerUse)
  if (browser.length) out.push({ key: `browser:${names(browser).join(',')}`, text: `${list(names(browser))} can use a browser, with whatever you are signed in to there.`, agents: names(browser) })
  const remote = agents.filter(a => a.mcp.some(m => m.where === 'remote'))
  if (remote.length) out.push({ key: `remote:${names(remote).join(',')}`, text: `${list(names(remote))} use${remote.length === 1 ? 's' : ''} a tool server on another computer or service.`, agents: names(remote) })
  const broad = agents.filter(a => a.allow.some(r => r.broad && /^(Bash|Write|Edit)$/.test(r.tool)))
  if (broad.length) out.push({ key: `broad:${names(broad).join(',')}`, text: `${list(names(broad))} may run commands or write files without limits (no narrower rule).`, agents: names(broad) })
  if (signIn && !signIn.required) out.push({ key: 'signin-off', text: 'Sign-in is not required: any device on your network can open this dashboard.', agents: [] })
  if (noRemote.length) out.push({ key: `noremote:${noRemote.flatMap(b => b.agents).join(',')}`, text: `The brain of ${list(noRemote.flatMap(b => b.agents))} has no git remote: nothing outside this computer holds it.`, agents: noRemote.flatMap(b => b.agents) })
  out.push({ key: 'unbacked-credentials', text: 'Sign-in files, agent tokens and settings, and job and worker credentials live only on this computer. Nothing backs them up unless you run a backup.', agents: [] })
  return out
}

// ---- words -------------------------------------------------------------------------

const when = (iso: string | null) => (iso ? iso.slice(0, 16).replace('T', ' ') : 'unknown')

/** The report as plain text. No environment value can be in it: the report holds none. */
export function exposureText(r: ExposureReport): string {
  const L: string[] = []
  L.push('Biggest exposures')
  r.biggest.forEach((b, i) => L.push(`  ${i + 1}. ${b.text}`))
  for (const a of r.agents) {
    L.push('', `Agent ${a.name}${a.maintainer ? ' (maintainer)' : ''}${a.stopped ? ' (stopped)' : ''}`)
    L.push(`  Runs: ${a.harness}${a.model ? `, model ${a.model}` : ''}; ${a.permission.label}`)
    const sec = a.env.filter(e => e.secret)
    L.push(`  Environment: ${a.env.length} names, ${sec.length} look like secrets${sec.length ? ` (${sec.map(e => e.name).join(', ')})` : ''}`)
    L.push(`  Allowed: ${a.allow.length ? a.allow.map(g => `${g.tool}${g.broad ? ' (any)' : ` (${g.rules})`}`).join(', ') : 'nothing pre-approved'}`)
    if (a.deny.length) L.push(`  Denied: ${a.deny.map(g => `${g.tool} (${g.rules})`).join(', ')}`)
    L.push(`  Tools: ${[...a.mcp.map(m => `${m.name} (${m.where})`), ...a.plugins].join(', ') || 'none'}; channels: ${a.channels.join(', ') || 'none'}; browser: ${a.browser.chrome || a.browser.computerUse ? `yes, from ${a.browser.via.join(', ')}` : 'no'}`)
    L.push(`  Can write: ${a.writes.map(w => w.path).join(', ')}`)
    L.push(`  Reached by: Telegram allowlist ${a.reach.telegramAllowlist ?? 'none'}, ${a.reach.people} ${a.reach.people === 1 ? 'person' : 'people'}${a.reach.peopleNames?.length ? ` (${a.reach.peopleNames.join(', ')})` : ''}`)
  }
  const c = r.computer
  L.push('', 'This computer')
  L.push(`  Sign-in: ${c.signIn.required ? 'required' : 'not required'}; ${c.signIn.passkeys} passkeys, ${c.signIn.devices} approved devices, ${c.signIn.people} people`)
  L.push(`  Chrome profiles: ${c.browserProfiles.profiles.map(p => `${p.name} (${p.dir})${p.lastUsed ? ' last used' : ''}`).join(', ') || 'none found'}`)
  L.push('  Kept under the framework home (never shown):')
  for (const s of c.secretsOnDisk.filter(x => x.present)) L.push(`    ${s.path}: ${s.kind}`)
  L.push('  Backup:')
  for (const b of c.backup.brains) L.push(`    brain of ${b.agents.join(', ')}: ${b.remote ? `remote ${b.remote}, last commit pushed ${when(b.lastPush)}${b.gitCrypt ? ', encrypted (git-crypt)' : ''}` : 'no remote'}`)
  L.push('  Not backed up:')
  for (const n of c.backup.notBackedUp) L.push(`    ${n}`)
  L.push('', c.backup.youLose)
  return L.join('\n')
}
