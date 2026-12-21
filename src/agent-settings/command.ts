// Reading a bot's launch command (BOT_CMD) on the server: its words, a flag's value, and what
// the dashboard shows of it (model, effort, channels). The dashboard's editor has its own,
// ui/botcmd.ts.

import { words } from '../lib/core/command-words.ts'

/** BOT_CMD's words with their quotes taken off; [] when it does not split into words (shell syntax). */
export function cmdArgs(botCmd: string): string[] {
  return (words(botCmd) ?? []).map(w => w.replace(/['"\\]/g, ''))
}

/** What follows a flag, as `--flag value` or `--flag=value`; null = the flag is not there. */
export function flagValue(args: string[], flag: string): string | null {
  const i = args.findIndex(a => a === flag || a.startsWith(`${flag}=`))
  return i < 0 ? null : args[i] === flag ? (args[i + 1] ?? '') : args[i]!.slice(flag.length + 1)
}

/** The declared --model; null = none (Claude Code's own default). */
export function modelOf(botCmd: string): string | null {
  return flagValue(cmdArgs(botCmd), '--model') || null
}

/** The declared --effort, lower-cased; null = none (the interactive default, which nothing on this machine records). */
export function effortOf(botCmd: string): string | null {
  return flagValue(cmdArgs(botCmd), '--effort')?.toLowerCase() || null
}

/** The human-meaningful channel names a BOT_CMD loads. */
export function channelsFromCmd(botCmd: string): string[] {
  const out: string[] = []
  if (/plugin:telegram|telegram@|\bserver:telegram\b/.test(botCmd)) out.push('telegram')
  if (/\bserver:mail\b|plugin:mail/.test(botCmd)) out.push('mail')
  if (/\bserver:web\b|plugin:web/.test(botCmd)) out.push('web')
  if (/--chrome\b/.test(botCmd)) out.push('chrome')
  if (/--remote-control\b/.test(botCmd)) out.push('remote-control')
  return out
}

/**
 * BOT_CMD with one flag's value set (`--model`, `--effort`), everything else left exactly as written:
 * the value is replaced where the flag is, or the flag is added after the program. A value with shell
 * glob characters (`opus[1m]`) is quoted, since BOT_CMD runs through `sh -c`.
 */
export function withFlagValue(botCmd: string, flag: string, value: string): string {
  const v = /[[\]*?~]/.test(value) ? `'${value}'` : value
  const esc = flag.replace(/[-]/g, '\\-')
  const at = new RegExp(`(^|\\s)${esc}(=|\\s+)('[^']*'|"[^"]*"|\\S+)`)
  if (at.test(botCmd)) return botCmd.replace(at, (_m, pre: string, sep: string) => `${pre}${flag}${sep.startsWith('=') ? '=' : ' '}${v}`)
  // After the program: past any leading `env` and VAR=value words.
  const m = /^(\s*(?:(?:env|[A-Za-z_][A-Za-z0-9_]*=\S*)\s+)*\S+)(.*)$/s.exec(botCmd)
  return m ? `${m[1]} ${flag} ${v}${m[2]}` : `claude ${flag} ${v}`
}
