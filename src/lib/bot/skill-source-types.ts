// The shapes of the skills-by-source view (lib/bot/skill-sources.ts), with no file reading, so the dashboard can import them.

import type { HarnessKind } from '../harness/harness.ts'

export const SKILL_SOURCES = ['built-in', 'brain', 'shared', 'user', 'synced', 'plugin'] as const
export type SkillSource = (typeof SKILL_SOURCES)[number]

export const SOURCE_LABEL: Record<SkillSource, string> = {
  'built-in': 'Built in to seeyourai',
  brain: "This agent's brain",
  shared: 'Shared by every agent in the brain',
  user: 'Your user folder',
  synced: 'Synced from your claude.ai account',
  plugin: 'Plugins',
}

export interface SourcedSkill {
  name: string
  source: SkillSource
  path: string
  description: string
  /** A plugin skill: which plugin brings it ("review-tools@example-market"). */
  via?: string
  /** False when another copy of the name comes first and the session uses that one. */
  wins: boolean
  /** The source of the copy that wins, when this one does not. */
  shadowedBy?: SkillSource
  /** The last day (UTC, YYYY-MM-DD) the agent used it, from its transcripts; null = none counted. Absent when usage is not counted for this agent. */
  lastUsed?: string | null
  /** Uses in the last 30 days. Absent with `lastUsed`. */
  uses30d?: number
  /** Written by the agent itself (frontmatter `origin: agent`): the day it was written and, if changed since, the day it was last patched. */
  agentWritten?: { written: string | null; patched: string | null }
}

export type SyncState = 'on' | 'off' | 'not set'

export interface SkillSourcesReport {
  bot: string
  /** Which tool the agent runs on, so a reader can see why some sources are not read. */
  harness: HarnessKind
  skills: SourcedSkill[]
  /** The sources this agent's tool reads, in the order a clash is settled. */
  read: SkillSource[]
  clashes: { name: string; winner: SkillSource; others: SkillSource[] }[]
  /** Claude Code's two account-sync settings, from the agent's effective settings. Null for other tools. */
  sync: { skills: SyncState; plugins: SyncState } | null
  errors: string[]
  /** Whether uses are counted for this agent (Claude Code only so far), and the first day the counts speak for. */
  usage?: { tracked: boolean; coveredFrom: string | null }
}

/** "used 3 days ago, 12 times in 30 days", or why there is nothing to say. Empty when usage is not counted. */
export function usageText(s: Pick<SourcedSkill, 'lastUsed' | 'uses30d'> & { wins?: boolean }, tracked: boolean, nowMs: number): string {
  if (!tracked) return ''
  if (s.wins === false) return 'not loaded (another copy of the name is used)'
  if (s.lastUsed === undefined) return ''
  if (!s.lastUsed) return 'no use counted yet'
  const days = Math.max(0, Math.floor((nowMs - Date.parse(`${s.lastUsed}T00:00:00Z`)) / 86_400_000))
  const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
  const n = s.uses30d ?? 0
  return `last used ${when}, ${n} ${n === 1 ? 'use' : 'uses'} in 30 days`
}

/** "written by the agent 2026-12-11, patched 2026-12-14", or '' for a skill the agent did not write. */
export function agentWrittenText(s: Pick<SourcedSkill, 'agentWritten'>): string {
  if (!s.agentWritten) return ''
  const { written, patched } = s.agentWritten
  return `written by the agent${written ? ` ${written}` : ''}${patched ? `, patched ${patched}` : ''}`
}
