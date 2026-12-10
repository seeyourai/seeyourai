// "Agents answer for themselves in macOS warnings": when a program asks for a permission (Documents,
// Photos, the network...), macOS names the "responsible" program, which for an agent started by
// seeyourai is seeyourai. With this on, the watchdog starts the agent through
// `seeyourai internal exec-disclaimed` (commands/exec-disclaimed.ts), which hands the responsibility
// to the agent's own program, so the warning names Claude Code or Codex.
//
// A setting of the computer, not of an agent: `agentsOwnResponsibility` in computer-settings.json in
// this computer's home. An agent may override it with BOT_OWN_RESPONSIBILITY=on|off. Off by default,
// macOS only, applied at an agent's next start.
//
// A convenience, not a security boundary: an agent runs as the same user and can edit its own
// declaration or this file. The dashboard and the config route make the change Owner-only so a
// device cannot flip it, but nothing here stops the agent itself.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { words } from './provider.ts'

export const OWN_RESPONSIBILITY_KEY = 'BOT_OWN_RESPONSIBILITY'
export const computerSettingsPath = (home: string) => join(home, 'computer-settings.json')

/** Only macOS has the responsible-process rule. */
export const ownResponsibilitySupported = (platform: NodeJS.Platform = process.platform): boolean => platform === 'darwin'

export function readOwnResponsibility(home: string): boolean {
  try {
    return (JSON.parse(readFileSync(computerSettingsPath(home), 'utf8')) as { agentsOwnResponsibility?: unknown }).agentsOwnResponsibility === true
  } catch {
    return false
  }
}

export function writeOwnResponsibility(home: string, on: boolean): void {
  let all: Record<string, unknown> = {}
  try {
    const v = JSON.parse(readFileSync(computerSettingsPath(home), 'utf8')) as unknown
    if (v && typeof v === 'object' && !Array.isArray(v)) all = v as Record<string, unknown>
  } catch { /* none yet */ }
  all.agentsOwnResponsibility = on
  mkdirSync(home, { recursive: true })
  writeFileAtomicSync(computerSettingsPath(home), JSON.stringify(all, null, 2) + '\n')
}

/** The computer's setting, unless this agent's declaration says on/off. */
export function ownResponsibilityFor(raw: Readonly<Record<string, string | undefined>>, computerOn: boolean): boolean {
  const own = (raw[OWN_RESPONSIBILITY_KEY] ?? '').trim().toLowerCase()
  if (['on', '1', 'true', 'yes'].includes(own)) return true
  if (['off', '0', 'false', 'no'].includes(own)) return false
  return computerOn
}

export type WrapDecision = { wrap: true; cmd: string } | { wrap: false; why: string }

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'tcsh', 'csh'])
const BUILTINS = new Set(['exec', 'cd', 'export', 'set', 'unset', 'eval', 'source', '.', 'time', 'command'])
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * BOT_CMD wrapped to start through exec-disclaimed, or why it cannot be. Only a plain command is
 * wrapped: leading `VAR=value` words (they go through `env`) and then one program with its flags.
 * Anything with shell syntax (`cd x && ...`, pipes, substitutions) or that starts a shell is left
 * as written, since the disclaim must land on the agent's program, never on a shell.
 */
export function wrapForDisclaim(botCmd: string, selfRun: readonly string[]): WrapDecision {
  const text = botCmd.trim()
  if (!text) return { wrap: false, why: 'the launch command is empty' }
  if (/[;|&<>\n`#(){}]|\$(?!HOME\b|\{HOME\})/.test(text)) return { wrap: false, why: 'the launch command uses shell syntax' }
  if (words(text) === null) return { wrap: false, why: 'the launch command has unbalanced quotes' }
  const toks = [...text.matchAll(/(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\])+/g)]
  const assigns: string[] = []
  let i = 0
  while (i < toks.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i]![0])) assigns.push(toks[i++]![0])
  const first = toks[i]
  if (!first) return { wrap: false, why: 'the launch command names no program' }
  const program = basename(first[0].replace(/['"\\]/g, ''))
  if (SHELLS.has(program)) return { wrap: false, why: `the launch command starts a shell (${program}), which would take the blame` }
  if (BUILTINS.has(program)) return { wrap: false, why: `the launch command starts with the shell word ${program}` }
  const program_and_flags = text.slice(first.index)
  const env = assigns.length ? `env ${assigns.join(' ')} ` : ''
  return { wrap: true, cmd: `exec ${selfRun.map(sq).join(' ')} internal exec-disclaimed ${env}${program_and_flags}` }
}

/** What the watchdog runs: the wrapped command when it is on and can be, else BOT_CMD as written; `note` is a line for the log. */
export function launchCommand(botCmd: string, o: { raw: Readonly<Record<string, string | undefined>>; computerOn: boolean; selfRun: readonly string[]; platform?: NodeJS.Platform; exists?: (path: string) => boolean }): { cmd: string; note?: string } {
  if (!ownResponsibilityFor(o.raw, o.computerOn)) return { cmd: botCmd }
  if (!ownResponsibilitySupported(o.platform)) return { cmd: botCmd }
  // A program that is not there (a dev path, a bun removed by an upgrade) would make sh exit 127 on every launch.
  if (!o.selfRun[0] || !(o.exists ?? existsSync)(o.selfRun[0])) return { cmd: botCmd, note: `agents answer for themselves is on, but not applied: ${o.selfRun[0] ?? 'seeyourai'} does not exist` }
  const d = wrapForDisclaim(botCmd, o.selfRun)
  return d.wrap ? { cmd: d.cmd, note: 'macOS warnings will name the agent itself (agents answer for themselves is on)' } : { cmd: botCmd, note: `agents answer for themselves is on, but not applied: ${d.why}` }
}
