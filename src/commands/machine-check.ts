// Is this machine ready for bots? The checks behind `seeyourai doctor` and the
// dashboard's "This machine" panel. Observed, never guessed: what cannot be told
// from here is reported as unknown. Credentials are looked for, never read out.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { statusFromTurn } from '../ai-setup/index.ts'
import { signInFix } from '../ai-setup/view.ts'
import { type AssistantTurn } from '../lib/claude/assistant-turn.ts'
import { lastOutcome, mb, onlyOnThisPath, speechPlan, type SpeechDeps } from '../voice/app.ts'
import { botPath, defaultServiceDir } from '../agents/index.ts'
import { declaredBotDir, botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { MIN_CLAUDE, olderThan, TESTED_CLAUDE, readClaudeVersion } from '../lib/claude/claude-version.ts'
import { type DaemonOwner, daemonOwner, otherDaemon } from '../access/index.ts'
import { serverPath } from '../lib/system/tmux.ts'
import { execCapture, type ExecResult } from '../lib/core/proc.ts'
import { DEFAULT_OLLAMA_URL } from '../harness/index.ts'
import { overSsh } from './ask-daemon.ts'
import { findNewestAssistantTurn } from '../lib/claude/newest-turn.ts'
import { listModels } from '../ai-setup/index.ts'
import { INSTALL_CLAUDE } from '../harness/which.ts'
import { serviceFiles, serviceSays, DAEMON_LABEL, DAEMON_UNIT, daemonUnit, daemonUnitPath, type DaemonUnit, NO_USER_SYSTEMD, userServicesUp } from '../service/index.ts'
import { howToInstall, installNote, toolDirs } from '../lib/system/tool-dirs.ts'
import { lastTickAt, tickedBy, TICK_STALE_MS, tickIsRunning } from '../lib/core/clock-stamp.ts'
import { compiledBinary, assets } from '../lib/core/assets.ts'
import { BINARY_INSTALL } from '../lib/core/binary-install.ts'
import { identityState, signingChosen, signState, type SignState } from '../lib/system/macos-signing.ts'
import { memoryInboxChecks, sameTogether } from '../brain-care/app.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { describePortal, readPortalState, readPrivateKey, describeRegistry, readRecord, readRegistryConfig, readShare } from '../portal/index.ts'
import { type SandboxState, sandboxStateLine } from '../workers/index.ts'
import { parseTelegramBase, type TelegramBase, telegramUpstreamNote } from '../telegram/index.ts'
import { channelsOn, deliveryOf } from '../channels/index.ts'
import { ago } from '../lib/core/ago.ts'
import { localTime } from '../lib/core/dates.ts'
import { MEMORY_BUDGET, mbOf, type MemoryOver, serviceMemory } from '../lib/system/own-memory.ts'

export interface MachineCheck {
  id: 'claude' | 'login' | 'tmux' | 'bun' | 'cron' | 'daemon' | 'dashboard-memory' | 'linger' | 'channels' | 'channels-check' | 'job-sandbox' | 'ollama' | 'speech' | 'units' | 'services' | 'telegram' | 'registry' | 'portal' | 'cli' | 'memory-inbox' | 'signing'
  label: string
  required: boolean
  /** warn = works, but look at it. unknown = cannot be told from here. */
  state: 'ok' | 'warn' | 'fail' | 'unknown'
  detail: string
  fix?: { text: string; command?: string }
}

export interface MachineDeps {
  seeyouraiHome: string
  port: number
  platform?: NodeJS.Platform
  home?: string
  env?: Record<string, string | undefined>
  uid?: number
  which?: (bin: string, path: string) => string | null
  exec?: (cmd: string[]) => Promise<ExecResult>
  newestTurn?: (botDir: string) => AssistantTurn | null
  ollama?: () => Promise<{ ok: boolean; models?: number }>
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  /** The PATH a running tmux server gives bots. */
  tmuxPath?: () => Promise<string | null>
  unitPath?: () => string | null
  /** Whose the service file is; not asked when unitPath is given. */
  unit?: () => DaemonUnit | null
  /** Where systemd user units are; on macOS, the LaunchAgents. */
  unitDir?: string
  now?: () => number
  exists?: (path: string) => boolean
  /** For speech to text: see SpeechDeps. */
  arch?: string
  toolDirs?: string[]
  osRelease?: () => string
  /** The same checks, made by this account's dashboard: it runs in the login session, with its own settings. */
  askDaemon?: () => Promise<MachineCheck[] | null>
  /** Also say whether `seeyourai` is on this shell's PATH (asked at a command line). */
  shell?: boolean
  /** This is a binary install (that path): it needs no bun. Default: this process. */
  binary?: string | null
  /** Can the service manager be asked at all (userServicesUp)? Default: asked with `exec`. */
  servicesUp?: () => Promise<boolean>
  /** Only these checks (`seeyourai daemon status` asks for the dashboard's alone). Default: all. */
  only?: MachineCheck['id'][]
  /** The worker's job sandbox on Linux (detectJobSandbox). Not asked unless given; a row appears only when there is something to say. */
  jobSandbox?: () => Promise<SandboxState>
  /** Code signing of the installed binary (macOS). Default: asked of `codesign`. */
  signing?: () => Promise<SignState>
  /** Has this program, the dashboard service, held more memory than it should for a while? Default: its own watch, which has nothing to say in any other program. */
  memoryOver?: () => MemoryOver | null
  /** The Telegram channel's upstream base. Default: read from channels/telegram/UPSTREAM.md. */
  telegramBase?: () => Promise<TelegramBase | null>
}

type Found = Pick<MachineCheck, 'state' | 'detail' | 'fix'>

const INSTALL = {
  claude: { text: 'Install Claude Code.', command: INSTALL_CLAUDE },
  bun: { text: 'Install Bun.', command: 'curl -fsSL https://bun.sh/install | bash' },
}

/** What a bot cannot do without, that is not there. (Signing in is a step of its own.) */
export const blocking = (checks: MachineCheck[]) => checks.filter(c => ['claude', 'tmux', 'bun'].includes(c.id) && c.state === 'fail')

/** Its row is not looked at here: Ollama is a step of its own. */
export const noOllama = { ollama: async () => ({ ok: false }) }

export async function machineChecks(d: MachineDeps): Promise<MachineCheck[]> {
  const mac = (d.platform ?? process.platform) === 'darwin'
  const env = d.env ?? process.env
  const home = d.home ?? homedir()
  const exec = d.exec ?? ((cmd: string[]) => execCapture(cmd, { timeoutMs: 10_000 }))
  const now = (d.now ?? Date.now)()
  // What decides whether a bot starts is the PATH its watchdog gives it.
  const path = botPath((await (d.tmuxPath ?? serverPath)().catch(() => null)) ?? env.PATH)
  // The launcher adds to PATH before this runs; this is what the shell had.
  const shellPath = d.shell ? (env.SEEYOURAI_SHELL_PATH ?? env.PATH ?? '') : null
  const usual = toolDirs(home).join(':')
  // A command run over SSH reads neither .zshrc nor .bashrc.
  const profile = !mac ? '~/.bashrc' : env.SSH_CONNECTION && !env.SSH_TTY ? '~/.zshenv' : '~/.zshrc'
  const which = d.which ?? ((bin: string, p: string) => Bun.which(bin, { PATH: p }))
  const ssh = overSsh(env)
  const binary = d.binary !== undefined ? d.binary : compiledBinary()

  let services: Promise<boolean> | undefined
  const servicesUp = () => (services ??= (d.servicesUp ?? (() => userServicesUp({ platform: d.platform, exec })))().catch(() => true))
  let asked: Promise<MachineCheck[] | null> | undefined
  const fromDaemon = () => (asked ??= d.askDaemon ? d.askDaemon().catch(() => null) : Promise.resolve(null))

  async function program(bin: string, args: string[], fix: MachineCheck['fix'], look = path): Promise<Found & { version?: string }> {
    const at = which(bin, look)
    if (!at) {
      const elsewhere = which(bin, `${usual}:${shellPath ?? ''}`)
      if (!elsewhere) return { state: 'fail', detail: 'Not installed, or not in any usual place.', fix }
      return { state: 'fail', detail: `It is at ${elsewhere}, but not where agents look.`, fix: { text: 'Make it findable for agents.', command: `mkdir -p ~/.local/bin && ln -s ${elsewhere} ~/.local/bin/${bin}` } }
    }
    const r = await exec([at, ...args])
    if (r.code !== 0) return { state: 'fail', detail: `${at} does not run (exit ${r.code}).`, fix }
    const version = /\d+\.\d+(\.\d+)?\w*/.exec(r.stdout)?.[0]
    const found: Found & { version?: string } = { state: 'ok', detail: `${version ? `${version}, ` : ''}${at}`, version }
    if (shellPath !== null && !which(bin, shellPath)) {
      const dir = dirname(at).replace(home, '$HOME')
      return { ...found, state: 'warn', detail: `${found.detail}. Agents find it, but it is not on this shell's PATH.`, fix: { text: `To use it here, add this line to ${profile} and open a new terminal.`, command: `export PATH="${dir}:$PATH"` } }
    }
    return found
  }

  async function claude(): Promise<Found> {
    const r = await program('claude', ['--version'], INSTALL.claude)
    const v = r.version
    if (!v) return r
    const update = { text: 'Update it.', command: 'claude update' }
    if (olderThan(v, MIN_CLAUDE)) return { state: 'fail', detail: `${r.detail}. Older than ${MIN_CLAUDE}: messages cannot reach an agent.`, fix: update }
    if (r.state === 'ok' && olderThan(v, TESTED_CLAUDE)) return { state: 'warn', detail: `${r.detail}. Older than ${TESTED_CLAUDE}, which this was tested with.`, fix: update }
    if (r.state === 'ok' && olderThan(TESTED_CLAUDE, v)) return { state: 'warn', detail: `${r.detail}. Newer than ${TESTED_CLAUDE}, the newest this was tested with: not yet tested with this version. If Stop or typing misbehave, tell the Steward.` }
    return r
  }

  /** What Claude Code itself says; null = it did not say. */
  async function authStatus(): Promise<boolean | null> {
    const at = which('claude', path)
    if (!at) return null
    const r = await exec([at, 'auth', 'status'])
    try {
      const v = (JSON.parse(r.stdout) as { loggedIn?: unknown }).loggedIn
      return typeof v === 'boolean' ? v : null
    } catch {
      return null
    }
  }

  async function login(): Promise<Found> {
    const fix = signInFix('Then restart any agent that was running.')
    // What Claude last answered beats what is stored.
    let newest: AssistantTurn | null = null
    for (const dir of await claudeBotDirs(d.seeyouraiHome)) {
      const t = (d.newestTurn ?? findNewestAssistantTurn)(dir)
      if (t && (!newest || t.ts > newest.ts)) newest = t
    }
    const status = statusFromTurn(newest)
    const age = status.kind === 'unknown' ? 0 : now - Date.parse(status.ts)
    if (status.kind === 'ok' && age < 24 * 3600_000) return { state: 'ok', detail: `An agent got an answer from Claude ${ago(age)}.` }
    if (status.kind === 'broken' && status.errorKind === 'authentication_failed') {
      // Signed in since? Claude Code is asked first, however recent the failure.
      return (await authStatus()) === true
        ? { state: 'warn', detail: `Claude Code says it is logged in, but the last thing it told an agent (${ago(age)}) was that it is not.`, fix: { text: 'Restart that agent, or send it a message; the next answer settles it.' } }
        : { state: 'fail', detail: `Claude told an agent it is not logged in, ${ago(age)}. (This clears at the next answer.)`, fix }
    }
    // Nothing recent to go by: is there a login at all?
    if (!which('claude', path)) return { state: 'unknown', detail: 'Not checked until Claude Code is installed.' }
    const says = await authStatus()
    if (says === true) return { state: 'ok', detail: 'Claude Code says it is logged in. An agent\'s first answer proves it.' }
    if (mac && ssh) {
      // The keychain is not open to an SSH session; the dashboard is not in one.
      const theirs = (await fromDaemon())?.find(c => c.id === 'login')
      if (theirs && theirs.state !== 'unknown') return { state: theirs.state, detail: `${theirs.detail} (Asked the dashboard: an SSH session cannot open the login keychain.)`, fix: theirs.fix }
      return {
        state: 'unknown', detail: 'Over SSH macOS keeps the login keychain shut, so Claude looks logged out here whether it is or not. That may be all this is.',
        fix: { text: 'Start agents from the dashboard or their service, which run in the login session. To know, run doctor in a terminal at the machine.' },
      }
    }
    if (says === false) return { state: 'fail', detail: 'Claude Code says it is not logged in.', fix }
    return { state: 'unknown', detail: 'Claude Code did not say whether it is logged in.', fix: { text: 'Look for yourself.', command: 'claude auth status' } }
  }

  function cron(): Found {
    const fix = { text: 'Run this in a terminal on this machine.', command: 'seeyourai background on' }
    const at = lastTickAt(d.seeyouraiHome)
    if (at === null) {
      return { state: 'fail', detail: 'It has never run, so schedules, updates and memory sync do not run.', fix }
    }
    const age = now - at
    if (age < TICK_STALE_MS) {
      const by = tickedBy(d.seeyouraiHome, now)
      return { state: 'ok', detail: `Last ran ${ago(age)}${by === 'daemon' ? ', run by the dashboard daemon' : by === 'job' ? ', run by an older background job (the dashboard daemon is not ticking)' : by === 'both' ? ', run by the dashboard daemon, with an older background job also ticking' : ''}.` }
    }
    return { state: 'fail', detail: `Last ran ${ago(age)}; it should be every minute, so schedules and updates are paused.`, fix: { ...fix, text: `If this machine was just asleep, wait a minute. Otherwise: ${fix.text}` } }
  }

  async function daemon(): Promise<Found> {
    const unit = (d.unitPath ?? (() => daemonUnitPath()))()
    const theirs = (d.unit ?? (() => (d.unitPath ? null : daemonUnit())))()
    const owner = await (d.owner ?? daemonOwner)(d.port, d.seeyouraiHome)
    const up = owner !== 'none' && owner !== 'other'
    const start = { text: 'Start it.', command: 'seeyourai daemon start' }
    if (!unit) return up ? { state: 'ok', detail: 'Running as a background process. This system has no service manager that is known here.' } : { state: 'fail', detail: 'Not running. This system has no service manager that is known here.', fix: start }
    if (theirs?.file && theirs.whose !== 'ours') {
      const port = theirs.port === d.port || owner === 'other' ? d.port + 100 : d.port
      const why = `This account has one dashboard service. ${theirs.why}`
      return up ? { state: 'unknown', detail: `It is running, not as a service. ${why}` }
        : { state: 'fail', detail: `It is not running. ${why}`, fix: { text: 'Run one for this home, and keep it open.', command: `seeyourai dashboard --port ${port}` } }
    }
    if (owner === 'other') return { state: 'fail', detail: `Not running. ${otherDaemon(d.port)}` }
    // A container, WSL without systemd, a minimal VM: a background process is how it runs.
    if (!(await servicesUp())) {
      return up
        ? { state: 'warn', detail: `Running as a background process. ${NO_USER_SYSTEMD} ${tickIsRunning(d.seeyouraiHome, now) ? 'Background running starts it again if it stops.' : 'Background running is not on, so nothing starts it again if it stops.'}` }
        : { state: 'fail', detail: `Not running. ${NO_USER_SYSTEMD}`, fix: { text: 'Start it as a background process.', command: 'seeyourai daemon start' } }
    }
    const install = binary
      ? { text: 'Install it as a service. This also updates the command to the latest release.', command: BINARY_INSTALL }
      : { text: 'Install it as a service, in the seeyourai folder.', command: './install.sh --with-daemon' }
    if (!existsSync(unit)) return { state: 'fail', detail: `${up ? 'It is running, but' : 'Not running, and'} not installed as a service, so it does not come back after a restart.`, fix: install }
    const loaded = mac
      ? (await exec(['launchctl', 'print', `gui/${d.uid ?? process.getuid?.() ?? 0}/${DAEMON_LABEL}`])).code === 0
      : (await exec(['systemctl', '--user', 'is-active', DAEMON_UNIT])).code === 0
    if (!up) return { state: 'fail', detail: `Installed, but not answering on port ${d.port}.`, fix: start }
    if (!loaded) return { state: ssh && mac ? 'unknown' : 'fail', detail: 'Running, but not as the installed service.', fix: start }
    return { state: 'ok', detail: `Running as a service on port ${d.port}.` }
  }

  /** A server you SSH into: without linger, systemd ends the dashboard and bots at logout. */
  async function linger(): Promise<Found> {
    const user = env.USER || env.LOGNAME || ''
    const r = user ? await exec(['loginctl', 'show-user', user, '-p', 'Linger']) : null
    const said = r?.code === 0 ? /^Linger=(yes|no)$/m.exec(r.stdout)?.[1] : undefined
    if (said === 'yes') return { state: 'ok', detail: 'Services keep running after you log out.' }
    if (said === 'no') {
      return {
        state: 'warn', detail: 'Your user services stop when you log out (Linger=no): on a machine you SSH into, the dashboard and agents end with your last session.',
        fix: { text: 'Keep them running after logout (asks for your password):', command: 'sudo loginctl enable-linger $USER' },
      }
    }
    return { state: 'unknown', detail: `Could not ask loginctl whether your services outlive a logout${r?.stderr ? ` (${r.stderr})` : ''}.`, fix: { text: 'On a machine you SSH into, keep them running after logout:', command: 'sudo loginctl enable-linger $USER' } }
  }

  async function ollama(): Promise<Found> {
    const r = await (d.ollama ?? (async () => {
      const l = await listModels(DEFAULT_OLLAMA_URL, 1500)
      return l.ok ? { ok: true, models: l.models.length } : { ok: false }
    }))()
    return r.ok
      ? { state: 'ok', detail: `${r.models} model${r.models === 1 ? '' : 's'}.` }
      : { state: 'unknown', detail: 'Not running here. Only needed for agents on a local model.', fix: { text: 'See docs/OLLAMA.md.' } }
  }

  /** What the microphone needs, where the dashboard looks for it. */
  async function speech(): Promise<Found> {
    const deps: SpeechDeps = { platform: d.platform, arch: d.arch, home, env, exists: d.exists, dirs: d.toolDirs, head: d.exists ? () => null : undefined, osRelease: d.osRelease }
    const plan = speechPlan(deps)
    const tried = plan.ready ? lastOutcome(plan, deps) : null
    const ok: Found = tried?.ok === false
      ? { state: 'warn', detail: `Speech to text is set up, but: ${tried.error}`, fix: tried.fix ?? { text: 'Try it again.', command: 'seeyourai speech setup' } }
      : { state: 'ok', detail: tried ? 'Talk can hear you.' : 'What Talk needs to hear you is here.' }
    if (plan.ready && !onlyOnThisPath(plan, deps)) return ok
    // The dashboard's settings and PATH are what counts; a shell does not have them.
    const theirs = (await fromDaemon())?.find(c => c.id === 'speech')
    if (theirs) return theirs
    if (plan.ready) return ok
    const missing = plan.parts.filter(p => p.state !== 'ok').map(p => (p.detail.includes(p.path) ? p.detail : `${p.label}: ${p.detail[0]!.toLowerCase()}${p.detail.slice(1)}`)).join(' ')
    const byHand = plan.manual.length > 1 ? { text: 'Some of this is to be done by hand. This says what.', command: 'seeyourai speech' } : plan.manual[0]
    return {
      state: 'warn', detail: `The microphone in Talk does not work. ${missing}`,
      fix: byHand ?? { text: `Set it up here, or with the button on the Talk page${plan.download ? ` (downloads about ${mb(plan.download.bytes)})` : ''}.`, command: 'seeyourai speech setup' },
    }
  }

  /** Unit files from before KillMode was in the templates. Not looked at: drop-ins. */
  function oldUnits(): string[] {
    const dir = d.unitDir ?? defaultServiceDir('linux', home)
    return (existsSync(dir) ? readdirSync(dir) : []).filter(f => {
      if (!f.endsWith('.service')) return false
      const text = readFileSync(join(dir, f), 'utf8').replace(/^\s*[#;].*$/gm, '')
      return /^ExecStart=.*(launch\s|internal daemon)/m.test(text) && /seeyourai|cli\.ts/.test(text) && !/^KillMode=(process|none)/m.test(text)
    }).sort().map(f => join(dir, f))
  }

  /** Bot services that give a PATH with no tmux on it: such a bot ends as soon as it starts,
   *  and is started again, over and over. What the command adds to PATH (botPath) counts. */
  async function blindServices(): Promise<string[]> {
    const dir = d.unitDir ?? defaultServiceDir(mac ? 'darwin' : 'linux', home)
    // What launchd and systemd give a job that sets none.
    const given = mac ? '/usr/bin:/bin:/usr/sbin:/sbin' : '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
    const out: string[] = []
    for (const { name } of (await readDeclared(botsDirOf(d.seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []) {
      for (const f of await serviceFiles(name, dir, mac ? '.plist' : '.service', { seeyouraiHome: d.seeyouraiHome, home })) {
        const set = serviceSays(f.path, 'PATH', home)
        if (set !== undefined && !which('tmux', botPath(set ?? given))) out.push(f.path)
      }
    }
    return out
  }

  const checks: Promise<MachineCheck>[] = []
  let heldRow: { at: number; row: Promise<MachineCheck | undefined> } | undefined
  const wanted = (id: MachineCheck['id']) => !d.only || d.only.includes(id)
  const add = (id: MachineCheck['id'], label: string, required: boolean, f: () => Found | Promise<Found>) => wanted(id) && checks.push(
    (async () => ({ id, label, required, ...(await Promise.resolve().then(f).catch((e): Found => ({ state: 'unknown', detail: `Could not be checked: ${e instanceof Error ? e.message : String(e)}` }))) }))(),
  )
  add('claude', 'Claude Code', true, claude)
  add('login', 'Logged in to Claude', true, login)
  add('tmux', 'tmux', true, () => {
    const here = { platform: d.platform, has: (cmd: string) => which(cmd, `${env.PATH ?? ''}:${usual}`) !== null }
    return program('tmux', ['-V'], { text: installNote('tmux', here) || 'Install tmux.', command: howToInstall('tmux', here) }, env.PATH ?? '')
  })
  // The channel servers are started as plain `bun`, on the bot's PATH. A binary runs them itself.
  add('bun', 'Bun', true, () => (binary ? { state: 'ok', detail: `Not needed: this seeyourai is one binary (${binary}).` } : program('bun', ['--version'], INSTALL.bun)))
  add('cron', 'Background running', true, cron)
  add('daemon', 'Dashboard service', true, daemon)
  // Only when there is something to say. The service itself has the readings: any other program asks it.
  if (wanted('dashboard-memory') && !d.only) {
    const over = (d.memoryOver ?? serviceMemory.over)()
    // Asked while the other checks run: a service that hangs must not hold them up.
    if (over) checks.push(Promise.resolve(memoryRow(over)))
    else heldRow = { at: checks.length, row: fromDaemon().then(all => all?.find(c => c.id === 'dashboard-memory'), () => undefined) }
  }
  if (wanted('linger') && (d.platform ?? process.platform) === 'linux' && (await servicesUp())) add('linger', 'Services after logout', false, linger)
  if (wanted('job-sandbox') && d.jobSandbox && (d.platform ?? process.platform) === 'linux') {
    const line = sandboxStateLine(await d.jobSandbox().catch(() => 'not-needed' as SandboxState))
    if (line) add('job-sandbox', 'Job sandbox', false, () => ({ state: line.level, detail: line.text, ...(line.fix ? { fix: { text: "Install seeyourai's exception (asks for your password). It lets programs run by the worker's account create user namespaces (as on Ubuntu before 23.10 and most other Linux systems); other accounts keep Ubuntu's restriction. Running the worker as its own account narrows this further:", command: line.fix } } : {}) }))
  }
  const old = mac || !wanted('units') ? [] : oldUnits()
  if (old.length) {
    add('units', 'Service files', false, () => ({
      state: 'warn',
      detail: `Stopping or restarting one of these can end every agent on this machine: ${old.join(', ')}.`,
      fix: { text: 'Add the line KillMode=process under [Service] in each, then run this.', command: 'systemctl --user daemon-reload' },
    }))
  }
  const blind = wanted('services') ? await blindServices().catch(() => []) : []
  if (blind.length) {
    add('services', 'Agent services', false, () => {
      const tmux = which('tmux', `${env.PATH ?? ''}:${usual}`)
      return {
        state: 'warn',
        detail: `These cannot find tmux, so their agent does not start at login or come back when it ends: ${blind.join(', ')}.`,
        fix: { text: `Add ${tmux ? dirname(tmux) : "tmux's folder"} to the PATH each one sets (EnvironmentVariables in a plist, Environment=PATH= in a unit), then stop and start the agent.` },
      }
    })
  }
  add('channels', 'Channel messages', false, () => channelDelivery(d.seeyouraiHome))
  add('channels-check', 'Claude Code channels', false, () => channelsCheckRow(d.seeyouraiHome, now))
  // One row per Claude Code agent: where its auto memory goes (brain-care/inbox-doctor.ts). Only when asked for.
  if (wanted('memory-inbox') && !d.only) {
    const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude')
    for (const r of sameTogether(await memoryInboxChecks({ seeyouraiHome: d.seeyouraiHome, claudeDir }).catch(() => []))) checks.push(Promise.resolve(r))
  }
  // Only when Claude Code has a newer official plugin than ours is based on: a note, not a fault.
  const upstream = wanted('telegram') ? await telegramNote(home, d.telegramBase).catch(() => null) : null
  if (upstream) add('telegram', 'Telegram', false, () => ({ state: 'warn', detail: upstream }))
  add('registry', 'Registry check-in', false, async () => {
    const cfg = loadGlobalConfig(d.seeyouraiHome)
    return describeRegistry(readRegistryConfig(cfg), await readRecord(d.seeyouraiHome), now, readShare(cfg))
  })
  add('portal', 'Portal check-in', false, async () =>
    describePortal(await readPortalState(d.seeyouraiHome), (await readPrivateKey(d.seeyouraiHome)) !== null, now))
  // Only for a computer whose owner turned signing on (`seeyourai signing on`).
  if (mac && binary && signingChosen(d.seeyouraiHome)) {
    const dir = join(d.seeyouraiHome, 'signing')
    add('signing', 'Privacy answers kept across updates', false, async () => {
      const id = identityState(dir)
      if (id === 'partial') return { state: 'warn', detail: `Signing is on, but the identity in ${dir} is incomplete, so updates are not signed.`, fix: { text: `Delete ${dir}, then run seeyourai signing on (macOS will ask about privacy once more).` } }
      if (id === 'none') return { state: 'warn', detail: `Signing is on, but ${dir} has no identity, so updates are not signed.`, fix: { text: 'Make a new identity (macOS will ask about privacy once more).', command: 'seeyourai signing on' } }
      const st = await (d.signing ?? (() => signState(binary, exec)))()
      if (st.state === 'unknown') return { state: 'unknown', detail: 'Could not read the code signature.' }
      if (st.state === 'local') return { state: 'ok', detail: "Signed with this Mac's seeyourai identity: macOS keeps its privacy answers when seeyourai updates." }
      return { state: 'warn', detail: "Signing is on, but the installed seeyourai is not signed with this Mac's identity: macOS forgets its privacy answers when it updates.", fix: { text: 'Sign it again.', command: 'seeyourai signing on' } }
    })
  }
  add('ollama', 'Ollama', false, ollama)
  add('speech', 'Speech to text', false, speech)
  if (d.shell) {
    add('cli', 'seeyourai on PATH', false, () => {
      const at = which('seeyourai', shellPath ?? '')
      if (at) return { state: 'ok', detail: at }
      return { state: 'fail', detail: `Not on this shell's PATH${ssh ? ' (a command run over SSH often gets a short PATH)' : ''}.`, fix: { text: `Use its full path (${join(d.seeyouraiHome, 'bin', 'seeyourai')}), or add this line to ${profile}.`, command: `export PATH="${join(d.seeyouraiHome, 'bin').replace(home, '$HOME')}:$PATH"` } }
    })
  }
  const held = await heldRow?.row
  if (held) checks.splice(heldRow!.at, 0, Promise.resolve(held))
  return Promise.all(checks)
}

const memoryRow = (over: MemoryOver): MachineCheck => ({
  id: 'dashboard-memory', label: 'Dashboard memory', required: false, state: 'warn',
  detail: `The dashboard service has used more than ${mbOf(MEMORY_BUDGET)} of memory since ${localTime(over.since)} (now ${mbOf(over.bytes)}). It should stay under that.`,
  fix: { text: 'A restart gives it back. Agents keep running; a job on this computer starts over. If it returns, please report it.', command: 'seeyourai daemon restart' },
})

/** What the computer's own channels check (channels-check.ts) found, and what agents do about it. */
function channelsCheckRow(seeyouraiHome: string, now: number): Found {
  const here = channelsOn(seeyouraiHome)
  const c = here.check()
  const detail = `${here.text(now)}. All agents on this computer: ${here.delivery()}.`
  const fix = { text: 'Check again with: seeyourai delivery check', command: 'seeyourai delivery check' }
  if (!c) return { state: 'ok', detail: 'Not checked yet. Run: seeyourai delivery check' }
  if (c.state === 'off') return { state: 'warn', detail: `${detail} Agents get their messages typed into their session instead.`, fix }
  return c.state === 'unknown' ? { state: 'warn', detail, fix } : { state: 'ok', detail }
}

/**
 * Do channel messages reach the bots? Each Claude bot's watchdog records it when Claude Code
 * says they can't (channels/delivery.ts). Typed instead is a warning; lost is a failure.
 */
async function channelDelivery(seeyouraiHome: string): Promise<Found> {
  const said: { bot: string; text: string; error?: boolean }[] = []
  // Same test as a launch: a check from another Claude Code no longer counts (fleet and the dashboard go by age alone).
  const claudeVersion = await readClaudeVersion(Bun.which('claude', { PATH: process.env.PATH ?? '' }) ?? 'claude').catch(() => undefined)
  for (const { name, env } of (await readDeclared(botsDirOf(seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []) {
    if (env.BOT_PROVIDER && env.BOT_PROVIDER !== 'claude') continue
    const s = deliveryOf({ raw: env, stateDir: join(declaredBotDir(seeyouraiHome, name, env), '.watchdog'), seeyouraiHome }, { claudeVersion })
    if (s.error || (s.mode === 'typed' && env.BOT_DELIVERY?.trim() !== 'typed')) said.push({ bot: name, ...s })
  }
  if (!said.length) return { state: 'ok', detail: 'No agent has found them off.' }
  const detail = said.map(s => `${s.bot}: ${s.text}`).join('; ')
  return said.some(s => s.error)
    ? { state: 'fail', detail, fix: { text: 'Fix what it says, then restart that agent (seeyourai agent restart <agent>).' } }
    : { state: 'warn', detail, fix: { text: 'Messages are typed into its session instead. Channels are tried again after a Claude Code update, or a day.' } }
}

const telegramNote = async (home: string, base = async () => parseTelegramBase(await assets().read('channels/telegram/UPSTREAM.md'))) => {
  const b = await base()
  return b ? telegramUpstreamNote(home, b) : null
}

/** Folders of declared bots that run on Claude. */
async function claudeBotDirs(seeyouraiHome: string): Promise<string[]> {
  const out: string[] = []
  for (const { name, env } of (await readDeclared(botsDirOf(seeyouraiHome), { sort: false, unreadable: 'empty' })) ?? []) {
    if (env.BOT_PROVIDER && env.BOT_PROVIDER !== 'claude') continue
    out.push(declaredBotDir(seeyouraiHome, name, env))
  }
  return out
}

/**
 * What `seeyourai daemon status` prints, and its exit code: 0 running, 3 not (as `systemctl
 * is-active`). The advice is doctor's own "Dashboard service" check, so the two never disagree.
 */
export function daemonStatus(owner: DaemonOwner, check: MachineCheck | undefined, port: number): { text: string; code: number } {
  const up = owner !== 'none' && owner !== 'other'
  const lines = [up ? `daemon: running at http://localhost:${port}  (dashboard + /api + /mcp)${owner === 'busy' ? '; busy: it did not answer in time' : ''}` : owner === 'other' ? `daemon: not running. ${otherDaemon(port)}` : `daemon: not running on port ${port}`]
  if (check && check.state !== 'ok' && owner !== 'other') {
    lines.push(`  ${check.detail}`)
    if (check.fix) lines.push(`  ${check.fix.text}`, ...(check.fix.command ? [`    ${check.fix.command}`] : []))
  }
  return { text: lines.join('\n') + '\n', code: up ? 0 : 3 }
}

/** "Logged in to Claude", alone: the row the New bot page shows, and what decides whether a new bot is started. */
export async function loginCheck(d: Omit<MachineDeps, 'port' | 'only'>): Promise<MachineCheck> {
  return (await machineChecks({ ...d, port: 0, only: ['login'] }))[0]!
}

export const machineOk = (checks: MachineCheck[]): boolean => !checks.some(c => c.required && c.state === 'fail')

export function formatChecks(checks: MachineCheck[]): string {
  const mark = { ok: 'ok  ', warn: 'warn', fail: 'FAIL', unknown: '?   ' } as const
  const lines: string[] = []
  for (const c of checks) {
    lines.push(`${c.state === 'fail' && !c.required ? 'warn' : mark[c.state]}  ${c.label}${c.required ? '' : ' (optional)'}: ${c.detail}`)
    if (c.state !== 'ok' && c.fix) {
      lines.push(`        ${c.fix.text}`)
      if (c.fix.command) lines.push(`          ${c.fix.command}`)
    }
  }
  const bad = checks.filter(c => c.required && c.state === 'fail').length
  lines.push('', bad ? `${bad} thing${bad === 1 ? '' : 's'} to fix.` : 'This machine is ready for agents.')
  return lines.join('\n')
}
