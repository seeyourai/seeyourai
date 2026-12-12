// The shape of the Package view's answer (GET /api/jobs/package), built by packageView in agent-package.ts and
// read by the dashboard. Types only, and no node imports, so the page can use them.

import type { JobPackage } from './run-record.ts'

export type PackagePart = 'manifest' | 'instructions' | 'skills' | 'memory' | 'card' | 'mcp'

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
  /** MCP server names; the list itself is mcp.json, already redacted. */
  mcpServers: string[]
  hasSharedIndex: boolean
}

