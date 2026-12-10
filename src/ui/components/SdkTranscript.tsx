// A Claude Agent SDK agent's transcript, read-only, where a Claude Code agent's terminal is: the
// messages it was given, what it wrote, one line per tool, and each turn's end. Its replies reach
// people through Talk and Mail, as always; this is for watching it work.

import type { SdkTranscriptEntry } from '../api.ts'

const LABEL: Record<SdkTranscriptEntry['kind'], string> = { user: 'in', assistant: 'agent', tool: 'tool', result: 'turn', note: 'note', error: 'error' }
const TONE: Record<SdkTranscriptEntry['kind'], string> = { user: 'text-info', assistant: 'text-fg', tool: 'text-dim', result: 'text-faint', note: 'text-warn', error: 'text-err' }

export function SdkTranscript({ bot, entries }: { bot: string; entries: SdkTranscriptEntry[] }) {
  return (
    <div className="min-w-0 flex-1" data-testid="sdk-transcript">
      <div className="mb-2 flex items-center justify-between text-xs text-dim">
        <span className="font-mono">{bot} · Claude Agent SDK</span>
        <span>read-only · refreshing every 3s</span>
      </div>
      {entries.length === 0 && <div className="empty">Nothing yet.</div>}
      <div className="flex flex-col gap-1.5">
        {entries.map((e, i) => (
          <div key={`${e.at}-${i}`} className="flex gap-2 text-sm">
            <span className="w-12 flex-none text-xs text-faint">{LABEL[e.kind]}{e.source ? ` ${e.source}` : ''}</span>
            <span className={`min-w-0 whitespace-pre-wrap break-words ${TONE[e.kind]}`}>
              {e.kind === 'result' ? `${e.ok ? '✓' : '✗'} ${e.text}${e.costUsd !== undefined ? ` · $${e.costUsd.toFixed(4)} so far` : ''}` : e.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
