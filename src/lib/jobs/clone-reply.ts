// A LOCAL CLONE'S PLAIN-TEXT REPLIES reach its chat thread through Claude Code's Stop hook.
//
// The clone answers the owner in its own turn output, which stays in the pane. When a turn ends, Claude Code runs the
// hook this file builds (`seeyourai internal clone-reply --dir <bridge>`), which gets {transcript_path, ...} as JSON on
// stdin, takes the assistant text of the turn that just ended, and sends it as a `reply` call through the clone's bridge
// folder (the same channel its note, mail and done calls use). The service posts it to the thread as the clone.
//
// TODO: Codex, Grok and Antigravity clones have no Stop hook wired here; their plain text stays in the pane (their header
// still tells them to use the note call for anything the owner must see).

/** The longest reply posted to a thread; more is cut. */
export const REPLY_MAX = 4000
const CUT = '… (cut)'

/** A reply cut to the cap, trimmed; empty when there is nothing to say. */
export function capReply(text: string): string {
  const t = text.trim()
  return t.length > REPLY_MAX ? `${t.slice(0, REPLY_MAX - CUT.length)}${CUT}` : t
}

type Block = { type?: unknown; text?: unknown }
const blocksOf = (content: unknown): Block[] => (Array.isArray(content) ? content.filter((b): b is Block => !!b && typeof b === 'object') : [])

/** Is this transcript line a message the person typed (a user line that is not only tool results)? */
function isTyped(line: Record<string, unknown>): boolean {
  if (line.type !== 'user' || line.isSidechain === true) return false
  const content = (line.message as { content?: unknown } | undefined)?.content
  if (typeof content === 'string') return content.trim() !== ''
  return blocksOf(content).some(b => b.type !== 'tool_result')
}

/**
 * The assistant's text of the last turn of a Claude Code transcript (JSONL): every text block after the last message the
 * person typed, joined by blank lines. Tool calls, thinking and tool results are left out. '' when the turn said nothing.
 */
export function lastTurnText(jsonl: string): string {
  const lines: Record<string, unknown>[] = []
  for (const raw of jsonl.split('\n')) {
    if (!raw.trim()) continue
    try { const v = JSON.parse(raw) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) lines.push(v as Record<string, unknown>) } catch { /* a half-written line */ }
  }
  let from = 0
  for (let i = lines.length - 1; i >= 0; i--) if (isTyped(lines[i]!)) { from = i + 1; break }
  const parts: string[] = []
  for (const l of lines.slice(from)) {
    if (l.type !== 'assistant' || l.isSidechain === true) continue
    const content = (l.message as { content?: unknown } | undefined)?.content
    if (typeof content === 'string') { if (content.trim()) parts.push(content.trim()); continue }
    for (const b of blocksOf(content)) if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) parts.push(b.text.trim())
  }
  return parts.join('\n\n')
}

const shq = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`

/** The `--settings` JSON that adds the Stop hook to a clone's Claude Code. */
export function stopHookSettings(o: { selfRun: readonly string[]; bridgeDir: string }): string {
  const command = `${o.selfRun.map(shq).join(' ')} internal clone-reply --dir ${shq(o.bridgeDir)}`
  return JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command, timeout: 30 }] }] } })
}
