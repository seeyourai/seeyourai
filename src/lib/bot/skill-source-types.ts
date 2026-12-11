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
}
