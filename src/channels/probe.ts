// Starting a throwaway Claude Code in a private tmux to find out whether channels work on this computer. The rules are in
// ./check.ts, the answer is kept by ./check-file.ts. Why a tmux and not `claude -p`: a headless Claude Code never registers
// channels and logs nothing about them (measured on 2.1.341). The interactive one does, right after its two start-up dialogs
// (trust this folder, development channels), which are answered the way the watchdog answers them. No prompt is sent, so it
// costs no model turn: the session is ended as soon as its log has the word. The temp folder, its Claude Code log folder and
// the tmux server are removed afterwards. (Claude Code keeps a "trusted" line for that temp folder in its own settings.)

import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoAcceptStartupPrompts, notSetUpScreen } from '../screen/index.ts'
import { readClaudeVersion } from '../lib/claude/claude-version.ts'
import { claudeCacheRoot, cwdSlugs, launchLogs } from '../lib/claude/mcp-logs.ts'
import { execCapture, sleep } from '../lib/core/proc.ts'
import { howToInstall, installNote, toolDirs, type Tool } from '../lib/system/tool-dirs.ts'
import { readChannelsCheck, writeChannelsCheck } from './check-file.ts'
import { type ChannelsCheck, classifyProbe, probeSettings, PROBE_SERVER, type ProbeRun, selfKilling } from './check.ts'
import { probeServerSpec } from './setup.ts'

export interface ProbeDeps {
  /** Starts the throwaway Claude Code and returns what its log said. A test's own. */
  run?: (o: { claude: string; harnessDir: string; seeyouraiHome: string }) => Promise<ProbeRun>
  claudeVersion?: () => Promise<string | undefined>
  now?: () => number
  harnessDir: string
  seeyouraiHome: string
}

/** Run the check and keep the answer. Never throws; a run that could not ask is `unknown` and replaces nothing that was known. */
export async function checkChannels(d: ProbeDeps): Promise<ChannelsCheck> {
  const now = (d.now ?? Date.now)()
  const claude = Bun.which('claude', { PATH: process.env.PATH ?? '' }) ?? 'claude'
  const version = await (d.claudeVersion ?? (() => readClaudeVersion(claude)))().catch(() => undefined)
  let run: ProbeRun
  if (!version && !d.run) run = { kind: 'claude-missing', install: installLine('claude') }
  else {
    try {
      run = await (d.run ?? tmuxProbe)({ claude, harnessDir: d.harnessDir, seeyouraiHome: d.seeyouraiHome })
    } catch (e) {
      run = { kind: 'crashed', detail: e instanceof Error ? e.message : String(e) }
    }
  }
  const result = classifyProbe(run, { at: new Date(now).toISOString(), claudeVersion: version })
  // A run that learned nothing must not wipe a real answer; the check's own result is returned either way.
  const before = readChannelsCheck(d.seeyouraiHome)
  if (result.state !== 'unknown' || !before || before.state === 'unknown') writeChannelsCheck(d.seeyouraiHome, result)
  return result
}

const PROBE_TIMEOUT_MS = 45_000
const clean = (env: NodeJS.ProcessEnv): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || k === 'TMUX' || k === 'TMUX_PANE' || k.startsWith('TELEGRAM_') || k.startsWith('BOT_') || k.startsWith('SEEYOURAI_') || k === 'NOTIFY_CMD') continue
    out[k] = v
  }
  return out
}

/** The real thing: a private tmux server, the throwaway Claude Code, its log. */
/** The plugins the user has switched on in their own Claude Code settings, to switch off in the probe. */
function userPlugins(): Record<string, unknown> {
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
    const p = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))?.enabledPlugins
    return p && typeof p === 'object' ? p : {}
  } catch {
    return {}
  }
}

const PROBE_SELF_KILL_S = 90

const installLine = (tool: Tool): string => {
  // Also where tools are when not on PATH, so an installed Homebrew is not installed again.
  const here = { has: (cmd: string) => Bun.which(cmd, { PATH: [process.env.PATH ?? '', ...toolDirs()].join(':') }) !== null }
  const note = installNote(tool, here)
  return note ? `${howToInstall(tool, here)}  (${note})` : howToInstall(tool, here)
}

async function tmuxProbe(o: { claude: string; harnessDir: string; seeyouraiHome: string }): Promise<ProbeRun> {
  if (!Bun.which('tmux', { PATH: process.env.PATH ?? '' })) return { kind: 'tmux-missing', install: installLine('tmux') }
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sya-cc-')))
  const sock = join(dir, 't.sock')
  const tmuxArgs = (a: string[]) => ['tmux', '-S', sock, '-f', '/dev/null', ...a]
  const tmux = (...a: string[]) => execCapture(tmuxArgs(a), { env: clean(process.env) })
  // One fixed folder, so Claude Code keeps one "trusted" entry for it, not one per check.
  const work = join(o.seeyouraiHome, 'channels-probe')
  const cacheRoot = claudeCacheRoot()
  // If this process is stopped (Ctrl-C, the daemon restarting), take the private tmux and its Claude Code down too.
  const onSignal = (sig: 'SIGINT' | 'SIGTERM') => {
    Bun.spawnSync(tmuxArgs(['kill-server']), { env: clean(process.env) })
    process.off(sig, handlers[sig])
    if (process.listenerCount(sig) === 0) process.kill(process.pid, sig)
  }
  const handlers = { SIGINT: () => onSignal('SIGINT'), SIGTERM: () => onSignal('SIGTERM') } as const
  process.on('SIGINT', handlers.SIGINT)
  process.on('SIGTERM', handlers.SIGTERM)
  try {
    await mkdir(work, { recursive: true })
    const spec = probeServerSpec(o.harnessDir)
    const cfg = join(dir, 'mcp.json')
    writeFileSync(cfg, JSON.stringify({ mcpServers: { [PROBE_SERVER]: spec } }))
    const since = Date.now()
    const cmd = [o.claude, '--strict-mcp-config', '--mcp-config', cfg, '--settings', probeSettings(userPlugins()), '--dangerously-load-development-channels', `server:${PROBE_SERVER}`].map(a => `'${a.replaceAll("'", `'\\''`)}'`).join(' ')
    const started = await tmux('new-session', '-d', '-s', 'p', '-x', '120', '-y', '40', '-c', work, selfKilling(cmd, PROBE_SELF_KILL_S))
    if (started.code !== 0) return { kind: 'crashed', detail: started.stderr || 'tmux would not start' }
    let lines: string[] | null = null
    let notSetUp = false
    let alive = true
    const end = performance.now() + PROBE_TIMEOUT_MS
    const answers = autoAcceptStartupPrompts(
      { botDir: work, botCmd: cmd, tmuxSession: 'p' },
      async () => {},
      {
        capture: async () => {
          const r = await tmux('capture-pane', '-p', '-t', 'p')
          return r.code === 0 ? r.stdout : null
        },
        sendKey: async key => void (await tmux('send-keys', '-t', 'p', key)),
        alive: () => alive,
        sleep: async ms => void (await sleep(ms)),
      },
      { polls: 90 },
    ).catch(() => {})
    while (performance.now() < end) {
      await sleep(500)
      const logs = launchLogs({ cacheRoot, botDir: work, channels: [{ kind: 'server', name: PROBE_SERVER }], since })
      const mine = logs.find(l => l.server === PROBE_SERVER)?.lines ?? []
      if (mine.some(l => /Channel notifications (registered|skipped)/.test(l))) { lines = mine; break }
      // A theme or sign-in screen is the owner's to answer: no point waiting out the time.
      const screen = await tmux('capture-pane', '-p', '-t', 'p')
      if (screen.code === 0 && notSetUpScreen(screen.stdout)) { notSetUp = true; break }
      if ((await tmux('has-session', '-t', 'p')).code !== 0) break // Claude Code ended by itself
    }
    alive = false
    await answers
    if (notSetUp) return { kind: 'not-set-up' }
    return lines ? { kind: 'lines', lines } : (await tmux('has-session', '-t', 'p')).code !== 0 ? { kind: 'crashed', detail: 'Claude Code ended before it said anything about channels' } : { kind: 'timeout' }
  } finally {
    process.off('SIGINT', handlers.SIGINT)
    process.off('SIGTERM', handlers.SIGTERM)
    await tmux('kill-server')
    // Claude Code names its log folder for the folder's path, with or without /private on macOS.
    const slug = (p: string) => p.replace(/[^a-zA-Z0-9]/g, '-').replace(/^-private/, '')
    for (const n of [...cwdSlugs(work), ...(existsSync(cacheRoot) ? readdirSync(cacheRoot).filter(n => slug(n) === slug(work)) : [])]) rmSync(join(cacheRoot, n), { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  }
}
