import type { Migration } from '../lib/core/migrations.ts'
import { backfillUsage } from '../lib/bot/board-usage-backfill.ts'

/**
 * Fill each board's usage ledger (usage.jsonl) from the finished jobs that came from a card and from the
 * agents' transcripts, so cards show what they cost from before the ledger existed. Lines are keyed, so
 * running it again (after a partial failure) adds nothing. Nothing existing is changed or deleted.
 */
export const cardUsageBackfill: Migration = {
  id: '005-card-usage-backfill',
  description: 'Record what finished card jobs and agent turns cost, in each board\'s usage ledger',
  dryRun: async () => ['would read finished card jobs and agent transcripts and add their usage to each board\'s ledger'],
  run: async ctx => {
    const r = await backfillUsage(ctx.home)
    return [`added ${r.jobs} job and ${r.turns} turn usage lines`]
  },
}
