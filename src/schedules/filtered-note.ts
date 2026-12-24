// The safety filter stopped an agent's answer: once it is idle, one line tells it to leave that item and go on
// (docs/SCHEDULES.md "A filtered answer"). Handed over like the idle check, as a built-in run with its own prompt.
//
// The note never holds or quotes the stopped message. Nothing here may resend, reword or split that message, switch
// the model, or otherwise try to get it through the filter.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { providerProjectsRoot } from '../harness/index.ts'
import { findNewestAssistantTurn } from '../lib/claude/newest-turn.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { tickStamp } from '../lib/core/dates.ts'
import type { Logger } from '../lib/core/log.ts'
import { projectsRoot } from '../lib/core/transcript.ts'
import { drawsInputBox } from '../screen/look.ts'
import { sleepStateOf } from '../session/index.ts'
import { FILTERED_NOTE_NAME } from './names.ts'
import { runSchedule, type PreparedRun } from './run.ts'

const HOUR = 60 * 60_000
/** Never more notes than this in an hour: an agent that is stopped again and again is left alone. */
export const NOTES_AN_HOUR = 3

export const filteredPrompt = (stamp: string): string =>
  `[scheduled-tick ${stamp}] Time to run the "${FILTERED_NOTE_NAME}" schedule: one answer of yours was stopped by the AI's safety filter. Do not retry that item or reword it. Tell your owner in one line which item stays open, then go on with your next work.`

export interface FilteredNoteDeps {
  /** Why it is not free for a note (idle-check.ts asks the same), or null. */
  busy: () => Promise<string | null>
  run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
  projectsRoot?: string
}

/** One look, from the tick. True when a note was handed over. */
export async function filteredNote(ctx: BotContext, now: number, log: Logger, deps: FilteredNoteDeps): Promise<boolean> {
  if (!drawsInputBox(ctx)) return false
  const turn = findNewestAssistantTurn(ctx.botDir, deps.projectsRoot ?? providerProjectsRoot(ctx.provider) ?? projectsRoot())
  if (!turn?.filtered || now - Date.parse(turn.ts) > HOUR) return false // gone on since, or old news
  const key = turn.uuid ?? turn.ts
  const file = join(ctx.stateDir, 'filtered-note.json')
  let state: { key: string; sent: number[] } = { key: '', sent: [] }
  try { state = JSON.parse(readFileSync(file, 'utf8')) } catch { /* none yet */ }
  if (state.key === key) return false
  const sent = state.sent.filter(t => now - t < HOUR)
  const full = sent.length >= NOTES_AN_HOUR
  if (!full && sleepStateOf(ctx.botDir) === 'awake' && (await deps.busy())) return false // the next tick asks again
  // Kept before anything is sent: a tick that dies here must not send it twice.
  await writeFileAtomic(file, JSON.stringify({ key, sent: full ? sent : [...sent, now] }))
  if (full) {
    await log(`filtered answer: ${ctx.botName} had ${NOTES_AN_HOUR} notes in an hour, so none for this one`)
    return false
  }
  await log(`filtered answer: ${ctx.botName} gets a note to go on`)
  const run = deps.run ?? ((c, n, l, prepared) => runSchedule(c, n, l, undefined, prepared))
  await run(ctx, FILTERED_NOTE_NAME, log, { prompt: filteredPrompt(tickStamp(new Date(now))) })
  return true
}
