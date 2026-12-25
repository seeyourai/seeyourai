// Which Claude account a clone on this computer runs on, and getting an added account's folder ready for one.
//
// A new clone runs on the account new work uses now (ai-setup/account-choice.ts). Its agent does not move: an always-on agent stays on
// the first account. A clone that carries on a conversation (a restart, --fork-session) runs where that conversation is, since
// Claude Code keeps it in the account's own folder and nothing here copies history between accounts.

import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ALL_ACCOUNTS_OFF, checkAccountFolder, claudeAccountForWork, type ClaudeAccount, ClaudeAccountError, claudeAccounts, claudeAccountsRoot, readAuth } from '../ai-setup/index.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { cwdKeys } from '../lib/core/transcript.ts'
import { findHarnessBin } from '../harness/index.ts'

type Env = Record<string, string | undefined>

const firstFolder = (env: Env): string => env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude')

/** Does this account's folder hold that conversation? */
const holds = (folder: string, cwd: string, session: string): boolean =>
  cwdKeys(cwd).some(k => existsSync(join(folder, 'projects', k, `${session}.jsonl`)))

/**
 * The account of a new Claude Code clone, or null when its agent signs in some other way (its own token, folder, API key or
 * provider), which the clone keeps. Throws, in words for the owner, when the list or the chosen folder cannot be used.
 */
export async function accountForClone(o: { home: string; env: Env; declared: Env; agentDir: string; botCmd?: string; forkSession?: string; /** The account a restarted clone ran on: its conversation is there and nowhere else. */ accountId?: string; claude?: () => string | null; now?: () => number }): Promise<{ account: ClaudeAccount; many: boolean } | null> {
  const all = claudeAccounts(o.home)
  if (o.forkSession && o.accountId && !all.some(a => a.id === o.accountId)) throw new ClaudeAccountError(GONE)
  const first = all.find(a => a.dir === null)!
  if (all.length === 1 && (first.on || o.forkSession)) return { account: first, many: false }
  const d = o.declared
  if (d.BOT_PROVIDER || d.CLAUDE_CODE_OAUTH_TOKEN || d.CLAUDE_CONFIG_DIR || d.BOT_CLAUDE_CONFIG_DIR) return null
  const pays = await readAuth({ botDir: o.agentDir, ...(o.botCmd ? { botCmd: o.botCmd } : {}), env: d, claudeHome: firstFolder(o.env), home: o.home }).catch(() => null)
  if (pays?.kind === 'api-key') return null
  const account = o.forkSession
    ? all.find(a => a.id === o.accountId) ?? all.find(a => holds(a.dir ?? firstFolder(o.env), o.agentDir, o.forkSession!)) ?? first
    : (await claudeAccountForWork({ home: o.home, env: o.env, claude: o.claude ?? (() => findHarnessBin('claude', o.env.PATH)), now: o.now ?? Date.now })).account
  if (!account) throw new ClaudeAccountError(`no new clone starts on this computer: ${ALL_ACCOUNTS_OFF.replace(' there', '')}. Switch one on, on this computer's page`)
  checkAccountFolder(account)
  return { account, many: all.length > 1 }
}

const GONE = 'the Claude account it ran on is not on this computer\'s list any more, and its conversation is in that account\'s folder'

/** Why a clone cannot carry its conversation on (its account is off the list, or its folder is gone); null = it can. Asked BEFORE the old clone is ended. */
export function cloneAccountGone(home: string, on: { id: string; name: string } | undefined): string | null {
  if (!on) return null
  try {
    const account = claudeAccounts(home).find(a => a.id === on.id)
    if (!account) return `${GONE} (${on.name})`
    checkAccountFolder(account)
    return null
  } catch (e) { return e instanceof Error ? e.message : String(e) }
}

/** Settings that sign in, or name a plugin the added folder does not have. Never carried. */
const NOT_CARRIED = /^(env|apiKeyHelper|awsAuthRefresh|awsCredentialExport|gcpAuthRefresh|otelHeadersHelper|forceLogin.*|enabledPlugins|extraKnownMarketplaces)$/

function readObject(file: string): Record<string, unknown> | null {
  let text: string
  try { text = readFileSync(file, 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`${file} could not be read; a clone does not start without it`)
  }
  let v: unknown
  try { v = JSON.parse(text) } catch { v = undefined }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${file} is not valid JSON; a clone does not start without it`)
  return v as Record<string, unknown>
}

/**
 * Make an added account's folder ready for a clone of the agent in `agentDir`: the owner's own user settings (what is denied,
 * asked and hooked) and user instructions stand there as they do for the agent, so the clone is never looser than its agent,
 * and nobody is at its first-run questions. Written again at each start. Nothing of a sign-in is carried.
 */
export function prepareCloneFolder(dir: string, env: Env, agentDir: string): void {
  const from = firstFolder(env)
  const settings = Object.fromEntries(Object.entries(readObject(join(from, 'settings.json')) ?? {}).filter(([k]) => !NOT_CARRIED.test(k)))
  writeFileAtomicSync(join(dir, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
  const rules = join(from, 'CLAUDE.md')
  if (existsSync(rules)) writeFileAtomicSync(join(dir, 'CLAUDE.md'), readFileSync(rules, 'utf8'), { mode: 0o600 })
  else rmSync(join(dir, 'CLAUDE.md'), { force: true })

  // Claude Code's own state file, which it writes too: touched only when an answer is missing.
  const file = join(dir, '.claude.json')
  const state = readObject(file) ?? {}
  const projects = (state.projects && typeof state.projects === 'object' ? state.projects : {}) as Record<string, Record<string, unknown>>
  let real = agentDir
  try { real = realpathSync(agentDir) } catch { /* as given */ }
  const dirs = [...new Set([agentDir, real])]
  if (state.hasCompletedOnboarding === true && dirs.every(d => projects[d]?.hasTrustDialogAccepted === true)) return
  for (const d of dirs) projects[d] = { ...projects[d], hasTrustDialogAccepted: true }
  writeFileAtomicSync(file, `${JSON.stringify({ ...state, hasCompletedOnboarding: true, theme: state.theme ?? 'dark', projects }, null, 2)}\n`, { mode: 0o600 })
}

/** Where the transcripts of a clone on this account are; undefined = this computer's usual place. */
export const cloneProjects = (home: string, accountId: string | undefined): string | undefined =>
  accountId && accountId !== 'first' ? join(claudeAccountsRoot(home), accountId, 'projects') : undefined
