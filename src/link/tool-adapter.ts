// What every tool's folder link implements (link/folder-link.ts). One adapter per tool: `claude`, `codex`.
// An adapter writes only files that are never committed, returns what it changed (with what is needed to put each
// change back), and removes exactly that again, leaving the owner's own text as it was.

import type { Changed } from './folder-records.ts'

export interface AdapterLinkOpts {
  /** The folder, as it really is (it exists and is a folder). */
  dir: string
  agent: string
  /** The agent's folder: its soul and instructions are read from there, never copied. */
  agentDir: string
  /** The folder the tool's own memory is pointed at, where what it saves waits for the owner (brain-care/inbox.ts). */
  memoryInbox: string
}

export interface AdapterUnlinkOpts {
  dir: string
  /** What link returned, from the record. */
  changed: readonly Changed[]
}

export interface AdapterStatus {
  /** Every part is in place. */
  linked: boolean
  /** One line for each part that is missing or changed. */
  problems: string[]
}

export interface ToolAdapter {
  tool: string
  /** The tool's name for people ("Claude Code"). */
  label: string
  /** What link tells the owner once it is done: what a session started in `dir` now is, and anything they must do once. */
  linkedLines(agent: string, dir: string): string[]
  /** Puts the link in the folder. Throws, with nothing left changed, when it cannot. */
  link(o: AdapterLinkOpts): Promise<Changed[]>
  /** Takes out what link put there. Returns what it undid; a part the owner has changed since is left as the owner has it. */
  unlink(o: AdapterUnlinkOpts): Promise<Changed[]>
  status(o: { dir: string; agent: string }): Promise<AdapterStatus>
}
