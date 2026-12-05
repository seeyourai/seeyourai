// Reading a bot's launch command (BOT_CMD) on the server: its words, a flag's value, and what
// the dashboard shows of it (model, effort, channels). The dashboard's editor has its own,
// ui/botcmd.ts.

import { words } from './provider.ts'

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
