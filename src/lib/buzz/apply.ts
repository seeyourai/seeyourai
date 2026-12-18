// Makes each agent match Buzz's setting (config.ts): what is done by hand without it, in three steps.
//
//   1. the `buzz` app token may talk to the agent (lib/access/app-tokens), so the Buzz bridge reaches it
//   2. its .mcp.json has the buzz channel server (channels/buzz)
//   3. its BOT_CMD loads `server:buzz`
//
// Off undoes each. The channel loads (or goes) only when the agent's session starts, so a running
// agent is restarted for it (restart.ts), unless the caller asks not to: then it reports
// `restartNeeded`.

import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { presenceFile, presenceLive, listenerLive, buzzRoot } from '../../../channels/buzz/buzz.ts'
import { addBotToApp, createAppToken, loadAppTokens, removeBotFromApp, revokeAppToken } from '../access/app-tokens.ts'
import { authDir } from '../access/auth-store.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { expandTilde } from '../core/paths.ts'
import { shortenHomePath } from '../core/home-path.ts'
import { hasChannel, setChannel } from '../bot/channel-flags.ts'
import { declaredBotDir } from '../bot/config.ts'
import { parseEnvFile, setLiveEnvLine, type EnvRecord } from '../bot/env-file.ts'
import { readDeclared, sessionOf, botEnvPath } from '../bot/bot-roster.ts'
import { isRestrictedBot } from '../bot/restricted.ts'
import { buzzServerSpec, isChannelServerSpec, mergeMcpServer, missingChannelServer, removeMcpServer } from '../channels/channel-setup.ts'
import { harnessOf } from '../harness/harness.ts'
import { restartAgents, settledRecord, type RestartDeps, type RestartRecord } from './restart.ts'
import { buzzPluginDir, installBuzzPlugin } from './plugin.ts'
import { buzzInstallLink } from './install-link.ts'
import { BUZZ_APP, buzzTokenPath, readBuzzConfig, readsOthers, wantsBuzz, writeBuzzConfig, type BuzzConfig } from './config.ts'

export interface BuzzDeps extends RestartDeps {
  /** SEEYOURAI_HOME. */
  home: string
  /** Where `<agent>.env` is. */
  botsDir: string
  /** This harness, for an agent that does not name its own (SEEYOURAI_DIR). */
  harnessDir: string
  /** Is this tmux session up? Absent: running is not known, so no restart is asked for. */
  hasSession?: (session: string) => Promise<boolean>
  /** The version this computer runs: names the release the "Add Buzz Plugin" link points at. Absent: no link. */
  version?: string
}

export class BuzzError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

export const SERVER = 'server:buzz'

/** Why Buzz cannot be given to an agent with this declaration, or null when it can. */
export function buzzRefusal(env: EnvRecord): string | null {
  if ((env.BOT_PROVIDER ?? '').trim()) return 'it runs on another model provider, where Claude Code takes no channel messages'
  if (harnessOf(env).harness.kind !== 'claude-code') return 'it does not run on Claude Code, which is what loads channels'
  if (isRestrictedBot(env, env.BOT_CMD || 'claude')) return 'it is locked down: its channels are fixed by its profile'
  return null
}

type McpEntry = 'ours' | 'other' | 'none'

function mcpEntry(mcpText: string | null): McpEntry {
  try {
    const spec = JSON.parse(mcpText ?? '')?.mcpServers?.buzz
    return !spec ? 'none' : isChannelServerSpec(spec, 'buzz') ? 'ours' : 'other'
  } catch {
    return 'none'
  }
}

const readText = async (file: string): Promise<string | null> => (existsSync(file) ? readFile(file, 'utf8') : null)

export interface AgentStatus {
  agent: string
  /** Why Buzz cannot be given to it, or null. */
  refusal: string | null
  /** The setting says Buzz may reach it. */
  wanted: boolean
  /** It may read what other people wrote when the owner calls it (off by default). */
  readOthers: boolean
  /** All three steps are in place. */
  on: boolean
  /** At least one is, so turning it off has something to undo. */
  partly: boolean
  steps: { token: boolean; mcp: McpEntry; flag: boolean }
  /** Its Buzz channel is running in a session right now. */
  listening: boolean
  /** Its session is up and does not match: on and the channel is not running, or off and it still is. A restart fixes it. */
  restartNeeded: boolean
  /** A restart for Buzz is under way (waiting for the agent's turn to end, or restarting), or failed. */
  restart: RestartRecord | null
}

export interface BuzzStatus {
  config: BuzzConfig
  /** The Buzz plugin's bridge is open (buzz/listener beat). */
  listener: boolean
  /** The `buzz` app token exists, and its plaintext is saved for the bridge. */
  token: boolean
  /** The Buzz plugin folder to add in Buzz (Settings → Plugins → Add), written once Buzz is on for an agent; null until then or when it could not be written. */
  plugin: { dir: string; /** The same, with the home folder as ~ (what to show). */ shown: string } | null
  /** The `buzz://plugin-install` link that adds the plugin in one click; null for a build that is not a release. */
  addLink: string | null
  agents: AgentStatus[]
}

async function declared(d: BuzzDeps) {
  return (await readDeclared(d.botsDir, { sort: true, unreadable: 'skip' })) ?? []
}

const pluginAt = (dir: string): { dir: string; shown: string } => ({ dir, shown: shortenHomePath(dir, homedir()) })

export async function buzzStatus(d: BuzzDeps): Promise<BuzzStatus> {
  const config = await readBuzzConfig(d.home)
  const apps = (await loadAppTokens(authDir(d.home))).apps
  const app = apps.find(a => a.name === BUZZ_APP)
  const agents: AgentStatus[] = []
  for (const { name, env } of await declared(d)) {
    const steps = {
      token: !!app?.bots.includes(name),
      mcp: mcpEntry(await readText(join(declaredBotDir(d.home, name, env), '.mcp.json'))),
      flag: hasChannel(env.BOT_CMD || 'claude', SERVER),
    }
    const on = steps.token && steps.flag && steps.mcp !== 'none'
    const partly = on || steps.token || steps.flag || steps.mcp === 'ours'
    const listening = presenceLive(d.home, name)
    const running = d.hasSession ? await d.hasSession(sessionOf(name, env)).catch(() => false) : false
    const rec = settledRecord(name, on ? listening : !listening)
    agents.push({ agent: name, refusal: buzzRefusal(env), wanted: wantsBuzz(config, name), readOthers: readsOthers(config, name), on, partly, steps, listening, restartNeeded: running && (on ? !listening : listening), restart: rec })
  }
  // Kept in step with this install: written when Buzz is on for someone, and again if an update changed it.
  let plugin: BuzzStatus['plugin'] = null
  if (agents.some(a => a.on)) {
    try {
      plugin = pluginAt((await installBuzzPlugin(d.home)).dir)
    } catch {
      plugin = null
    }
  } else if (existsSync(buzzPluginDir(d.home))) plugin = pluginAt(buzzPluginDir(d.home))
  return { config, listener: listenerLive(d.home), plugin, addLink: buzzInstallLink(d.version), token: !!app && !!(await readText(buzzTokenPath(d.home)))?.trim(), agents }
}

// ---- step 1: the app token ----------------------------------------------------------------

interface Step {
  changed: boolean
  line: string
}

/** Lets the `buzz` token reach `agent`, making the token (once) when there is none. */
async function allowAgent(d: BuzzDeps, agent: string): Promise<Step> {
  const dir = authDir(d.home)
  const app = (await loadAppTokens(dir)).apps.find(a => a.name === BUZZ_APP)
  const saved = !!(await readText(buzzTokenPath(d.home)))?.trim()
  if (app && saved) {
    const r = await addBotToApp(dir, BUZZ_APP, agent)
    if (!r.ok) throw new BuzzError(r.error)
    return { changed: r.changed, line: r.changed ? 'app token: Buzz may reach it' : 'app token: already could' }
  }
  // No token yet, or its plaintext was lost (only a digest is kept, so it cannot be read back):
  // make a new one with the same agents, and save it where the bridge looks.
  if (app) await revokeAppToken(dir, BUZZ_APP)
  const made = await createAppToken(dir, BUZZ_APP, [...(app?.bots ?? []), agent])
  if (!made.ok) throw new BuzzError(made.error)
  try {
    await mkdir(buzzRoot(d.home), { recursive: true, mode: 0o700 })
    await writeFileAtomic(buzzTokenPath(d.home), `${made.token}\n`, { mode: 0o600 })
  } catch (e) {
    await revokeAppToken(dir, BUZZ_APP) // a token nobody can read helps nobody
    throw e
  }
  return { changed: true, line: `app token: made the "${BUZZ_APP}" token (saved for the Buzz bridge) and let it reach the agent` }
}

async function disallowAgent(d: BuzzDeps, agent: string): Promise<Step> {
  const r = await removeBotFromApp(authDir(d.home), BUZZ_APP, agent)
  if (!r.ok) return { changed: false, line: 'app token: there is none' } // nothing to take it off
  return { changed: r.changed, line: r.changed ? 'app token: Buzz may no longer reach it' : 'app token: it was not listed' }
}

// ---- one agent ----------------------------------------------------------------------------

export interface ApplyResult {
  agent: string
  on: boolean
  /** Something changed on disk. */
  changed: boolean
  lines: string[]
  /** It runs, and what changed loads only at its next start (and nothing was asked to restart it). */
  restartNeeded: boolean
  /** It is being restarted for this: in the background (the dashboard shows where it stands). */
  restarting?: boolean
  /** It was restarted for this, in the call. */
  restarted?: boolean
  /** The restart that was asked for did not happen, and why. */
  restartError?: string
  /** Left as it was, and why. */
  skipped?: string
}

/**
 * Turns Buzz on or off for one agent, in the three steps above. Everything that can fail is
 * checked before the first change. Does not touch the setting (config.ts): see setBuzz.
 */
export async function applyAgent(d: BuzzDeps, agent: string, on: boolean): Promise<ApplyResult> {
  const envPath = botEnvPath(d.botsDir, agent)
  const envText = await readText(envPath)
  if (envText === null) throw new BuzzError(`unknown agent: ${agent}`, 404)
  const env = parseEnvFile(envText)
  const refusal = on ? buzzRefusal(env) : null
  if (refusal) throw new BuzzError(`${agent}: ${refusal}`)
  const harnessDir = env.SEEYOURAI_DIR ? expandTilde(env.SEEYOURAI_DIR) : d.harnessDir
  const botDir = declaredBotDir(d.home, agent, env)
  const mcpPath = join(botDir, '.mcp.json')
  const mcpText = await readText(mcpPath)
  if (on) {
    if (!existsSync(botDir)) throw new BuzzError(`${agent}: ${botDir} does not exist yet`)
    const missing = missingChannelServer('buzz', harnessDir)
    if (missing) throw new BuzzError(`${agent}: ${missing}`)
  }
  let mcpBroken = false
  if (mcpText?.trim()) {
    try {
      JSON.parse(mcpText)
    } catch {
      mcpBroken = true
      if (on) throw new BuzzError(`${agent}: ${mcpPath} is not valid JSON. Nothing was changed; fix it by hand, then try again`)
    }
  }
  const cmd = env.BOT_CMD || 'claude'
  const nextCmd = setChannel(cmd, SERVER, on)
  const nextEnv = nextCmd === cmd ? envText : setLiveEnvLine(envText, 'BOT_CMD', nextCmd)

  // Changes. The token first: a failure there leaves the agent's own files alone.
  const lines: string[] = []
  const token = on ? await allowAgent(d, agent) : await disallowAgent(d, agent)
  lines.push(token.line)
  const entry = mcpEntry(mcpText)
  let mcpChanged = false
  if (on) {
    if (entry === 'other') lines.push('.mcp.json: has a buzz server of its own; left as it is')
    else {
      const m = mergeMcpServer(mcpText, 'buzz', buzzServerSpec(harnessDir))
      if (m.changed) await writeFile(mcpPath, m.json)
      mcpChanged = m.changed
      lines.push(`.mcp.json: ${m.changed ? 'buzz server added' : 'already had it'}`)
    }
  } else if (mcpBroken) lines.push(`.mcp.json: left alone, it is not valid JSON; take its "buzz" server out by hand`)
  else if (entry === 'ours') {
    const m = removeMcpServer(mcpText, 'buzz')
    if (m.changed) await writeFile(mcpPath, m.json)
    mcpChanged = m.changed
    lines.push('.mcp.json: buzz server removed')
  } else lines.push(entry === 'other' ? '.mcp.json: its buzz server is not seeyourai\'s; left as it is' : '.mcp.json: had none')
  if (nextEnv !== envText) {
    await writeFile(envPath, nextEnv)
    await chmod(envPath, 0o600).catch(() => {})
  }
  lines.push(`BOT_CMD: ${nextCmd === cmd ? 'as it was' : on ? 'loads server:buzz' : 'no longer loads server:buzz'}`)

  const changed = token.changed || mcpChanged || nextCmd !== cmd
  const running = d.hasSession ? await d.hasSession(sessionOf(agent, env)).catch(() => false) : false
  const restartNeeded = running && (mcpChanged || nextCmd !== cmd)
  return { agent, on, changed, lines, restartNeeded }
}

// ---- the setting --------------------------------------------------------------------------

export type BuzzChange =
  | { mode: 'all' }
  /** Pick agents: `agents` is the whole list. Absent: keep who has it now. */
  | { mode: 'pick'; agents?: string[] }
  | { agent: string; on: boolean }

/** Brings every agent in line with the setting: the ones it names get Buzz, the rest lose it. */
export async function reconcile(d: BuzzDeps, only?: readonly string[]): Promise<ApplyResult[]> {
  const st = await buzzStatus(d)
  const out: ApplyResult[] = []
  for (const a of st.agents) {
    if (only && !only.includes(a.agent)) continue
    if (a.wanted ? a.on : !a.partly) continue
    if (a.wanted && a.refusal) {
      // "All agents" covers what can take it; an agent picked by name that cannot is an error (setBuzz).
      out.push({ agent: a.agent, on: false, changed: false, lines: [], restartNeeded: false, skipped: a.refusal })
      continue
    }
    try {
      out.push(await applyAgent(d, a.agent, a.wanted))
    } catch (e) {
      out.push({ agent: a.agent, on: a.wanted, changed: false, lines: [], restartNeeded: false, skipped: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

/**
 * `wait`: restart each running agent this changes, and answer when they are back. `background`:
 * start those restarts and answer at once (buzzStatus says where each stands). `none`: leave them
 * running; each result says `restartNeeded`. Without a `restart` in the deps it is `none`.
 */
export type RestartMode = 'wait' | 'background' | 'none'

/** Restarts the agents in these results that need it, as `mode` says, and marks each result. */
async function restartFor(d: BuzzDeps, results: ApplyResult[], mode: RestartMode): Promise<void> {
  const need = results.filter(r => r.restartNeeded)
  if (mode === 'none' || !d.restart || !need.length) return
  const run = restartAgents({ ...d, beforeRestart: a => { try { rmSync(presenceFile(d.home, a), { force: true }) } catch { /* best effort */ } d.beforeRestart?.(a) } }, need.map(r => r.agent))
  if (mode === 'background') {
    for (const r of need) {
      r.restartNeeded = false
      r.restarting = true
    }
    void run
    return
  }
  for (const o of await run) {
    const r = results.find(x => x.agent === o.agent)!
    if (o.ok) {
      r.restartNeeded = false
      r.restarted = true
    } else r.restartError = o.error
  }
}

/** Changes the setting, saves it, and applies it to the agents it touches. */
export async function setBuzz(d: BuzzDeps, change: BuzzChange, o: { restart?: RestartMode } = {}): Promise<{ results: ApplyResult[]; status: BuzzStatus }> {
  const before = await buzzStatus(d)
  const names = before.agents.map(a => a.agent)
  let touched: string[]
  if ('mode' in change) {
    const had = new Set(before.agents.filter(a => a.wanted).map(a => a.agent))
    if (change.mode === 'all') await writeBuzzConfig(d.home, { ...before.config, agents: 'all' })
    else {
      const list = change.agents ?? [...had]
      for (const a of list) if (!names.includes(a)) throw new BuzzError(`unknown agent: ${a}`, 404)
      await writeBuzzConfig(d.home, { ...before.config, agents: list })
    }
    touched = names
  } else {
    const a = before.agents.find(x => x.agent === change.agent)
    if (!a) throw new BuzzError(`unknown agent: ${change.agent}`, 404)
    if (change.on && a.refusal) throw new BuzzError(`${a.agent}: ${a.refusal}`)
    const set = new Set(before.config.agents === 'all' ? names : before.config.agents)
    if (change.on) set.add(a.agent)
    else set.delete(a.agent)
    // Under "all", turning one agent off is "pick" with everyone else kept; turning the last one back on is left as a list.
    await writeBuzzConfig(d.home, { ...before.config, agents: [...set] })
    touched = [a.agent]
  }
  const results = await reconcile(d, touched)
  const mode = o.restart ?? 'none'
  if (mode !== 'none') {
    // An agent that was already set up but never restarted for it (or still runs the channel it was taken off): it needs the restart too.
    for (const a of (await buzzStatus(d)).agents) {
      if (touched.includes(a.agent) && a.restartNeeded && !a.restart && !results.some(r => r.agent === a.agent && r.restartNeeded)) {
        const had = results.find(r => r.agent === a.agent)
        if (had) had.restartNeeded = true
        else results.push({ agent: a.agent, on: a.on, changed: false, lines: [], restartNeeded: true })
      }
    }
  }
  await restartFor(d, results, mode)
  return { results, status: await buzzStatus(d) }
}

/**
 * Lets one agent read what other people wrote when the owner calls it, or stops that. Only the setting
 * file changes: the bridge reads it for every message, so nothing restarts.
 */
export async function setReadOthers(d: BuzzDeps, agent: string, on: boolean): Promise<BuzzStatus> {
  const before = await buzzStatus(d)
  const names = before.agents.map(a => a.agent)
  if (!names.includes(agent)) throw new BuzzError(`unknown agent: ${agent}`, 404)
  const set = new Set(before.config.readOthers === 'all' ? names : before.config.readOthers ?? [])
  if (on) set.add(agent)
  else set.delete(agent)
  await writeBuzzConfig(d.home, { ...before.config, readOthers: [...set] })
  return buzzStatus(d)
}

/** Restarts these agents for Buzz again (after a restart that did not happen), as `mode` says. */
export async function retryRestart(d: BuzzDeps, agents: readonly string[], mode: RestartMode): Promise<{ results: ApplyResult[]; status: BuzzStatus }> {
  const st = await buzzStatus(d)
  const results: ApplyResult[] = []
  for (const name of agents) {
    const a = st.agents.find(x => x.agent === name)
    if (!a) throw new BuzzError(`unknown agent: ${name}`, 404)
    results.push({ agent: name, on: a.on, changed: false, lines: [], restartNeeded: a.restartNeeded })
  }
  await restartFor(d, results, mode)
  return { results, status: await buzzStatus(d) }
}

/**
 * An agent was just made: under "all agents" it gets Buzz too. Never throws, and does nothing
 * for an agent Buzz cannot be given to or when the setting is not "all".
 */
export async function buzzForNewAgent(d: BuzzDeps, agent: string): Promise<ApplyResult | null> {
  if ((await readBuzzConfig(d.home)).agents !== 'all') return null
  try {
    return await applyAgent(d, agent, true)
  } catch {
    return null
  }
}
