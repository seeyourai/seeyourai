// The check before a note saves itself, the half that reads and asks (the rules, the prompt and the answer: brain/dream-check.ts).

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { checkPrompt, checkSystemPrompt, knownNote, parseCheck, type KnownNote, type Verdict } from '../brain/dream-check.ts'
import type { PendingLine } from '../brain/dream-log.ts'
import { isIndexName } from '../brain/memory-index-links.ts'
import { isJournalFile, isToldFile, isTopicsFile } from '../brain/talk-notes.ts'
import { askModel, type Run } from '../journal/run.ts'
import { frontmatter } from '../lib/core/frontmatter.ts'
import { plainText } from './plain-text.ts'

/**
 * The agent's own notes, as a line is compared with them. Not the harness's notes on conversations (the talk journal tells the
 * same day, so every line would look known) and not a handoff, which the next session writes over.
 */
export function knownNotes(botDir: string): KnownNote[] {
  const dir = join(botDir, 'memory')
  let names: string[] = []
  try { names = readdirSync(dir).sort() } catch { return [] }
  return names.flatMap(n => {
    if (!n.endsWith('.md') || isIndexName(n) || /handoff/i.test(n)) return []
    const text = plainText(join(dir, n))
    if (!text.trim() || isJournalFile(text) || isToldFile(text) || isTopicsFile(text)) return []
    let changed = 0
    try { changed = statSync(join(dir, n)).mtimeMs } catch { return [] }
    return [knownNote({ name: n.slice(0, -'.md'.length), description: frontmatter(text).description ?? '', text, changed })]
  })
}

/** The check is one call a night, and what it lets through is never read again: at least this model, also when the reading itself uses the smallest. On real nights the smallest kept notes whose twin stood right under them. */
const CHECK_MODEL = 'sonnet'
export const checkModel = (reading: string): string => (reading === 'haiku' ? CHECK_MODEL : reading)

export type Checked =
  | { ok: true; costUsd: number; judged: { line: PendingLine; verdict: Verdict }[]; left: PendingLine[] }
  /** `asked`: the model answered, and the answer was no use (against: it could not be asked). */
  | { ok: false; costUsd: number; error: string; asked: boolean }

/** Asks once about all the lines together, and once more when the answer cannot be used. */
export async function checkLines(run: Run, botDir: string, lines: readonly PendingLine[], rand: () => string): Promise<Checked> {
  const p = checkPrompt(lines, knownNotes(botDir), rand, run.now())
  let costUsd = 0
  for (let i = 0; i < 2; i++) {
    const ans = await askModel(run, checkSystemPrompt, p.user, checkModel(run.cfg.model))
    if (!ans.ok) return { ok: false, costUsd, error: ans.error, asked: false }
    costUsd += ans.costUsd ?? 0
    const verdicts = parseCheck(ans.text, p.shown.length)
    if (verdicts) return { ok: true, costUsd, judged: p.shown.map((line, n) => ({ line, verdict: verdicts[n]! })), left: p.left }
  }
  return { ok: false, costUsd, error: 'the answer had no usable lines', asked: true }
}
