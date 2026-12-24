// `seeyourai dream <agent> --dry-run`: what the nightly dream would read since its marker. Counts only; no model call.

import { join } from 'node:path'
import { telegramStateDirOf, type BotContext } from '../agents/index.ts'
import { readDreamState } from '../brain/dream-log-file.ts'
import { authorsOf, ownDayFor, ownerOnlyFor } from '../brain/dream-extract.ts'
import { authDir, loadAuth } from '../access/index.ts'
import { boardOf } from '../board/index.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { BOARD_OWN_CURSOR, dreamCaps, gapOf, planDreamRead, readBoardSince, skippedGap, readJobsSince, readMailSince, readTelegramSince, readWebThreads, type DreamReadPlan, type ReaderOut } from './dream-read.ts'
import { DREAM_SOURCES } from '../brain/dream-items.ts'
import { readTranscriptsSince, SESSION_CURSOR, TRANSCRIPT_TELEGRAM_CURSOR } from './dream-session.ts'
import { chatOf } from '../chat/index.ts'
import { mailAt } from '../mail/index.ts'

/** Reads every source forwards from its cursor and plans the night's reading. */
export async function gatherDreamPlan(ctx: Pick<BotContext, 'seeyouraiHome' | 'botName' | 'botDir' | 'raw' | 'telegramChatId'> & { botMailDir?: string; botCmd?: string }, now: number, o: { backfill?: boolean; soloOwner?: boolean; projectsRoot?: string; until?: number } = {}): Promise<DreamReadPlan> {
  const home = ctx.seeyouraiHome
  const state = readDreamState(home, ctx.botName)
  const cursors = state?.cursors ?? {}
  const outs: ReaderOut[] = []
  const gapNames: string[] = []
  const notes: string[] = []
  const note = (name: string, r: ReaderOut) => { outs.push(r); const g = gapOf(name, cursors[name], r); if (g) gapNames.push(g); if (r.gap) gapNames.push(r.gap) }
  for (const [name, r] of readWebThreads(chatOf(home, ctx.botName).paths.threads, cursors).out) note(name, r)
  const tg = readTelegramSince(telegramStateDirOf(home, ctx.botName, ctx.raw), cursors.telegram, ctx.botDir)
  // The session transcripts: Telegram from them only when no history of its own is kept (the log is used, never both).
  const tr = readTranscriptsSince(ctx.botDir, cursors, now, { wantTelegram: !!tg.gap, ...(o.projectsRoot ? { root: o.projectsRoot } : {}) })
  const fromTranscript = !!tg.gap && tr.found
  if (fromTranscript) { delete tg.gap; notes.push('telegram: read from the session transcripts (no chat log is kept); inbound messages only') }
  note('telegram', tg)
  if (tr.found) {
    if (fromTranscript) note(TRANSCRIPT_TELEGRAM_CURSOR, tr.telegram)
    note(SESSION_CURSOR, tr.session)
  }
  note('mail', readMailSince(mailAt(home, { dir: ctx.botMailDir ?? join(home, 'mail') }).mailbox(ctx.botName), cursors.mail))
  note('jobs', readJobsSince(join(home, 'jobs'), ctx.botName, cursors.jobs))
  const board = boardOf({ dir: ctx.botDir, name: ctx.botName })
  note('board', await readBoardSince(board, cursors.board))
  note(BOARD_OWN_CURSOR, await readBoardSince(board, cursors[BOARD_OWN_CURSOR], true))
  const caps = dreamCaps(ctx.raw)
  const authors = authorsOf(ctx.raw, ctx.telegramChatId, o.soloOwner ?? await soloOwnerOf(home))
  // The backfill reads all the history there is, oldest first: no day limit, and the same chunk cap per run.
  return planDreamRead({ now, state, outs, gapNames, notes, maxChunks: caps.maxChunks, maxDays: o.backfill ? Infinity : caps.maxDays, backfill: o.backfill, until: o.until, ownerOnly: ownerOnlyFor(authors),
    // A locked-down agent sorts nothing by itself: none of its day counts as its own.
    ...(isRestrictedBot(ctx.raw, ctx.botCmd ?? ctx.raw.BOT_CMD ?? '') ? {} : { ownDay: ownDayFor(authors) }) })
}

/** The plan as the lines the command prints. */
export function formatDreamPlan(agent: string, p: DreamReadPlan, o: { backfill?: boolean; maxDays?: number } = {}): string {
  const start = o.backfill ? 'no record (backfill: all history)' : `no record (the last ${o.maxDays ?? 2} days)`
  const lines = [`Dream read for ${agent} (dry run: nothing is sent to a model)`, `  since: ${p.since ?? start}`]
  for (const s of DREAM_SOURCES) lines.push(`  ${s.padEnd(9)} ${p.counts[s]}`)
  for (const n of p.notes) lines.push(`  note: ${n}`)
  for (const g of [...p.gaps, ...skippedGap(p.skipped)]) lines.push(`  gap: ${g}`)
  if (p.skip) { lines.push('  nothing new: tonight\'s read is skipped'); return `${lines.join('\n')}\n` }
  lines.push(`  chunks tonight: ${p.chunks.length}${p.behind ? ` (${p.behind} items stay behind for the next run)` : ''}`)
  p.chunks.forEach((c, i) => lines.push(`    ${i + 1}. ${c.items} items, ${c.chars} characters, ${c.from} .. ${c.to}`))
  return `${lines.join('\n')}\n`
}

/** No member people on this computer (and the sign-in record is readable): only the owner can write in its dashboard. */
export async function soloOwnerOf(home: string): Promise<boolean> {
  const auth = await loadAuth(authDir(home))
  if (auth.damaged) return false
  return !Object.values(auth.people ?? {}).some(p => p.role === 'member')
}
