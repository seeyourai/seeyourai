// The newest REAL inbound message in a chunk of transcript JSONL: something a person or a channel
// sent. What Claude Code writes for its own housekeeping does not count: the compact summary
// (`isCompactSummary`), the slash command record and its output (`<command-name>`,
// `<local-command-...>`), and tool results (also `user` records). Channel messages ARE `isMeta`
// user records, so `isMeta` is not a reason to skip one.
//
// Used by the idle check after a `/compact`: whatever the compaction writes, assistant records
// included, must not read as the agent being active again (commands/idle-clear.ts).

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(c => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : '')).join(' ')
}

/** Is this parsed record a real inbound message? Returns its time in ms, else null. */
export function inboundMsOf(rec: unknown): number | null {
  if (!rec || typeof rec !== 'object') return null
  const r = rec as Record<string, unknown>
  if (r.type !== 'user' || r.isCompactSummary === true || r.isSidechain === true) return null
  if (typeof r.timestamp !== 'string') return null
  const content = (r.message as { content?: unknown } | undefined)?.content
  if (Array.isArray(content) && content.some(c => c && typeof c === 'object' && (c as { type?: unknown }).type === 'tool_result')) return null
  const text = textOf(content)
  if (/<command-name>|<local-command-|<command-message>/.test(text)) return null
  if (/^\s*This session is being continued from a previous conversation/.test(text)) return null
  const ms = Date.parse(r.timestamp)
  return Number.isFinite(ms) ? ms : null
}

/** Newest real inbound message in a chunk, scanning backwards. `truncated`: the first line is a fragment. */
export function newestInboundMs(chunk: string, truncated: boolean): number | null {
  const lines = chunk.split('\n')
  if (truncated) lines.shift()
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.includes('"user"')) continue
    try {
      const ms = inboundMsOf(JSON.parse(line))
      if (ms !== null) return ms
    } catch {}
  }
  return null
}
