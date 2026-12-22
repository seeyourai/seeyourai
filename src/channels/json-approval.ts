// Keep Claude Code from asking about, or leaving switched off, the channel servers seeyourai
// itself puts in a bot's .mcp.json (mail, web, telegram).
//
// Claude Code treats every server in a project's .mcp.json as untrusted until it is approved,
// and asks at startup: "N new MCP servers found in this project. Select any you wish to
// enable … Esc to reject all". Under --dangerously-skip-permissions it never asks; under
// --permission-mode auto it does, and the bot is deaf until someone answers. Its answer is
// kept in `enabledMcpjsonServers` / `disabledMcpjsonServers` of a settings file:
//
//   - it WRITES the answer to the .claude/settings.local.json of the GIT ROOT (the project
//     it trusts is the whole repository), so with several bots in one repo, one answer is
//     shared by all of them;
//   - it READS both lists from the bot folder's and the git root's settings.local.json (and
//     the shared settings.json files, and the user's), and a name in ANY disabled list wins
//     over every enabled list. No error, no retry: the server is simply never started.
//
// So before every launch: for exactly the `server:` channels the bot's BOT_CMD loads, whose
// .mcp.json entry is ours, approve them in the bot's OWN settings.local.json, and take them
// out of the disabled list of the bot's and the git root's settings.local.json. Never
// `enableAllProjectMcpServers` (that approves whatever else a .mcp.json declares), never a
// name that is not ours, and the shared settings.json files and the user's are only reported:
// those are the operator's, and may be checked in.
//
// A bot launched with --strict-mcp-config (a provider or restricted bot) takes its servers from
// --mcp-config, which Claude Code does not ask about: nothing to do.

import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { declaredChannels } from './status.ts'
import { isChannelServerSpec } from './setup.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import type { Logger } from '../lib/core/log.ts'

export const ENABLED_KEY = 'enabledMcpjsonServers'
export const DISABLED_KEY = 'disabledMcpjsonServers'

/**
 * The servers to approve: each `server:<name>` channel BOT_CMD loads whose entry in the bot's
 * .mcp.json is seeyourai's own channel server. Pure. None when the launch is --strict-mcp-config.
 */
export function ownServerNames(botCmd: string, mcpJson: string | null): string[] {
  if (/(^|\s)--strict-mcp-config(\s|=|$)/.test(botCmd)) return []
  let servers: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(mcpJson ?? '') as { mcpServers?: unknown }
    if (parsed?.mcpServers && typeof parsed.mcpServers === 'object') servers = parsed.mcpServers as Record<string, unknown>
  } catch {
    return []
  }
  return declaredChannels(botCmd)
    .filter(c => c.kind === 'server' && isChannelServerSpec(servers[c.name], c.name))
    .map(c => c.name)
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

export interface SettingsEdit {
  /** The new file text; equal to the input when nothing changed. */
  json: string
  changed: boolean
  /** Names added to enabledMcpjsonServers. */
  enabled: string[]
  /** Names taken out of disabledMcpjsonServers: a past "reject" undone. */
  unrejected: string[]
}

/**
 * Pure: `names` approved (when `enable`) and not rejected in one settings file's text. Every
 * other key and name is kept. null = the text is not a JSON object: leave the file alone.
 */
export function approveInSettings(existing: string | null, names: string[], o: { enable: boolean }): SettingsEdit | null {
  let doc: Record<string, unknown> = {}
  if (existing !== null && existing.trim()) {
    try {
      const parsed = JSON.parse(existing)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      doc = parsed as Record<string, unknown>
    } catch {
      return null
    }
  }
  const unchanged: SettingsEdit = { json: existing ?? '', changed: false, enabled: [], unrejected: [] }
  const disabled = strings(doc[DISABLED_KEY])
  const unrejected = names.filter(n => disabled.includes(n))
  const have = strings(doc[ENABLED_KEY])
  const enabled = o.enable ? names.filter(n => !have.includes(n)) : []
  if (!unrejected.length && !enabled.length) return unchanged

  const next: Record<string, unknown> = { ...doc }
  if (enabled.length) next[ENABLED_KEY] = [...(Array.isArray(doc[ENABLED_KEY]) ? (doc[ENABLED_KEY] as unknown[]) : []), ...enabled]
  if (unrejected.length) next[DISABLED_KEY] = (doc[DISABLED_KEY] as unknown[]).filter(v => !(typeof v === 'string' && unrejected.includes(v)))
  return { json: JSON.stringify(next, null, 2) + '\n', changed: true, enabled, unrejected }
}

/** Which of `names` a settings file's text rejects. Pure; unreadable = none. */
export function rejectedIn(text: string | null, names: string[]): string[] {
  try {
    const disabled = strings((JSON.parse(text ?? '') as Record<string, unknown>)?.[DISABLED_KEY])
    return names.filter(n => disabled.includes(n))
  } catch {
    return []
  }
}

export interface ApprovalDeps {
  /** The bot folder's git root, or null when it is in none. */
  gitRoot: string | null
  /** The user's ~/.claude/settings.json (reported, never edited). */
  userSettings?: string
}

export interface ApprovalResult {
  names: string[]
  /** Files written, with what changed in each. */
  wrote: { path: string; enabled: string[]; unrejected: string[] }[]
  /** Rejections in files we do not edit. */
  rejectedElsewhere: { path: string; names: string[] }[]
}

const readOrNull = (path: string) => readFile(path, 'utf8').catch(() => null)

/**
 * Before a launch: approve the bot's own channel servers and undo any rejection of them in
 * the settings.local.json files Claude Code reads for it. Idempotent: writes only on a change,
 * atomically. Never throws: it must not stop a bot from starting.
 */
export async function ensureOwnServersApproved(botDir: string, botCmd: string, deps: ApprovalDeps, log?: Logger): Promise<ApprovalResult> {
  const result: ApprovalResult = { names: [], wrote: [], rejectedElsewhere: [] }
  try {
    const names = ownServerNames(botCmd, await readOrNull(join(botDir, '.mcp.json')))
    result.names = names
    if (!names.length) return result

    const own = join(botDir, '.claude', 'settings.local.json')
    const root = deps.gitRoot && resolve(deps.gitRoot) !== resolve(botDir) ? join(deps.gitRoot, '.claude', 'settings.local.json') : null
    // The bot's own file approves; the git root's (shared with every bot in the repo) only
    // loses a rejection, so nothing is approved for a bot that did not ask for it.
    for (const [path, enable] of [[own, true], ...(root ? [[root, false]] : [])] as [string, boolean][]) {
      const text = await readOrNull(path)
      const edit = approveInSettings(text, names, { enable })
      if (edit === null) {
        await log?.(`mcp approval: ${path} is not valid JSON, so ${names.join(', ')} could not be approved there; Claude Code may stop at its "new MCP servers found" question. Fix the file.`)
        continue
      }
      if (!edit.changed) continue
      const linked = linkedPart(enable ? botDir : deps.gitRoot!, join('.claude', 'settings.local.json'))
      if (linked) {
        await log?.(`mcp approval: ${linkedSays(linked)}. ${names.join(', ')} could not be approved there`)
        continue
      }
      await mkdir(join(path, '..'), { recursive: true })
      await writeFileAtomic(path, edit.json)
      result.wrote.push({ path, enabled: edit.enabled, unrejected: edit.unrejected })
      for (const name of edit.unrejected) {
        await log?.(
          `mcp approval: ${name} had been switched off by Claude Code's startup question ("new MCP servers found … Esc to reject all") ` +
            `in ${path}, so it was never started and the agent could not be reached on it. Turned back on: BOT_CMD loads it as a channel.` +
            (enable ? '' : ' That file is the git root\'s, shared by every agent in this repository.'),
        )
      }
      if (edit.enabled.length) await log?.(`mcp approval: approved ${edit.enabled.join(', ')} in ${path}, so Claude Code does not stop to ask about them`)
    }

    // Read too, but the operator's (and maybe checked in): say so, never edit.
    const others = [
      join(botDir, '.claude', 'settings.json'),
      ...(root ? [join(deps.gitRoot!, '.claude', 'settings.json')] : []),
      deps.userSettings ?? join(homedir(), '.claude', 'settings.json'),
    ]
    for (const path of others) {
      const rejected = rejectedIn(await readOrNull(path), names)
      if (!rejected.length) continue
      result.rejectedElsewhere.push({ path, names: rejected })
      await log?.(`mcp approval: ⚠️ ${path} lists ${rejected.join(', ')} in ${DISABLED_KEY}, so Claude Code will not start ${rejected.length > 1 ? 'them' : 'it'} and the agent cannot be reached there. seeyourai does not edit that file: take ${rejected.length > 1 ? 'them' : 'it'} out of the list.`)
    }
  } catch {
    // Never let a config guard stop a bot from launching.
  }
  return result
}
