// Is a Claude Code plugin installed for this user? A bot whose BOT_CMD loads a channel from a
// plugin that is not installed (`plugin:telegram@claude-plugins-official`) starts anyway, and
// nothing says so: no error, no log line, and nothing ever reaches the bot on that channel.
//
// Read from what Claude Code itself writes: `<config dir>/plugins/installed_plugins.json` (what
// is installed, and for which scope) and `<config dir>/settings.json` (`enabledPlugins`, where a
// disabled plugin is `false`). The config dir is CLAUDE_CONFIG_DIR, else ~/.claude.
//
// Installing is `claude plugin install <plugin> --scope user`, run by whoever is given the runner.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ExecResult } from '../system/proc.ts'
import { channelsOf } from '../bot/channel-flags.ts'

/** The Telegram channel's plugin, as Claude Code names it. */
export const TELEGRAM_PLUGIN = 'telegram@claude-plugins-official'

export type PluginState = 'installed' | 'disabled' | 'missing'

/** What a plugin is for a bot in `dir` (its folder). Without `dir`, a project install counts. */
export type PluginLookup = (plugin: string, dir?: string) => PluginState

/** One install of a plugin, as installed_plugins.json has it. */
export interface PluginInstall {
  /** user, project or local. */
  scope: string
  /** For a project or local install: the folder it is for. */
  projectPath?: string
  version?: string
}

export const claudeConfigDir = (env: Readonly<Record<string, string | undefined>>, home: string): string =>
  env.CLAUDE_CONFIG_DIR || join(home, '.claude')

export const installedPluginsFile = (configDir: string): string => join(configDir, 'plugins', 'installed_plugins.json')

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/**
 * installed_plugins.json: `{ version: 2, plugins: { "<name>@<marketplace>": [ { scope, installPath,
 * version, ... } ] } }`. An older file has one object per plugin instead of a list, with no scope:
 * that is an install for the user. Anything unreadable is no installs.
 */
export function parseInstalledPlugins(text: string): Record<string, PluginInstall[]> {
  let d: unknown
  try { d = JSON.parse(text) } catch { return {} }
  const plugins = record(record(d)?.plugins)
  if (!plugins) return {}
  const out: Record<string, PluginInstall[]> = {}
  for (const [key, v] of Object.entries(plugins)) {
    const list = (Array.isArray(v) ? v : [v]).map(record).filter((e): e is Record<string, unknown> => e !== null)
    out[key] = list.map(e => ({
      scope: typeof e.scope === 'string' ? e.scope : 'user',
      ...(typeof e.projectPath === 'string' ? { projectPath: e.projectPath } : {}),
      ...(typeof e.version === 'string' ? { version: e.version } : {}),
    }))
  }
  return out
}

/** `enabledPlugins` of a settings.json: plugin → on or off. */
export function parseEnabledPlugins(text: string): Record<string, boolean> {
  let d: unknown
  try { d = JSON.parse(text) } catch { return {} }
  const e = record(record(d)?.enabledPlugins) ?? {}
  return Object.fromEntries(Object.entries(e).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>
}

/** Installed for the user, or for this folder. With no folder given, any project install counts:
 *  better a missed warning than a false one. Turned off in the user's settings = disabled. */
export function pluginState(installs: Record<string, PluginInstall[]>, enabled: Record<string, boolean>, plugin: string, dir?: string): PluginState {
  const here = (installs[plugin] ?? []).some(i => i.scope === 'user' || dir === undefined || i.projectPath === dir)
  if (!here) return 'missing'
  return enabled[plugin] === false ? 'disabled' : 'installed'
}

/** The plugins as they are now in `configDir`. Missing files read as nothing installed. */
export async function readPlugins(configDir: string): Promise<PluginLookup> {
  const read = (f: string) => readFile(f, 'utf8').catch(() => '')
  const [installed, settings] = await Promise.all([read(installedPluginsFile(configDir)), read(join(configDir, 'settings.json'))])
  const installs = parseInstalledPlugins(installed)
  const enabled = parseEnabledPlugins(settings)
  return (plugin, dir) => pluginState(installs, enabled, plugin, dir)
}

/** This user's plugins: CLAUDE_CONFIG_DIR in `env`, else ~/.claude. */
export const userPlugins = (env: Readonly<Record<string, string | undefined>> = process.env): Promise<PluginLookup> =>
  readPlugins(claudeConfigDir(env, homedir()))

/** `plugin:telegram@claude-plugins-official` → `telegram@claude-plugins-official`; not a plugin → null. */
export function pluginOfChannel(spec: string): string | null {
  const m = /^plugin:([^@\s]+@\S+)$/.exec(spec.trim())
  return m ? m[1]! : null
}

/** The one command that fixes it. */
export function pluginFix(plugin: string, state: PluginState): string {
  return `claude plugin ${state === 'disabled' ? 'enable' : 'install'} ${plugin} --scope user`
}

/** What is wrong, in a few words. */
export function pluginSays(plugin: string, state: PluginState): string {
  return state === 'disabled' ? `plugin ${plugin} is installed but turned off` : `plugin ${plugin} is not installed`
}

export interface PluginProblem {
  /** As BOT_CMD names it. */
  spec: string
  plugin: string
  state: Exclude<PluginState, 'installed'>
  fix: string
}

/** The plugin channels BOT_CMD loads whose plugin is not installed and turned on. */
export function pluginProblems(botCmd: string, plugins: PluginLookup, dir?: string): PluginProblem[] {
  const out: PluginProblem[] = []
  for (const spec of channelsOf(botCmd)) {
    const plugin = pluginOfChannel(spec)
    if (!plugin) continue
    const state = plugins(plugin, dir)
    if (state !== 'installed') out.push({ spec, plugin, state, fix: pluginFix(plugin, state) })
  }
  return out
}

/** A command runner: argv in, exit code and output out. Tests pass their own. */
export type RunCommand = (argv: string[]) => Promise<ExecResult>

export type PluginFixResult = { ok: true; output: string } | { ok: false; reason: string }

/** The last lines of what it printed: enough to say why, short enough for a page. */
const tail = (r: ExecResult): string => [r.stdout, r.stderr].filter(Boolean).join('\n').trim().split('\n').slice(-6).join('\n')

/** Install the plugin, or turn it on when it is installed but off, with `claude` (a path). */
export async function fixPlugin(plugin: string, state: PluginState, claude: string, run: RunCommand): Promise<PluginFixResult> {
  if (state === 'installed') return { ok: true, output: `${plugin} is already installed` }
  const argv = [claude, ...pluginFix(plugin, state).split(' ').slice(1)]
  const r = await run(argv)
  if (r.code === 0) return { ok: true, output: tail(r) }
  return { ok: false, reason: `\`${pluginFix(plugin, state)}\` failed (exit ${r.code})${tail(r) ? `: ${tail(r)}` : ''}` }
}
