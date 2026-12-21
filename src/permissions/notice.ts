// What a notification says when an agent asks to use a tool (or sits on a question in its
// terminal), worked out without any I/O so a test can check it.
//
//   "<agent> wants to use <tool>"  +  one short line of what it would run, secrets taken out
//
// Never the whole command: a notification is read on a lock screen and kept by the platform, and
// a command can hold anything. The line is the input's main value (the command, the file, the
// URL), one line, cut short, with anything that looks like a credential replaced. There is no
// Allow or Deny on a notification and nothing answers from the lock screen: tapping opens the
// agent's chat, where the card is (the page answers, never the notification).
//
// A notification of this kind is known by `pid` (the prompt's random id); the platform's own
// replace-by-tag / notification id is what lets "answered elsewhere" take it away again.

import { inputParts, displayText } from '../lib/core/permission-text.ts'
import { talkHref } from '../lib/core/links.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'

/** How much of the command a notification shows. */
export const PREVIEW_CHARS = 80
export const TOOL_CHARS = 48

export type PermissionEventKind = 'permission' | 'permission-closed' | 'terminal' | 'terminal-closed'

/** Where a prompt of an agent that cannot relay it is answered: its terminal. */
export const terminalHref = (bot: string): string => `/terminal?bot=${encodeURIComponent(bot)}`

/** Where tapping a notification of this kind goes. */
export function noticeHref(kind: PermissionEventKind, bot: string): string {
  return kind === 'terminal' || kind === 'terminal-closed' ? terminalHref(bot) : talkHref(bot)
}

/** The tag (web push) and id (Android) of one prompt's notification, so a later one can replace or remove it. */
export const noticeTag = (pid: string): string => `perm-${pid}`

/** `s` with anything that looks like a credential replaced (lib/core/mask-secrets: the one list), strictly: hiding too much costs little on a lock screen. */
export const redact = (s: string): string => maskSecrets(s, { strict: true })

/** One short line of what the prompt would run: its main input, secrets out, hidden characters shown as ⍰, cut at PREVIEW_CHARS. '' when there is nothing to show. */
export function shortPreview(inputPreview: string): string {
  const main = inputParts(inputPreview).main
  const line = displayText(redact(main)).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(Boolean) ?? ''
  return line.length > PREVIEW_CHARS ? `${line.slice(0, PREVIEW_CHARS - 1)}…` : line
}

/** The tool's name for a title: one line, short. */
export function shortTool(tool: string): string {
  const t = displayText(tool).replace(/\s+/g, ' ').trim() || 'a tool'
  return t.length > TOOL_CHARS ? `${t.slice(0, TOOL_CHARS - 1)}…` : t
}

export interface NoticeText { title: string; body: string }

/** "<agent> wants to use <tool>" and the short preview (shortPreview's, already cut). */
export function openedText(agent: string, tool: string, preview: string): NoticeText {
  return { title: `${agent} wants to use ${shortTool(tool)}`, body: preview || 'Open its chat to see what it asks.' }
}

/** A prompt in an agent's terminal that the dashboard cannot relay: said as it is, with no pane text in it. */
export function terminalText(agent: string, summary: string): NoticeText {
  return { title: `${agent} needs input in the terminal`, body: summary ? displayText(redact(summary)).replace(/\s+/g, ' ').trim().slice(0, 140) : 'Open its terminal to answer.' }
}
