// The shape of the Package view's answer (GET /api/jobs/package), built by packageView in agent-package.ts and
// read by the dashboard. Types only, and no node imports, so the page can use them.

import type { JobPackage } from './run-record.ts'

/** The text of CLAUDE.md in a package: the instructions are in AGENTS.md (one copy, already the system prompt). Here so the page can spot it. */
export const CLAUDE_MD_POINTER = 'The agent\'s instructions (its CLAUDE.md and AGENTS.md merged, one copy) are in AGENTS.md in this folder, and are already part of your system prompt.\n'

export type PackagePart = 'manifest' | 'instructions' | 'worker' | 'skills' | 'memory' | 'card' | 'mcp' | 'context' | 'messages'

/** One skill of the package as the owner audits it: its cleaned front matter, what cleaning took out, and its files. */
export interface PackageSkillView { name: string; front: Record<string, string>; files: string[]; notes: string[] }

/** What the Package view shows (and `job package` prints as `text`): one function, so the two never differ. */
export interface PackageView {
  /** The same text `seeyourai job package` prints. */
  text: string
  package: JobPackage
  files: { path: string; part: PackagePart; bytes: number; sha256: string; content?: string }[]
  skills: PackageSkillView[]
  /** Skills that did not go in at all, and why. */
  leftOut: { name: string; why: string }[]
  warnings: string[]
  /** The memory notes that go, each with its front matter `description` (empty when it has none). Not recorded on a past job. */
  memoryNotes: { path: string; name: string; description: string }[]
  /** MCP server names; the list itself is mcp.json, already redacted. */
  mcpServers: string[]
  hasSharedIndex: boolean
  /** The recent conversation carried (absent when none was gathered). */
  messages?: { count: number; threads: number }
  /** Notes on disk, reachable from the indexes, and carried (absent with `--memory none`). */
  memoryReach?: { onDisk: number; reachable: number; carried: number }
}

