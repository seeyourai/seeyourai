// "Credit the AI in commits and pull requests": one install-wide choice (DEFAULT_CREDIT_AI in the
// install config) that every Claude Code agent, clone and job follows. Claude Code's own
// reminder asks each session to end commits with a Co-Authored-By line and a session link; the
// settings below turn that reminder off. Not set or `on` = Claude Code's own behaviour (credit).
// Claude Code only: Codex, Grok and other tools are not touched.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadGlobalConfig } from '../core/global-config.ts'

export const CREDIT_AI_KEY = 'DEFAULT_CREDIT_AI'

/** The Claude Code `attribution` settings that leave the AI out of commits, pull requests and session links. */
export const NO_CREDIT_ATTRIBUTION = { commit: '', pr: '', sessionUrl: false } as const

/** Does the owner want the AI credited? Yes unless the install config says `off`. */
export const creditsAi = (seeyouraiHome: string): boolean => (loadGlobalConfig(seeyouraiHome)[CREDIT_AI_KEY] ?? '').trim().toLowerCase() !== 'off'

/** The settings keys to add to a launch's own settings: nothing while the AI is credited. */
export const creditSettings = (seeyouraiHome: string): Record<string, unknown> => (creditsAi(seeyouraiHome) ? {} : { attribution: { ...NO_CREDIT_ATTRIBUTION } })

/** What Claude Code's own settings file already does to the credit: off, or partly (`off` says which part). */
export type ClaudeCredit = { state: 'off' } | { state: 'partly'; off: 'commits' | 'pull requests' }

/** Claude Code's own folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export const claudeConfigDir = (env: Record<string, string | undefined> = process.env): string => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/**
 * Reads (never writes) the user's Claude Code settings.json at `file` and says whether it already leaves the AI
 * out of commits and pull requests. `attribution` false, or its `commit` and `pr` both empty = off (one of them =
 * partly); the older `includeCoAuthoredBy: false` counts until `commit` or `pr` is set, as Claude Code's settings
 * reference says. A missing, unreadable or invalid file says nothing (null).
 */
export function claudeSettingsCredit(file: string): ClaudeCredit | null {
  let s: unknown
  try { s = JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null
  const o = s as Record<string, unknown>
  if (o.attribution === false) return { state: 'off' }
  const { commit, pr } = (o.attribution ?? {}) as Record<string, unknown>
  if (commit === undefined && pr === undefined) return o.includeCoAuthoredBy === false ? { state: 'off' } : null
  if (commit === '' && pr === '') return { state: 'off' }
  if (commit === '') return { state: 'partly', off: 'commits' }
  if (pr === '') return { state: 'partly', off: 'pull requests' }
  return null
}

/** The user's own Claude Code settings file. */
export const claudeSettingsPath = (env: Record<string, string | undefined> = process.env): string => join(claudeConfigDir(env), 'settings.json')
