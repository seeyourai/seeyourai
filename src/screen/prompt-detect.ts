// Detect when a bot's pane is BLOCKED on a prompt awaiting a human decision, and
// describe WHAT is being approved. Used by `seeyourai bot peek` (surface it, and
// let the operator answer) — and structured so the watchdog's blocked-prompt
// alert can share the same detection. Pure string analysis; no tmux, no I/O.
//
// Safety note: answering these sends keys into an agent that runs with
// --dangerously-skip-permissions. A computer-use consent (desktop control) is a
// very different grant from a folder-trust prompt, so the KIND is surfaced with
// its risk — never answer one blind.

export type PromptKind =
  | 'computer-use-access'
  | 'folder-trust'
  | 'dev-channels'
  | 'browser-connect'
  | 'mcp-approval'
  | 'tool-permission'
  | 'feedback'
  | 'unknown'

export interface PromptOption {
  key: string
  label: string
}

export interface PromptInfo {
  blocked: boolean
  kind: PromptKind
  /** Plain-language description of what answering YES would grant, with risk. */
  summary: string
  /** The on-screen prompt text (tail window), for showing before answering. */
  quote: string
  /** Parsed numbered choices, e.g. [{key:'1', label:'Yes, proceed'}, …]. */
  options: PromptOption[]
}

// True when the pane looks like it's sitting on a blocking modal awaiting input.
// Covers the startup dialogs (trust/dev-channels — footer "Enter to confirm"; the .mcp.json
// approval — footer "Space to select · Esc to reject all", where a typed Enter enables or a
// typed Esc rejects for the whole repository) and mid-session tool-permission / computer-use
// consent prompts.
export function looksBlockedOnPrompt(pane: string): boolean {
  return (
    /Enter to confirm/i.test(pane) ||
    MCP_APPROVAL.test(pane) ||
    /Do you want to (proceed|continue|allow|create|make|run|trust)/i.test(pane) ||
    pane.includes('Would you like to proceed') ||
    /request_access|control your (computer|desktop|screen)|grant\b[^\n]{0,40}\b(computer|desktop|screen) (access|control)/i.test(pane) ||
    /How is Claude doing this session/i.test(pane) ||
    BROWSER_CONNECT.test(pane) ||
    // Any other numbered menu with the cursor on it and a dialog footer: unknown, but blocking.
    (/^\s*❯\s*1[.)]\s/m.test(pane) && /Enter to select|Esc to (cancel|exit|go back)/i.test(pane))
  )
}

// Claude Code's offer to use the person's own Chrome ("Claude in Chrome"). Matched loosely on the
// product name beside a question, since the exact wording changes between versions.
const BROWSER_CONNECT = /(Claude in Chrome|connected browser|your (own )?(Chrome )?browser)[^\n]*\?|(enable|connect|use|allow)[^\n]{0,40}Claude in Chrome/i

const MCP_APPROVAL = /Esc to reject all|New MCP servers? found in \.mcp\.json|MCP servers? found in this project/

function detectKind(pane: string): PromptKind {
  if (MCP_APPROVAL.test(pane)) return 'mcp-approval'
  if (/request_access|control your (computer|desktop|screen)|grant\b[^\n]{0,40}\b(computer|desktop|screen) (access|control)|computer.use/i.test(pane)) {
    return 'computer-use-access'
  }
  if (BROWSER_CONNECT.test(pane)) return 'browser-connect'
  if (/trust this folder|Is this a project you created or one you trust/i.test(pane)) return 'folder-trust'
  // A tool prompt first: its command or file text may quote the development-channels warning.
  if (/Do you want to (proceed|continue|allow|create|make|run)|Would you like to (proceed|run|make|apply)|Allow (command|this)/i.test(pane)) {
    return 'tool-permission'
  }
  if (/Loading development channels/i.test(pane)) return 'dev-channels'
  if (/How is Claude doing this session/i.test(pane)) return 'feedback'
  return 'unknown'
}

function summarize(kind: PromptKind): string {
  switch (kind) {
    case 'computer-use-access':
      return '⚠️ HIGH RISK — granting DESKTOP/COMPUTER CONTROL to an app (computer-use). This lets the agent control the machine (mouse, keyboard, apps).'
    case 'folder-trust':
      return 'Trusting a project folder — lets the agent read, write, and execute files in it.'
    case 'dev-channels':
      return 'Loading development channels (e.g. mail / web) into the session.'
    case 'browser-connect':
      return 'Letting the agent use the person\'s own Chrome browser (Claude in Chrome). Agents use the headless browser tools, so the safe answer is No.'
    case 'mcp-approval':
      return 'Enabling the MCP servers of the project\'s .mcp.json. Rejecting one keeps it off for every agent in that repository until it is taken out of disabledMcpjsonServers.'
    case 'tool-permission':
      return 'Allowing a specific tool action the agent requested (read the prompt for exactly what).'
    case 'feedback':
      return 'A Claude Code feedback prompt — optional, low risk (choose or dismiss).'
    default:
      return 'An unrecognized prompt — read it carefully before answering.'
  }
}

// Parse numbered choices: per-line "❯ 1. Yes, proceed" / "2. No", and inline
// "1: Bad  2: Fine  3: Good" (the feedback prompt).
export function parsePromptOptions(pane: string): PromptOption[] {
  const out: PromptOption[] = []
  const seen = new Set<string>()
  for (const raw of pane.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    const m = line.match(/^\s*[❯>›→]?\s*(\d+)[.)]\s+(.+?)\s*$/)
    if (m && m[1] && m[2] && !seen.has(m[1])) {
      seen.add(m[1])
      out.push({ key: m[1], label: m[2] })
    }
  }
  if (out.length === 0) {
    // inline colon style, e.g. "1: Bad   2: Fine   3: Good   0: Dismiss"
    const re = /(\d+):\s*([A-Za-z][\w ]*?)(?=\s{2,}\d+:|\s*$)/g
    let m: RegExpExecArray | null
    for (const line of pane.split('\n')) {
      while ((m = re.exec(line)) !== null) {
        if (m[1] && m[2] && !seen.has(m[1])) {
          seen.add(m[1])
          out.push({ key: m[1], label: m[2].trim() })
        }
      }
    }
  }
  return out
}

// A concise quote of the prompt for display: the tail window of non-empty lines,
// capped so it's readable.
export function extractPromptQuote(pane: string, maxLines = 16, maxChars = 800): string {
  const lines = pane
    .split('\n')
    .map(l => l.replace(/\s+$/, ''))
    .filter(l => l.trim().length > 0)
  const quote = lines.slice(-maxLines).join('\n').trim()
  return quote.length > maxChars ? `${quote.slice(0, maxChars)}…` : quote
}

export function analyzePrompt(pane: string): PromptInfo {
  if (!looksBlockedOnPrompt(pane)) {
    return { blocked: false, kind: 'unknown', summary: '', quote: '', options: [] }
  }
  const kind = detectKind(pane)
  return {
    blocked: true,
    kind,
    summary: summarize(kind),
    quote: extractPromptQuote(pane),
    options: parsePromptOptions(pane),
  }
}

const SGR = /\x1b\[[0-9;:]*m/g
const RULE = /^─(?=.*─{8}).*─\s*$/
/** The rule above the box can carry the session's name, which leaves little of it on a narrow screen. */
const isTop = (lines: string[], i: number) => RULE.test(lines[i]!) || (/^─{2,} .+ ─+\s*$/.test(lines[i]!) && /^[❯!]/.test(lines[i + 1] ?? ''))
/** Below the box Claude Code also lists its agents, one per line. */
const AGENT = /^ {1,4}[⏺◯●○] /
/** Below a live box is Claude Code's footer; below one it left behind, the harness's log. */
const LOG_LINE = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /

/** A grey foreground: SGR 90, 38;5;N for N = 8 or 240-255, or 38;2;r;g;b with r = g = b between 80 and 200. */
const isGrey = (code: number, rest: number[]): boolean =>
  code === 90 || (code === 38 && rest[0] === 5 && (rest[1] === 8 || (rest[1]! >= 240 && rest[1]! <= 255))) ||
  (code === 38 && rest[0] === 2 && rest[1] === rest[2] && rest[2] === rest[3] && rest[1]! >= 80 && rest[1]! <= 200)

/** Read one SGR escape into the style a run is drawn in. Only a parameter of its own counts: the 2 in `38;2;r;g;b` (or 48, or 58 for an underline) is part of a colour. */
function applySgr(sgr: string, st: { dim: boolean; grey: boolean; inverse: boolean }): { dim: boolean; grey: boolean; inverse: boolean } {
  let { dim, grey, inverse } = st
  const p = sgr.slice(2, -1).split(/[;:]/).map(x => (x === '' ? 0 : Number(x)))
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (c === 38 || c === 48 || c === 58) {
      const n = p[i + 1] === 2 ? 4 : p[i + 1] === 5 ? 2 : 0
      if (c === 38) grey = isGrey(c, p.slice(i + 1, i + 1 + n))
      i += n
    } else if (c === 0) { dim = false; grey = false; inverse = false }
    else if (c === 2) dim = true
    else if (c === 22) dim = false
    else if (c === 7) inverse = true
    else if (c === 27) inverse = false
    else if (c === 39 || (c >= 30 && c <= 37) || (c >= 91 && c <= 97)) grey = false
    else if (c === 90) grey = true
  }
  return { dim, grey, inverse }
}

export interface InputBox {
  /**
   *   ready   — empty, only blank rows, or holding only a dim placeholder
   *   draft   — someone's unsent text is in it, or it is in `!` shell mode
   *   absent  — a dialog, a menu, or not Claude Code
   */
  state: 'ready' | 'draft' | 'absent'
  /** What a draft shows, rows as drawn. */
  text: string
  /** Some of the draft is out of view. */
  scrolled: boolean
  /** Its end is out of view, so someone moved the cursor up in it. */
  below?: true
}

/**
 * Is Claude Code's input box on screen and empty, so that a paste + Enter becomes
 * a new message? Takes a pane captured WITH escapes (`capture-pane -e`).
 *
 * Deliberately the positive test: the box is two rules around one `❯` line near
 * the bottom of the screen. Every dialog replaces the box, including ones
 * looksBlockedOnPrompt doesn't know (a question with options), and a paste into
 * any of them answers it. Conversely a bot merely TALKING about "Do you want to
 * proceed" must not look blocked. A busy session keeps its box and queues.
 */
export function inputBox(paneWithEscapes: string): InputBox {
  const absent: InputBox = { state: 'absent', text: '', scrolled: false }
  const raw = paneWithEscapes.split('\n')
  const plain = raw.map(l => l.replace(SGR, ''))
  let bottom = plain.length - 1
  while (bottom >= 0 && !RULE.test(plain[bottom]!)) bottom--
  const footer = plain.slice(bottom + 1).filter(l => l.trim())
  if (bottom < 2 || footer.filter(l => !AGENT.test(l)).length > 6 || footer.some(l => /^\s*❯|Enter to (select|confirm)|Esc to cancel/.test(l) || LOG_LINE.test(l))) return absent
  let top = bottom - 1
  while (top >= 0 && !isTop(plain, top)) top--
  const first = plain[top + 1]!
  if (top < 0 || bottom - top < 2) return absent
  const rows = plain.slice(top + 1, bottom)
  const below = /↓ \d+ more/.test(plain[bottom]!)
  const draft = (scrolled: boolean): InputBox => ({ state: 'draft', text: rows.join('\n').replace(/^❯/, ''), scrolled: scrolled || below, ...(below ? { below } : {}) })
  // A draft taller than the box scrolls: its first line, with the ❯, is out of view.
  if (/↑ \d+ more/.test(plain[top]!)) return draft(true)
  if (!/^[❯!]/.test(first)) return absent
  if (first[0] === '!') return draft(false)
  // Blank rows only (a line break was typed, no words): nothing of anyone's to lose, and Claude Code trims them from
  // what is typed after them, also before a /command (measured on 2.1.355). Counted as a draft, it held back every schedule.
  if (bottom - top > 2) return below || rows.join('').slice(1).trim() ? draft(false) : { state: 'ready', text: '', scrolled: false }
  // The cursor sits on a placeholder's first letter (drawn inverse). A placeholder or a prompt suggestion is
  // drawn dim or in a grey foreground; text someone typed is in the normal colour.
  const line = raw[top + 1]!
  const text = line.slice(line.indexOf('❯') + 1)
  let dim = false
  let grey = false
  let inverse = false
  let faint = 0
  let cursor = 0
  let solid = 0
  for (const [, sgr, run] of text.matchAll(/(\x1b\[[0-9;:]*m)?([^\x1b]*)/g)) {
    if (sgr) ({ dim, grey, inverse } = applySgr(sgr, { dim, grey, inverse }))
    for (const ch of run!) {
      if (!ch.trim()) continue
      if (inverse) cursor++
      else if (dim || grey) faint++
      else solid++
    }
  }
  // Only one cell is the cursor, and it sits on a placeholder: a lone inverse letter is someone's text.
  return solid === 0 && cursor <= 1 && (cursor === 0 || faint > 0) ? { state: 'ready', text: '', scrolled: false } : draft(false)
}

/**
 * The lines where Claude Code says what it is doing: the footer, and those above the
 * input box that come after its last answer or tool call (`⏺`). What an answer quotes
 * is not among them: its lines are indented. Empty = no input box on screen.
 */
export function statusLines(paneWithEscapes: string): { above: string[]; footer: string[] } {
  if (inputBoxState(paneWithEscapes) === 'absent') return { above: [], footer: [] }
  const plain = paneWithEscapes.replace(SGR, '').split('\n')
  const bottom = plain.findLastIndex(l => RULE.test(l))
  const top = plain.slice(0, bottom).findLastIndex((_, i) => isTop(plain, i))
  const above = plain.slice(0, Math.max(0, top))
  return { above: above.slice(above.findLastIndex(l => l.startsWith('⏺')) + 1).filter(l => /^\S/.test(l)), footer: plain.slice(bottom + 1) }
}

export const inputBoxState = (paneWithEscapes: string) => inputBox(paneWithEscapes).state

/**
 * The keys that choose the SAFE option ("No ...", "Don't ...") of the menu on screen, from where its
 * cursor is: Down to it, then Enter. Null when no such option can be read, so nothing is pressed.
 * Never picks a "Yes" or an allow.
 */
export function safeAnswerKeys(pane: string): Array<'Down' | 'Enter'> | null {
  const opts: Array<{ n: number; label: string; selected: boolean }> = []
  for (const raw of pane.split('\n')) {
    const m = raw.match(/^\s*([❯>›→])?\s*(\d+)[.)]\s+(.+?)\s*$/)
    if (m) opts.push({ n: Number(m[2]), label: m[3]!, selected: !!m[1] })
  }
  const cur = opts.findIndex(o => o.selected)
  const safe = opts.findIndex(o => /^(no\b|don'?t\b|do not\b|never\b|skip\b)/i.test(o.label))
  if (cur < 0 || safe < 0 || safe < cur) return null
  return [...Array<'Down'>(safe - cur).fill('Down'), 'Enter']
}
