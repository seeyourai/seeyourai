// The shape of the Package view's answer (GET /api/jobs/package), built by packageView in agent-package.ts and
// read by the dashboard. Types only, and no node imports, so the page can use them.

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

/** What the record keeps of the agent package a job was sent (the package itself is deleted with the job folder). */
export interface JobPackage {
  /** SHA-256 of the .tar.gz, as the worker checked it. */
  sha256: string
  files: number
  /** The files' bytes together. */
  bytes: number
  /** Whether it was made with the agent's memory, or without (`--memory none`): what a look-up in the brain goes by too (workers/brain-lookup.ts). Absent on older records. */
  memory?: 'agent' | 'none'
  /** What it carried (names and sizes, never contents); absent on jobs sent before this was kept. */
  manifest?: JobManifest
}

/** What a job record keeps of the agent package it was sent (package-manifest.ts builds it). */
export interface JobManifest {
  /** Every file that went in: its path, part and size. Cut from the end (memory first) when over the cap. */
  files: { path: string; part: PackagePart; bytes: number }[]
  /** Counts of the whole package, true even when the list below was cut. */
  counts: { instructions: number; skills: number; memory: number; mcp: number }
  /** MCP server names only. */
  mcpServers: string[]
  warnings: string[]
  /** Skills that did not go in, and why. */
  leftOut: { name: string; why: string }[]
  /** All the files' bytes. */
  bytes: number
  /** Entries dropped to keep the manifest small: files, warnings, left-out skills, MCP names. Absent = none. */
  omitted?: { files: number; warnings: number; leftOut: number; mcpServers: number }
}
