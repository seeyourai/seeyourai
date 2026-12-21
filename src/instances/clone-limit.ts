// A clone that keeps answering with the plan-limit notice. Claude Code records a failed turn as an assistant record with an `error` field
// (`rate_limit` for a used-up plan), in its transcript and in the stream a worker reads (auth-health.ts uses the same structure for an agent).
// Never matched on the words of the notice: only on that field, so a message or a note that quotes the notice means nothing.

import { join } from 'node:path'
import { type AssistantTurn, newestAssistantTurn } from '../lib/claude/assistant-turn.ts'
import { TAIL_BYTES } from '../lib/claude/helpers.ts'
import { projectsRoot, readTail, transcriptDir } from '../lib/core/transcript.ts'

/** 'limited' = its newest turn failed with the plan-limit error; 'ok' = it answered normally since; null = nothing to say. */
export function limitState(turn: AssistantTurn | null): 'limited' | 'ok' | null {
  if (!turn) return null
  return turn.error === 'rate_limit' ? 'limited' : turn.error === null ? 'ok' : null
}

/** The newest assistant turn of a local clone's own session transcript (never the agent's other sessions); null = unknown. */
export function cloneTurn(cwd: string, sessionId: string, root = projectsRoot()): AssistantTurn | null {
  try {
    const dir = transcriptDir(cwd, root)
    if (!dir) return null
    const small = readTail(join(dir, `${sessionId}.jsonl`), TAIL_BYTES)
    return small ? newestAssistantTurn(small.text, small.truncated) : null
  } catch { return null }
}
