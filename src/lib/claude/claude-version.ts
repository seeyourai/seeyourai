// Claude Code updates on its own schedule and can break an assumption of ours. This records the
// version on every launch and the last one that WORKED, so an error message can say that it
// changed.

import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { execCapture } from '../system/proc.ts'

const LAST_GOOD_FILE = 'last_good_claude_version'

/** The binary a BOT_CMD actually launches — usually `claude`, but a bot may
 *  point at a pinned build, and diagnosing the wrong binary is worse than
 *  saying nothing. */
export function claudeBinFromBotCmd(botCmd: string): string {
  // A provider bot's BOT_CMD starts with `KEY=value …` (a value may be quoted, with spaces in it).
  const rest = botCmd.replace(/^\s*(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*)\s+)*/, '')
  const first = rest.trim().split(/\s+/)[0]
  return first && !first.startsWith('-') ? first : 'claude'
}

/** What docs/INSTALL.md says this was tested with, and what the channels need. */
export const TESTED_CLAUDE = '2.1.333'
export const MIN_CLAUDE = '2.1.80'

export function olderThan(a: string, b: string): boolean {
  const n = (v: string) => v.split('.').map(x => parseInt(x, 10) || 0)
  const [x, y] = [n(a), n(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

/** `claude --version` → "2.1.226". undefined when the binary is missing or
 *  unreadable; callers must degrade to "unknown", never to a wrong version. */
export async function readClaudeVersion(bin = 'claude'): Promise<string | undefined> {
  try {
    const { code, stdout } = await execCapture([bin, '--version'], { timeoutMs: 10_000 })
    if (code !== 0) return undefined
    // "2.1.226 (Claude Code)" — take the leading semver-ish token.
    return /(\d+\.\d+\.\d+\S*)/.exec(stdout.trim())?.[1]
  } catch {
    return undefined
  }
}

function lastGoodVersionPath(stateDir: string): string {
  return join(stateDir, LAST_GOOD_FILE)
}

export async function readLastGoodVersion(stateDir: string): Promise<string | undefined> {
  try {
    const v = (await readFile(lastGoodVersionPath(stateDir), 'utf8')).trim()
    return v || undefined
  } catch {
    return undefined
  }
}

/** Called when the channels actually came up: this version is known to work. */
export async function recordGoodVersion(stateDir: string, version?: string): Promise<void> {
  if (!version) return
  await writeFile(lastGoodVersionPath(stateDir), `${version}\n`).catch(() => {})
}

export interface VersionDrift {
  current?: string
  lastGood?: string
  /** True only when we can actually compare two known, different versions.
   *  Unknown-vs-known is not drift; claiming it would send a human chasing a
   *  version bump that never happened. */
  changed: boolean
}

export async function claudeVersionDrift(stateDir: string, bin = 'claude'): Promise<VersionDrift> {
  const [current, lastGood] = await Promise.all([readClaudeVersion(bin), readLastGoodVersion(stateDir)])
  return { current, lastGood, changed: Boolean(current && lastGood && current !== lastGood) }
}

/** One plain-language sentence about the version, for an operator alert.
 *  Deliberately states the NEGATIVE case too — "unchanged, so not the cause"
 *  is what stops someone burning an hour on the wrong suspect. */
export function describeDrift(d: VersionDrift): string {
  const now = d.current ?? 'unknown'
  if (d.changed) {
    return `claude version changed ${d.lastGood} → ${now} since the last healthy launch — that upgrade is the prime suspect.`
  }
  if (d.current && d.lastGood) {
    return `claude version ${now} is unchanged since the last healthy launch, so a version bump is NOT the cause — look at config or the plugin cache.`
  }
  if (d.current) {
    return `claude version ${now}; no known-good version recorded yet, so version drift can be neither blamed nor ruled out.`
  }
  return 'claude version could not be read, so version drift cannot be ruled out.'
}
