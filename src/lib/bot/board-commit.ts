// The card side of commitments (docs/design/commitments-and-goals.md, part 1): the extra keys a commitment card
// carries, and the four changes only it has (commit, snooze, drop, quiet), applied inside the board writer's turn
// (lib/bot/board.ts apply), which holds the board's lock (lib/bot/board-lock.ts): two changes never interleave, from
// one process or two. The pure rules are lib/bot/commitment-model.ts; who may make
// one is lib/bot/commitment-owner.ts, checked BEFORE a 'commit' reaches here (commands/board-cli.ts).
//
// A key this file writes is one Backlog.md does not know (`due`, `source`, `step`, `nudges`): it leaves them alone, and so
// does the board writer, byte for byte, when anything else on the card changes.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { boardDir } from './board-spaces.ts'
import { parseDoc, parseTask, writeDoc, yamlScalar } from './board.ts'
import type { BoardTask } from './board-model.ts'
import { COMMITMENT_LABEL, DROPPED_LABEL, QUIET_ENTRY, isDropped, quoteOf, sourceKey, sourceLine, stepKey, type SourceRef } from './commitment-model.ts'

/** Most commitment cards one message can make: a message is a few next steps, not a list to fill a board with. */
export const MAX_PER_MESSAGE = 5

/** The owner's message a commitment comes from, as the owner check found it (lib/bot/commitment-owner.ts). */
export interface CommitMessage { thread: string; id: string; ts: string; text: string; /** A tap on a decision card: the owner chose the label. */ chose?: boolean }

/** One frontmatter key set to `lines` (replaced where it is, else added at the end); every other byte as it was. */
function setKey(raw: string, key: string, lines: string[]): string {
  const d = parseDoc(raw)
  if (!d) throw new Error('not a task file')
  const at = d.entries.findIndex(e => e.key === key)
  if (at >= 0) d.entries[at]!.lines = lines
  else d.entries.push({ key, lines })
  return writeDoc(d)
}

/**
 * A new card file with the commitment keys added after Backlog.md's own: due, source, the step's key as first made
 * (so a new title does not make the same step new again), and no nudges yet.
 */
export function withCommitmentKeys(raw: string, due: string, source: string, step?: string): string {
  const keyed = setKey(setKey(raw, 'due', [`due: ${yamlScalar(due)}`]), 'source', [`source: ${yamlScalar(source)}`])
  return setKey(step ? setKey(keyed, 'step', [`step: ${yamlScalar(step)}`]) : keyed, 'nudges', ['nudges: []'])
}

/** The card with its `due:` moved. */
export const withDue = (raw: string, due: string): string => setKey(raw, 'due', [`due: ${yamlScalar(due)}`])

/** The card with its `nudges:` list set to `all`. */
export const setNudges = (raw: string, all: readonly string[]): string =>
  setKey(raw, 'nudges', all.length ? ['nudges:', ...all.map(n => `  - ${yamlScalar(n)}`)] : ['nudges: []'])

/** The card with one more `nudges:` entry (the list keeps what it had). */
export function withNudge(raw: string, entry: string, have: readonly string[]): string {
  const all = [...have, entry]
  return setKey(raw, 'nudges', ['nudges:', ...all.map(n => `  - ${yamlScalar(n)}`)])
}

/** The card's body: the owner's words, quoted on one line. Worded for both who read it, the owner and the agent; where and when is `source:`. */
export function commitmentBody(msg: CommitMessage, who: 'you' | 'agent'): string {
  return `${msg.chose ? 'Chosen on a card' : who === 'you' ? 'From chat' : 'Promised in chat'}: "${quoteOf(msg.text)}"`
}

/** Every card file of a board, live, finished, archived and among the ideas, as Backlog.md keeps them: what "made before" looks at. */
export async function everyCard(botDir: string): Promise<BoardTask[]> {
  const out: BoardTask[] = []
  for (const sub of ['tasks', 'completed', join('archive', 'tasks'), 'drafts', join('archive', 'drafts')]) {
    const dir = join(boardDir(botDir), sub)
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      if (!n.endsWith('.md') || n.startsWith('.')) continue
      const t = parseTask(await readFile(join(dir, n), 'utf8').catch(() => ''))
      if (t) out.push(t)
    }
  }
  return out
}

export type SamePick = { kind: 'new' } | { kind: 'existing'; card: BoardTask } | { kind: 'dropped'; card: BoardTask } | { kind: 'full' }

/**
 * Has this message already made this step? The same message and the same step (its words, see stepKey) gives the
 * card it made back, never a second; one that was dropped is not made again; and one message makes at most
 * MAX_PER_MESSAGE cards. A card counts by its `source:`, whatever its labels now say, and by the step it was first
 * made for (`step:`), whatever its title now is. `title` is compared as a card stores it (cut, one line). Pure.
 */
export function sameCommitment(cards: readonly BoardTask[], ref: SourceRef, title: string): SamePick {
  const key = sourceKey(sourceLine(ref))
  const mine = cards.filter(c => key !== null && sourceKey(c.source) === key)
  const step = stepKey(title)
  const hit = mine.find(c => (c.step ?? stepKey(c.title)) === step || stepKey(c.title) === step)
  if (hit) return isDropped(hit) ? { kind: 'dropped', card: hit } : { kind: 'existing', card: hit }
  return mine.length >= MAX_PER_MESSAGE ? { kind: 'full' } : { kind: 'new' }
}

/** The labels of a dropped commitment: what it had, plus `dropped`. */
export const droppedLabels = (labels: readonly string[]): string[] => (labels.some(l => l.toLowerCase() === DROPPED_LABEL) ? [...labels] : [...labels, DROPPED_LABEL])
/** The labels of a new commitment card. */
export const commitmentLabels = (): string[] => [COMMITMENT_LABEL]
export { QUIET_ENTRY }
