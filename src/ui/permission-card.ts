// What a permission prompt card shows (components/PermissionPrompts.tsx), worked out without a
// DOM so a test can check it. Everything in a prompt comes from the bot's session: the
// description is the model's own words, and the input can hold anything a command can. It is
// shown as plain text only (React escapes it; never HTML or markdown), and characters that hide
// or reorder text are made visible first.

/** The fields of a prompt the card needs; the daemon's records (lib/channels/permission-log.ts) have these. */
export interface PromptView {
  pid: string
  tool: string
  description: string
  input_preview: string
  elided: boolean
  askedAt: string
  state: 'pending' | 'answered' | 'sent' | 'closed'
  behavior?: 'allow' | 'deny'
  answeredBy?: { surface: 'chat'; label?: string; at: string }
  closed?: { reason: 'restarted' | 'repeated-id' | 'elsewhere' | 'gone'; at: string; behavior?: 'allow' | 'deny' }
}

/** C0/C1 controls (not tab or newline), zero-width and joiner characters, bidi embeddings, overrides and isolates, BOM. */
const HIDDEN_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]/g

/** Text fit to show: every hidden or direction-changing character becomes a visible ⍰. */
export function displayText(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(HIDDEN_RE, '⍰')
}

/** The tool's input as an object, when the preview parses as one. */
function parseInput(preview: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(preview)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

const TARGETS = [['command', 'Command'], ['file_path', 'File'], ['notebook_path', 'File'], ['path', 'Path'], ['url', 'URL'], ['pattern', 'Pattern'], ['query', 'Query']] as const

/** What the card shows first (the command, the file, the URL…), and the whole input for See more. */
export function inputParts(preview: string): { label: string; main: string; full: string; more: boolean } {
  const input = parseInput(preview)
  const full = input ? JSON.stringify(input, null, 2) : preview
  if (input) {
    for (const [key, label] of TARGETS) {
      const v = input[key]
      if (typeof v === 'string' && v) return { label, main: v, full, more: Object.keys(input).length > 1 }
    }
    return { label: 'Input', main: full, full, more: false }
  }
  return { label: 'Input', main: preview, full, more: false }
}

/** How much of the main input the card shows before See more. */
export const SHOWN_CHARS = 600

/** The main input as the card first shows it: whole, or its start with a plain-text "…" (never cut by CSS). */
export function shownMain(main: string, open: boolean): { text: string; cut: boolean } {
  if (open || main.length <= SHOWN_CHARS) return { text: main, cut: false }
  return { text: `${main.slice(0, SHOWN_CHARS)}…`, cut: true }
}

/** The card shows at most this many lines of the input, and this many characters, before Show all: a long command (a heredoc) must not push Allow and Deny off a phone's screen. */
export const COLLAPSED_LINES = 4
export const COLLAPSED_CHARS = 240

/** The main input as the collapsed card shows it: its first lines, cut with a plain "…" (never by CSS), and how many lines it has. */
export function collapsedMain(main: string): { text: string; cut: boolean; lines: number } {
  const all = main.split('\n')
  let text = all.slice(0, COLLAPSED_LINES).join('\n')
  if (text.length > COLLAPSED_CHARS) text = text.slice(0, COLLAPSED_CHARS)
  const cut = text.length < main.length
  return { text: cut ? `${text.trimEnd()}…` : text, cut, lines: all.length }
}

/** How much of the bot's description the card shows before See more. */
export const SHOWN_DESCRIPTION = 280

/** The description as the card first shows it: blank lines squeezed, cut with a plain "…", so it can never push the input off the card. */
export function shownDescription(description: string, open: boolean): { text: string; cut: boolean } {
  const d = description.trim()
  if (open) return { text: d, cut: false }
  const squeezed = d.replace(/\s*\n\s*/g, ' ')
  return squeezed.length <= SHOWN_DESCRIPTION ? { text: squeezed, cut: squeezed !== d } : { text: `${squeezed.slice(0, SHOWN_DESCRIPTION)}…`, cut: true }
}

/** Input fields that change nothing about what runs: Bash's own description (the model's words again) and its timeout. */
const PLAIN_FIELDS = new Set(['description', 'timeout'])

/**
 * Part of what Allow would approve is not on the card until Show all is open: the main input is
 * cut (past its first lines, or long), or the input has a field beyond the one shown (a Write's content, an Edit's new text, a
 * Bash flag) other than the plain ones.
 */
export function needsSeeMore(p: PromptView): boolean {
  const input = parseInput(p.input_preview)
  const parts = inputParts(p.input_preview)
  if (parts.main.length > SHOWN_CHARS || collapsedMain(parts.main).cut) return true
  if (!input) return false
  const mainKey = TARGETS.find(([key]) => typeof input[key] === 'string' && input[key])?.[0]
  return Object.keys(input).some(k => k !== mainKey && !PLAIN_FIELDS.has(k))
}

/** Whether the card offers See more: a long input or description, other fields, or a part Claude Code left out. */
export function hasMore(p: PromptView): boolean {
  const parts = inputParts(p.input_preview)
  return p.elided || parts.more || parts.main.length > SHOWN_CHARS || collapsedMain(parts.main).cut || shownDescription(p.description, false).cut
}

/**
 * Allow is off when part of the input was left out (by Claude Code, or cut by us): no page can show
 * it, so it can only be allowed in the terminal (the daemon refuses it too). Otherwise it waits
 * until See more was opened when something Allow would approve is not on the card yet.
 */
export function allowDisabled(p: PromptView, seeMoreOpened: boolean): boolean {
  return p.elided || (needsSeeMore(p) && !seeMoreOpened)
}

/** "15:42", in this browser's time. */
export function clock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // The same form as the time under a message (2:52 PM), so a line in the thread reads like its neighbours.
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** One line for a prompt that is no longer waiting: "Allowed by you, 15:42", "Bot restarted". */
export function outcomeLine(p: PromptView, mine: boolean): string {
  if (p.state === 'closed' && p.closed?.reason === 'repeated-id') return 'Answer this one in the terminal'
  // Answered in the terminal or another app first: only what the session's transcript showed is claimed.
  if (p.state === 'closed' && p.closed?.reason === 'elsewhere') {
    return p.closed.behavior ? `${p.closed.behavior === 'allow' ? 'Allowed' : 'Denied'} in the terminal or another app, ${clock(p.closed.at)}` : 'Answered in the terminal or another app'
  }
  if (p.state === 'closed' && p.closed?.reason === 'gone') return 'No longer waiting'
  if (p.state === 'closed') return 'Agent restarted'
  if (p.behavior && p.answeredBy) {
    const who = mine ? 'you' : p.answeredBy.label ? displayText(p.answeredBy.label) : 'you, in another window'
    return `${p.behavior === 'allow' ? 'Allowed' : 'Denied'} by ${who}, ${clock(p.answeredBy.at)}`
  }
  return 'Waiting'
}

/** The first line of the input, short: for the permission log. */
export function firstLine(preview: string, max = 80): string {
  const line = displayText(inputParts(preview).main).split('\n').find(l => l.trim()) ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/** The verdict word for the permission log. */
export function verdictWord(p: PromptView): string {
  if (p.state === 'closed') {
    const r = p.closed?.reason
    if (r === 'elsewhere') return p.closed?.behavior ? `${p.closed.behavior === 'allow' ? 'allowed' : 'denied'} elsewhere` : 'answered elsewhere'
    return r === 'repeated-id' ? 'terminal only' : r === 'gone' ? 'no longer waiting' : 'agent restarted'
  }
  if (p.state === 'pending') return 'waiting'
  return p.behavior === 'allow' ? 'allowed' : 'denied'
}
