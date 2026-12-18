// Two settings, both shown in the feed and "Day by day", where the owner can request changes:
//   - BOT_LEARN_AUTO (on|off, default on): what the agent learns from its owner's OWN words (a trusted dreamed note, an
//     owner /learn) is saved on its own. Off = the owner reviews it first.
//   - LEARN_OWN_WORK_AUTO (on|off; unset = the default rules): the agent's own trusted work (a rule it proposes, a new note
//     or skill from its own jobs and copies, a dream skill from trusted jobs, the Host's rewrite of a line:
//     lib/jobs/auto-apply.ts) is saved on its own. Unset, only for an agent only its owner reaches (ownWorkAutoFor). Never
//     for a locked-down agent (a child's), whatever it says.
// Outside input (mail, other people, jobs on outside input) is never saved on its own: it is held for the owner.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appTokensPath, sanitizeAppTokens } from '../access/app-tokens.ts'
import { authDir, loadAuth } from '../access/auth-store.ts'
import { botEnvPath, botsDirOf } from '../bot/bot-roster.ts'
import { isRestrictedBot } from '../bot/restricted.ts'
import { parseEnvFile } from '../bot/env-file.ts'
import type { ChangeRecord } from './brain-changes.ts'
import { acceptTaught, rootInstructions, sha256, type TeachResult } from './teach.ts'

export const LEARN_AUTO_KEY = 'BOT_LEARN_AUTO'
export const OWN_WORK_AUTO_KEY = 'LEARN_OWN_WORK_AUTO'

/** The setting from an agent's env values: on unless it says off (off, false, no, 0). */
export const learnAutoOf = (raw: Readonly<Record<string, string | undefined>>): boolean => !/^(off|false|no|0)$/i.test((raw[LEARN_AUTO_KEY] ?? '').trim())

/** The setting read from the agent's env file; on when the file or the key is missing. */
export async function learnAutoFor(botsDir: string, agent: string): Promise<boolean> {
  try { return learnAutoOf(parseEnvFile(await readFile(botEnvPath(botsDir, agent), 'utf8'))) } catch { return true }
}

/**
 * Save a rule the server just proposed from the owner's own words (trigger `owner:/learn`) at once. The hashes are computed here
 * from the record and the live file, not taken from a card. Anything else (an agent's proposal, an undo) is left queued.
 */
export async function autoAcceptRule(rec: ChangeRecord, o: { home: string; agentDir: string; now: number }): Promise<TeachResult | null> {
  if (rec.kind !== 'instructions' || rec.op !== 'add' || rec.trigger !== 'owner:/learn' || rec.source !== 'owner') return null
  const f = await rootInstructions(o.agentDir)
  return acceptTaught(rec, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', auto: true, contentHash: sha256(rec.content), fileHash: sha256(f.text) })
}

/**
 * Is the agent reached by anyone but its owner: a member the owner approved for it, an outside app's token that lists it,
 * or, on its Telegram (its own access file), any group or more than one sender? Unreadable counts as yes: the safe answer.
 */
export async function reachedByOthers(home: string, agent: string, env: Readonly<Record<string, string | undefined>>): Promise<boolean> {
  try {
    const auth = await loadAuth(authDir(home))
    if (Object.values(auth.people ?? {}).some(p => p.role !== 'owner' && p.agents.some(a => (env.BOT_ID && a.id ? a.id === env.BOT_ID : a.name === agent)))) return true
  } catch { return true }
  // An outside app (a chat app's relay) given this agent: other people may write through it.
  // Only a missing file means nobody there; any other read error counts as reached.
  const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT'
  let apps: string | null = null
  try { apps = await readFile(appTokensPath(authDir(home)), 'utf8') } catch (e) { if (!missing(e)) return true }
  if (apps !== null) {
    try { if (sanitizeAppTokens(JSON.parse(apps)).apps.some(t => t.bots.includes(agent))) return true } catch { return true }
  }
  for (const d of [env.TELEGRAM_STATE_DIR, join(home, 'channels', agent, 'telegram'), env.BOT_ID ? join(home, 'channels', env.BOT_ID, 'telegram') : undefined]) {
    if (!d) continue
    let raw: string
    try { raw = await readFile(join(d, 'access.json'), 'utf8') } catch (e) { if (missing(e)) continue; return true }
    try {
      const j = JSON.parse(raw) as Record<string, unknown>
      // Any group: everyone in it may write.
      const g = j.groups
      if ((Array.isArray(g) && g.length) || (g && typeof g === 'object' && Object.keys(g).length)) return true
      const ids = new Set<string>()
      for (const k of ['allowFrom', 'allowlist']) {
        const v = j[k]
        if (Array.isArray(v)) for (const x of v) ids.add(String(x))
        else if (v && typeof v === 'object') for (const x of Object.keys(v)) ids.add(x)
      }
      // Every folder is read before answering: one with a single sender does not vouch for another.
      if (ids.size > 1) return true
    } catch { return true }
  }
  return false
}

/**
 * Apply, then review, for the agent's OWN work (lib/jobs/auto-apply.ts): never for a locked-down agent; else
 * LEARN_OWN_WORK_AUTO when it is set; unset, only for an agent only its owner reaches (one a member, an outside app or
 * other chat users can reach could be steered in what it learns, so it reviews first). BOT_LEARN_AUTO does not decide it.
 */
export async function ownWorkAutoFor(home: string, agent: string, envIn?: Readonly<Record<string, string | undefined>>): Promise<boolean> {
  let env = envIn
  if (!env) {
    try { env = parseEnvFile(await readFile(botEnvPath(botsDirOf(home), agent), 'utf8')) } catch { return false }
  }
  if (isRestrictedBot(env, env.BOT_CMD ?? '')) return false
  const set = (env[OWN_WORK_AUTO_KEY] ?? '').trim()
  if (set) return !/^(off|false|no|0)$/i.test(set)
  return !await reachedByOthers(home, agent, env)
}
