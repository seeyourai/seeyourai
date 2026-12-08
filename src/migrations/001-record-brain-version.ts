import type { Migration } from '../lib/core/migrations.ts'

/** The first migration changes nothing but the record: it marks this install as migration-aware. */
export const recordBrainVersion: Migration = {
  id: '001-record-brain-version',
  description: 'Start brain.json, the record of applied migrations',
  dryRun: async () => ['would record this install as migration schema 1 in brain.json'],
  run: async ctx => [`recorded migration schema 1 at version ${ctx.version}`],
}
